import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSpellIndex, linkSpellEntries, linkSpellList, plainLevel } from "../src/spells";

const dir = "5-Compendium/Systems/DND-CLI/spells";
const index = buildSpellIndex([
	{ name: "Fire Bolt", path: `${dir}/fire-bolt-phb.md` },
	{ name: "Fire Bolt", path: `${dir}/fire-bolt-xphb.md` },
	{ name: "Mage Armor", path: `${dir}/mage-armor-xphb.md` },
	{ name: "Frostbite", path: `${dir}/frostbite-xge.md` }
]);

test("links names, keeps notes and existing links, prefers 2024 notes", () => {
	const result = linkSpellList(
		"firebolt, Mage Armor (self only), [Frostbite](x.md), Wish",
		index
	);
	assert.equal(
		result.text,
		`[Fire Bolt](${dir}/fire-bolt-xphb.md), [Mage Armor](${dir}/mage-armor-xphb.md) (self only), [Frostbite](x.md), Wish`
	);
	assert.deepEqual(result.linked, ["Fire Bolt", "Mage Armor"]);
	assert.deepEqual(result.unknown, ["Wish"]);
});

test("links spell entries; intro text and skipped entries stay", () => {
	const value = [
		"The mage casts one of the following spells, using Intelligence.",
		"At will: Fire Bolt",
		{ "1/day each": "frostbite, mage armor" },
		{ "2/day": "Mage Armor" }
	];
	const result = linkSpellEntries(value, index, (i) => i == 3);
	assert.deepEqual(result.value, [
		"The mage casts one of the following spells, using Intelligence.",
		`At will: [Fire Bolt](${dir}/fire-bolt-xphb.md)`,
		{ "1/day each": `[Frostbite](${dir}/frostbite-xge.md), [Mage Armor](${dir}/mage-armor-xphb.md)` },
		{ "2/day": "Mage Armor" }
	]);
});

test("spell levels lose their emphasis (the layout adds it)", () => {
	assert.equal(plainLevel("_At will_"), "At will");
	assert.equal(plainLevel("*1/day each*"), "1/day each");
	assert.equal(plainLevel("**2/day**"), "2/day");
	assert.equal(plainLevel("3rd level (3 slots)"), "3rd level (3 slots)");
	assert.deepEqual(linkSpellEntries([{ "_At will_": "Fire Bolt" }], index).value, [
		{ "At will": `[Fire Bolt](${dir}/fire-bolt-xphb.md)` }
	]);
});
