/** Inputs for one field in the block editor: values and trait lists. */
import { Notice, parseYaml, setIcon, stringifyYaml } from "obsidian";
import type { FieldConfig } from "./config";
import { ABILITY_KEYS, ABILITY_NAMES, checkAverages, placeholdersIn, signed } from "./dnd5e";
import { hasValue } from "./fields";
import type { CreatureData } from "./session";
import {
	canSwap,
	isFixed,
	joinKind,
	planTraitRows,
	resolveTraits,
	rowsFor,
	splitKind,
	type Trait,
	type TraitRow
} from "./traits";
import { linkSpellEntries, type SpellIndex } from "./spells";
import type { Creature, LayoutBlock } from "./types";
import {
	ABILITIES,
	entriesFrom,
	entriesTo,
	fieldKind,
	formatScalar,
	linesFrom,
	linesTo,
	parseScalar,
	sameValue,
	scoresFrom,
	scoresTo,
	type Entry
} from "./values";

/** Fields that hold longer text, unless the layout sets an input. */
const LONG_TEXT = /desc|description|notes|additional|text/i;

/** Numbers of the creature being edited (with unsaved input), from the layout's system. */
export interface Rules {
	mods: Partial<Record<(typeof ABILITY_KEYS)[number], number>>;
	/** Proficiency bonus, from CR; null without CR. */
	pb: number | null;
}

/** What field editors need from the block editor. */
export interface EditorHost {
	readonly block: LayoutBlock;
	readonly data: CreatureData;
	readonly traitIndex: number | null;
	/** Current value of a field: unsaved input in this editor, else the creature's. */
	valueOf(field: string): unknown;
	/** The layout's settings for a field (see config.ts). */
	config(field: string): FieldConfig;
	/** Label of a field: from the layout, else from its name. */
	label(field: string): string;
	/** Ability modifiers and proficiency bonus, or null if the layout's system has none. */
	rules(): Rules | null;
	/** Check dice averages in this field's text? (System and field settings.) */
	averagesIn(field: string): boolean;
	/** Add missing dice averages when saving? (Plugin setting.) */
	readonly addAverages: boolean;
	/** Suggestions of the field's helper (`"helper"` in the layout). */
	helperHints(field: string, text: string, apply: (value: string) => void): Hint[];
	/** Inserts text at the cursor of the last focused text field. */
	insertText(text: string): void;
	/** Sets the input of another field shown in this editor; false if it isn't shown. */
	setValue(field: string, value: string): boolean;
	/** Notes of a field's spells to link to; null if linking is off. */
	spells(field: string): SpellIndex | null;
	/** Opens the image picker for a field; the value is written like the vault's notes ("/folder/file.png"). */
	chooseImage(field: string, onPick: (value: string) => void): void;
	/** Preview URL of an image value, or null. */
	imageUrl(value: string): string | null;
	/** "creature" or "item", in texts. */
	readonly noun: string;
	/** Opens a search over this list's entries in other creatures (items); false if there are none. */
	chooseTrait(field: string, onPick: (trait: Trait) => void): boolean;
}

export interface FieldEditor {
	readonly field: string;
	/** Frontmatter changes this field makes; empty if unchanged. */
	changes(): Record<string, unknown>;
	/** Throws if the input can't be saved. */
	validate?(): void;
	/** Current (unsaved) value, for helpers in other fields. */
	current?(): unknown;
	/** Replaces the input with a text value; false if not possible. */
	setValue?(value: string): boolean;
	/** Updates hints after any input in the editor. */
	refresh?(): void;
}

export interface Hint {
	text: string;
	warn?: boolean;
	action?: { label: string; run: () => void };
}

/** Is a value one of a field's template placeholders (`"placeholders"` in the layout)? */
export function isPlaceholder(value: unknown, config: FieldConfig): boolean {
	if (typeof value != "string" || !value.trim()) return false;
	const text = value.trim().toLowerCase();
	return (config.placeholders ?? []).some((p) => p.trim().toLowerCase() == text);
}

/** Hints about dice averages and template leftovers in a text. */
export function textHints(text: string, field: string, host: EditorHost, apply: (text: string) => void): Hint[] {
	const hints: Hint[] = [];
	if (host.averagesIn(field)) {
		const check = checkAverages(text);
		if (check.added.length && host.addAverages) {
			hints.push({ text: `Saving adds averages: ${check.added.join(", ")}` });
		} else if (check.added.length) {
			hints.push({
				text: `Dice without average: ${check.added.join(", ")}`,
				action: { label: "Add", run: () => apply(check.text) }
			});
		}
		for (const { found, expected, fixed } of check.wrong) {
			hints.push({
				text: `${found}: the average is ${expected}`,
				warn: true,
				action: { label: "Fix", run: () => apply(fixed) }
			});
		}
	}
	const leftovers = placeholdersIn(text);
	if (leftovers.length) hints.push({ text: `Template placeholder: ${leftovers.join(", ")}`, warn: true });
	return hints;
}

export function renderHints(el: HTMLElement, hints: Hint[]) {
	el.empty();
	el.toggle(hints.length > 0);
	for (const hint of hints) {
		const line = el.createDiv({ cls: "sbe-hint" });
		line.toggleClass("is-warning", !!hint.warn);
		line.createSpan({ text: hint.text });
		if (hint.action) {
			const action = hint.action;
			const button = line.createEl("a", { text: action.label, cls: "sbe-hint-action" });
			button.addEventListener("click", (evt) => {
				evt.preventDefault();
				action.run();
			});
		}
	}
}

/** Sets an input's value as if typed (updates preview and hints). */
export function setInput(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
	input.value = value;
	input.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Name of the nearest ancestor that defines a field. */
export function inheritedFrom(data: CreatureData, field: string): string | null {
	const ancestor = data.ancestors.find((a) => hasValue(a[field]));
	return ancestor ? String(ancestor.name ?? "parent") : null;
}

/**
 * Label row of a field: name, key and where the value comes from, with a
 * toggle to use the inherited value instead of this note's.
 */
export function fieldHeader(
	parent: HTMLElement,
	data: CreatureData,
	field: string,
	text: string,
	onReset: (reset: boolean) => void
): HTMLElement {
	const el = parent.createDiv("sbe-field");
	const label = el.createDiv("sbe-field-label");
	label.createSpan({ text });
	label.createEl("code", { text: field });
	const origin = label.createDiv("sbe-field-origin");
	const own = data.own[field];
	const from = inheritedFrom(data, field);
	if (field in data.params) {
		origin.setText("code block");
	} else if (hasValue(own) || own === "") {
		origin.setText(data.block && field in data.block ? "code block" : "this note");
		if (from) {
			let reset = false;
			const link = origin.createEl("a", { text: `use ${from}'s`, cls: "sbe-reset" });
			link.addEventListener("click", () => {
				reset = !reset;
				link.setText(reset ? "undo" : `use ${from}'s`);
				onReset(reset);
			});
		}
	} else if (from) {
		origin.setText(`from ${from}`);
		origin.addClass("is-inherited");
	} else {
		origin.setText("empty");
		origin.addClass("is-empty");
	}
	return el;
}

/**
 * Base for single-value fields: own vs inherited value, reset, read-only
 * cases, and the resulting frontmatter change.
 */
export abstract class FieldBase implements FieldEditor {
	protected readonly initial: unknown;
	protected readonly own: unknown;
	protected readonly inherited: unknown;
	protected reset = false;
	protected readonly readonly: string | null;
	protected readonly el: HTMLElement;
	protected readonly inputEl: HTMLElement;
	protected readonly hintsEl: HTMLElement;
	protected readonly config: FieldConfig;

	constructor(
		parent: HTMLElement,
		readonly host: EditorHost,
		readonly field: string
	) {
		const { data } = host;
		this.own = data.own[field];
		this.inherited = data.inherited[field];
		this.initial = hasValue(this.own) || this.own === "" ? this.own : this.inherited;
		this.readonly =
			field in data.params
				? "Set in the code block; change it there."
				: field == "name" && !(data.block && "name" in data.block)
					? `Code blocks refer to the ${host.noun} by its name; rename it in the frontmatter.`
					: null;
		this.config = host.config(field);
		this.el = fieldHeader(parent, data, field, host.label(field), (reset) => {
			this.reset = reset;
			this.inputEl.toggleClass("is-reset", reset);
		});
		this.inputEl = this.el.createDiv("sbe-field-input");
		this.hintsEl = this.el.createDiv("sbe-hints");
		this.hintsEl.hide();
	}

	/** Disables inputs of read-only fields; call after rendering them. */
	protected finish() {
		if (this.config.note) this.el.createDiv({ cls: "sbe-field-note", text: this.config.note });
		if (this.readonly) {
			this.el.addClass("is-readonly");
			this.el.createDiv({ cls: "sbe-field-note", text: this.readonly });
			this.inputEl.querySelectorAll("input, textarea, button, select").forEach((i) => i.setAttr("disabled", "true"));
		}
		this.refresh();
	}

	/** The value as entered; throws if it can't be read (e.g. invalid YAML). */
	protected abstract read(): unknown;

	current(): unknown {
		try {
			return this.reset ? this.inherited : this.read();
		} catch {
			return this.initial;
		}
	}

	hints(): Hint[] {
		return [];
	}

	/** Is the value one of the layout's template placeholders (`"placeholders"`)? */
	protected isPlaceholder(value: unknown): boolean {
		return isPlaceholder(value, this.config);
	}

	refresh() {
		const hints = this.hints();
		const text = this.text();
		if (this.isPlaceholder(text) && !hints.some((h) => h.text.startsWith("Template placeholder"))) {
			const self = this as FieldEditor;
			hints.unshift({
				text: `Template placeholder: ${text.trim()}`,
				warn: true,
				action: self.setValue ? { label: "Clear", run: () => self.setValue!("") } : undefined
			});
		}
		// Read-only fields keep the helper's notes, without actions.
		renderHints(this.hintsEl, this.readonly ? hints.filter((h) => !h.action) : hints);
	}

	/** The current input as text, for helpers. */
	protected text(): string {
		const value = this.current();
		return value == null ? "" : typeof value == "object" ? JSON.stringify(value) : String(value);
	}

	validate() {
		try {
			this.read();
		} catch (e) {
			throw new Error(`${this.host.label(this.field)}: ${(e as Error).message}`);
		}
	}

	/** Last changes to the value before saving (e.g. dice averages). */
	protected finalize(value: unknown): unknown {
		return value;
	}

	changes(): Record<string, unknown> {
		if (this.readonly) return {};
		if (this.reset) return { [this.field]: undefined };
		const entered = this.read();
		// Untouched values stay as they are (no averages added to them).
		if (sameValue(entered, this.initial)) return {};
		const value = this.finalize(entered);
		if (value === undefined && hasValue(this.inherited)) {
			// Clearing an inherited value: override it with an empty one.
			return { [this.field]: Array.isArray(this.inherited) ? [] : "" };
		}
		return { [this.field]: value };
	}
}

/** A single field: text, list of lines, scores, entries, spells, image or YAML. */
export class ValueEditor extends FieldBase {
	private reader: () => unknown = () => this.initial;
	private textInput: HTMLInputElement | HTMLTextAreaElement | null = null;

	constructor(parent: HTMLElement, host: EditorHost, field: string) {
		super(parent, host, field);
		switch (this.config.input ?? fieldKind(field, host.block, this.initial)) {
			case "image":
				this.renderImage();
				break;
			case "scores":
				this.renderScores();
				break;
			case "spells":
			case "entries":
				this.renderEntries();
				break;
			case "lines":
				this.renderLines();
				break;
			case "yaml":
				this.renderYaml();
				break;
			case "textarea":
				this.renderText(true);
				break;
			default:
				this.renderText(false);
		}
		this.finish();
	}

	protected read() {
		return this.reader();
	}

	private renderText(multiline: boolean) {
		const value = formatScalar(this.initial);
		const long =
			multiline ||
			(this.config.input != "text" && (LONG_TEXT.test(this.field) || value.length > 60 || value.includes("\n")));
		const input = long
			? this.inputEl.createEl("textarea", { cls: "sbe-autosize" })
			: this.inputEl.createEl("input", { type: "text" });
		input.value = value;
		if (input instanceof HTMLTextAreaElement) autosize(input);
		this.textInput = input;
		this.reader = () => parseScalar(input.value, this.initial);
	}

	/** Image path with a picker and a preview. */
	private renderImage() {
		const row = this.inputEl.createDiv("sbe-image");
		const input = row.createEl("input", { type: "text" });
		input.value = this.initial == null ? "" : String(this.initial);
		input.placeholder = "Path in the vault or URL";
		this.textInput = input;
		const choose = row.createEl("button", { text: "Choose…" });
		choose.addEventListener("click", (evt) => {
			evt.preventDefault();
			this.host.chooseImage(this.field, (value) => {
				setInput(input, value);
				input.focus();
			});
		});
		const preview = this.inputEl.createDiv("sbe-image-preview");
		const update = () => {
			preview.empty();
			const url = input.value.trim() ? this.host.imageUrl(input.value) : null;
			if (url) preview.createEl("img", { attr: { src: url } });
			else if (input.value.trim()) preview.createDiv({ cls: "sbe-hint is-warning", text: "Image not found in the vault." });
		};
		input.addEventListener("input", update);
		update();
		this.reader = () => (input.value.trim() ? input.value.trim() : this.initial === "" ? "" : undefined);
	}

	private renderLines() {
		const input = this.inputEl.createEl("textarea", { cls: "sbe-autosize" });
		input.value = linesFrom(this.initial);
		input.placeholder = "One per line";
		autosize(input);
		this.reader = () => linesTo(input.value);
	}

	/**
	 * A row of numbers labelled by the table block's headers; with
	 * `calculate`, the modifier like Fantasy Statblocks shows it (the
	 * block's `modifier` code, else (score − 10) / 2).
	 */
	private renderScores() {
		const block = this.host.block;
		const table = block.type == "table" ? block : null;
		const headers = table?.headers?.length ? table.headers : ABILITIES;
		const modifier = table && table.calculate === false ? null : scoreModifier(table?.modifier, this.host.data.resolved);
		const grid = this.inputEl.createDiv("sbe-stats");
		grid.style.setProperty("--sbe-columns", String(Math.min(headers.length, 6)));
		const inputs = scoresFrom(this.initial, headers.length).map((value, i) => {
			const cell = grid.createDiv("sbe-stat");
			cell.createDiv({ cls: "sbe-stat-label", text: headers[i] });
			const input = cell.createEl("input", { type: "text" });
			input.inputMode = "numeric";
			input.value = value;
			const mod = cell.createDiv("sbe-stat-mod");
			const update = () => {
				const n = parseInt(input.value, 10);
				mod.setText(isNaN(n) || !modifier ? "" : modifier(n));
			};
			input.addEventListener("input", update);
			update();
			return input;
		});
		this.reader = () => scoresTo(inputs.map((i) => i.value), modifier ? 10 : 0);
	}

	private renderEntries() {
		const rows: Entry[] = entriesFrom(this.initial);
		const list = this.inputEl.createDiv("sbe-entries");
		const spells = this.isSpells();
		const draw = () => {
			list.empty();
			rows.forEach((row, i) => {
				const rowEl = list.createDiv("sbe-entry");
				const key = rowEl.createEl("input", { type: "text", cls: "sbe-entry-key" });
				key.value = row.key;
				key.placeholder = spells ? "Level (optional)" : "Key";
				key.addEventListener("input", () => (row.key = key.value));
				const value = spells
					? rowEl.createEl("textarea", { cls: "sbe-entry-value sbe-autosize" })
					: rowEl.createEl("input", { type: "text", cls: "sbe-entry-value" });
				value.value = row.value;
				value.placeholder = spells ? "Spells, or intro text without level" : "Value";
				if (value instanceof HTMLTextAreaElement) autosize(value);
				value.addEventListener("input", () => (row.value = value.value));
				const remove = rowEl.createDiv("clickable-icon sbe-entry-remove");
				setIcon(remove, "trash-2");
				remove.setAttr("aria-label", "Remove");
				remove.addEventListener("click", () => {
					rows.splice(i, 1);
					draw();
				});
			});
			const add = list.createEl("button", { text: spells ? "Add spell line" : "Add entry", cls: "sbe-add" });
			add.addEventListener("click", () => {
				rows.push({ key: "", value: "" });
				draw();
				list.querySelectorAll<HTMLInputElement>(".sbe-entry-key").item(rows.length - 1)?.focus();
			});
		};
		draw();
		this.reader = () => entriesTo(rows, this.initial);
		if (spells) this.renderSpellcastingReference();
	}

	/** Save DC and attack bonus for the usual spellcasting abilities. */
	private renderSpellcastingReference() {
		const rules = this.host.rules();
		if (!rules || rules.pb == null) return;
		const ref = this.inputEl.createDiv("sbe-reference");
		ref.createSpan({ text: "Spellcasting: ", cls: "sbe-reference-label" });
		for (const key of ["int", "wis", "cha"] as const) {
			const mod = rules.mods[key];
			if (mod == null) continue;
			const item = ref.createSpan("sbe-reference-item");
			item.createSpan({ text: `${ABILITY_NAMES[key].slice(0, 3)} ` });
			chip(item, `DC ${8 + mod + rules.pb}`, (t) => this.host.insertText(t));
			item.appendText(" ");
			chip(item, `${signed(mod + rules.pb)} to hit`, (t) => this.host.insertText(t));
		}
	}

	private renderYaml() {
		const input = this.inputEl.createEl("textarea", { cls: "sbe-yaml sbe-autosize" });
		input.value = this.initial == null ? "" : stringifyYaml(this.initial).trimEnd();
		autosize(input);
		this.reader = () => (input.value.trim() ? parseYaml(input.value) : undefined);
	}

	setValue(value: string): boolean {
		if (!this.textInput || this.textInput.disabled) return false;
		setInput(this.textInput, value);
		return true;
	}

	private isSpells() {
		return this.config.input == "spells" || (this.config.input == null && this.host.block.type == "spells");
	}

	/** Spells in edited or new entries get links; untouched entries stay. */
	private linkSpells(value: unknown) {
		const index = this.isSpells() ? this.host.spells(this.field) : null;
		if (!index || !this.isSpells()) return null;
		const before = Array.isArray(this.initial) ? this.initial.map((e) => JSON.stringify(e)) : [];
		return linkSpellEntries(value, index, (i) => Array.isArray(value) && before.includes(JSON.stringify(value[i])));
	}

	hints(): Hint[] {
		if (this.isSpells()) {
			let value: unknown;
			try {
				value = this.read();
			} catch {
				return [];
			}
			const result = this.linkSpells(value);
			if (!result) return [];
			const hints: Hint[] = [];
			if (result.linked.length) hints.push({ text: `Linked on save: ${[...new Set(result.linked)].join(", ")}` });
			if (result.unknown.length) {
				hints.push({ text: `No spell note found: ${[...new Set(result.unknown)].join(", ")}`, warn: true });
			}
			return hints;
		}
		const input = this.textInput;
		const apply = (value: string) => {
			if (input) setInput(input, value);
		};
		const text = input ? input.value : this.text();
		const hints = this.host.helperHints(this.field, text, apply);
		if (input) hints.push(...textHints(text, this.field, this.host, apply));
		return hints;
	}

	/** Adds dice averages to texts of text blocks and spell links when saving. */
	protected finalize(value: unknown): unknown {
		const spells = this.linkSpells(value);
		if (spells) return spells.value;
		if (
			typeof value == "string" &&
			this.host.addAverages &&
			this.host.averagesIn(this.field) &&
			this.host.block.type == "text"
		) {
			return checkAverages(value).text;
		}
		return value;
	}
}

/** Clickable value that inserts itself at the cursor. */
export function chip(parent: HTMLElement, text: string, insert: (text: string) => void) {
	const el = parent.createEl("a", { text, cls: "sbe-chip" });
	el.setAttr("aria-label", "Insert at the cursor");
	el.addEventListener("mousedown", (evt) => evt.preventDefault()); // keep the cursor
	el.addEventListener("click", (evt) => {
		evt.preventDefault();
		insert(text);
	});
	return el;
}

/** Trait lists (traits, actions, dh_features …) including inherited traits. */
export class TraitListEditor implements FieldEditor {
	private rows: TraitRow[];
	private listEl: HTMLElement;
	private referenceEl: HTMLElement;
	private orderEl: HTMLElement;
	private rowHints: (() => void)[] = [];
	private readonly chain: Creature[];

	constructor(
		parent: HTMLElement,
		readonly host: EditorHost,
		readonly field: string
	) {
		const { data } = host;
		this.chain = [data.own, ...data.ancestors];
		this.rows = rowsFor(resolveTraits(this.chain, field));
		const el = parent.createDiv("sbe-field sbe-traits");
		const label = el.createDiv("sbe-field-label");
		label.createSpan({ text: host.label(field) });
		label.createEl("code", { text: field });
		if (data.ancestors.length) {
			label.createDiv({
				cls: "sbe-field-origin",
				text: `extends ${data.ancestors.map((a) => a.name).join(" → ")}`
			});
		}
		if (field in data.params) {
			el.createDiv({ cls: "sbe-field-note", text: "Set in the code block; change it there." });
		}
		this.referenceEl = el.createDiv("sbe-reference");
		this.orderEl = el.createDiv("sbe-hints");
		this.listEl = el.createDiv("sbe-trait-list");
		this.draw(host.traitIndex);
		this.renderReference();
	}

	/** Attack bonus and save DC per ability, to insert into descriptions. */
	private renderReference() {
		const el = this.referenceEl;
		el.empty();
		const rules = this.host.rules();
		if (!rules || rules.pb == null || !Object.keys(rules.mods).length) {
			el.hide();
			return;
		}
		el.show();
		el.createSpan({ text: `Proficiency ${signed(rules.pb)} · `, cls: "sbe-reference-label" });
		for (const key of ABILITY_KEYS) {
			const mod = rules.mods[key];
			if (mod == null) continue;
			const item = el.createSpan("sbe-reference-item");
			item.createSpan({ text: `${ABILITY_NAMES[key].slice(0, 3)} ` });
			chip(item, signed(mod + rules.pb), (t) => this.host.insertText(t));
			item.appendText(" ");
			chip(item, `DC ${8 + mod + rules.pb}`, (t) => this.host.insertText(t));
		}
	}

	private draw(target: number | null = null) {
		const list = this.listEl;
		list.empty();
		this.rowHints = [];
		this.rows.forEach((row, i) => {
			const rowEl = list.createDiv("sbe-trait");
			rowEl.toggleClass("is-deleted", row.deleted);
			rowEl.toggleClass("is-target", i === target);
			const head = rowEl.createDiv("sbe-trait-head");
			const name = head.createEl("input", { type: "text", cls: "sbe-trait-name" });
			name.placeholder = "Name";
			// With kinds (Daggerheart: Passive, Action, Reaction), the kind is a dropdown and part of the name.
			const { kinds, kindSeparator } = this.host.config(this.field);
			let kindSelect: HTMLSelectElement | null = null;
			if (kinds?.length) {
				const parts = splitKind(row.trait.name, kinds, kindSeparator);
				name.value = parts.base;
				kindSelect = head.createEl("select", { cls: "dropdown sbe-trait-kind" });
				kindSelect.createEl("option", { text: "—", value: "" });
				const options = kinds.some((k) => k.toLowerCase() == parts.kind.toLowerCase()) || !parts.kind ? kinds : [...kinds, parts.kind];
				for (const kind of options) kindSelect.createEl("option", { text: kind, value: kind });
				kindSelect.value = options.find((k) => k.toLowerCase() == parts.kind.toLowerCase()) ?? "";
				const select = kindSelect;
				const update = () => {
					const current = splitKind(row.trait.name, kinds, kindSeparator);
					// The note's spelling of an unchanged kind stays.
					const kind = current.kind.toLowerCase() == select.value.toLowerCase() ? current.kind : select.value;
					row.trait.name = joinKind(name.value, kind, kindSeparator);
				};
				name.addEventListener("input", update);
				select.addEventListener("change", () => {
					update();
					select.dispatchEvent(new Event("input", { bubbles: true }));
				});
			} else {
				name.value = row.trait.name;
				name.addEventListener("input", () => (row.trait.name = name.value));
			}
			const origin = head.createSpan("sbe-trait-origin");
			if (!row.origin) origin.setText("new");
			else if (!row.origin.own) {
				origin.setText(`from ${row.origin.creature}`);
				origin.addClass("is-inherited");
			} else if (row.origin.key == "~") origin.setText("changed here");

			const button = (icon: string, label: string, onClick: () => void, enabled = true) => {
				const b = head.createDiv("clickable-icon");
				setIcon(b, icon);
				b.setAttr("aria-label", label);
				if (!enabled) b.addClass("is-disabled");
				else b.addEventListener("click", onClick);
			};
			const fixed = isFixed(row);
			button("arrow-up", "Move up", () => this.swap(i - 1), !fixed && canSwap(this.rows, i - 1));
			button("arrow-down", "Move down", () => this.swap(i), !fixed && canSwap(this.rows, i));
			button(
				row.deleted ? "undo-2" : "trash-2",
				row.deleted ? "Keep" : "Delete",
				() => {
					row.deleted = !row.deleted;
					this.draw();
					this.renderOrder();
				},
				!fixed
			);

			const desc = rowEl.createEl("textarea", { cls: "sbe-trait-desc sbe-autosize" });
			desc.value = String(row.trait.desc ?? "");
			desc.placeholder = "Description (Markdown)";
			autosize(desc);
			desc.addEventListener("input", () => (row.trait.desc = desc.value));
			const hintsEl = rowEl.createDiv("sbe-hints");
			const update = () => {
				if (row.deleted) return renderHints(hintsEl, []);
				const hints = textHints(String(row.trait.desc ?? ""), this.field, this.host, (v) => setInput(desc, v));
				const leftovers = placeholdersIn(row.trait.name);
				if (leftovers.length) hints.push({ text: `Template placeholder: ${leftovers.join(", ")}`, warn: true });
				if (kindSelect && !kindSelect.value && row.trait.name.trim()) {
					hints.push({ text: `No kind (${kinds!.join(", ")})`, warn: true });
				}
				renderHints(hintsEl, hints);
			};
			this.rowHints.push(update);
			update();
			if (row.deleted || fixed) {
				name.disabled = true;
				desc.disabled = true;
				if (kindSelect) kindSelect.disabled = true;
			}
			if (fixed) {
				rowEl.addClass("is-fixed");
				rowEl.createDiv({
					cls: "sbe-field-note",
					text: `${row.origin!.creature} adds this with "${this.field}+", so it's always shown and can't be changed or removed here. Change it in ${row.origin!.creature}, or add your own version.`
				});
			}
		});
		const buttons = list.createDiv("sbe-add-buttons");
		const add = buttons.createEl("button", { text: "Add", cls: "sbe-add" });
		add.addEventListener("click", () => {
			this.rows.push({ origin: null, original: null, trait: { name: "", desc: "" }, deleted: false });
			this.draw(this.rows.length - 1);
			list.querySelector<HTMLInputElement>(".sbe-trait.is-target .sbe-trait-name")?.focus();
		});
		if (!(this.field in this.host.data.params)) {
			const copy = buttons.createEl("button", { text: `Add from another ${this.host.noun}…`, cls: "sbe-add" });
			copy.addEventListener("click", (evt) => {
				evt.preventDefault();
				const opened = this.host.chooseTrait(this.field, (trait) => {
					this.rows.push({ origin: null, original: null, trait: { ...trait }, deleted: false });
					this.draw(this.rows.length - 1);
					this.renderOrder();
					const target = list.querySelector<HTMLTextAreaElement>(".sbe-trait.is-target .sbe-trait-desc");
					target?.focus();
					target?.scrollIntoView({ block: "nearest" });
					this.listEl.dispatchEvent(new Event("input", { bubbles: true }));
				});
				if (!opened) new Notice(`No other ${this.host.noun}s with entries found.`);
			});
		}
	}

	refresh() {
		for (const update of this.rowHints) update();
		this.renderReference();
		this.renderOrder();
	}

	private swap(i: number) {
		[this.rows[i], this.rows[i + 1]] = [this.rows[i + 1], this.rows[i]];
		this.draw();
		this.renderOrder();
		// Live preview of the new order.
		this.listEl.dispatchEvent(new Event("input", { bubbles: true }));
	}

	private plan() {
		const { own, ancestors } = this.host.data;
		return planTraitRows(own, this.field, this.rows, ancestors.length > 0, ancestors);
	}

	/** Explains when an order needs the inherited entries copied. */
	private renderOrder() {
		if (this.field in this.host.data.params) return renderHints(this.orderEl, []);
		const plan = this.plan();
		const parent = this.host.data.ancestors[0]?.name ?? "the parent";
		const hints: Hint[] = [];
		if (plan.impossible) {
			hints.push({
				text: `This order can't be saved: entries ${parent} adds with "${this.field}+" always come first, and can't be removed.`,
				warn: true
			});
		} else if (plan.copied && this.host.data.ancestors.length) {
			hints.push({
				text: `For this order, the inherited entries are copied into this note and no longer follow changes in ${parent}.`
			});
		}
		renderHints(this.orderEl, hints);
	}

	validate() {
		const unnamed = this.rows.find((r) => !r.deleted && r.origin && !r.trait.name.trim());
		if (unnamed) throw new Error(`${this.host.label(this.field)}: every entry needs a name.`);
		if (!(this.field in this.host.data.params) && this.plan().impossible) {
			throw new Error(`${this.host.label(this.field)}: this order can't be saved.`);
		}
	}

	changes(): Record<string, unknown> {
		if (this.field in this.host.data.params) return {};
		const { own } = this.host.data;
		let rows = this.rows;
		if (this.host.addAverages && this.host.averagesIn(this.field)) {
			// Averages only for edited and new traits; untouched ones stay as they are.
			rows = rows.map((row) => {
				const edited = !row.original || JSON.stringify(row.original) != JSON.stringify(row.trait);
				if (!edited || typeof row.trait.desc != "string") return row;
				return { ...row, trait: { ...row.trait, desc: checkAverages(row.trait.desc).text } };
			});
		}
		const { ancestors } = this.host.data;
		return planTraitRows(own, this.field, rows, ancestors.length > 0, ancestors).changes;
	}
}

/** Grows a textarea with its content. */
export function autosize(textarea: HTMLTextAreaElement) {
	const resize = () => {
		textarea.style.height = "auto";
		textarea.style.height = `${textarea.scrollHeight + 2}px`;
	};
	textarea.addEventListener("input", resize);
	requestAnimationFrame(resize);
}

/** Yes/no fields. Unchecking removes the key, or sets false over an inherited true. */
export class CheckboxEditor extends FieldBase {
	private box: HTMLInputElement;

	constructor(parent: HTMLElement, host: EditorHost, field: string) {
		super(parent, host, field);
		const label = this.inputEl.createEl("label", { cls: "sbe-checkbox" });
		this.box = label.createEl("input", { type: "checkbox" });
		this.box.checked = isTrue(this.initial);
		label.appendText(" Yes");
		this.box.addEventListener("change", () => this.box.dispatchEvent(new Event("input", { bubbles: true })));
		this.finish();
	}

	protected read(): unknown {
		if (this.box.checked) return isTrue(this.initial) ? this.initial : true;
		if (!isTrue(this.initial)) return this.initial;
		return isTrue(this.inherited) ? false : undefined;
	}
}

/** Truthy like the layout code sees it ("false" and "no" count as false). */
export function isTrue(value: unknown): boolean {
	if (typeof value == "string") return !["", "false", "no", "0"].includes(value.trim().toLowerCase());
	return Boolean(value);
}

/** Modifier of a score as Fantasy Statblocks calculates it for a table block. */
export function scoreModifier(code: string | null | undefined, creature: Creature): ((score: number) => string) | null {
	let calc: (score: number) => number = (score) => Math.floor((score - 10) / 2);
	if (code && code.trim()) {
		try {
			const body = code.includes("return") ? code : `return ${code}`;
			// Layout code sees the entry as `monster` (and `item` in item layouts).
			const fn = new Function("stat", "monster", "item", body) as (stat: number, monster: Creature, item: Creature) => number;
			calc = (score) => fn(score, creature, creature);
		} catch {
			return null;
		}
	}
	return (score) => {
		try {
			const mod = Number(calc(score));
			return isNaN(mod) ? "" : signed(mod);
		} catch {
			return "";
		}
	};
}
