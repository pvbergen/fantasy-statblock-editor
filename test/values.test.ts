import { test } from "node:test";
import assert from "node:assert/strict";
import { applyChanges, entriesFrom, entriesTo, fieldKind, linesTo, parseScalar, statsTo } from "../src/values";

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
	assert.equal(fieldKind("stats", block, undefined), "stats");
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
	assert.deepEqual(statsTo(["18", "8", "", "3", "10", "1"]), [18, 8, 10, 3, 10, 1]);
	assert.equal(statsTo(["", "", "", "", "", ""]), undefined);
});

test("new keys go before dh_* and qty, existing keys stay in place", () => {
	const fm: Record<string, unknown> = { name: "Golem", cr: 8, dh_tier: 2, qty: 0 };
	applyChanges(fm, { cr: 9, languages: "none", dh_hp: 8, extra: undefined, name: undefined });
	assert.deepEqual(Object.keys(fm), ["cr", "languages", "dh_tier", "dh_hp", "qty"]);
	assert.equal(fm.cr, 9);
});
