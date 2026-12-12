import { test } from "node:test";
import assert from "node:assert/strict";
import { blockLabel, editableFields, fieldsInCode, fieldsOfBlock, findBlock, hiddenBlocks, shownFields, fieldLabel } from "../src/fields";
import { FieldSettings, PRESETS } from "../src/config";
import type { Layout } from "../src/types";

const layout: Layout = {
	id: "l1",
	name: "Test",
	blocks: [
		{ id: "js1", type: "javascript", code: "monster.pb = 2; return monster.pb;" },
		{
			id: "g1",
			type: "group",
			properties: [],
			nested: [
				{ id: "h", type: "heading", properties: ["name"] },
				{
					id: "hp",
					type: "property",
					properties: ["hp"],
					callback: "let str = [monster.hit_points];\nif (!monster.hit_points) str = [monster['hp']];"
				}
			]
		},
		{ id: "js2", type: "javascript", code: "const s = monster.stats; if (monster.saves == null) {}" },
		{ id: "t", type: "traits", properties: ["actions"], heading: "Actions", conditioned: true },
		{ id: "l", type: "layout", layout: "l2" }
	]
};
const nested: Layout = {
	id: "l2",
	name: "Nested",
	blocks: [{ id: "x", type: "text", properties: ["lair"], text: "{{monster.name}} lairs" }]
};
const layouts = [layout, nested];

test("reads fields from code, ignores assigned ones", () => {
	assert.deepEqual(fieldsInCode("monster.pb = 2; return monster.pb;"), []);
	assert.deepEqual(fieldsInCode('x = monster["dh_hp"] ?? monster.hp; if (monster.a == 1) {}'), ["dh_hp", "hp", "a"]);
});

test("finds nested blocks and blocks in nested layouts", () => {
	assert.equal(findBlock(layout.blocks, "hp", layouts)?.type, "property");
	assert.equal(findBlock(layout.blocks, "x", layouts)?.type, "text");
	assert.equal(findBlock(layout.blocks, "nope", layouts), null);
});

test("fields of a block include what its callback reads", () => {
	assert.deepEqual(fieldsOfBlock(findBlock(layout.blocks, "hp", layouts)!, layouts), ["hp", "hit_points"]);
	assert.deepEqual(fieldsOfBlock(findBlock(layout.blocks, "js2", layouts)!, layouts), ["stats", "saves"]);
	assert.deepEqual(fieldsOfBlock(findBlock(layout.blocks, "x", layouts)!, layouts), ["lair", "name"]);
});

test("labels", () => {
	// Labels come from the layout's editor settings (here the D&D preset).
	const dnd = new FieldSettings(PRESETS.dnd5e);
	const label = (f: string) => dnd.of(f).label ?? fieldLabel(f);
	assert.equal(blockLabel(findBlock(layout.blocks, "js2", layouts)!, layouts, label), "Ability scores, Saves");
	assert.equal(blockLabel(findBlock(layout.blocks, "js2", layouts)!, layouts), "Stats, Saves");
	assert.equal(blockLabel(findBlock(layout.blocks, "t", layouts)!, layouts), "Actions");
});

test("hidden blocks: empty, not visible, with data fields", () => {
	const hidden = hiddenBlocks(layout, layouts, { name: "Wolf", hp: 11 }, new Set(["h", "hp", "js2"]));
	assert.deepEqual(
		hidden.map((b) => b.id),
		["t", "x"]
	);
});

test("editable fields: own properties first, others' fields and computed ones left out", () => {
	const l: Layout = {
		id: "l",
		name: "L",
		blocks: [
			{ id: "pb", type: "javascript", code: "monster.pb = 2;" },
			{ id: "abilities", type: "javascript", code: "return monster.stats + monster.saves" },
			{ id: "cr", type: "property", properties: ["cr"] },
			{
				id: "init",
				type: "property",
				properties: ["initiative"],
				callback: "monster.initiative ?? monster.stats[1] + monster.pb + monster.cr + monster.legendary"
			},
			{ id: "hp", type: "property", properties: ["hp"], callback: "monster.hit_points ?? monster.hp" }
		]
	};
	const fields = (id: string) => editableFields(findBlock(l.blocks, id, [l])!, l, [l]);
	assert.deepEqual(fields("init").secondary, ["legendary"]);
	assert.deepEqual(fields("init").primary, ["initiative"]);
	assert.deepEqual(fields("abilities").primary, ["stats", "saves"]);
	assert.deepEqual(fields("abilities").secondary, []);
	assert.deepEqual(fields("hp").primary, ["hp"]);
	assert.deepEqual(fields("hp").codeOrder, ["hit_points", "hp"]);
});

test("a group of lines combines each line's fields; fields edited elsewhere stay out", () => {
	const l: Layout = {
		id: "l",
		name: "L",
		blocks: [
			{
				id: "line",
				type: "inline",
				nested: [
					{ id: "ac", type: "property", properties: ["ac"], callback: "monster.ac + monster.ac_class" },
					{ id: "init", type: "property", properties: ["initiative"], callback: "monster.stats[1] + monster.legendary + monster.traits" }
				]
			},
			{ id: "abilities", type: "property", properties: ["stats"] },
			{ id: "traits", type: "traits", properties: ["traits"] }
		]
	};
	const fields = editableFields(findBlock(l.blocks, "line", [l])!, l, [l]);
	assert.deepEqual(fields.primary, ["ac", "initiative"]);
	assert.deepEqual(fields.secondary, ["ac_class", "legendary"]);
});

test("aliases read first replace the layout's field; other extra fields only when used", () => {
	const hp = { primary: ["hp"], secondary: ["hit_points", "hit_dice"], codeOrder: ["hit_points", "hp", "hit_dice"] };
	assert.deepEqual(shownFields(hp, (f) => f == "hit_points"), ["hit_points"]);
	assert.deepEqual(shownFields(hp, () => false), ["hp"]);
	assert.deepEqual(shownFields(hp, (f) => f == "hp" || f == "hit_points"), ["hp", "hit_points"]);
	const init = { primary: ["initiative"], secondary: ["legendary"], codeOrder: ["initiative", "stats", "legendary"] };
	assert.deepEqual(shownFields(init, () => false), ["initiative"]);
	assert.deepEqual(shownFields(init, (f) => f == "legendary"), ["initiative", "legendary"]);
	const js = { primary: ["stats", "saves"], secondary: [], codeOrder: ["stats", "saves"] };
	assert.deepEqual(shownFields(js, () => false), ["stats", "saves"]);
});

test("labels are tidy", () => {
	assert.equal(blockLabel({ id: "a", type: "property", properties: ["m"], display: "Motives & Tactics:" }, []), "Motives & Tactics");
	assert.equal(blockLabel({ id: "b", type: "text", properties: ["spellsNotes"], heading: "" }, []), "Spells notes");
	const dh = new FieldSettings(PRESETS.daggerheart);
	const block = { id: "c", type: "text", properties: ["dh_desc"], callback: "monster.description" };
	assert.equal(blockLabel(block, [], (f) => dh.of(f).label ?? fieldLabel(f)), "Description");
	assert.equal(blockLabel(block, []), "Dh desc, Description");
});
