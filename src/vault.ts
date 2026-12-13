/** Vault lookups for the editor: spell notes and images. */
import { FuzzySuggestModal, normalizePath, TFile, type App, type SuggestModal } from "obsidian";
import { buildSpellIndex, type SpellIndex, type SpellNote } from "./spells";
import type { CatalogTrait } from "./traits";

/** Results shown at first and added each time the list is scrolled to the bottom. */
const PAGE = 50;

/** Loads more results when the list is scrolled (or arrowed) to the bottom. */
function loadMoreOnScroll(modal: SuggestModal<unknown>) {
	modal.limit = PAGE;
	let loading = false;
	// A new search starts with one page again (capture: before the modal searches).
	modal.inputEl.addEventListener("input", (evt) => evt.isTrusted && (modal.limit = PAGE), true);
	const list = modal.resultContainerEl;
	list.addEventListener("scroll", () => {
		if (loading || list.scrollTop + list.clientHeight < list.scrollHeight - 40) return;
		if (list.childElementCount < modal.limit) return; // everything is shown
		loading = true;
		const top = list.scrollTop;
		const chooser = (modal as unknown as { chooser?: { selectedItem?: number; setSelectedItem?(i: number, evt?: unknown): void } }).chooser;
		const selected = chooser?.selectedItem ?? 0;
		modal.limit += PAGE;
		modal.inputEl.dispatchEvent(new Event("input"));
		// Keep the place in the list and the selected entry.
		chooser?.setSelectedItem?.(selected);
		list.scrollTop = top;
		requestAnimationFrame(() => {
			list.scrollTop = top;
			loading = false;
		});
	});
}

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "svg", "avif", "bmp"]);

function inFolder(file: TFile, folder: string): boolean {
	const prefix = normalizePath(folder).replace(/\/?$/, "/");
	return folder.trim() == "" || file.path.startsWith(prefix);
}

/** Spell notes in a folder, named by their first alias, heading or file name. */
export function spellIndex(app: App, folder: string): SpellIndex {
	const notes: SpellNote[] = [];
	for (const file of app.vault.getMarkdownFiles()) {
		if (!inFolder(file, folder)) continue;
		const cache = app.metadataCache.getFileCache(file);
		const aliases = cache?.frontmatter?.aliases;
		const alias = Array.isArray(aliases) ? aliases[0] : typeof aliases == "string" ? aliases : undefined;
		const heading = cache?.headings?.find((h) => h.level == 1)?.heading;
		notes.push({ name: String(alias ?? heading ?? file.basename), path: file.path });
	}
	return buildSpellIndex(notes);
}

export function imageFiles(app: App, folder: string): TFile[] {
	return app.vault
		.getFiles()
		.filter((f) => IMAGE_EXTENSIONS.has(f.extension.toLowerCase()) && inFolder(f, folder))
		.sort((a, b) => b.stat.mtime - a.stat.mtime);
}

/** The file an `image` value points to: "/ZZ_Attachments/x.png", "[[x.png]]" or a path. */
export function imageFile(app: App, value: string, sourcePath: string): TFile | null {
	const text = value.trim().replace(/^!?\[\[(.*?)(\|.*)?\]\]$/, "$1").replace(/^\//, "");
	if (!text || /^[a-z]+:\/\//i.test(text)) return null;
	// "%20" in links; a plain "%" in a file name ("Orc 100%.png") stays as it is.
	const candidates = [...new Set([text, safeDecode(text)])];
	for (const path of candidates) {
		const direct = app.vault.getAbstractFileByPath(path);
		if (direct instanceof TFile) return direct;
	}
	for (const path of candidates) {
		const linked = app.metadataCache.getFirstLinkpathDest(path, sourcePath);
		if (linked) return linked;
	}
	return null;
}

/** Preview URL for an `image` value: vault files and web images. */
export function imageUrl(app: App, value: string, sourcePath: string): string | null {
	if (/^https?:\/\//i.test(value.trim())) return value.trim();
	const file = imageFile(app, value, sourcePath);
	return file ? app.vault.getResourcePath(file) : null;
}

/** Picks an image from the attachments, newest first. */
export class ImagePicker extends FuzzySuggestModal<TFile> {
	constructor(
		app: App,
		private readonly files: TFile[],
		private readonly onPick: (file: TFile) => void
	) {
		super(app);
		this.setPlaceholder("Choose an image from the attachments");
		loadMoreOnScroll(this);
	}

	getItems(): TFile[] {
		return this.files;
	}

	getItemText(file: TFile): string {
		return file.path;
	}

	renderSuggestion(match: { item: TFile }, el: HTMLElement) {
		el.addClass("sbe-image-suggestion");
		el.createEl("img", { attr: { src: this.app.vault.getResourcePath(match.item), loading: "lazy" } });
		const text = el.createDiv();
		text.createDiv({ text: match.item.name });
		text.createDiv({ cls: "sbe-image-suggestion-path", text: match.item.parent?.path ?? "" });
	}

	onChooseItem(file: TFile) {
		this.onPick(file);
	}
}

/** Picks an entry (trait, action, …) of another creature or item to copy. */
export class TraitPicker extends FuzzySuggestModal<CatalogTrait> {
	constructor(
		app: App,
		private readonly items: CatalogTrait[],
		label: string,
		noun: string,
		private readonly onPick: (item: CatalogTrait) => void
	) {
		super(app);
		this.setPlaceholder(`Search ${label} of other ${noun}s by name, ${noun} or list`);
		loadMoreOnScroll(this);
	}

	getItems(): CatalogTrait[] {
		return this.items;
	}

	getItemText(item: CatalogTrait): string {
		return `${item.trait.name} ${item.creature} ${listLabel(item.property)}`;
	}

	renderSuggestion(match: { item: CatalogTrait }, el: HTMLElement) {
		const { trait, creature } = match.item;
		el.addClass("sbe-trait-suggestion");
		const head = el.createDiv();
		head.createSpan({ cls: "sbe-trait-suggestion-name", text: trait.name });
		head.createSpan({ cls: "sbe-trait-suggestion-creature", text: ` · ${creature} · ${listLabel(match.item.property)}` });
		const desc = String(trait.desc ?? "").replace(/\s+/g, " ");
		if (desc) el.createDiv({ cls: "sbe-trait-suggestion-desc", text: desc.length > 160 ? `${desc.slice(0, 160)}…` : desc });
	}

	onChooseItem(item: CatalogTrait) {
		this.onPick(item);
	}
}

/** "bonus_actions" → "Bonus action". */
function listLabel(property: string): string {
	const words = property.replace(/_/g, " ").replace(/s$/, "");
	return words.charAt(0).toUpperCase() + words.slice(1);
}

function safeDecode(text: string): string {
	try {
		return decodeURI(text);
	} catch {
		return text;
	}
}
