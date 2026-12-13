/**
 * Game systems: calculations the layout JSON can refer to by name
 * (`"helper": "dnd5e.hitDice"`, `"input": "dnd5e.saves"`). Which fields use
 * them is set in the layout (see config.ts), not here.
 *
 * To add a system (e.g. Daggerheart calculations): register it in SYSTEMS,
 * its helpers in HELPERS and its inputs in INPUTS, all prefixed with its id.
 */
import { SavesEditor, SkillsEditor } from "./dnd-editors";
import { ExperiencesEditor } from "./dh-editors";
import { damageProblem, signedModifier, thresholdsProblem } from "./daggerheart";
import {
	hitDiceCount,
	hitDiceFor,
	hitPointsFrom,
	legendaryReason,
	modifiers,
	parseBonus,
	proficiencyBonus,
	readBonuses,
	signed,
	skillName
} from "./dnd5e";
import type { EditorHost, FieldEditor, Hint, Rules } from "./field-editors";
import { resolveTraits } from "./traits";

export interface GameSystem {
	id: string;
	label: string;
	/** Numbers for attack/DC references and calculated saves; null if unknown. */
	rules?(host: EditorHost): Rules | null;
	/** Check dice averages in texts (fields can turn it off with `"averages": false`). */
	averages: boolean;
}

export const SYSTEMS: Record<string, GameSystem> = {
	dnd5e: {
		id: "dnd5e",
		label: "D&D 5e",
		averages: true,
		rules: (host) => ({ mods: modifiers(host.valueOf("stats")), pb: proficiencyBonus(host.valueOf("cr")) })
	},
	// No calculations (stats stay the author's); checks of how values are written.
	daggerheart: { id: "daggerheart", label: "Daggerheart", averages: false }
};

/** Suggestions for a field: `text` is its current input, `apply` replaces it. */
export type Helper = (text: string, host: EditorHost, apply: (value: string) => void) => Hint[];

export type InputFactory = (parent: HTMLElement, host: EditorHost, field: string) => FieldEditor;

export const INPUTS: Record<string, InputFactory> = {
	"dnd5e.saves": (parent, host, field) => new SavesEditor(parent, host, field),
	"dnd5e.skills": (parent, host, field) => new SkillsEditor(parent, host, field),
	"daggerheart.experiences": (parent, host, field) => new ExperiencesEditor(parent, host, field)
};

const norm = (s: string) => s.replace(/\s+/g, "");

const problem = (text: string | null): Hint[] => (text ? [{ text, warn: true }] : []);

export const HELPERS: Record<string, Helper> = {
	/** Major/Severe thresholds written as "8/15" (or "None"). */
	"daggerheart.thresholds": (text) => problem(thresholdsProblem(text)),

	/** Damage with dice and type: "2d6+3 phy". */
	"daggerheart.damage": (text) => problem(damageProblem(text)),

	/** Attack modifiers with a sign: "+2". */
	"daggerheart.attackModifier": (text, _host, apply) => {
		const signed = signedModifier(text);
		return signed ? [{ text: `Written with a sign: ${signed}`, action: { label: "Use", run: () => apply(signed) } }] : [];
	},

	/** Average and range from the hit dice. */
	"dnd5e.hitPoints": (text, host, apply) => {
		const hp = hitPointsFrom(host.valueOf("hit_dice"));
		if (hp && norm(hp) != norm(text)) {
			return [{ text: `From hit dice: ${hp}`, action: { label: "Use", run: () => apply(hp) } }];
		}
		return [];
	},

	/** Hit dice for a number of dice, size and CON; using them also sets hit points. */
	"dnd5e.hitDice": (text, host, apply) => {
		const count = hitDiceCount(text) ?? (/^\s*\d+\s*$/.test(text) ? Number(text) : null);
		if (count == null) return [{ text: "Enter the number of hit dice (e.g. 18) to get them for size and CON." }];
		const stats = host.valueOf("stats");
		const size = host.valueOf("size");
		const dice = hitDiceFor(count, size, Array.isArray(stats) ? stats[2] : undefined);
		if (!dice || norm(dice) == norm(text)) return [];
		const con = host.rules()?.mods.con ?? 0;
		return [
			{
				text: `For ${String(size).toLowerCase()} size and CON ${signed(con)}: ${dice}`,
				action: {
					label: "Use",
					run: () => {
						apply(dice);
						const hp = hitPointsFrom(dice);
						if (hp && !host.setValue("hp", hp)) host.setValue("hit_points", hp);
					}
				}
			}
		];
	},

	/** Passive Perception from the Perception skill, else Wisdom. */
	"dnd5e.passivePerception": (text, host, apply) => {
		const perception = readBonuses(host.valueOf("skillsaves")).find((e) => skillName(e.key) == "Perception");
		const bonus = perception ? parseBonus(perception.value) : (host.rules()?.mods.wis ?? null);
		if (bonus == null) return [];
		const passive = `passive Perception ${10 + bonus}`;
		if (text.includes(passive)) return [];
		const updated = /passive Perception\s*\S+/i.test(text)
			? text.replace(/passive Perception\s*[^,;\s]+/i, passive)
			: text.trim()
				? `${text.trim()}, ${passive}`
				: passive;
		return [
			{
				text: `${passive} (${perception ? "Perception" : "Wisdom"} ${signed(bonus)})`,
				action: { label: "Use", run: () => apply(updated) }
			}
		];
	},

	/** Legendary is calculated from Legendary Actions or a Legendary Resistance trait. */
	"dnd5e.legendary": (_text, host) => {
		const chain = [host.data.own, ...host.data.ancestors];
		const names = (field: string) => resolveTraits(chain, field).map((t) => t.trait);
		const reason = legendaryReason(names("legendary_actions"), names("traits"));
		return [
			{
				text: reason
					? `Legendary (${reason}): marked next to the name, initiative uses twice the proficiency bonus.`
					: "Not legendary. Add Legendary Actions or a Legendary Resistance trait to make it legendary."
			}
		];
	}
};
