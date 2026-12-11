import { Notice, Plugin, PluginSettingTab, Setting, TFile, normalizePath, type App } from "obsidian";
import { EditSession } from "./session";
import type { FantasyStatblocksApi, StatblockRenderContext } from "./types";

interface Settings {
	/** Notes under these folders are never edited (e.g. imported books). */
	readOnlyPaths: string[];
}

const DEFAULT_SETTINGS: Settings = {
	readOnlyPaths: ["5-Compendium/Systems/DND-CLI/"]
};

export default class StatblockEditorPlugin extends Plugin {
	settings: Settings = DEFAULT_SETTINGS;
	private sessions = new Set<EditSession>();
	private unregisterMenu: (() => void) | null = null;

	get api(): FantasyStatblocksApi | undefined {
		return window.FantasyStatblocks;
	}

	async onload() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
		this.addSettingTab(new EditorSettingTab(this.app, this));

		// Fantasy Statblocks may load after this plugin.
		this.app.workspace.onLayoutReady(() => this.connect(true));
		this.registerEvent(
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			(this.app.workspace as any).on("fantasy-statblocks:loaded", () => this.connect(false))
		);
	}

	private connect(warn: boolean) {
		if (this.unregisterMenu) return;
		const api = this.api;
		if (!api?.registerMenuItems) {
			if (warn) {
				new Notice(
					"Fantasy Statblock Editor needs a Fantasy Statblocks version with the editor API (registerMenuItems)."
				);
			}
			return;
		}
		this.unregisterMenu = api.registerMenuItems((menu, context) => {
			if (context.kind != "monster") return;
			const session = this.sessionFor(context.containerEl);
			menu.addItem((item) =>
				item
					.setTitle(session ? "Stop editing" : "Edit statblock")
					.setIcon(session ? "check" : "pencil")
					.onClick(() => (session ? this.endSession(session) : this.startSession(context)))
			);
		});
	}

	onunload() {
		this.unregisterMenu?.();
		for (const session of this.sessions) session.destroy();
		this.sessions.clear();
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

	startSession(context: StatblockRenderContext) {
		const name = String(context.params.creature ?? context.params.monster ?? context.name);
		const path = this.api?.getCreaturePath?.(name);
		if (!path) {
			new Notice(
				`"${name}" isn't defined in a note (it's in the code block or the plugin settings), so it can't be edited here.`
			);
			return;
		}
		if (this.isReadOnly(path)) {
			new Notice(`"${name}" comes from ${path}, which is read-only. Make a note that extends it instead.`);
			return;
		}
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) {
			new Notice(`Couldn't find the note of "${name}" (${path}).`);
			return;
		}
		// One editing statblock at a time keeps clicks and popovers unambiguous.
		for (const session of [...this.sessions]) this.endSession(session);
		this.sessions.add(new EditSession(this, context, file));
	}

	endSession(session: EditSession) {
		session.destroy();
		this.sessions.delete(session);
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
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
