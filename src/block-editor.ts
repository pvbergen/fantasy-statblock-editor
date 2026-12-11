/** The editor that opens next to a clicked block. */
import { Notice, parseYaml, setIcon, stringifyYaml } from "obsidian";
import { blockLabel, fieldLabel, hasValue, shownFields, type BlockFields } from "./fields";
import type { CreatureData, EditSession } from "./session";
import { applyTraitRows, canSwap, resolveTraits, rowsFor, type TraitRow } from "./traits";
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
	statsFrom,
	statsTo,
	type Entry
} from "./values";

/** Fields that hold longer text. */
const LONG_TEXT = /desc|description|notes|motives|additional|text|experience/i;

interface FieldEditor {
	/** Frontmatter changes this field makes; empty if unchanged. */
	changes(): Record<string, unknown>;
	/** Throws if the input can't be saved. */
	validate?(): void;
}

export class BlockEditor {
	readonly el: HTMLElement;
	private fieldEditors: FieldEditor[] = [];
	private readonly reposition = () => this.position();
	private readonly onKey = (evt: KeyboardEvent) => this.handleKey(evt);
	private readonly onEdit = () => this.schedulePreview();
	private closed = false;
	/** Live preview: changes are shown on the statblock before saving. */
	private previewTimer: number | null = null;
	private previewQueue: Promise<void> = Promise.resolve();
	private shownChanges = "{}";

	constructor(
		readonly session: EditSession,
		readonly block: LayoutBlock,
		readonly fields: BlockFields,
		readonly data: CreatureData,
		private anchorEl: HTMLElement,
		readonly traitIndex: number | null
	) {
		this.el = document.body.createDiv("sbe-popover");
		// Focusable, so Enter saves after clicking anywhere in the editor.
		this.el.tabIndex = -1;
		this.render();
		this.position();
		this.el.addEventListener("input", this.onEdit);
		// Buttons (add, delete, move, "use …'s") change values too.
		this.el.addEventListener("click", this.onEdit);
		window.addEventListener("scroll", this.reposition, true);
		window.addEventListener("resize", this.reposition);
		// Capture on window: Esc also works when the focus is elsewhere, and
		// Obsidian doesn't get the keys first.
		window.addEventListener("keydown", this.onKey, true);
		this.focusFirst();
	}

	private render() {
		const header = this.el.createDiv("sbe-popover-header");
		header.createDiv({ cls: "sbe-popover-title", text: blockLabel(this.block, this.session.layouts) });
		const close = header.createDiv("sbe-popover-close clickable-icon");
		setIcon(close, "x");
		close.setAttr("aria-label", "Cancel");
		close.addEventListener("click", () => this.close());

		const body = this.el.createDiv("sbe-popover-body");
		const traitField = this.block.type == "traits" ? this.block.properties?.[0] : undefined;
		const add = (parent: HTMLElement, field: string) =>
			this.fieldEditors.push(
				field == traitField ? new TraitListEditor(parent, this, field) : new ValueEditor(parent, this, field)
			);
		const { data } = this;
		const shown = shownFields(
			this.fields,
			(f) => f in data.own || hasValue(data.inherited[f]) || f in data.params
		);
		for (const field of shown) add(body, field);

		const footer = this.el.createDiv("sbe-popover-footer");
		footer.createSpan({ cls: "sbe-popover-keys", text: "Enter saves (Ctrl+Enter in multi-line fields) · Esc cancels" });
		const cancel = footer.createEl("button", { text: "Cancel" });
		cancel.addEventListener("click", () => this.close());
		const save = footer.createEl("button", { text: "Save", cls: "mod-cta" });
		save.addEventListener("click", () => this.save());
	}

	private focusFirst() {
		const highlighted = this.el.querySelector<HTMLElement>(".sbe-trait.is-target textarea, .sbe-trait.is-target input");
		const first = highlighted ?? this.el.querySelector<HTMLElement>("input:not([disabled]), textarea:not([disabled])");
		(first ?? this.el).focus();
		this.el.querySelector(".sbe-trait.is-target")?.scrollIntoView({ block: "nearest" });
	}

	/**
	 * Beside the statblock if there's room (so the clicked line stays
	 * visible), else below the clicked line, else above it.
	 */
	/**
	 * The statblock re-renders on preview and save, replacing the clicked
	 * element: find the element of the same block (and trait) again.
	 */
	private currentAnchor(): HTMLElement {
		if (this.anchorEl.isConnected) return this.anchorEl;
		const container = this.session.context.containerEl;
		const id = CSS.escape(this.block.id);
		const block = `[data-statblock-block="${id}"]`;
		const found =
			(this.traitIndex != null
				? container.querySelector<HTMLElement>(
						`${block}[data-statblock-trait="${this.traitIndex}"], ${block} [data-statblock-trait="${this.traitIndex}"]`
					)
				: null) ?? container.querySelector<HTMLElement>(block);
		if (found) this.anchorEl = found;
		return this.anchorEl;
	}

	/** Called by the session after the statblock re-rendered. */
	rerendered() {
		if (!this.closed) this.position();
	}

	position() {
		if (!this.currentAnchor().isConnected) return;
		const margin = 8;
		const gap = 12;
		const rect = this.anchorEl.getBoundingClientRect();
		const statblock =
			this.anchorEl.closest(".obsidian-statblock-plugin")?.getBoundingClientRect() ??
			this.session.context.containerEl.getBoundingClientRect();
		const width = this.el.offsetWidth;
		const height = this.el.offsetHeight;
		const clampTop = (top: number) => Math.min(Math.max(margin, top), window.innerHeight - height - margin);
		let left: number;
		let top: number;
		if (statblock.right + gap + width <= window.innerWidth - margin) {
			left = statblock.right + gap;
			top = clampTop(rect.top);
		} else if (statblock.left - gap - width >= margin) {
			left = statblock.left - gap - width;
			top = clampTop(rect.top);
		} else {
			left = Math.min(Math.max(margin, rect.left), window.innerWidth - width - margin);
			const below = rect.bottom + gap;
			const above = rect.top - gap - height;
			top = below + height <= window.innerHeight - margin || above < margin ? below : above;
			top = Math.max(margin, top);
		}
		this.el.style.left = `${left}px`;
		this.el.style.top = `${top}px`;
	}

	/**
	 * Esc cancels. Enter adds a line break in multi-line fields and saves
	 * everywhere else in the editor (inputs, buttons, the editor itself);
	 * Ctrl/Cmd+Enter saves from multi-line fields too. Enter outside the
	 * editor (e.g. typing in the note) is left alone.
	 */
	private handleKey(evt: KeyboardEvent) {
		if (evt.isComposing) return;
		if (evt.key == "Escape") {
			evt.preventDefault();
			evt.stopPropagation();
			this.close();
			return;
		}
		if (evt.key != "Enter" || evt.altKey || evt.shiftKey) return;
		const target = evt.target as HTMLElement;
		if (!this.el.contains(target)) return;
		if (target instanceof HTMLTextAreaElement && !(evt.ctrlKey || evt.metaKey)) return;
		evt.preventDefault();
		evt.stopPropagation();
		this.save();
	}

	collectChanges(): Record<string, unknown> {
		const changes: Record<string, unknown> = {};
		for (const editor of this.fieldEditors) {
			editor.validate?.();
			Object.assign(changes, editor.changes());
		}
		return changes;
	}

	private schedulePreview() {
		if (!this.session.context.preview) return;
		if (this.previewTimer != null) window.clearTimeout(this.previewTimer);
		this.previewTimer = window.setTimeout(() => {
			this.previewTimer = null;
			this.preview();
		}, 200);
	}

	/** Shows the current input on the statblock (skips invalid input, e.g. YAML). */
	private preview() {
		if (this.closed) return;
		let changes: Record<string, unknown>;
		try {
			changes = this.collectChanges();
		} catch {
			return;
		}
		this.showChanges(changes);
	}

	private showChanges(changes: Record<string, unknown> | null) {
		const key = JSON.stringify(changes ?? {}, (_, v) => (v === undefined ? "__deleted__" : v));
		if (key == this.shownChanges) return;
		this.shownChanges = key;
		const preview = this.session.context.preview;
		if (!preview) return;
		const empty = !changes || !Object.keys(changes).length;
		this.previewQueue = this.previewQueue
			.then(() => preview(empty ? null : changes))
			.catch((e) => console.error("Fantasy Statblock Editor: preview failed", e));
	}

	async save() {
		if (this.previewTimer != null) window.clearTimeout(this.previewTimer);
		let changes: Record<string, unknown>;
		try {
			changes = this.collectChanges();
		} catch (e) {
			new Notice((e as Error).message);
			return;
		}
		if (!Object.keys(changes).length) {
			this.close();
			return;
		}
		try {
			// Show the saved values right away; the statblock re-renders from
			// the note once Fantasy Statblocks has read it.
			this.showChanges(changes);
			await this.session.write(changes);
			this.close(true);
		} catch (e) {
			console.error("Fantasy Statblock Editor: saving failed", e);
			new Notice(`Couldn't save: ${(e as Error).message}`);
		}
	}

	/** @param saved Keep the shown changes; otherwise the statblock is reset. */
	close(saved = false) {
		if (this.closed) return;
		this.closed = true;
		if (this.previewTimer != null) window.clearTimeout(this.previewTimer);
		if (!saved) this.showChanges(null);
		window.removeEventListener("scroll", this.reposition, true);
		window.removeEventListener("resize", this.reposition);
		window.removeEventListener("keydown", this.onKey, true);
		this.el.remove();
		this.session.editorClosed(this);
	}
}

/** Name of the nearest ancestor that defines a field. */
function inheritedFrom(data: CreatureData, field: string): string | null {
	const ancestor = data.ancestors.find((a) => hasValue(a[field]));
	return ancestor ? String(ancestor.name ?? "parent") : null;
}

/** A single field: text, list of lines, ability scores, entries or YAML. */
class ValueEditor implements FieldEditor {
	private initial: unknown;
	private readonly own: unknown;
	private readonly inherited: unknown;
	private reset = false;
	private read: () => unknown = () => this.initial;
	private readonly readonly: string | null;
	private inputEl!: HTMLElement;

	constructor(
		parent: HTMLElement,
		readonly editor: BlockEditor,
		readonly field: string
	) {
		const { data } = editor;
		this.own = data.own[field];
		this.inherited = data.inherited[field];
		this.initial = hasValue(this.own) || this.own === "" ? this.own : this.inherited;
		this.readonly =
			field in data.params
				? "Set in the code block; change it there."
				: field == "name"
					? "Code blocks refer to the creature by its name; rename it in the frontmatter."
					: null;

		const el = parent.createDiv("sbe-field");
		const label = el.createDiv("sbe-field-label");
		label.createSpan({ text: fieldLabel(field) });
		label.createEl("code", { text: field });
		this.renderOrigin(label.createDiv("sbe-field-origin"));

		const kind = fieldKind(field, editor.block, this.initial);
		const input = el.createDiv("sbe-field-input");
		switch (kind) {
			case "stats":
				this.renderStats(input);
				break;
			case "entries":
				this.renderEntries(input);
				break;
			case "lines":
				this.renderLines(input);
				break;
			case "yaml":
				this.renderYaml(input);
				break;
			default:
				this.renderText(input);
		}
		if (this.readonly) {
			el.addClass("is-readonly");
			el.createDiv({ cls: "sbe-field-note", text: this.readonly });
			input.querySelectorAll("input, textarea, button").forEach((i) => i.setAttr("disabled", "true"));
		}
	}

	private renderOrigin(el: HTMLElement) {
		const { data } = this.editor;
		const from = inheritedFrom(data, this.field);
		if (this.field in data.params) {
			el.setText("code block");
		} else if (hasValue(this.own) || this.own === "") {
			el.setText("this note");
			if (from) {
				const reset = el.createEl("a", { text: `use ${from}'s`, cls: "sbe-reset" });
				reset.addEventListener("click", () => {
					this.reset = !this.reset;
					reset.setText(this.reset ? "undo" : `use ${from}'s`);
					this.inputEl.toggleClass("is-reset", this.reset);
				});
			}
		} else if (from) {
			el.setText(`from ${from}`);
			el.addClass("is-inherited");
		} else {
			el.setText("empty");
			el.addClass("is-empty");
		}
	}

	private renderText(parent: HTMLElement) {
		const value = formatScalar(this.initial);
		const long = LONG_TEXT.test(this.field) || value.length > 60 || value.includes("\n");
		const input = long ? parent.createEl("textarea", { cls: "sbe-autosize" }) : parent.createEl("input", { type: "text" });
		input.value = value;
		if (long) autosize(input as HTMLTextAreaElement);
		this.inputEl = input;
		this.read = () => parseScalar(input.value, this.initial);
	}

	private renderLines(parent: HTMLElement) {
		const input = parent.createEl("textarea", { cls: "sbe-autosize" });
		input.value = linesFrom(this.initial);
		input.placeholder = "One per line";
		autosize(input);
		this.inputEl = input;
		this.read = () => linesTo(input.value);
	}

	private renderStats(parent: HTMLElement) {
		const grid = parent.createDiv("sbe-stats");
		const headers =
			this.editor.block.headers?.length == 6 ? this.editor.block.headers : ABILITIES;
		const inputs = statsFrom(this.initial).map((value, i) => {
			const cell = grid.createDiv("sbe-stat");
			cell.createDiv({ cls: "sbe-stat-label", text: headers[i] });
			const input = cell.createEl("input", { type: "text" });
			input.inputMode = "numeric";
			input.value = value;
			return input;
		});
		this.inputEl = grid;
		this.read = () => statsTo(inputs.map((i) => i.value));
	}

	private renderEntries(parent: HTMLElement) {
		const rows: Entry[] = entriesFrom(this.initial);
		const list = parent.createDiv("sbe-entries");
		this.inputEl = list;
		const spells = this.field == "spells" || this.editor.block.type == "spells";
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
		this.read = () => entriesTo(rows, this.initial);
	}

	private renderYaml(parent: HTMLElement) {
		const input = parent.createEl("textarea", { cls: "sbe-yaml sbe-autosize" });
		input.value = this.initial == null ? "" : stringifyYaml(this.initial).trimEnd();
		autosize(input);
		this.inputEl = input;
		this.read = () => (input.value.trim() ? parseYaml(input.value) : undefined);
	}

	validate() {
		try {
			this.read();
		} catch (e) {
			throw new Error(`${fieldLabel(this.field)}: ${(e as Error).message}`);
		}
	}

	changes(): Record<string, unknown> {
		if (this.readonly) return {};
		if (this.reset) return { [this.field]: undefined };
		const value = this.read();
		if (sameValue(value, this.initial)) return {};
		if (value === undefined && hasValue(this.inherited)) {
			// Clearing an inherited value: override it with an empty one.
			return { [this.field]: Array.isArray(this.inherited) ? [] : "" };
		}
		return { [this.field]: value };
	}
}

/** Trait lists (traits, actions, dh_features …) including inherited traits. */
class TraitListEditor implements FieldEditor {
	private rows: TraitRow[];
	private listEl: HTMLElement;
	private readonly chain: Creature[];

	constructor(
		parent: HTMLElement,
		readonly editor: BlockEditor,
		readonly field: string
	) {
		const { data } = editor;
		this.chain = [data.own, ...data.ancestors];
		this.rows = rowsFor(resolveTraits(this.chain, field));
		const el = parent.createDiv("sbe-field sbe-traits");
		const label = el.createDiv("sbe-field-label");
		label.createSpan({ text: fieldLabel(field) });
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
		this.listEl = el.createDiv("sbe-trait-list");
		this.draw(editor.traitIndex);
	}

	private draw(target: number | null = null) {
		const list = this.listEl;
		list.empty();
		this.rows.forEach((row, i) => {
			const rowEl = list.createDiv("sbe-trait");
			rowEl.toggleClass("is-deleted", row.deleted);
			rowEl.toggleClass("is-target", i === target);
			const head = rowEl.createDiv("sbe-trait-head");
			const name = head.createEl("input", { type: "text", cls: "sbe-trait-name" });
			name.value = row.trait.name;
			name.placeholder = "Name";
			name.addEventListener("input", () => (row.trait.name = name.value));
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
			button("arrow-up", "Move up", () => this.swap(i - 1), canSwap(this.rows, i - 1));
			button("arrow-down", "Move down", () => this.swap(i), canSwap(this.rows, i));
			button(row.deleted ? "undo-2" : "trash-2", row.deleted ? "Keep" : "Delete", () => {
				row.deleted = !row.deleted;
				this.draw();
			});

			const desc = rowEl.createEl("textarea", { cls: "sbe-trait-desc sbe-autosize" });
			desc.value = String(row.trait.desc ?? "");
			desc.placeholder = "Description (Markdown)";
			autosize(desc);
			desc.addEventListener("input", () => (row.trait.desc = desc.value));
			if (row.deleted) {
				name.disabled = true;
				desc.disabled = true;
			}
		});
		const add = list.createEl("button", { text: "Add", cls: "sbe-add" });
		add.addEventListener("click", () => {
			this.rows.push({ origin: null, original: null, trait: { name: "", desc: "" }, deleted: false });
			this.draw(this.rows.length - 1);
			list.querySelector<HTMLInputElement>(".sbe-trait.is-target .sbe-trait-name")?.focus();
		});
	}

	private swap(i: number) {
		[this.rows[i], this.rows[i + 1]] = [this.rows[i + 1], this.rows[i]];
		this.draw();
	}

	validate() {
		const unnamed = this.rows.find((r) => !r.deleted && r.origin && !r.trait.name.trim());
		if (unnamed) throw new Error(`${fieldLabel(this.field)}: every entry needs a name.`);
	}

	changes(): Record<string, unknown> {
		if (this.field in this.editor.data.params) return {};
		const { own } = this.editor.data;
		return applyTraitRows(own, this.field, this.rows, this.editor.data.ancestors.length > 0);
	}
}

/** Grows a textarea with its content. */
function autosize(textarea: HTMLTextAreaElement) {
	const resize = () => {
		textarea.style.height = "auto";
		textarea.style.height = `${textarea.scrollHeight + 2}px`;
	};
	textarea.addEventListener("input", resize);
	requestAnimationFrame(resize);
}
