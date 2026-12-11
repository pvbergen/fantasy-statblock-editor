/** The editor that opens next to a clicked block. */
import { Notice, setIcon } from "obsidian";
import { ChoiceEditor, SavesEditor, SkillsEditor, TypeEditor } from "./dnd-editors";
import { legendaryReason, modifiers, proficiencyBonus } from "./dnd5e";
import { CheckboxEditor, TraitListEditor, ValueEditor, type EditorHost, type FieldEditor, type Rules } from "./field-editors";
import { blockLabel, fieldLabel, hasValue, shownFields, type BlockFields } from "./fields";
import type { CreatureData, EditSession } from "./session";
import type { SpellIndex } from "./spells";
import { relatedLists, resolveTraits, traitCatalog, type Trait } from "./traits";
import type { LayoutBlock } from "./types";
import { ImagePicker, TraitPicker, imageFiles, imageUrl, spellIndex } from "./vault";

export class BlockEditor implements EditorHost {
	readonly el: HTMLElement;
	private fieldEditors: FieldEditor[] = [];

	get addAverages() {
		return this.session.plugin.settings.diceAverages;
	}

	valueOf(field: string): unknown {
		const editor = this.fieldEditors.find((e) => e.field == field && e.current);
		return editor ? editor.current!() : this.data.resolved[field];
	}

	rules(): Rules | null {
		if (!this.session.plugin.settings.dnd5eHelpers) return null;
		return { mods: modifiers(this.valueOf("stats")), pb: proficiencyBonus(this.valueOf("cr")) };
	}

	setValue(field: string, value: string): boolean {
		const editor = this.fieldEditors.find((e) => e.field == field && e.setValue);
		return editor?.setValue!(value) ?? false;
	}

	private spellCache: SpellIndex | null | undefined;

	spells(): SpellIndex | null {
		if (this.spellCache === undefined) {
			const folder = this.session.plugin.settings.spellFolder;
			const index = folder ? spellIndex(this.session.plugin.app, folder) : null;
			this.spellCache = index?.size ? index : null;
		}
		return this.spellCache;
	}

	chooseImage(onPick: (value: string) => void) {
		const { app, settings } = this.session.plugin;
		const files = imageFiles(app, settings.attachmentFolder);
		if (!files.length) {
			new Notice(`No images in "${settings.attachmentFolder || "the vault"}".`);
			return;
		}
		new ImagePicker(app, files, (file) => onPick(`/${file.path}`)).open();
	}

	imageUrl(value: string): string | null {
		return imageUrl(this.session.plugin.app, value, this.session.file.path);
	}

	chooseTrait(field: string, onPick: (trait: Trait) => void): boolean {
		const creatures = this.session.plugin.api?.getBestiaryCreatures?.() ?? [];
		const items = traitCatalog(creatures, relatedLists(field), String(this.data.own.name ?? ""));
		if (!items.length) return false;
		const label = relatedLists(field).length > 1 ? "all kinds of actions" : fieldLabel(field).toLowerCase();
		new TraitPicker(this.session.plugin.app, items, label, (item) => onPick(item.trait)).open();
		return true;
	}

	/** Why the creature is legendary (calculated, not a field), or null. */
	private legendary(): string | null {
		const chain = [this.data.own, ...this.data.ancestors];
		const names = (field: string) => resolveTraits(chain, field).map((t) => t.trait);
		return legendaryReason(names("legendary_actions"), names("traits"));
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
		header.createDiv({ cls: "sbe-popover-title", text: blockLabel(this.block, this.session.layouts) });
		const close = header.createDiv("sbe-popover-close clickable-icon");
		setIcon(close, "x");
		close.setAttr("aria-label", "Cancel");
		close.addEventListener("click", () => this.close());

		const body = this.el.createDiv("sbe-popover-body");
		const traitField = this.block.type == "traits" ? this.block.properties?.[0] : undefined;
		const dnd = this.session.plugin.settings.dnd5eHelpers;
		const add = (field: string) => {
			const editor =
				field == traitField
					? new TraitListEditor(body, this, field)
					: dnd && field == "saves"
						? new SavesEditor(body, this, field)
						: dnd && field == "skillsaves"
							? new SkillsEditor(body, this, field)
							: dnd && (field == "size" || field == "alignment")
								? new ChoiceEditor(body, this, field)
								: dnd && field == "type"
									? new TypeEditor(body, this, field)
									: field == "legendary" || typeof this.data.resolved[field] == "boolean"
										? new CheckboxEditor(body, this, field)
										: new ValueEditor(body, this, field);
			this.fieldEditors.push(editor);
		};
		const { data } = this;
		const shown = shownFields(
			this.fields,
			(f) => f in data.own || hasValue(data.inherited[f]) || f in data.params
		);
		// Hit dice belong to hit points (average and range come from them).
		if (dnd && (shown.includes("hp") || shown.includes("hit_points")) && !shown.includes("hit_dice")) shown.push("hit_dice");
		if (dnd) {
			// Legendary is calculated (Legendary Actions or Resistance), not edited.
			const flag = shown.indexOf("legendary");
			if (flag >= 0 && !(this.data.own.legendary != null)) shown.splice(flag, 1);
			// The armor description belongs to AC.
			if (shown.includes("ac") && !shown.includes("ac_class")) shown.splice(shown.indexOf("ac") + 1, 0, "ac_class");
		}
		for (const field of shown) add(field);
		if (dnd && shown.includes("name")) {
			const reason = this.legendary();
			body.createDiv({
				cls: "sbe-field-note sbe-legendary-note",
				text: reason
					? `Legendary (${reason}): marked next to the name, initiative uses twice the proficiency bonus.`
					: "Not legendary. Add Legendary Actions or a Legendary Resistance trait to make it legendary."
			});
		}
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

