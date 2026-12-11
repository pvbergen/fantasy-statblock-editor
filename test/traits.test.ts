import { test } from "node:test";
import assert from "node:assert/strict";
import { applyTraitRows, canSwap, isFixed, planTraitRows, relatedLists, resolveTraits, rowsFor, traitCatalog, type TraitRow } from "../src/traits";
import type { Creature } from "../src/types";

const parent: Creature = {
	name: "Flesh Golem",
	actions: [
		{ name: "Multiattack", desc: "Two slams." },
		{ name: "Slam", desc: "Hit: 13." },
		{ name: "Berserk", desc: "Rage." }
	]
};
const own: Creature = {
	name: "Salt Golem",
	extends: "Flesh Golem",
	"actions-": [{ name: "Multiattack" }, { name: "Slam" }],
	"actions+": [
		{ name: "Multiattack", desc: "Two attacks." },
		{ name: "Salt Spike", desc: "Ranged." }
	]
};
const chain = [own, parent];

const names = (rows: { trait: { name: string } }[]) => rows.map((r) => r.trait.name);

test("resolves inherited, removed and added traits in Fantasy Statblocks order", () => {
	const resolved = resolveTraits(chain, "actions");
	assert.deepEqual(names(resolved), ["Berserk", "Multiattack", "Salt Spike"]);
	assert.equal(resolved[0].origin.own, false);
	assert.equal(resolved[0].origin.creature, "Flesh Golem");
	assert.deepEqual(resolved[1].origin, { creature: "Salt Golem", own: true, key: "+", index: 0 });
});

test("own definitions override inherited ones in place; ~ modifies", () => {
	const child: Creature = {
		name: "Child",
		actions: [{ name: "Slam", desc: "Own slam." }],
		"actions~": [{ name: "Berserk", desc: "Calmer." }, { name: "Missing", desc: "x" }]
	};
	const resolved = resolveTraits([child, parent], "actions");
	assert.deepEqual(names(resolved), ["Multiattack", "Slam", "Berserk"]);
	assert.equal(resolved[1].trait.desc, "Own slam.");
	assert.equal(resolved[2].trait.desc, "Calmer.");
	assert.equal(resolved[2].origin.key, "~");
});

test("supports the array format [name, desc…]", () => {
	const resolved = resolveTraits([{ name: "A", traits: [["Keen Smell", "Advantage", " on smell."]] }], "traits");
	assert.deepEqual(resolved[0].trait, { name: "Keen Smell", desc: "Advantage on smell." });
});

test("no changes → nothing written", () => {
	const rows = rowsFor(resolveTraits(chain, "actions"));
	assert.deepEqual(applyTraitRows(own, "actions", rows, true), {});
});

test("editing an inherited trait writes a ~ override, own ones in place", () => {
	const rows = rowsFor(resolveTraits(chain, "actions"));
	rows[0].trait.desc = "Rage harder.";
	rows[2].trait.desc = "Ranged, 60 ft.";
	assert.deepEqual(applyTraitRows(own, "actions", rows, true), {
		"actions+": [
			{ name: "Multiattack", desc: "Two attacks." },
			{ name: "Salt Spike", desc: "Ranged, 60 ft." }
		],
		"actions~": [{ name: "Berserk", desc: "Rage harder." }]
	});
});

test("deleting an inherited trait adds it to P-; deleting an own one removes it", () => {
	const rows = rowsFor(resolveTraits(chain, "actions"));
	rows[0].deleted = true;
	rows[1].deleted = true;
	assert.deepEqual(applyTraitRows(own, "actions", rows, true), {
		"actions+": [{ name: "Salt Spike", desc: "Ranged." }],
		"actions-": [{ name: "Multiattack" }, { name: "Slam" }, { name: "Berserk" }]
	});
});

test("renaming an inherited trait removes the old name and adds the new one", () => {
	const rows = rowsFor(resolveTraits(chain, "actions"));
	rows[0].trait.name = "Frenzy";
	const result = applyTraitRows(own, "actions", rows, true);
	assert.deepEqual(result["actions-"], [{ name: "Multiattack" }, { name: "Slam" }, { name: "Berserk" }]);
	assert.deepEqual(result["actions+"]?.at(-1), { name: "Frenzy", desc: "Rage." });
});

test("new traits go to P+ with a parent, to P without", () => {
	const newRow = (name: string): TraitRow => ({
		origin: null,
		original: null,
		trait: { name, desc: "" },
		deleted: false
	});
	const withParent = [...rowsFor(resolveTraits(chain, "actions")), newRow("Shove"), newRow("  ")];
	assert.deepEqual(applyTraitRows(own, "actions", withParent, true)["actions+"]?.at(-1), { name: "Shove" });

	const plain: Creature = { name: "Wolf", actions: [{ name: "Bite", desc: "d6" }] };
	const rows = [...rowsFor(resolveTraits([plain], "actions")), newRow("Howl")];
	assert.deepEqual(applyTraitRows(plain, "actions", rows, false), {
		actions: [{ name: "Bite", desc: "d6" }, { name: "Howl" }]
	});
});

test("reordering own traits rewrites the list; inherited ones can't swap", () => {
	const plain: Creature = {
		name: "Wolf",
		actions: [{ name: "Bite", desc: "d6", attack_bonus: 4 }, { name: "Claw", desc: "d4" }]
	};
	const rows = rowsFor(resolveTraits([plain], "actions"));
	assert.ok(canSwap(rows, 0));
	[rows[0], rows[1]] = [rows[1], rows[0]];
	assert.deepEqual(applyTraitRows(plain, "actions", rows, false), {
		actions: [{ name: "Claw", desc: "d4" }, { name: "Bite", desc: "d6", attack_bonus: 4 }]
	});
	assert.equal(canSwap(rows, 1), false);
});

test("moving an inherited trait copies the list into the note", () => {
	const golem: Creature = { name: "Golem", actions: [{ name: "Slam", desc: "s" }, { name: "Berserk", desc: "b" }] };
	const child: Creature = { name: "Salt Golem", extends: "Golem", "actions+": [{ name: "Spike", desc: "p" }] };
	const rows = rowsFor(resolveTraits([child, golem], "actions"));
	// Unchanged: nothing to write, nothing copied.
	assert.deepEqual(planTraitRows(child, "actions", rows, true, [golem]), { changes: {}, copied: false, impossible: false });
	// Spike first: inherited entries are removed and added again in order.
	const moved = [rows[2], rows[0], rows[1]];
	const plan = planTraitRows(child, "actions", moved, true, [golem]);
	assert.equal(plan.copied, true);
	assert.equal(plan.impossible, false);
	assert.deepEqual(plan.changes, {
		"actions-": [{ name: "Slam" }, { name: "Berserk" }],
		"actions+": [{ name: "Spike", desc: "p" }, { name: "Slam", desc: "s" }, { name: "Berserk", desc: "b" }]
	});
	// The result shows in the wanted order.
	const result = resolveTraits([{ ...child, ...plan.changes }, golem], "actions").map((t) => t.trait.name);
	assert.deepEqual(result, ["Spike", "Slam", "Berserk"]);
});

test("own traits after inherited ones can move before them only by copying", () => {
	const golem: Creature = { name: "Golem", "actions+": [{ name: "Slam", desc: "s" }] };
	const child: Creature = { name: "Child", extends: "Golem", "actions+": [{ name: "Spike", desc: "p" }] };
	const rows = rowsFor(resolveTraits([child, golem], "actions"));
	const plan = planTraitRows(child, "actions", [rows[1], rows[0]], true, [golem]);
	assert.equal(plan.impossible, true);
});

test("without a parent, P and P+ merge into P when reordered", () => {
	const wolf: Creature = { name: "Wolf", actions: [{ name: "Bite" }], "actions+": [{ name: "Howl" }] };
	const rows = rowsFor(resolveTraits([wolf], "actions"));
	const plan = planTraitRows(wolf, "actions", [rows[1], rows[0]], false, []);
	assert.deepEqual(plan.changes, { actions: [{ name: "Howl" }, { name: "Bite" }], "actions+": undefined });
	assert.equal(plan.copied, true);
});

test("deleting a ~ override deletes the inherited trait", () => {
	const child: Creature = { name: "Child", extends: "Flesh Golem", "actions~": [{ name: "Slam", desc: "Soft." }] };
	const rows = rowsFor(resolveTraits([child, parent], "actions"));
	rows[1].deleted = true;
	assert.deepEqual(applyTraitRows(child, "actions", rows, true), {
		"actions~": undefined,
		"actions-": [{ name: "Slam" }]
	});
});

test("deleting the last own trait deletes the key", () => {
	const plain: Creature = { name: "Wolf", traits: [{ name: "Keen", desc: "x" }] };
	const rows = rowsFor(resolveTraits([plain], "traits"));
	rows[0].deleted = true;
	assert.deepEqual(applyTraitRows(plain, "traits", rows, false), { traits: undefined });
});

test("trait catalog: one list from all creatures, duplicates once, own creature left out", () => {
	const creatures: Creature[] = [
		{ name: "Wolf", traits: [{ name: "Pack Tactics", desc: "Advantage." }] },
		{ name: "Jackal", traits: [{ name: "Pack Tactics", desc: "Advantage." }, ["Keen Smell", "Smell."]] },
		{ name: "Child", "traits+": [{ name: "Aura", desc: "x" }], actions: [{ name: "Bite" }] },
		{ name: "Me", traits: [{ name: "Mine", desc: "m" }] }
	];
	const catalog = traitCatalog(creatures, "traits", "Me");
	assert.deepEqual(
		catalog.map((c) => `${c.trait.name} (${c.creature})`),
		["Aura (Child)", "Keen Smell (Jackal)", "Pack Tactics (Wolf)"]
	);
});

test("action lists search each other, traits only traits", () => {
	assert.deepEqual(relatedLists("traits"), ["traits"]);
	assert.deepEqual(relatedLists("bonus_actions").slice(0, 3), ["bonus_actions", "actions", "reactions"]);
	const creatures: Creature[] = [
		{ name: "Wolf", actions: [{ name: "Bite" }], traits: [{ name: "Pack Tactics" }] },
		{ name: "Knight", reactions: [{ name: "Parry" }], bonus_actions: [{ name: "Rally" }] }
	];
	const catalog = traitCatalog(creatures, relatedLists("bonus_actions"));
	assert.deepEqual(
		catalog.map((c) => `${c.trait.name}/${c.property}`),
		["Rally/bonus_actions", "Bite/actions", "Parry/reactions"]
	);
});

test("entries a parent adds with P+ are fixed: edits to them write nothing", () => {
	const golem: Creature = { name: "Golem", "actions+": [{ name: "Spike", desc: "p" }] };
	const child: Creature = { name: "Child", extends: "Golem" };
	const rows = rowsFor(resolveTraits([child, golem], "actions"));
	assert.equal(isFixed(rows[0]), true);
	rows[0].trait.desc = "q";
	assert.deepEqual(applyTraitRows(child, "actions", rows, true, [golem]), {});
	rows[0].deleted = true;
	assert.deepEqual(applyTraitRows(child, "actions", rows, true, [golem]), {});
});
