import { Notice, Plugin, PluginSettingTab, Setting, TFile, normalizePath, type App } from "obsidian";
import { EditSession, type DataSources } from "./session";
import { inFrontmatter, kindOf, type EntryKind } from "./kinds";
import { SYSTEMS } from "./systems";
import { API_VERSION, supportsApi, type FantasyStatblocksApi, type StatblockRenderContext } from "./types";

interface Settings {
	/** Notes under these folders are never edited (e.g. imported books). */
	readOnlyPaths: string[];
	/** Start edit mode for statblocks in the editing view (Live Preview). */
	editInEditingView: boolean;
	/** System for layouts without editor settings ("dnd5e", "daggerheart", "" for none). */
	defaultSystem: string;
	/** Add averages to dice in texts when saving: "(2d10)" → "11 (2d10)". */
	diceAverages: boolean;
	/** Spell notes to link spells to, unless the layout sets a folder. */
	spellFolder: string;
	/** Where images are picked from, unless the layout sets a folder. */
	attachmentFolder: string;
	/** New frontmatter keys go before keys matching these ("dh_*", "qty"). */
	lastKeys: string[];
}

const DEFAULT_SETTINGS: Settings = {
	readOnlyPaths: ["5-Compendium/Systems/DND-CLI/"],
	editInEditingView: true,
	defaultSystem: "dnd5e",
	diceAverages: true,
	spellFolder: "5-Compendium/Systems/DND-CLI/spells/",
	attachmentFolder: "ZZ_Attachments/",
	lastKeys: ["dh_*", "qty"]
};

/** How long to wait for a rendered statblock to be attached to the page. */
const ATTACH_TIMEOUT_MS = 3000;
/** How long to wait for Fantasy Statblocks' API after it announced loading. */
const API_TIMEOUT_MS = 15000;

export default class StatblockEditorPlugin extends Plugin {
	settings: Settings = DEFAULT_SETTINGS;
	private sessions = new Set<EditSession>();
	private disconnect: (() => void)[] = [];

	get api(): FantasyStatblocksApi | undefined {
		return window.FantasyStatblocks;
	}

	/** What a statblock shows (creature, item); null if it can't be edited. */
	kindOf(context: StatblockRenderContext): EntryKind | null {
		return kindOf(context, this.api, window.FantasyStatblocksItemary);
	}

	async onload() {
		const saved = (await this.loadData()) ?? {};
		// Before layouts had editor settings: one switch for the D&D helpers.
		if (saved.dnd5eHelpers === false && saved.defaultSystem == null) saved.defaultSystem = "";
		delete saved.dnd5eHelpers;
		this.settings = Object.assign({}, DEFAULT_SETTINGS, saved);
		this.addSettingTab(new EditorSettingTab(this.app, this));

		// Fantasy Statblocks may load after this plugin, or be reloaded (e.g. by Hot Reload).
		this.app.workspace.onLayoutReady(() => this.connectWhenReady(true));
		this.register(() => {
			if (this.connectTimer != null) window.clearInterval(this.connectTimer);
		});
		this.registerEvent(
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			(this.app.workspace as any).on("fantasy-statblocks:loaded", () => this.connectWhenReady(false))
		);
	}

	private connectTimer: number | null = null;

	/**
	 * Connects as soon as Fantasy Statblocks' API is there. It announces
	 * "loaded" at the start of loading, before `window.FantasyStatblocks`
	 * is set, so wait for it (up to API_TIMEOUT_MS).
	 */
	private connectWhenReady(warn: boolean) {
		if (this.connectTimer != null) window.clearInterval(this.connectTimer);
		this.connectTimer = null;
		const old = this.connectedApi;
		const started = Date.now();
		const ready = () => supportsApi(this.api) && this.api != old;
		if (ready() || (this.api && this.api == old)) {
			this.connect(warn);
			return;
		}
		this.connectTimer = window.setInterval(() => {
			const timedOut = Date.now() - started > API_TIMEOUT_MS;
			if (!ready() && !timedOut) return;
			window.clearInterval(this.connectTimer!);
			this.connectTimer = null;
			this.connect(warn);
		}, 100);
	}

	private connectedApi: FantasyStatblocksApi | null = null;

	/** (Re)connects to Fantasy Statblocks; it gets a new API object when reloaded. */
	private connect(warn: boolean) {
		const api = this.api;
		if (api && api == this.connectedApi) return;
		for (const fn of this.disconnect) fn();
		this.disconnect = [];
		this.connectedApi = null;
		const version = (api as FantasyStatblocksApi | null | undefined)?.pluginApiVersion;
		if (!supportsApi(api)) {
			if (warn) {
				new Notice(
					`Fantasy Statblock Editor needs Fantasy Statblocks with the plugin API, version ${API_VERSION}` +
						(version ? ` (this one has version ${version}).` : ".")
				);
			}
			return;
		}
		this.disconnect.push(
			api.registerMenuItems((menu, context) => {
				if (!this.kindOf(context)) return;
				const session = this.sessionFor(context.containerEl);
				menu.addItem((item) =>
					item
						.setTitle(session ? "Stop editing" : "Edit statblock")
						.setIcon(session ? "check" : "pencil")
						.onClick(() => (session ? this.endSession(session) : this.startSession(context, false)))
				);
			}),
			api.onRender((context) => this.onRendered(context))
		);
		this.connectedApi = api;
	}

	onunload() {
		for (const fn of this.disconnect) fn();
		this.disconnect = [];
		this.connectedApi = null;
		for (const session of [...this.sessions]) this.endSession(session);
	}

	/**
	 * Starts edit mode for statblocks rendered in the editing view. Ends it
	 * when the statblock is removed (re-render, note closed).
	 */
	private onRendered(context: StatblockRenderContext): () => void {
		let cancelled = false;
		if (this.kindOf(context) && this.settings.editInEditingView) {
			// The block is rendered before it's attached to the page.
			const started = Date.now();
			const check = () => {
				if (cancelled) return;
				if (!context.containerEl.isConnected) {
					if (Date.now() - started < ATTACH_TIMEOUT_MS) window.setTimeout(check, 50);
					return;
				}
				if (isInEditingView(context.containerEl) && !this.sessionFor(context.containerEl)) {
					this.startSession(context, true);
				}
			};
			check();
		}
		return () => {
			cancelled = true;
			const session = this.sessionFor(context.containerEl);
			if (session) this.endSession(session);
		};
	}

	private sessionFor(containerEl: HTMLElement) {
		return [...this.sessions].find((s) => s.context.containerEl == containerEl);
	}

	isReadOnly(path: string) {
		return this.settings.readOnlyPaths.some((folder) => {
			const prefix = normalizePath(folder.trim());
			return prefix.length > 0 && (path == prefix || path.startsWith(`${prefix}/`));
		});
	}

	/**
	 * @param automatic Started because the note is in the editing view:
	 *   statblocks that can't be edited are skipped silently.
	 */
	startSession(context: StatblockRenderContext, automatic: boolean) {
		const notice = (text: string) => {
			if (!automatic) new Notice(text);
		};
		const kind = this.kindOf(context);
		if (!kind) {
			notice("This statblock can't be edited.");
			return;
		}
		const sources = this.sourcesOf(context, kind);
		if (typeof sources == "string") {
			notice(sources);
			return;
		}
		this.sessions.add(new EditSession(this, context, sources, kind));
	}

	/**
	 * Where a statblock's data can be edited: the entry's note and/or the
	 * code block. A message if neither is editable.
	 */
	private sourcesOf(context: StatblockRenderContext, kind: EntryKind): DataSources | string {
		const params = context.params ?? {};
		const ref = params.creature ?? params.monster ?? params.item;
		// Data in the code block: more than which entry and layout to show.
		const hasData = Object.keys(params).some((k) => !kind.selectors.includes(k));
		// Without a reference, an empty code block shows its note's frontmatter.
		const name = String(ref ?? (hasData ? "" : context.name));
		const path = name ? kind.pathOf(name) : null;
		const fileAt = (p: string | null | undefined) => {
			const file = p ? this.app.vault.getAbstractFileByPath(p) : null;
			return file instanceof TFile ? file : null;
		};
		// `statblock: inline` / `itemblock: inline`: the data is in the note's code block, not its frontmatter.
		const defining = fileAt(path);
		const inline = defining && !inFrontmatter(this.app.metadataCache.getFileCache(defining)?.frontmatter, kind);
		const note = path && !inline && !this.isReadOnly(path) ? defining : null;
		const block =
			context.getSection?.() && context.sourcePath && !this.isReadOnly(context.sourcePath)
				? fileAt(context.sourcePath)
				: null;
		// A code block that only names the creature is edited through the note.
		if (note || (block && (hasData || ref))) return { note, block };
		if (path && this.isReadOnly(path)) {
			return `"${name}" comes from ${path}, which is read-only. Make a note that extends it, or add fields in a code block.`;
		}
		if (inline) return `"${name}" is defined in the code block of ${path}; edit it there.`;
		return `"${name || context.name}" can't be edited here: it isn't defined in a note, and its code block can't be found.`;
	}

	endSession(session: EditSession) {
		session.destroy();
		this.sessions.delete(session);
	}

	/** Only one editor is open at a time, across all statblocks. */
	closeEditors(except?: EditSession) {
		for (const session of this.sessions) {
			if (session != except) session.closeEditor();
		}
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}

/** Live Preview or source mode, not the reading view or an embed in it. */
function isInEditingView(el: HTMLElement) {
	return el.closest(".markdown-source-view") != null && el.closest(".markdown-reading-view, .markdown-preview-view") == null;
}

class EditorSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		readonly plugin: StatblockEditorPlugin
	) {
		super(app, plugin);
	}

	display() {
		const { containerEl } = this;
		containerEl.empty();
		new Setting(containerEl)
			.setName("Edit in the editing view")
			.setDesc(
				"Statblocks in notes open in the editing view (Live Preview) are editable right away. In the reading view, use ⋮ → Edit statblock."
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.editInEditingView).onChange(async (value) => {
					this.plugin.settings.editInEditingView = value;
					await this.plugin.saveSettings();
				})
			);
		new Setting(containerEl)
			.setName("System for other layouts")
			.setDesc(
				'Layouts can say how the editor shows their fields and which calculations it offers ("editor" in the layout JSON, see the README). Layouts without it use this system\'s defaults (item layouts its item defaults).'
			)
			.addDropdown((dropdown) => {
				dropdown.addOption("", "None (plain fields)");
				for (const system of Object.values(SYSTEMS)) dropdown.addOption(system.id, system.label);
				dropdown.setValue(this.plugin.settings.defaultSystem).onChange(async (value) => {
					this.plugin.settings.defaultSystem = value;
					await this.plugin.saveSettings();
				});
			});
		new Setting(containerEl)
			.setName("Add dice averages")
			.setDesc(
				'When saving traits and texts, add averages to dice: "(2d10)" becomes "11 (2d10)", "2d8 + 4" becomes "13 (2d8 + 4)". Only for systems with averages (D&D 5e); wrong averages are always flagged.'
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.diceAverages).onChange(async (value) => {
					this.plugin.settings.diceAverages = value;
					await this.plugin.saveSettings();
				})
			);
		new Setting(containerEl)
			.setName("Spell notes")
			.setDesc("Folder with spell notes. Spells you add are linked to them when saving, unless the layout sets a folder. Empty: don't link.")
			.addText((text) =>
				text.setValue(this.plugin.settings.spellFolder).onChange(async (value) => {
					this.plugin.settings.spellFolder = value.trim();
					await this.plugin.saveSettings();
				})
			);
		new Setting(containerEl)
			.setName("Image folder")
			.setDesc("Folder to choose statblock images from, unless the layout sets one. Empty: the whole vault.")
			.addText((text) =>
				text.setValue(this.plugin.settings.attachmentFolder).onChange(async (value) => {
					this.plugin.settings.attachmentFolder = value.trim();
					await this.plugin.saveSettings();
				})
			);
		new Setting(containerEl)
			.setName("Keys that stay last")
			.setDesc('New frontmatter keys go before these, e.g. "dh_*" (all keys starting with dh_) and "qty". One per line.')
			.addTextArea((text) =>
				text.setValue(this.plugin.settings.lastKeys.join("\n")).onChange(async (value) => {
					this.plugin.settings.lastKeys = value
						.split("\n")
						.map((v) => v.trim())
						.filter((v) => v.length);
					await this.plugin.saveSettings();
				})
			);
		new Setting(containerEl)
			.setName("Read-only folders")
			.setDesc(
				"Creatures from notes in these folders are never edited, e.g. imported books. One folder per line."
			)
			.addTextArea((text) =>
				text.setValue(this.plugin.settings.readOnlyPaths.join("\n")).onChange(async (value) => {
					this.plugin.settings.readOnlyPaths = value
						.split("\n")
						.map((v) => v.trim())
						.filter((v) => v.length);
					await this.plugin.saveSettings();
				})
			);
	}
}
