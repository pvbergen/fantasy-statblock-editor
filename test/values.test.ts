import { test } from "node:test";
import assert from "node:assert/strict";
import { applyChanges, entriesFrom, entriesTo, fieldKind, linesTo, parseScalar, scoresTo } from "../src/values";

const block = { id: "b", type: "property", properties: ["x"] };

test("scalars: numbers become numbers, text stays text", () => {
	assert.equal(parseScalar("15"), 15);
	assert.equal(parseScalar("1/2"), "1/2");
	assert.equal(parseScalar("007"), "007");
	assert.equal(parseScalar("14 (Natural)"), "14 (Natural)");
	assert.equal(parseScalar("  "), undefined);
	assert.equal(parseScalar("true", false), true);
	assert.equal(parseScalar("true"), "true");
});

test("field kinds", () => {
	// From the block type: the layout decides, not the field name.
	assert.equal(fieldKind("stats", { id: "t", type: "table", properties: ["stats"] }, undefined), "scores");
	assert.equal(fieldKind("fage_stats", { id: "t", type: "table", properties: ["fage_stats"] }, [1, 2]), "scores");
	assert.equal(fieldKind("portrait", { id: "i", type: "image", properties: ["portrait"] }, "x.png"), "image");
	assert.equal(fieldKind("stats", block, undefined), "text");
	assert.equal(fieldKind("saves", block, [{ CON: 7 }]), "entries");
	assert.equal(fieldKind("type", block, ["construct"]), "lines");
	assert.equal(fieldKind("ac", block, "14"), "text");
	assert.equal(fieldKind("x", block, { a: { b: 1 } }), "yaml");
	assert.equal(fieldKind("spells", { id: "s", type: "spells", properties: ["spells"] }, ["Intro", { "At will": "light" }]), "entries");
});

test("entries keep lists as lists and maps as maps", () => {
	const spells = ["The mage casts:", { "_At will_": "light, mage hand" }];
	assert.deepEqual(entriesTo(entriesFrom(spells), spells), spells);
	assert.deepEqual(entriesTo(entriesFrom({ con: 7 }), { con: 7 }), { con: 7 });
	assert.deepEqual(entriesTo([{ key: "CON", value: "7" }, { key: "", value: "" }], undefined), [{ CON: 7 }]);
	assert.equal(entriesTo([], [{ CON: 7 }]), undefined);
});

test("lines and stats", () => {
	assert.deepEqual(linesTo("construct\n\n swarm \n"), ["construct", "swarm"]);
	assert.equal(linesTo(" \n"), undefined);
	assert.deepEqual(scoresTo(["18", "8", "", "3", "10", "1"]), [18, 8, 10, 3, 10, 1]);
	assert.deepEqual(scoresTo(["3", ""], 0), [3, 0]);
	assert.equal(scoresTo(["", "", "", "", "", ""]), undefined);
});

test("new keys go before dh_* and qty, existing keys stay in place", () => {
	const fm: Record<string, unknown> = { name: "Golem", cr: 8, dh_tier: 2, qty: 0 };
	applyChanges(fm, { cr: 9, languages: "none", dh_hp: 8, extra: undefined, name: undefined }, ["dh_*", "qty"]);
	assert.deepEqual(Object.keys(fm), ["cr", "languages", "dh_tier", "dh_hp", "qty"]);
	assert.equal(fm.cr, 9);
});

test("without last keys, new keys go to the end", () => {
	const fm: Record<string, unknown> = { name: "Golem", qty: 0 };
	applyChanges(fm, { cr: 1 });
	assert.deepEqual(Object.keys(fm), ["name", "qty", "cr"]);
});
