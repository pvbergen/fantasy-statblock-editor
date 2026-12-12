import assert from "node:assert/strict";
import test from "node:test";
import { blockBody, keySpans, locateBlock, mapStrings, patchBody, replaceBody } from "../src/codeblock";

const note = [
	"# Despair", // 0
	"```statblock", // 1
	"extends: Revenant (XMM)", // 2
	"name: Despair", // 3
	"traits+:", // 4
	"  - name: Haunting aura", // 5
	'    desc: "Despair encompasses any creature within 30 feet."', // 6
	"columns: 2", // 7
	"```", // 8
	"",
	"```statblock",
	"creature: Other",
	"```"
];

// Simple YAML for tests: JSON is valid YAML.
const stringify = (key: string, value: unknown) => `${key}: ${JSON.stringify(value)}`;

test("finds the code block of a section, also inside a callout", () => {
	assert.deepEqual(locateBlock(note, { lineStart: 1, lineEnd: 8 }), { start: 1, end: 8, prefix: "" });
	// A section with two statblocks is ambiguous.
	assert.equal(locateBlock(note, { lineStart: 0, lineEnd: 12 }), null);
	const callout = ["> [!note] Guilt", "> ```statblock", "> name: Guilt", ">", "> hp: 5", "> ```", "after"];
	const at = locateBlock(callout, { lineStart: 0, lineEnd: 5 })!;
	assert.deepEqual(at, { start: 1, end: 5, prefix: "> " });
	assert.deepEqual(blockBody(callout, at), ["name: Guilt", "", "hp: 5"]);
	const changed = replaceBody(callout, at, patchBody(blockBody(callout, at), { hp: 7 }, stringify));
	assert.deepEqual(changed, ["> [!note] Guilt", "> ```statblock", "> name: Guilt", ">", "> hp: 7", "> ```", "after"]);
});

test("top-level keys with their nested lines", () => {
	const body = blockBody(note, { start: 1, end: 8, prefix: "" });
	assert.deepEqual(
		keySpans(body).map((s) => [s.key, s.start, s.end]),
		[["extends", 0, 1], ["name", 1, 2], ["traits+", 2, 5], ["columns", 5, 6]]
	);
});

test("only changed keys are rewritten; others keep their formatting", () => {
	const body = blockBody(note, { start: 1, end: 8, prefix: "" });
	const patched = patchBody(body, { name: "Despair Incarnate", hp: "100 | 50 - 150", columns: undefined }, stringify, ["dh_*"]);
	assert.deepEqual(patched, [
		"extends: Revenant (XMM)",
		'name: "Despair Incarnate"',
		"traits+:",
		"  - name: Haunting aura",
		'    desc: "Despair encompasses any creature within 30 feet."',
		'hp: "100 | 50 - 150"'
	]);
	// New keys go before dh_* keys.
	assert.deepEqual(patchBody(["name: A", "dh_tier: 2"], { cr: 1 }, stringify, ["dh_*"]), ["name: A", "cr: 1", "dh_tier: 2"]);
	// Replacing a multi-line value.
	assert.deepEqual(patchBody(body, { "traits+": [] }, stringify).slice(2, 4), ["traits+: []", "columns: 2"]);
});

test("link placeholders become links again", () => {
	const restore = (s: string) => s.replace(/<L>(.*?)<L>/g, "[[$1]]");
	assert.deepEqual(mapStrings({ a: ["x <L>Fire Bolt<L>"], b: 2 }, restore), { a: ["x [[Fire Bolt]]"], b: 2 });
});
