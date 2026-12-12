/** The editor that opens next to a clicked block. */
import { Notice, setIcon } from "obsidian";
import { MultiSelectEditor, SelectEditor } from "./choice-editors";
import type { FieldConfig, FieldSettings } from "./config";
import {
	CheckboxEditor,
	TraitListEditor,
	ValueEditor,
	type EditorHost,
	type FieldEditor,
	type Hint,
	type Rules
} from "./field-editors";
import { blockLabel, hasValue, shownFields, type BlockFields } from "./fields";
import type { CreatureData, EditSession } from "./session";
import type { SpellIndex } from "./spells";
import { HELPERS, INPUTS, SYSTEMS, type GameSystem } from "./systems";
import { traitCatalog, type Trait } from "./traits";
import type { LayoutBlock } from "./types";
import { ImagePicker, TraitPicker, imageFiles, imageUrl, spellIndex } from "./vault";

export class BlockEditor implements EditorHost {
	readonly el: HTMLElement;
	private fieldEditors: FieldEditor[] = [];

	get addAverages() {
		return this.session.plugin.settings.diceAverages;
	}

	get noun() {
		return this.session.kind.noun;
	}

	valueOf(field: string): unknown {
		const editor = this.fieldEditors.find((e) => e.field == field && e.current);
		return editor ? editor.current!() : this.data.resolved[field];
	}

	private fieldSettings?: FieldSettings;

	/** The layout's and this block's editor settings (see config.ts). */
	get settings(): FieldSettings {
		return (this.fieldSettings ??= this.session.fieldSettings(this.block));
	}

	config(field: string): FieldConfig {
		return this.settings.of(field);
	}

	label(field: string): string {
		return this.session.fieldLabel(field, this.block);
	}

	/** The layout's game system, if the editor knows it. */
	get system(): GameSystem | null {
		const id = this.settings.system;
		return id ? (SYSTEMS[id] ?? null) : null;
	}

	rules(): Rules | null {
		return this.system?.rules?.(this) ?? null;
	}

	averagesIn(field: string): boolean {
		return !!this.system?.averages && this.config(field).averages !== false;
	}

	helperHints(field: string, text: string, apply: (value: string) => void): Hint[] {
		const name = this.config(field).helper;
		const helper = name ? HELPERS[name] : undefined;
		if (name && !helper) return [{ text: `Unknown helper "${name}" in the layout.`, warn: true }];
		return helper ? helper(text, this, apply) : [];
	}

	setValue(field: string, value: string): boolean {
		const editor = this.fieldEditors.find((e) => e.field == field && e.setValue);
		return editor?.setValue!(value) ?? false;
	}

	private spellCache = new Map<string, SpellIndex | null>();

	spells(field: string): SpellIndex | null {
		const folder = this.config(field).folder ?? this.session.plugin.settings.spellFolder;
		if (!folder) return null;
		if (!this.spellCache.has(folder)) {
			const index = spellIndex(this.session.plugin.app, folder);
			this.spellCache.set(folder, index.size ? index : null);
		}
		return this.spellCache.get(folder)!;
	}

	chooseImage(field: string, onPick: (value: string) => void) {
		const { app, settings } = this.session.plugin;
		const folder = this.config(field).folder ?? settings.attachmentFolder;
		const files = imageFiles(app, folder);
		if (!files.length) {
			new Notice(`No images in "${folder || "the vault"}".`);
			return;
		}
		new ImagePicker(app, files, (file) => onPick(`/${file.path}`)).open();
	}

	imageUrl(value: string): string | null {
		return imageUrl(this.session.plugin.app, value, this.session.path);
	}

	chooseTrait(field: string, onPick: (trait: Trait) => void): boolean {
		const creatures = this.session.kind.all();
		// The list itself first, then the lists the layout relates to it.
		const lists = [field, ...(this.config(field).related ?? []).filter((f) => f != field)];
		const items = traitCatalog(creatures, lists, String(this.data.own.name ?? ""));
		if (!items.length) return false;
		const label = lists.map((f) => this.label(f).toLowerCase()).join(", ");
		new TraitPicker(this.session.plugin.app, items, label, this.noun, (item) => onPick(item.trait)).open();
		return true;
	}

	insertText(text: string) {
		const input = this.lastText;
		if (!input || !input.isConnected || input.disabled) {
			new Notice("Click into a text field first.");
			return;
		}
		const start = input.selectionStart ?? input.value.length;
		const end = input.selectionEnd ?? start;
		input.value = input.value.slice(0, start) + text + input.value.slice(end);
		input.selectionStart = input.selectionEnd = start + text.length;
		input.focus();
		input.dispatchEvent(new Event("input", { bubbles: true }));
	}
	private readonly reposition = () => this.position();
	private readonly onKey = (evt: KeyboardEvent) => this.handleKey(evt);
	private readonly onEdit = () => {
		this.schedulePreview();
		for (const editor of this.fieldEditors) editor.refresh?.();
	};
	/** Last focused text input, for inserting reference values. */
	private lastText: HTMLInputElement | HTMLTextAreaElement | null = null;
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
		try {
			this.render();
		} catch (e) {
			// Don't leave a half-built popover behind.
			this.el.remove();
			throw e;
		}
		this.position();
		this.el.addEventListener("input", this.onEdit);
		// Buttons (add, delete, move, "use …'s") change values too.
		this.el.addEventListener("click", this.onEdit);
		this.el.addEventListener("focusin", (evt) => {
			const target = evt.target;
			if (target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && target.type == "text")) {
				this.lastText = target;
			}
		});
		window.addEventListener("scroll", this.reposition, true);
		window.addEventListener("resize", this.reposition);
		// Capture on window: Esc also works when the focus is elsewhere, and
		// Obsidian doesn't get the keys first.
		window.addEventListener("keydown", this.onKey, true);
		this.focusFirst();
	}

	private render() {
		const header = this.el.createDiv("sbe-popover-header");
		header.createDiv({ cls: "sbe-popover-title", text: this.session.blockLabel(this.block) });
		const close = header.createDiv("sbe-popover-close clickable-icon");
		setIcon(close, "x");
		close.setAttr("aria-label", "Cancel");
		close.addEventListener("click", () => this.close());

		const body = this.el.createDiv("sbe-popover-body");
		const traitField = this.block.type == "traits" ? this.block.properties?.[0] : undefined;
		const add = (field: string) => {
			// The layout's input, else what the block type and value suggest.
			const input =
				this.config(field).input ??
				(field == traitField ? "traits" : typeof this.data.resolved[field] == "boolean" ? "checkbox" : null);
			const editor =
				input == "traits"
					? new TraitListEditor(body, this, field)
					: input == "select"
						? new SelectEditor(body, this, field)
						: input == "multiselect"
							? new MultiSelectEditor(body, this, field)
							: input == "checkbox"
								? new CheckboxEditor(body, this, field)
								: input && INPUTS[input]
									? INPUTS[input](body, this, field)
									: new ValueEditor(body, this, field);
			this.fieldEditors.push(editor);
		};
		const { data } = this;
		const isSet = (f: string) => f in data.own || hasValue(data.inherited[f]) || f in data.params;
		const found = shownFields(this.fields, isSet);
		for (const field of this.settings.arrange(found, isSet)) add(field);
		for (const editor of this.fieldEditors) editor.refresh?.();

		const footer = this.el.createDiv("sbe-popover-footer");
		footer.createSpan({ cls: "sbe-popover-keys", text: "Enter saves (Ctrl+Enter in multi-line fields) · Esc cancels" });
		const cancel = footer.createEl("button", { text: "Cancel" });
		cancel.addEventListener("click", () => this.close());
		const save = footer.createEl("button", { text: "Save", cls: "mod-cta" });
		save.addEventListener("click", () => this.save());
	}

	private focusFirst() {
		const highlighted = this.el.querySelector<HTMLElement>(".sbe-trait.is-target textarea, .sbe-trait.is-target input");
		// The first control in the editor, e.g. the size dropdown of the type line.
		const first =
			highlighted ??
			this.el.querySelector<HTMLElement>(
				"select:not([disabled]), input:not([disabled]):not([type=checkbox]), textarea:not([disabled])"
			);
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
		// Keys in a dialog opened from the editor (image or trait search) belong to it.
		if (document.querySelector(".modal-container")) return;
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
		// Inputs that use Enter themselves (e.g. adding a creature type).
		if (target.closest("[data-sbe-enter]") && !(evt.ctrlKey || evt.metaKey)) return;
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
		let split = { note: {} as Record<string, unknown>, block: {} as Record<string, unknown> };
		try {
			if (changes) split = this.session.split(changes, this.data);
		} catch {
			return;
		}
		const orNull = (c: Record<string, unknown>) => (Object.keys(c).length ? c : null);
		const [note, block] = [orNull(split.note), orNull(split.block)];
		this.previewQueue = this.previewQueue
			.then(() => (note || block ? preview(note, block) : preview(null, null)))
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
			await this.session.write(changes, this.data);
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

