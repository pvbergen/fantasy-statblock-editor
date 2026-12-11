/** Saving throws and skills with values calculated from abilities and CR. */
import {
	ABILITY_KEYS,
	ALIGNMENTS,
	CREATURE_TYPES,
	SIZES,
	SKILLS,
	abilityKey,
	closestSkill,
	detectFormat,
	matchCase,
	parseBonus,
	readBonuses,
	signed,
	skillLike,
	skillName,
	writeBonuses,
	type Ability,
	type BonusEntry,
	type BonusFormat
} from "./dnd5e";
import { FieldBase, renderHints, type EditorHost, type Hint } from "./field-editors";
import { setIcon } from "obsidian";

/** One entry of a saves/skills list as edited. */
interface Row {
	key: string;
	/** Value as stored, kept if the input still shows it (e.g. "+13"). */
	raw: unknown;
	input: HTMLInputElement;
	active: () => boolean;
	/** Position in the note's list; new entries go last. */
	order: number;
	/** The row's element, for reordering. */
	el?: HTMLElement;
}

const rawText = (value: unknown) => (value == null ? "" : String(value));

/** Value to write: the stored one if unchanged, else a number if possible. */
function rowValue(row: Row): unknown {
	const text = row.input.value.trim();
	if (text == rawText(row.raw).trim()) return row.raw;
	return parseBonus(text) ?? text;
}

abstract class BonusListEditor extends FieldBase {
	protected readonly format: BonusFormat;
	protected readonly entries: BonusEntry[];
	protected rows: Row[] = [];

	constructor(parent: HTMLElement, host: EditorHost, field: string) {
		super(parent, host, field);
		this.format = detectFormat(this.initial) ?? "keyed";
		this.entries = readBonuses(this.initial);
	}

	protected read(): unknown {
		const entries = this.rows
			.filter((row) => row.active())
			.sort((a, b) => a.order - b.order)
			.map((row) => ({ key: row.key, value: rowValue(row) }));
		return writeBonuses(entries, this.format);
	}

	/** Calculated value button: shows "calc +7" and sets it on click. */
	protected calcButton(parent: HTMLElement, input: HTMLInputElement, value: () => number | null) {
		const el = parent.createEl("a", { cls: "sbe-calc" });
		const update = () => {
			const calc = value();
			const current = parseBonus(input.value);
			// Hidden but keeping its space, so rows stay aligned.
			el.style.visibility = calc != null && current != calc ? "" : "hidden";
			el.setText(calc != null ? `calc ${signed(calc)}` : "");
			el.setAttr("aria-label", "Use the calculated value");
		};
		el.addEventListener("click", (evt) => {
			evt.preventDefault();
			const calc = value();
			if (calc == null) return;
			input.value = String(calc);
			input.dispatchEvent(new Event("input", { bubbles: true }));
		});
		return update;
	}

	protected updates: (() => void)[] = [];

	refresh() {
		for (const update of this.updates) update();
		super.refresh();
	}

	hints(): Hint[] {
		const rules = this.host.rules();
		if (!rules) return [];
		if (rules.pb == null) return [{ text: "Set a challenge rating (cr) to calculate values." }];
		if (!Object.keys(rules.mods).length) return [{ text: "Set ability scores (stats) to calculate values." }];
		return [];
	}
}

/** Saving throws: a checkbox per ability, values = modifier + proficiency. */
export class SavesEditor extends BonusListEditor {
	constructor(parent: HTMLElement, host: EditorHost, field: string) {
		super(parent, host, field);
		const example = this.entries.find((e) => abilityKey(e.key))?.key;
		const grid = this.inputEl.createDiv("sbe-saves");
		const calc = (ability: Ability) => {
			const rules = this.host.rules();
			const mod = rules?.mods[ability];
			return mod == null || rules?.pb == null ? null : mod + rules.pb;
		};
		ABILITY_KEYS.forEach((ability, i) => {
			const index = this.entries.findIndex((e) => abilityKey(e.key) == ability);
			const entry = index >= 0 ? this.entries[index] : null;
			const rowEl = grid.createDiv("sbe-save");
			const label = rowEl.createEl("label");
			const box = label.createEl("input", { type: "checkbox" });
			box.checked = entry != null;
			label.appendText(` ${ability.toUpperCase()}`);
			const input = rowEl.createEl("input", { type: "text", cls: "sbe-bonus" });
			input.value = rawText(entry?.value);
			input.placeholder = "—";
			const update = this.calcButton(rowEl, input, () => calc(ability));
			this.updates.push(update);
			box.addEventListener("change", () => {
				const value = calc(ability);
				if (box.checked && !input.value.trim() && value != null) input.value = String(value);
				if (!box.checked) input.value = "";
				input.dispatchEvent(new Event("input", { bubbles: true }));
			});
			input.addEventListener("input", () => {
				box.checked = input.value.trim().length > 0;
				update();
			});
			this.rows.push({
				key: entry?.key ?? matchCase(ability.charAt(0).toUpperCase() + ability.slice(1), example ?? "STR"),
				raw: entry?.value,
				input,
				active: () => box.checked && input.value.trim().length > 0,
				order: index >= 0 ? index : 1000 + i
			});
		});
		// Entries that aren't abilities stay as they are.
		this.entries.forEach((entry, index) => {
			if (abilityKey(entry.key)) return;
			const input = createEl("input");
			input.value = rawText(entry.value);
			this.rows.push({ key: entry.key, raw: entry.value, input, active: () => true, order: index });
		});
		this.finish();
	}
}

/** Skills: proficient or expertise, values = modifier + (2×) proficiency. */
export class SkillsEditor extends BonusListEditor {
	private listEl: HTMLElement;
	private addEl: HTMLSelectElement;
	private example: string | undefined;

	constructor(parent: HTMLElement, host: EditorHost, field: string) {
		super(parent, host, field);
		this.example = this.entries.find((e) => skillName(e.key))?.key;
		this.listEl = this.inputEl.createDiv("sbe-skills");
		this.entries.forEach((entry, index) => this.addRow(entry.key, entry.value, index, false));
		this.addEl = this.inputEl.createEl("select", { cls: "dropdown sbe-add-skill" });
		this.fillAddOptions();
		this.addEl.addEventListener("change", () => {
			const skill = this.addEl.value;
			if (!skill) return;
			this.addRow(skillLike(skill, this.example), null, 1000 + this.rows.length, true);
			this.sortRows();
			this.fillAddOptions();
			this.refresh();
		});
		this.finish();
	}

	/** Skills in alphabetical order, as in the books; applied when skills are added or renamed. */
	private sortRows() {
		const name = (row: Row) => (skillName(row.key) ?? row.key).toLowerCase();
		const sorted = [...this.rows].sort((a, b) => name(a).localeCompare(name(b)));
		sorted.forEach((row, i) => {
			row.order = i;
			if (row.el) this.listEl.appendChild(row.el);
		});
		this.rows = sorted;
		this.inputEl.dispatchEvent(new Event("input", { bubbles: true }));
	}

	private fillAddOptions() {
		const present = new Set(this.rows.filter((r) => r.active()).map((r) => skillName(r.key)));
		this.addEl.empty();
		this.addEl.createEl("option", { text: "Add skill…", value: "" });
		for (const [skill] of SKILLS) {
			if (!present.has(skill)) this.addEl.createEl("option", { text: skill, value: skill });
		}
	}

	private calc(skill: string | null, expertise: boolean): number | null {
		const rules = this.host.rules();
		const ability = SKILLS.find(([name]) => name == skill)?.[1];
		const mod = ability ? rules?.mods[ability] : undefined;
		if (mod == null || rules?.pb == null) return null;
		return mod + rules.pb * (expertise ? 2 : 1);
	}

	private addRow(key: string, value: unknown, order: number, isNew: boolean) {
		const rowEl = this.listEl.createDiv("sbe-skill");
		let removed = false;
		const row: Row = {
			key,
			raw: value,
			input: createEl("input", { type: "text", cls: "sbe-bonus" }),
			active: () => !removed,
			order,
			el: rowEl
		};
		const nameEl = rowEl.createDiv("sbe-skill-name");
		const level = rowEl.createEl("select", { cls: "dropdown" });
		level.createEl("option", { text: "Proficient", value: "1" });
		level.createEl("option", { text: "Expertise", value: "2" });
		rowEl.appendChild(row.input);
		row.input.value = rawText(value);
		const hintEl = rowEl.createDiv("sbe-hints sbe-skill-hint");

		const skill = () => skillName(row.key);
		const expertise = () => level.value == "2";
		const update = this.calcButton(rowEl, row.input, () => this.calc(skill(), expertise()));
		const remove = rowEl.createDiv("clickable-icon");
		setIcon(remove, "trash-2");
		remove.setAttr("aria-label", "Remove");
		remove.addEventListener("click", () => {
			removed = true;
			rowEl.remove();
			this.fillAddOptions();
			row.input.dispatchEvent(new Event("input", { bubbles: true }));
		});

		const renderName = () => {
			nameEl.empty();
			nameEl.setText(row.key);
			const known = skill() != null;
			level.toggle(known);
			const hints: Hint[] = [];
			if (!known) {
				const suggestion = closestSkill(row.key);
				hints.push({
					text: suggestion ? `Unknown skill. ${suggestion}?` : "Unknown skill",
					warn: true,
					action: suggestion
						? {
								label: "Rename",
								run: () => {
									row.key = skillLike(suggestion, this.example ?? row.key);
									renderName();
									update();
									this.sortRows();
									row.input.dispatchEvent(new Event("input", { bubbles: true }));
								}
							}
						: undefined
				});
			}
			renderHints(hintEl, hints);
		};
		renderName();

		// Expertise if the stored value matches modifier + 2× proficiency.
		const current = parseBonus(value);
		level.value = current != null && current == this.calc(skill(), true) ? "2" : "1";
		level.addEventListener("change", () => {
			const calc = this.calc(skill(), expertise());
			if (calc != null) row.input.value = String(calc);
			row.input.dispatchEvent(new Event("input", { bubbles: true }));
		});
		row.input.addEventListener("input", update);
		if (isNew) {
			const calc = this.calc(skill(), false);
			row.input.value = calc != null ? String(calc) : "";
			row.input.dispatchEvent(new Event("input", { bubbles: true }));
		}
		this.updates.push(update);
		this.rows.push(row);
	}
}

/** Writes a choice in the casing the vault uses (lowercase unless the note differs). */
function vaultCase(choice: string, example: unknown): string {
	return matchCase(choice, typeof example == "string" && example.trim() ? example : "x");
}

/** Size and alignment: one of the book's values; other values in the note stay selectable. */
export class ChoiceEditor extends FieldBase {
	private select: HTMLSelectElement;

	constructor(parent: HTMLElement, host: EditorHost, field: string) {
		super(parent, host, field);
		const choices = field == "size" ? SIZES : ALIGNMENTS;
		this.select = this.inputEl.createEl("select", { cls: "dropdown sbe-choice" });
		this.select.createEl("option", { text: "—", value: "" });
		const current = typeof this.initial == "string" ? this.initial.trim() : "";
		let found = false;
		for (const choice of choices) {
			const value = vaultCase(choice, current);
			const option = this.select.createEl("option", { text: choice, value });
			if (current && current.toLowerCase() == choice.toLowerCase()) {
				option.value = current;
				found = true;
			}
		}
		if (current && !found) this.select.createEl("option", { text: current, value: current });
		this.select.value = current;
		this.finish();
	}

	protected read(): unknown {
		// Nothing chosen: keep an empty value as it was ("" or null).
		return this.select.value || (this.initial == null || this.initial === "" ? this.initial : undefined);
	}
}

/** Creature type: several types, plus own ones (e.g. "elf"). */
export class TypeEditor extends FieldBase {
	private selected: string[];
	private chipsEl: HTMLElement;
	private asList: boolean;

	constructor(parent: HTMLElement, host: EditorHost, field: string) {
		super(parent, host, field);
		const initial = this.initial;
		// The vault writes types as a list; keep a text value as text.
		this.asList = Array.isArray(initial) || !hasText(initial);
		this.selected = (Array.isArray(initial) ? initial : String(initial ?? "").split(/\s*,\s*/))
			.map((t) => String(t ?? "").trim())
			.filter(Boolean);
		this.chipsEl = this.inputEl.createDiv("sbe-types");
		const other = this.inputEl.createEl("input", { type: "text", cls: "sbe-type-other" });
		other.placeholder = "Other type, Enter to add";
		other.setAttr("data-sbe-enter", "local");
		other.addEventListener("keydown", (evt) => {
			if (evt.key != "Enter") return;
			evt.preventDefault();
			const value = other.value.trim();
			if (value && !this.has(value)) this.selected.push(value);
			other.value = "";
			this.draw();
		});
		this.draw();
		this.finish();
	}

	private has(type: string) {
		return this.selected.some((t) => t.toLowerCase() == type.toLowerCase());
	}

	private draw() {
		const el = this.chipsEl;
		el.empty();
		const example = this.selected[0];
		const own = this.selected.filter((t) => !CREATURE_TYPES.some((c) => c.toLowerCase() == t.toLowerCase()));
		for (const type of [...CREATURE_TYPES, ...own]) {
			const on = this.has(type);
			const chip = el.createEl("button", { text: type, cls: "sbe-type" });
			chip.toggleClass("is-active", on);
			chip.setAttr("aria-pressed", String(on));
			chip.addEventListener("click", (evt) => {
				evt.preventDefault();
				if (this.has(type)) this.selected = this.selected.filter((t) => t.toLowerCase() != type.toLowerCase());
				else this.selected.push(vaultCase(type, example));
				this.draw();
			});
		}
		el.dispatchEvent(new Event("input", { bubbles: true }));
	}

	protected read(): unknown {
		if (!this.selected.length) {
			const empty = this.initial == null || this.initial === "" || (Array.isArray(this.initial) && !this.initial.length);
			return empty ? this.initial : undefined;
		}
		return this.asList ? [...this.selected] : this.selected.join(", ");
	}
}

function hasText(value: unknown) {
	return typeof value == "string" && value.trim() != "";
}
