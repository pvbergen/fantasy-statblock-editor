import { test } from "node:test";
import assert from "node:assert/strict";
import {
	abilityKey,
	checkAverages,
	detectFormat,
	diceAverage,
	diceRange,
	hitDiceFor,
	hitPointsFrom,
	legendaryReason,
	modifiers,
	placeholdersIn,
	proficiencyBonus,
	readBonuses,
	skillLike,
	skillName,
	writeBonuses
} from "../src/dnd5e";

test("modifiers and proficiency bonus", () => {
	assert.deepEqual(modifiers([18, 13, 18, 15, 16, 20]), { str: 4, dex: 1, con: 4, int: 2, wis: 3, cha: 5 });
	assert.equal(proficiencyBonus("1/2"), 2);
	assert.equal(proficiencyBonus(4), 2);
	assert.equal(proficiencyBonus(5), 3);
	assert.equal(proficiencyBonus("8"), 3);
	assert.equal(proficiencyBonus(17), 6);
	assert.equal(proficiencyBonus(30), 9);
	assert.equal(proficiencyBonus(""), null);
});

test("skill names ignore case", () => {
	assert.equal(skillName("sleight of hand"), "Sleight of Hand");
	assert.equal(skillName("Atletics"), null);
});

test("reads and writes every saves format of the vault", () => {
	const keyed = [{ CON: 7 }, { WIS: 3 }];
	const nameDesc = [{ name: "STR", desc: 6 }];
	assert.equal(detectFormat(keyed), "keyed");
	assert.equal(detectFormat(nameDesc), "nameDesc");
	assert.equal(detectFormat("Dex +4, Wis +3"), "text");
	assert.deepEqual(readBonuses(keyed), [{ key: "CON", value: 7 }, { key: "WIS", value: 3 }]);
	assert.deepEqual(readBonuses(nameDesc), [{ key: "STR", value: 6 }]);
	assert.deepEqual(readBonuses("Dex +4, Wis +3"), [{ key: "Dex", value: 4 }, { key: "Wis", value: 3 }]);
	assert.deepEqual(writeBonuses(readBonuses(keyed), "keyed"), keyed);
	assert.deepEqual(writeBonuses(readBonuses(nameDesc), "nameDesc"), nameDesc);
	assert.equal(writeBonuses(readBonuses("Dex +4, Wis +3"), "text"), "Dex +4, Wis +3");
	assert.equal(writeBonuses([], "keyed"), undefined);
});

test("dice averages and ranges", () => {
	assert.equal(diceAverage("2d10"), 11);
	assert.equal(diceAverage("2d8 + 4"), 13);
	assert.equal(diceAverage("2d8 + 1d20"), 19);
	assert.equal(diceAverage("d10"), 5);
	assert.equal(diceAverage("2d8-1"), 8);
	assert.equal(diceAverage("15"), null);
	assert.deepEqual(diceRange("18d8 + 36"), [54, 180]);
});

test("hit points in the vault's format and hit dice from size and CON", () => {
	assert.equal(hitPointsFrom("18d8 + 36"), "117 | 54 - 180");
	assert.equal(hitPointsFrom("(12d8 + 32)"), "86 | 44 - 128");
	assert.equal(hitPointsFrom("lots"), null);
	// At least 1 HP per die.
	assert.equal(hitPointsFrom("4d4 - 8"), "4 | 4 - 8");
	assert.equal(hitPointsFrom("2d6 - 4"), "3 | 2 - 8");
	assert.equal(hitPointsFrom("1d4 - 3"), "1 | 1 - 1");
	assert.equal(hitDiceFor(18, "Medium", 14), "18d8 + 36");
	assert.equal(hitDiceFor(4, "small", 8), "4d6 - 4");
	assert.equal(hitDiceFor(4, "huge", 10), "4d12");
	assert.equal(hitDiceFor(4, "weird", 10), null);
});

test("adds missing averages, flags and fixes wrong ones", () => {
	const text = "_Hit:_ 13 (2d8 + 4) Bludgeoning damage plus (1d10) Acid damage, or 2d6+1 on a miss. Plus 6 (d10).";
	const check = checkAverages(text);
	assert.equal(
		check.text,
		"_Hit:_ 13 (2d8 + 4) Bludgeoning damage plus 5 (1d10) Acid damage, or 8 (2d6+1) on a miss. Plus 6 (d10)."
	);
	assert.deepEqual(check.added, ["5 (1d10)", "8 (2d6+1)"]);
	assert.deepEqual(check.wrong.map(({ found, expected }) => ({ found, expected })), [{ found: "6 (d10)", expected: "5 (d10)" }]);
	assert.ok(check.fixed.endsWith("Plus 5 (d10)."));
});

test("leaves dice rollers, d20 tests and finished text alone", () => {
	for (const text of ["Roll `dice: 2d6`.", "Make a d20 Test.", "19 (2d8 + 1d20) Piercing", "Recharge 5-6"]) {
		const check = checkAverages(text);
		assert.equal(check.text, text);
		assert.equal(check.added.length + check.wrong.length, 0);
	}
});

test("finds template leftovers", () => {
	assert.deepEqual(
		placeholdersIn("_Melee/Ranged/Spell Attack Roll:_ +X to hit, reach Y ft., ZZZ target. _Hit:_ X (YdZ+X) Piercing"),
		["+X", "Y ft", "ZZZ", "YdZ"]
	);
	assert.deepEqual(placeholdersIn("passive Perception XX"), ["XX"]);
	assert.deepEqual(placeholdersIn("name 2"), ["name 2"]);
	assert.deepEqual(placeholdersIn("desc"), ["desc"]);
	assert.deepEqual(placeholdersIn("A blackened iron skillet."), []);
});

test("suggests skills for typos and keeps the note's casing", async () => {
	const { closestSkill, matchCase } = await import("../src/dnd5e");
	assert.equal(closestSkill("Atletics"), "Athletics");
	assert.equal(closestSkill("skill 2"), null);
	assert.equal(matchCase("Con", "STR"), "CON");
	assert.equal(matchCase("Sleight of Hand", "perception"), "sleight of hand");
	assert.equal(matchCase("Wis", "Dex"), "Wis");
});

test("legendary from Legendary Actions or a Legendary Resistance trait", () => {
	assert.equal(legendaryReason([{ name: "Tail" }], []), "Legendary Actions");
	assert.equal(legendaryReason([], [{ name: "Legendary Resistance (3/Day)" }]), "Legendary Resistance (3/Day)");
	assert.equal(legendaryReason([], [{ name: "Pack Tactics" }]), null);
});

test("dice inside parentheses with words: no partial average", () => {
	const check = checkAverages("Hit: (plus 2d8 + 4) fire");
	assert.equal(check.text, "Hit: (plus 2d8 + 4) fire");
	assert.deepEqual(check.added, []);
	// A complete bare expression still gets one.
	assert.equal(checkAverages("takes 2d8 + 4 fire").text, "takes 13 (2d8 + 4) fire");
});

test("numbers after DC, level or recharge aren't averages; Fix only fixes its own entry", () => {
	const check = checkAverages("DC 15 (1d6) or 6 (d10) and 9 (2d6)");
	assert.deepEqual(check.wrong.map((w) => w.found), ["6 (d10)", "9 (2d6)"]);
	assert.equal(check.wrong[0].fixed, "DC 15 (1d6) or 5 (d10) and 9 (2d6)");
	assert.equal(check.wrong[1].fixed, "DC 15 (1d6) or 6 (d10) and 7 (2d6)");
	assert.equal(checkAverages("a level 5 (1d4) spell").text, "a level 5 (1d4) spell");
});

test("skills and saves written as links", () => {
	assert.equal(skillName("[Perception](5-Compendium/Systems/DND-CLI/skills.md#Perception)"), "Perception");
	assert.equal(skillName("[[skills#Stealth|Stealth]]"), "Stealth");
	assert.equal(abilityKey("[Dex](rules.md#dex)"), "dex");
});

test("text saves/skills keep notes and parts without a bonus", () => {
	const text = "Perception +5 (+10 with smell, sight), Stealth +4, plus one of choice";
	const entries = readBonuses(text);
	assert.deepEqual(entries, [
		{ key: "Perception", value: "+5 (+10 with smell, sight)" },
		{ key: "Stealth", value: 4 },
		{ key: "plus one of choice", value: null }
	]);
	assert.equal(writeBonuses(entries, "text"), text);
	entries[1].value = 6;
	assert.equal(writeBonuses(entries, "text"), "Perception +5 (+10 with smell, sight), Stealth +6, plus one of choice");
});

test("new skills follow the note's link format", () => {
	const example = "[Perception](5-Compendium/Systems/DND-CLI/skills.md#Perception)";
	assert.equal(skillLike("Sleight of Hand", example), "[Sleight of Hand](5-Compendium/Systems/DND-CLI/skills.md#Sleight%20of%20Hand)");
	assert.equal(skillLike("Stealth", "perception"), "stealth");
});
