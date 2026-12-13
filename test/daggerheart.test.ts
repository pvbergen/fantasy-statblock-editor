import { test } from "node:test";
import assert from "node:assert/strict";
import { damageProblem, parseExperiences, signedModifier, thresholdsProblem, writeExperiences } from "../src/daggerheart";
import { joinKind, splitKind } from "../src/traits";

test("thresholds", () => {
	assert.equal(thresholdsProblem("10/20"), null);
	assert.equal(thresholdsProblem("None"), null);
	assert.equal(thresholdsProblem(""), null);
	assert.match(thresholdsProblem("X/Y")!, /8\/15/);
	assert.match(thresholdsProblem("20/10")!, /lower/);
});

test("damage", () => {
	for (const ok of ["2d6+3 phy", "d8+3 phy", "d10 mag", "5 phy", "2d6 + 3 MAG", "d8 phy/mag", "d8+5 (Physical)", "2d6 Magic", "d6 (phy)", "d8 physical"]) {
		assert.equal(damageProblem(ok), null, ok);
	}
	assert.match(damageProblem("d8+5 (Fire)")!, /Write damage/);
	assert.match(damageProblem("2d6+3")!, /phy or mag/);
	assert.match(damageProblem("XdY+Z phy/mag")!, /Write damage/);
});

test("attack modifier sign", () => {
	assert.equal(signedModifier("2"), "+2");
	assert.equal(signedModifier("+2"), null);
	assert.equal(signedModifier("-1"), null);
});

test("experiences keep their format", () => {
	assert.deepEqual(parseExperiences("Swordplay +3, Etiquette +2"), [
		{ name: "Swordplay", bonus: "+3" },
		{ name: "Etiquette", bonus: "+2" }
	]);
	assert.deepEqual(parseExperiences("Observe +2, Deceive +2,"), [
		{ name: "Observe", bonus: "+2" },
		{ name: "Deceive", bonus: "+2" }
	]);
	assert.deepEqual(parseExperiences("Nature's Friend"), [{ name: "Nature's Friend", bonus: "" }]);
	assert.equal(writeExperiences([{ name: "Stealthy", bonus: "2" }, { name: "Speedy", bonus: "+2" }], false), "Stealthy +2, Speedy +2");
	assert.deepEqual(writeExperiences([{ name: "Stealthy", bonus: "+2" }], true), ["Stealthy +2"]);
	assert.equal(writeExperiences([{ name: " ", bonus: "+2" }], false), undefined);
});

test("feature kinds in names", () => {
	const kinds = ["Passive", "Action", "Reaction"];
	assert.deepEqual(splitKind("Parry - Reaction", kinds), { base: "Parry", kind: "Reaction" });
	assert.deepEqual(splitKind("Shoving Strike - passive", kinds), { base: "Shoving Strike", kind: "passive" });
	assert.deepEqual(splitKind("Momentum - Fear", kinds), { base: "Momentum", kind: "Fear" });
	assert.deepEqual(splitKind("Hit-and-Run", kinds), { base: "Hit-and-Run", kind: "" });
	assert.deepEqual(splitKind("Strike - Twice Over", kinds), { base: "Strike - Twice Over", kind: "" });
	assert.equal(joinKind("Parry", "Reaction"), "Parry - Reaction");
	assert.equal(joinKind("Parry", ""), "Parry");
});
