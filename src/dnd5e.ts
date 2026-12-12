/**
 * D&D 5e rules the editor uses to suggest values: modifiers, proficiency
 * bonus, saves, skills, hit points, dice averages and template leftovers.
 */

export const ABILITY_KEYS = ["str", "dex", "con", "int", "wis", "cha"] as const;
export type Ability = (typeof ABILITY_KEYS)[number];
export const ABILITY_NAMES: Record<Ability, string> = {
	str: "Strength",
	dex: "Dexterity",
	con: "Constitution",
	int: "Intelligence",
	wis: "Wisdom",
	cha: "Charisma"
};

export const SKILLS: [string, Ability][] = [
	["Acrobatics", "dex"],
	["Animal Handling", "wis"],
	["Arcana", "int"],
	["Athletics", "str"],
	["Deception", "cha"],
	["History", "int"],
	["Insight", "wis"],
	["Intimidation", "cha"],
	["Investigation", "int"],
	["Medicine", "wis"],
	["Nature", "int"],
	["Perception", "wis"],
	["Performance", "cha"],
	["Persuasion", "cha"],
	["Religion", "int"],
	["Sleight of Hand", "dex"],
	["Stealth", "dex"],
	["Survival", "wis"]
];

export function abilityMod(score: unknown): number | null {
	const n = typeof score == "number" ? score : parseInt(String(score ?? ""), 10);
	return isNaN(n) ? null : Math.floor((n - 10) / 2);
}

/** Ability scores from `stats` (Str, Dex, Con, Int, Wis, Cha). */
export function modifiers(stats: unknown): Partial<Record<Ability, number>> {
	const mods: Partial<Record<Ability, number>> = {};
	if (!Array.isArray(stats)) return mods;
	ABILITY_KEYS.forEach((key, i) => {
		const mod = abilityMod(stats[i]);
		if (mod != null) mods[key] = mod;
	});
	return mods;
}

/** CR as a number: 8, "8", "1/2", "0.25", "8 (3,900 XP)". */
export function parseCr(cr: unknown): number | null {
	if (typeof cr == "number") return cr;
	const text = String(cr ?? "").trim();
	const fraction = text.match(/^(\d+)\s*\/\s*(\d+)/);
	if (fraction) return Number(fraction[1]) / Number(fraction[2]);
	const n = parseFloat(text);
	return isNaN(n) ? null : n;
}

export function proficiencyBonus(cr: unknown): number | null {
	const value = parseCr(cr);
	if (value == null) return null;
	return Math.max(2, 2 + Math.floor((Math.max(value, 1) - 1) / 4));
}

export function signed(n: number): string {
	return n >= 0 ? `+${n}` : `${n}`;
}

/** Link text of "[Perception](…skills.md#Perception)" or "[[skills#Perception|Perception]]". */
export function linkText(name: string): string {
	const text = name.trim();
	const md = text.match(/^\[([^\]]+)\]\([^)]*\)$/);
	if (md) return md[1];
	const wiki = text.match(/^\[\[([^\]|]+?)(?:\|([^\]]+))?\]\]$/);
	if (wiki) return wiki[2] ?? wiki[1].split("#").pop()!;
	return text;
}

/** "STR", "str", "Strength" → "str". */
export function abilityKey(name: string): Ability | null {
	const key = linkText(name).slice(0, 3).toLowerCase();
	return (ABILITY_KEYS as readonly string[]).includes(key) ? (key as Ability) : null;
}

/** Canonical skill name, ignoring case and spacing. */
export function skillName(name: string): string | null {
	const norm = linkText(name).toLowerCase().replace(/\s+/g, " ").trim();
	return SKILLS.find(([skill]) => skill.toLowerCase() == norm)?.[0] ?? null;
}

/** "+13", "6", 6, "−2" → number. */
export function parseBonus(value: unknown): number | null {
	if (typeof value == "number") return value;
	const n = parseInt(String(value ?? "").replace(/−/g, "-").replace(/\s/g, ""), 10);
	return isNaN(n) ? null : n;
}

/**
 * Formats of saves/skills lists found in notes:
 * - `keyed`: `- CON: 7`
 * - `nameDesc`: `- name: CON` / `desc: 7`
 * - `map`: `CON: 7`
 * - `text`: `"Dex +4, Wis +3"`
 */
export type BonusFormat = "keyed" | "nameDesc" | "map" | "text";

export interface BonusEntry {
	key: string;
	value: unknown;
}

export function detectFormat(value: unknown): BonusFormat | null {
	if (typeof value == "string" && value.trim()) return "text";
	if (Array.isArray(value)) {
		const first = value.find((v) => v && typeof v == "object");
		if (first && "name" in first) return "nameDesc";
		if (first) return "keyed";
	} else if (value && typeof value == "object") {
		return "map";
	}
	return null;
}

export function readBonuses(value: unknown): BonusEntry[] {
	if (typeof value == "string") {
		// Nothing is dropped: "Perception +5 (+10 with smell)" keeps its note in
		// the value, parts without a bonus keep their text as the key.
		return splitOutside(value)
			.map((part) => part.trim())
			.filter(Boolean)
			.map((part) => {
				const plain = part.match(/^(.+?)\s*([+\-−]?\s*\d+)$/);
				if (plain) return { key: plain[1].trim(), value: parseBonus(plain[2]) };
				const noted = part.match(/^(.+?)\s+([+\-−]\s*\d+\b.*)$/s);
				if (noted) return { key: noted[1].trim(), value: noted[2].trim() };
				return { key: part, value: null };
			});
	}
	if (Array.isArray(value)) {
		return value
			.filter((v) => v && typeof v == "object")
			.map((v) =>
				"name" in v
					? { key: String(v.name), value: v.desc }
					: { key: Object.keys(v)[0] ?? "", value: Object.values(v)[0] }
			);
	}
	if (value && typeof value == "object") {
		return Object.entries(value).map(([key, v]) => ({ key, value: v }));
	}
	return [];
}

/** Writes entries in a note's format; numbers stay numbers. */
export function writeBonuses(entries: BonusEntry[], format: BonusFormat): unknown {
	if (!entries.length) return undefined;
	switch (format) {
		case "nameDesc":
			return entries.map(({ key, value }) => ({ name: key, desc: value }));
		case "map":
			return Object.fromEntries(entries.map(({ key, value }) => [key, value]));
		case "text":
			return entries
				.map(({ key, value }) =>
					value == null || value === "" ? key : `${key} ${typeof value == "number" ? signed(value) : value}`
				)
				.join(", ");
		default:
			return entries.map(({ key, value }) => ({ [key]: value }));
	}
}

/* ------------------------------------------------------------------ dice */

const HIT_DIE: Record<string, number> = { tiny: 4, small: 6, medium: 8, large: 10, huge: 12, gargantuan: 20 };

export function hitDie(size: unknown): number | null {
	return HIT_DIE[String(size ?? "").trim().toLowerCase()] ?? null;
}

interface DiceTerm {
	sign: 1 | -1;
	count: number;
	/** 0 for a flat number. */
	sides: number;
}

/** "2d8 + 1d20 - 2" → terms; null if it isn't a dice expression. */
export function parseDice(expr: string): DiceTerm[] | null {
	const text = expr.replace(/−/g, "-").replace(/\s+/g, "");
	if (!/^[+-]?(\d*d\d+|\d+)([+-](\d*d\d+|\d+))*$/i.test(text) || !/d/i.test(text)) return null;
	const terms: DiceTerm[] = [];
	for (const m of text.matchAll(/([+-]?)(?:(\d*)d(\d+)|(\d+))/gi)) {
		const sign = m[1] == "-" ? -1 : 1;
		if (m[3]) terms.push({ sign, count: m[2] ? Number(m[2]) : 1, sides: Number(m[3]) });
		else terms.push({ sign, count: Number(m[4]), sides: 0 });
	}
	return terms;
}

const sum = (terms: DiceTerm[], die: (t: DiceTerm) => number) =>
	terms.reduce((total, t) => total + t.sign * (t.sides ? t.count * die(t) : t.count), 0);

/** Average, rounded down like the books: 2d8 + 4 → 13. */
export function diceAverage(expr: string): number | null {
	const terms = parseDice(expr);
	return terms ? Math.floor(sum(terms, (t) => (t.sides + 1) / 2)) : null;
}

export function diceRange(expr: string): [number, number] | null {
	const terms = parseDice(expr);
	if (!terms) return null;
	const lowest = sum(terms, (t) => (t.sign > 0 ? 1 : t.sides));
	const highest = sum(terms, (t) => (t.sign > 0 ? t.sides : 1));
	return [lowest, highest];
}

/** Hit dice for a number of dice, size and Constitution: 18, medium, 18 → "18d8 + 72". */
export function hitDiceFor(count: number, size: unknown, con: unknown): string | null {
	const die = hitDie(size);
	const mod = abilityMod(con);
	if (!die || mod == null || !(count > 0)) return null;
	const bonus = count * mod;
	return bonus ? `${count}d${die} ${bonus > 0 ? "+" : "-"} ${Math.abs(bonus)}` : `${count}d${die}`;
}

/** Number of dice in hit dice: "18d8 + 36" → 18. */
export function hitDiceCount(hitDice: unknown): number | null {
	const m = String(hitDice ?? "").match(/(\d+)\s*d\s*\d+/i);
	return m ? Number(m[1]) : null;
}

/** Hit points in the vault's format "average | lowest - highest": "117 | 54 - 180". */
export function hitPointsFrom(hitDice: unknown): string | null {
	const expr = String(hitDice ?? "").replace(/[()]/g, "").trim();
	const avg = diceAverage(expr);
	const range = diceRange(expr);
	const terms = parseDice(expr);
	if (avg == null || !range || !terms) return null;
	// At least 1 HP per die, e.g. with a negative CON: 4d4 - 8 → minimum 4.
	const dice = terms.reduce((n, t) => n + (t.sides && t.sign > 0 ? t.count : 0), 0);
	const min = Math.max(range[0], dice);
	const max = Math.max(range[1], min);
	return `${Math.max(avg, min)} | ${min} - ${max}`;
}

/** Dice expressions in text, e.g. "2d8 + 4" or "(1d10)", with what precedes them. */
// Bare dice must be complete: no shorter match inside "2d8 + 4)" (lookahead
// for a further term), and not inside parentheses with other words.
const DICE_IN_TEXT = /(?:(\b[A-Za-z]+\s+)?(\d+)\s*)?\((\s*\d*d\d+(?:\s*[+\-−]\s*(?:\d*d\d+|\d+))*\s*)\)|(?<![\w(])(\d+d\d+(?:\s*[+\-−]\s*(?:\d*d\d+|\d+))*)(?!\s*[+\-−]\s*\d)(?![\w)])/gi;

/** Words before a number that make it something else than an average: "DC 15 (1d6)". */
const NOT_AN_AVERAGE = /^(dc|ac|cr|level|lvl|recharge|range|page|p|tier|spell)\s+$/i;

export interface AverageCheck {
	/** Text with missing averages added. */
	text: string;
	/** Expressions that got an average, e.g. "11 (2d10)". */
	added: string[];
	/** Averages that don't match their dice, each with the text where only it is fixed. */
	wrong: { found: string; expected: string; fixed: string }[];
	/** Text with missing averages added and wrong ones corrected. */
	fixed: string;
}

/**
 * Adds averages to dice in the 5e style: "(2d10)" → "11 (2d10)",
 * "2d8 + 4" → "13 (2d8 + 4)". Dice in `inline code` (dice rollers) and
 * without a count ("d20") are left alone.
 */
export function checkAverages(text: string): AverageCheck {
	const added: string[] = [];
	const wrong: { found: string; expected: string; fixed: string }[] = [];
	/** fix: which wrong averages to correct (-1: none, Infinity: all, n: the n-th). */
	const replace = (fix: number) => {
		let wrongIndex = 0;
		return text.replace(/(`[^`]*`)|([^`]+)/g, (_, code, plain) => {
			if (code) return code;
			return (plain as string).replace(DICE_IN_TEXT, (match, word, before, inParens, bare) => {
				const expr = (inParens ?? bare).trim();
				const avg = diceAverage(expr);
				if (avg == null) return match;
				const collect = fix == -1;
				if (inParens != null) {
					// "DC 15 (1d6)": the number belongs to the word, not to the dice.
					if (word && NOT_AN_AVERAGE.test(word)) return match;
					const lead = word ?? "";
					if (before == null) {
						if (collect) added.push(`${avg} (${expr})`);
						return `${avg} (${inParens})`;
					}
					if (Number(before) != avg) {
						const index = wrongIndex++;
						if (collect) wrong.push({ found: `${before} (${expr})`, expected: `${avg} (${expr})`, fixed: "" });
						return fix == Infinity || fix == index ? `${lead}${avg} (${inParens})` : match;
					}
					return match;
				}
				if (collect) added.push(`${avg} (${expr})`);
				return `${avg} (${bare})`;
			});
		});
	};
	const result = replace(-1);
	wrong.forEach((w, i) => (w.fixed = replace(i)));
	return { text: result, added, wrong, fixed: replace(Infinity) };
}

/* ---------------------------------------------------------- placeholders */

const PLACEHOLDER = /\bX{2,}\b|[+-]X\b|\bX to hit\b|\bY+ ft\b|\bZ{2,}\b|\bY+d[XYZ]\b|\b[XYZ]d[XYZ]\b|\bDC XX\b/g;
const PLACEHOLDER_NAMES = /^(name|desc|skill)(\s*\d+)?$/i;

/** Template leftovers in a text: "XX", "+X to hit", "YdZ", "ZZZ target". */
export function placeholdersIn(text: unknown): string[] {
	if (typeof text != "string") return [];
	if (PLACEHOLDER_NAMES.test(text.trim())) return [text.trim()];
	return [...new Set(text.match(PLACEHOLDER) ?? [])];
}

/** Closest skill name for a misspelled one ("Atletics" → "Athletics"). */
export function closestSkill(name: string): string | null {
	const target = name.toLowerCase().trim();
	let best: string | null = null;
	let bestDistance = 3;
	for (const [skill] of SKILLS) {
		const d = editDistance(target, skill.toLowerCase());
		if (d < bestDistance) {
			best = skill;
			bestDistance = d;
		}
	}
	return best;
}

function editDistance(a: string, b: string): number {
	const row = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		let prev = row[0];
		row[0] = i;
		for (let j = 1; j <= b.length; j++) {
			const tmp = row[j];
			row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] == b[j - 1] ? 0 : 1));
			prev = tmp;
		}
	}
	return row[b.length];
}

/**
 * A new skill written like the note's others: as a link if they are links
 * ("[Stealth](…/skills.md#Stealth)"), else in their casing.
 */
export function skillLike(skill: string, example: string | undefined): string {
	const link = example?.trim().match(/^\[[^\]]+\]\(([^)#]*)#[^)]*\)$/);
	if (link) return `[${skill}](${link[1]}#${skill.replace(/ /g, "%20")})`;
	return matchCase(skill, example == null ? undefined : linkText(example));
}

/** Writes a name in the casing of an example: "STR"/"Str"/"str", "Perception"/"perception". */
export function matchCase(name: string, example: string | undefined): string {
	if (!example) return name;
	if (example == example.toUpperCase()) return name.toUpperCase();
	if (example == example.toLowerCase()) return name.toLowerCase();
	return name;
}

export const SIZES = ["Tiny", "Small", "Medium", "Large", "Huge", "Gargantuan"];
export const ALIGNMENTS = [
	"Lawful Good",
	"Neutral Good",
	"Chaotic Good",
	"Lawful Neutral",
	"Neutral",
	"Chaotic Neutral",
	"Lawful Evil",
	"Neutral Evil",
	"Chaotic Evil",
	"Unaligned",
	"Any Alignment"
];
export const CREATURE_TYPES = [
	"Aberration",
	"Beast",
	"Celestial",
	"Construct",
	"Dragon",
	"Elemental",
	"Fey",
	"Fiend",
	"Giant",
	"Humanoid",
	"Monstrosity",
	"Ooze",
	"Plant",
	"Undead"
];

/**
 * Legendary creatures have Legendary Actions or a Legendary Resistance trait
 * (Monster Manual 2024). `actions` and `traits` are the resolved lists.
 */
export function legendaryReason(actions: { name: string }[], traits: { name: string }[]): string | null {
	if (actions.length) return "Legendary Actions";
	const resistance = traits.find((t) => /^legendary resistance/i.test(String(t.name ?? "").trim()));
	return resistance ? String(resistance.name) : null;
}

/** Splits at commas outside parentheses and brackets. */
function splitOutside(text: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (c == "(" || c == "[") depth++;
		else if ((c == ")" || c == "]") && depth > 0) depth--;
		else if (c == "," && depth == 0) {
			parts.push(text.slice(start, i));
			start = i + 1;
		}
	}
	parts.push(text.slice(start));
	return parts;
}
