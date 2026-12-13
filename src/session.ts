/**
 * Edit mode of one rendered statblock: outlines blocks on hover, opens an
 * editor for the clicked block and writes changes to the creature's note.
 */
import { Menu, Notice, TFile, getFrontMatterInfo, parseYaml, setIcon, stringifyYaml } from "obsidian";
import { blockBody, locateBlock, mapStrings, patchBody, replaceBody } from "./codeblock";
import type StatblockEditorPlugin from "./main";
import { blockConfig, FieldSettings, layoutConfig } from "./config";
import { blockLabel, editableFields, fieldLabel, findBlock, hasValue, hiddenBlocks } from "./fields";
import { BlockEditor } from "./block-editor";
import type { Creature, Layout, LayoutBlock, StatblockRenderContext } from "./types";
import type { EntryKind } from "./kinds";
import { applyChanges } from "./values";

export interface CreatureData {
	/**
	 * What this statblock defines itself, and the editor can change: the
	 * creature's frontmatter (if its note is editable) with the code block's
	 * fields on top (if the code block is editable), freshly read.
	 */
	own: Creature;
	/** Ancestors from `extends`, nearest first. */
	ancestors: Creature[];
	/** Merged ancestors (what the creature would inherit), and the note's values under code block fields. */
	inherited: Creature;
	/** Own and inherited merged, plus code block parameters. */
	resolved: Creature;
	/** Fields set in a code block the editor can't change (read-only). */
	params: Record<string, unknown>;
	/** Fields of the editable code block; null if the code block isn't edited. */
	block: Record<string, unknown> | null;
}

/** Where the data being edited lives. */
export interface DataSources {
	/** The creature's note (frontmatter); null if it has none or it's read-only. */
	note: TFile | null;
	/** The note with the statblock's code block; null if the code block can't be edited. */
	block: TFile | null;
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
		readonly sources: DataSources,
		readonly kind: EntryKind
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
		const { params } = this.context;
		return String(params.creature ?? params.monster ?? params.item ?? this.context.name);
	}

	get layouts(): Layout[] {
		return this.kind.layouts() ?? [this.context.layout];
	}

	/** Code block parameters that select what is rendered, not data. */
	private isSelector(key: string) {
		return this.kind.selectors.includes(key);
	}

	private renderToolbar() {
		const el = this.toolbarEl;
		el.empty();
		const title = el.createDiv("sbe-toolbar-title");
		setIcon(title.createSpan("sbe-toolbar-icon"), "pencil");
		title.createSpan({ text: `Editing ${this.name}` });
		// Where this statblock's data is: the code block if it defines fields, else the note's frontmatter.
		const where = this.sources.block && this.hasBlockData() ? "Code block" : (this.sources.note?.path ?? "");
		// The path is cut at its start (right-to-left); the mark keeps "(…).md" in order.
		const path = title.createSpan({ cls: "sbe-toolbar-path", text: `\u200e${where}` });
		path.setAttr("title", where);
		el.createDiv({ cls: "sbe-toolbar-hint", text: "Click to edit · dimmed parts are empty" });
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
		const layout = layoutConfig(this.context.layout, this.plugin.settings.defaultSystem || null, this.kind.id);
		return new FieldSettings(layout, blockConfig(block));
	}

	fieldLabel(field: string, block: LayoutBlock): string {
		return this.fieldSettings(block).of(field).label ?? fieldLabel(field);
	}

	blockLabel(block: LayoutBlock): string {
		return blockLabel(block, this.layouts, (field) => this.fieldLabel(field, block));
	}

	/** Does the code block define fields (more than which creature and layout)? */
	private hasBlockData(): boolean {
		return Object.keys(this.context.params ?? {}).some((k) => !this.isSelector(k));
	}

	/** The note links and images are relative to. */
	get path(): string {
		return (this.sources.block ?? this.sources.note)?.path ?? this.context.sourcePath;
	}

	/** The code block's data as last read, to notice changes made meanwhile. */
	private loadedBlock: string | null = null;

	/** Reads the code block's fields (all keys, including `creature`/`item`/`layout`). */
	private async readBlock(): Promise<Record<string, unknown> | null> {
		const file = this.sources.block;
		const section = this.context.getSection?.();
		if (!file || !section) return null;
		const lines = (await this.plugin.app.vault.read(file)).split(/\r?\n/);
		const at = locateBlock(lines, section);
		return at ? this.parseBlock(blockBody(lines, at)) : null;
	}

	private parseBlock(body: string[]): Record<string, unknown> {
		const api = this.plugin.api;
		// Unquoted links ([x](y), [[x]]) aren't valid YAML; Fantasy Statblocks swaps them like this.
		const text = api?.transformLinks ? api.transformLinks(body.join("\n")) : body.join("\n");
		const data = (parseYaml(text) ?? {}) as Record<string, unknown>;
		return api?.stringifyLinks ? (mapStrings(data, (s) => api.stringifyLinks!(s)) as Record<string, unknown>) : data;
	}

	/** Reads the creature fresh from its note and code block (the bestiary may lag behind). */
	async loadData(): Promise<CreatureData> {
		const { note } = this.sources;
		let base: Creature = {};
		if (note) {
			const info = getFrontMatterInfo(await this.plugin.app.vault.read(note));
			base = ((info.exists ? parseYaml(info.frontmatter) : null) ?? {}) as Creature;
		} else {
			// Not editable (e.g. a book creature): it's what the code block builds on.
			const { params } = this.context;
			const ref = params.creature ?? params.monster ?? params.item;
			if (ref) base = { ...(this.kind.get(String(ref)) ?? {}) };
		}
		const rawBlock = await this.readBlock();
		this.loadedBlock = rawBlock ? JSON.stringify(rawBlock) : null;
		const fromBlock = (source: Record<string, unknown>) =>
			Object.fromEntries(Object.entries(source).filter(([k]) => !this.isSelector(k)));
		const block = rawBlock ? fromBlock(rawBlock) : null;
		const params = block ? {} : fromBlock(this.context.params ?? {});
		// Like Fantasy Statblocks: the code block's fields lie on top of the creature.
		const top = { ...base, ...(block ?? {}), ...params } as Creature;
		const chain = this.kind.extensions(top);
		const ancestors = [...(note || !Object.keys(base).length ? [] : [base]), ...chain.slice(1)];
		const own = { ...(note ? base : {}), ...(block ?? {}) } as Creature;
		const below = note && block ? Object.fromEntries(Object.keys(block).filter((k) => k in base).map((k) => [k, base[k]])) : {};
		const inherited = Object.assign({}, ...[...ancestors].reverse(), below) as Creature;
		const resolved = Object.assign({}, inherited, own, params) as Creature;
		return { own, ancestors, inherited, resolved, params, block };
	}

	/** Where a key is written: the code block if it's set there, else the note (or the code block without one). */
	target(key: string, data: CreatureData): "note" | "block" | null {
		const base = key.replace(/[+\-~]$/, "");
		if (data.block && (key in data.block || base in data.block)) return "block";
		if (this.sources.note) return "note";
		return data.block ? "block" : null;
	}

	/** Splits changes into the note's and the code block's. */
	split(changes: Record<string, unknown>, data: CreatureData) {
		const note: Record<string, unknown> = {};
		const block: Record<string, unknown> = {};
		for (const [key, value] of Object.entries(changes)) {
			const target = this.target(key, data);
			if (target == "note") note[key] = value;
			else if (target == "block") block[key] = value;
			else throw new Error(`"${key}" can't be saved: neither the note nor the code block is editable.`);
		}
		return { note, block };
	}

	/** Writes changed keys (`undefined` deletes a key) where they belong. */
	async write(changes: Record<string, unknown>, data: CreatureData) {
		const { note, block } = this.split(changes, data);
		const { lastKeys } = this.plugin.settings;
		// The code block first: the frontmatter is found again by Obsidian, the block by its lines.
		if (Object.keys(block).length) await this.writeBlock(block);
		if (Object.keys(note).length && this.sources.note) {
			await this.plugin.app.fileManager.processFrontMatter(this.sources.note, (frontmatter) => {
				applyChanges(frontmatter, note, lastKeys);
			});
		}
	}

	private async writeBlock(changes: Record<string, unknown>) {
		const file = this.sources.block;
		const section = this.context.getSection?.();
		if (!file || !section) throw new Error("The code block can't be found any more; open the editor again.");
		await this.plugin.app.vault.process(file, (text) => {
			const eol = text.includes("\r\n") ? "\r\n" : "\n";
			const lines = text.split(/\r?\n/);
			const at = locateBlock(lines, section);
			if (!at) throw new Error("The code block can't be found any more; open the editor again.");
			const body = blockBody(lines, at);
			if (JSON.stringify(this.parseBlock(body)) != this.loadedBlock) {
				throw new Error("The code block was changed meanwhile; open the editor again.");
			}
			const stringify = (key: string, value: unknown) => stringifyYaml({ [key]: value });
			const patched = patchBody(body, changes, stringify, this.plugin.settings.lastKeys);
			return replaceBody(lines, at, patched).join(eol);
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
