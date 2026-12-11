/**
 * Edit mode of one rendered statblock: outlines blocks on hover, opens an
 * editor for the clicked block and writes changes to the creature's note.
 */
import { Menu, Notice, TFile, getFrontMatterInfo, parseYaml, setIcon } from "obsidian";
import type StatblockEditorPlugin from "./main";
import { blockConfig, FieldSettings, layoutConfig } from "./config";
import { blockLabel, editableFields, fieldLabel, findBlock, hasValue, hiddenBlocks } from "./fields";
import { BlockEditor } from "./block-editor";
import type { Creature, Layout, LayoutBlock, StatblockRenderContext } from "./types";
import { applyChanges } from "./values";

/** Code block parameters that select what is rendered, not data. */
const SELECTOR_PARAMS = new Set(["creature", "monster", "layout", "statblock", "note"]);

export interface CreatureData {
	/** The creature's own frontmatter, freshly read from its note. */
	own: Creature;
	/** Ancestors from `extends`, nearest first. */
	ancestors: Creature[];
	/** Merged ancestors (what the creature would inherit). */
	inherited: Creature;
	/** Own and inherited merged, plus code block parameters. */
	resolved: Creature;
	/** Fields set in the code block; these can't be edited here. */
	params: Record<string, unknown>;
}

export class EditSession {
	private toolbarEl: HTMLElement;
	private editor: BlockEditor | null = null;
	/** Counts editor openings; a loading one is dropped when a newer one or a close comes in. */
	private openCount = 0;
	private destroyed = false;
	private readonly onClick = (evt: MouseEvent) => this.handleClick(evt);
	/** Previews and saves re-render the statblock: restore selection and position. */
	private readonly observer = new MutationObserver(() => {
		if (this.rerenderFrame != null) return;
		this.rerenderFrame = requestAnimationFrame(() => {
			this.rerenderFrame = null;
			if (!this.editor) return;
			this.highlight(this.editor.block.id);
			this.editor.rerendered();
		});
	});
	private rerenderFrame: number | null = null;
	/** Keeps the note editor from moving the cursor into the code block. */
	private readonly onMouseDown = (evt: MouseEvent) => {
		const target = evt.target as HTMLElement;
		if (target.closest(".sbe-toolbar") || target.closest(".icons")) return;
		if (target.closest("[data-statblock-block]")) evt.stopPropagation();
	};

	constructor(
		readonly plugin: StatblockEditorPlugin,
		readonly context: StatblockRenderContext,
		readonly file: TFile
	) {
		const { containerEl } = context;
		containerEl.addClass("sbe-editing");
		this.toolbarEl = createDiv("sbe-toolbar");
		containerEl.prepend(this.toolbarEl);
		this.renderToolbar();
		// Empty parts of the layout appear as placeholders to click.
		context.setShowEmpty?.(true);
		containerEl.addEventListener("click", this.onClick, true);
		containerEl.addEventListener("mousedown", this.onMouseDown, true);
		this.observer.observe(containerEl, { childList: true, subtree: true });
	}

	get name() {
		return String(this.context.params.creature ?? this.context.params.monster ?? this.context.name);
	}

	get layouts(): Layout[] {
		return this.plugin.api?.getLayouts?.("monster") ?? [this.context.layout];
	}

	private renderToolbar() {
		const el = this.toolbarEl;
		el.empty();
		const title = el.createDiv("sbe-toolbar-title");
		setIcon(title.createSpan("sbe-toolbar-icon"), "pencil");
		title.createSpan({ text: `Editing ${this.name}` });
		title.createSpan({ cls: "sbe-toolbar-path", text: this.file.path });
		el.createDiv({ cls: "sbe-toolbar-hint", text: "Click a part of the statblock to edit it; dimmed parts are empty." });
		const buttons = el.createDiv("sbe-toolbar-buttons");
		if (!this.context.setShowEmpty) {
			// Older Fantasy Statblocks: no placeholders, offer empty parts here.
			const add = buttons.createEl("button", { text: "Add…" });
			add.addEventListener("click", (evt) => this.showAddMenu(evt));
		}
		const done = buttons.createEl("button", { text: "Done", cls: "mod-cta" });
		done.addEventListener("click", () => this.plugin.endSession(this));
	}

	/** Editor settings of the layout (or the default system's preset) and of a block. */
	fieldSettings(block: LayoutBlock): FieldSettings {
		return new FieldSettings(layoutConfig(this.context.layout, this.plugin.settings.defaultSystem || null), blockConfig(block));
	}

	fieldLabel(field: string, block: LayoutBlock): string {
		return this.fieldSettings(block).of(field).label ?? fieldLabel(field);
	}

	blockLabel(block: LayoutBlock): string {
		return blockLabel(block, this.layouts, (field) => this.fieldLabel(field, block));
	}

	/** Reads the creature fresh from its note (the bestiary may lag behind). */
	async loadData(): Promise<CreatureData> {
		const content = await this.plugin.app.vault.read(this.file);
		const info = getFrontMatterInfo(content);
		const own = ((info.exists ? parseYaml(info.frontmatter) : null) ?? {}) as Creature;
		const chain = this.plugin.api?.getExtensions?.(own) ?? [own];
		const ancestors = chain.slice(1);
		const inherited = Object.assign({}, ...[...ancestors].reverse()) as Creature;
		const params = Object.fromEntries(
			Object.entries(this.context.params ?? {}).filter(([k]) => !SELECTOR_PARAMS.has(k))
		);
		const resolved = Object.assign({}, inherited, own, params) as Creature;
		return { own, ancestors, inherited, resolved, params };
	}

	/** Writes changed keys to the note; `undefined` deletes a key. */
	async write(changes: Record<string, unknown>) {
		if (!Object.keys(changes).length) return;
		await this.plugin.app.fileManager.processFrontMatter(this.file, (frontmatter) => {
			applyChanges(frontmatter, changes, this.plugin.settings.lastKeys);
		});
	}

	private handleClick(evt: MouseEvent) {
		const target = evt.target as HTMLElement;
		if (target.closest(".sbe-toolbar") || target.closest(".icons")) return;
		const blockEl = target.closest<HTMLElement>("[data-statblock-block]");
		if (!blockEl || !this.context.containerEl.contains(blockEl)) return;
		// Don't follow links, roll dice or open popovers while editing.
		evt.preventDefault();
		evt.stopPropagation();
		const block = findBlock(this.context.layout.blocks, blockEl.dataset.statblockBlock!, this.layouts);
		if (!block) {
			new Notice("This part of the statblock isn't in its layout.");
			return;
		}
		const trait = target.closest<HTMLElement>("[data-statblock-trait]")?.dataset.statblockTrait;
		this.openEditor(block, blockEl, trait != null ? Number(trait) : null);
	}

	async openEditor(block: LayoutBlock, anchorEl: HTMLElement, traitIndex: number | null = null) {
		this.closeEditor();
		this.plugin.closeEditors(this);
		const fields = editableFields(block, this.context.layout, this.layouts);
		if (!fields.primary.length && !fields.secondary.length) {
			new Notice(
				`"${this.blockLabel(block)}" doesn't show any frontmatter field the editor can find. Edit it in the frontmatter.`
			);
			return;
		}
		this.highlight(block.id);
		const opening = ++this.openCount;
		const data = await this.loadData();
		// Another click, Done or a closed note while the data loaded: don't open this one.
		if (opening != this.openCount || this.destroyed) return;
		try {
			this.editor = new BlockEditor(this, block, fields, data, anchorEl, traitIndex);
		} catch (e) {
			console.error("Statblock editor:", e);
			new Notice(`The editor for "${this.blockLabel(block)}" couldn't open: ${(e as Error).message}`);
			this.highlight(null);
		}
	}

	closeEditor() {
		this.openCount++;
		this.editor?.close();
		this.editor = null;
		this.highlight(null);
	}

	/** Called by the editor when it closes itself. */
	editorClosed(editor: BlockEditor) {
		if (this.editor == editor) {
			this.editor = null;
			this.highlight(null);
		}
	}

	private highlight(blockId: string | null) {
		for (const el of Array.from(this.context.containerEl.querySelectorAll(".sbe-selected"))) {
			el.removeClass("sbe-selected");
		}
		if (blockId == null) return;
		for (const el of Array.from(
			this.context.containerEl.querySelectorAll(`[data-statblock-block="${CSS.escape(blockId)}"]`)
		)) {
			el.addClass("sbe-selected");
		}
	}

	private async showAddMenu(evt: MouseEvent) {
		const data = await this.loadData();
		const visible = new Set(
			Array.from(this.context.containerEl.querySelectorAll<HTMLElement>("[data-statblock-block]")).map(
				(el) => el.dataset.statblockBlock!
			)
		);
		const blocks = hiddenBlocks(this.context.layout, this.layouts, data.resolved, visible);
		const menu = new Menu();
		if (!blocks.length) {
			menu.addItem((item) => item.setTitle("Every part of the layout is shown").setDisabled(true));
		}
		for (const block of blocks) {
			menu.addItem((item) =>
				item
					.setTitle(this.blockLabel(block))
					.setIcon("plus")
					.onClick(() => this.openEditor(block, this.toolbarEl))
			);
		}
		menu.showAtMouseEvent(evt);
	}

	/** Has the creature a value for a field (own, inherited or parameter)? */
	static has(data: CreatureData, field: string) {
		return hasValue(data.resolved[field]);
	}

	destroy() {
		this.destroyed = true;
		this.closeEditor();
		const { containerEl } = this.context;
		containerEl.removeEventListener("click", this.onClick, true);
		containerEl.removeEventListener("mousedown", this.onMouseDown, true);
		this.observer.disconnect();
		if (this.rerenderFrame != null) cancelAnimationFrame(this.rerenderFrame);
		containerEl.removeClass("sbe-editing");
		if (containerEl.isConnected) this.context.setShowEmpty?.(false);
		this.toolbarEl.remove();
	}
}
