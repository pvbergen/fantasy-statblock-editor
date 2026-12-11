import { test } from "node:test";
import assert from "node:assert/strict";
import { blockLabel, fieldsInCode, fieldsOfBlock, findBlock, hiddenBlocks } from "../src/fields";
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
	assert.equal(blockLabel(findBlock(layout.blocks, "js2", layouts)!, layouts), "Ability scores");
	assert.equal(blockLabel(findBlock(layout.blocks, "t", layouts)!, layouts), "Actions");
});

test("hidden blocks: empty, not visible, with data fields", () => {
	const hidden = hiddenBlocks(layout, layouts, { name: "Wolf", hp: 11 }, new Set(["h", "hp", "js2"]));
	assert.deepEqual(
		hidden.map((b) => b.id),
		["t"]
	);
});
