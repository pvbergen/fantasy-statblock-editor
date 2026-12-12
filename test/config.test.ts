import assert from "node:assert/strict";
import test from "node:test";
import { blockConfig, FieldSettings, layoutConfig, PRESETS } from "../src/config";
import type { Layout, LayoutBlock } from "../src/types";

const plain: Layout = { id: "l", name: "Plain", blocks: [] };

test("a layout's own editor settings win; without them the default system's preset", () => {
	const own = { ...plain, editor: { system: "daggerheart", fields: { dh_tier: { input: "select", options: [1, 2] } } } };
	assert.equal(layoutConfig(own, "dnd5e").system, "daggerheart");
	assert.equal(layoutConfig(own, "dnd5e").fields?.size, undefined);
	assert.equal(layoutConfig(plain, "dnd5e").system, "dnd5e");
	assert.deepEqual(layoutConfig(plain, null), {});
});

test("block settings override the layout's per field", () => {
	const block = { id: "b", type: "property", editor: { add: ["armor"], fields: { ac: { label: "AC" } } } } as LayoutBlock;
	const settings = new FieldSettings({ fields: { ac: { label: "Armor class", with: ["ac_class"] } } }, blockConfig(block));
	assert.deepEqual(settings.of("ac"), { label: "AC", with: ["ac_class"] });
	assert.deepEqual(settings.arrange(["ac"], () => false), ["ac", "ac_class", "armor"]);
});

test("D&D preset: fields that belong together, flags only when set, related action lists", () => {
	const dnd = new FieldSettings(PRESETS.dnd5e);
	assert.deepEqual(dnd.arrange(["hp", "ac", "legendary"], () => false), ["hp", "hit_dice", "ac", "ac_class"]);
	assert.deepEqual(dnd.arrange(["legendary"], (f) => f == "legendary"), ["legendary"]);
	assert.equal(dnd.of("size").input, "select");
	assert.equal(dnd.of("type").other, true);
	assert.deepEqual(dnd.of("bonus_actions").related?.slice(0, 3), ["actions", "bonus_actions", "reactions"]);
	assert.equal(dnd.of("traits").related, undefined);
	assert.equal(dnd.of("hit_dice").helper, "dnd5e.hitDice");
});

test("Daggerheart preset: no D&D inputs, tier as numbers", () => {
	const dh = new FieldSettings(PRESETS.daggerheart);
	assert.equal(dh.system, "daggerheart");
	assert.deepEqual(dh.of("dh_tier").options, [1, 2, 3, 4]);
	assert.equal(dh.of("size").input, undefined);
});
