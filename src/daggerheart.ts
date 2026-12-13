/**
 * Daggerheart: checks of how values are written. No stats are suggested;
 * the numbers stay the author's.
 */

/** Problem with thresholds ("8/15", "None"); null if fine. */
export function thresholdsProblem(text: string): string | null {
	const value = text.trim();
	if (!value || /^none$/i.test(value)) return null;
	const match = value.match(/^(\d+)\s*\/\s*(\d+)$/);
	if (!match) return "Write the Major and Severe thresholds as 8/15 (or None).";
	if (Number(match[1]) >= Number(match[2])) return "The Major threshold should be lower than the Severe one.";
	return null;
}

const AMOUNT = "(?:\\d*d\\d+(?:\\s*[+-]\\s*\\d+)?|\\d+)";
const TYPE = "(?:phy|mag|physical|magic|magical)";
/** "2d6+3 phy", "d8+5 (Physical)", "d8 phy/mag". */
const DAMAGE = new RegExp(`^${AMOUNT}\\s+(?:${TYPE}(?:\\s*/\\s*${TYPE})?|\\(\\s*${TYPE}(?:\\s*/\\s*${TYPE})?\\s*\\))$`, "i");

/** Problem with damage ("2d6+3 phy", "d8+5 (Physical)", "5 phy"); null if fine. */
export function damageProblem(text: string): string | null {
	const value = text.trim();
	if (!value || DAMAGE.test(value)) return null;
	if (new RegExp(`^${AMOUNT}$`, "i").test(value)) return "Add the damage type: phy or mag.";
	return "Write damage as dice, bonus and type: 2d6+3 phy, d8 mag, 5 phy or d8+5 (Physical).";
}

/** "+2" for "2" (attack modifiers are written with a sign); null if fine. */
export function signedModifier(text: string): string | null {
	const value = text.trim();
	return /^\d+$/.test(value) ? `+${value}` : null;
}

export interface Experience {
	name: string;
	/** "+2" as written; "" if none. */
	bonus: string;
}

/** "Swordplay +3, Etiquette +2" (or a list of such) into entries. */
export function parseExperiences(value: unknown): Experience[] {
	const parts = Array.isArray(value)
		? value.map((v) => String(v ?? ""))
		: String(value ?? "").split(",");
	return parts
		.map((part) => part.trim())
		.filter(Boolean)
		.map((part) => {
			const match = part.match(/^(.*?)\s*([+-]\s*\d+)$/);
			return match ? { name: match[1].trim(), bonus: match[2].replace(/\s+/g, "") } : { name: part, bonus: "" };
		});
}

/** Entries back to the note's format: a comma-separated text, or a list if it was one. */
export function writeExperiences(entries: Experience[], asList: boolean): string | string[] | undefined {
	const texts = entries
		.filter((e) => e.name.trim())
		.map((e) => {
			const bonus = e.bonus.trim();
			const signed = /^\d+$/.test(bonus) ? `+${bonus}` : bonus;
			return signed ? `${e.name.trim()} ${signed}` : e.name.trim();
		});
	if (!texts.length) return undefined;
	return asList ? texts : texts.join(", ");
}
