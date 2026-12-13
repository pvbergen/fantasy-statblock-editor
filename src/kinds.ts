/**
 * What a statblock shows: a creature (Fantasy Statblocks' bestiary) or an
 * item (the Fantasy Statblock Itemary plugin). Everything the editor needs
 * to know about where entries live goes through here.
 */
import type { Creature, FantasyStatblocksApi, ItemaryApi, Layout, StatblockRenderContext } from "./types";

export interface EntryKind {
	/** The render context's `kind`. */
	id: string;
	/** "creature", "item": in texts. */
	noun: string;
	/** Where entries come from, in texts ("the bestiary"). */
	collection: string;
	/** Frontmatter key that marks a note as one (`statblock`, `itemblock`). */
	flag: string;
	/** Code block keys that pick what's shown, not data. */
	selectors: string[];
	/** Layouts for nested layout blocks and labels; null if unknown. */
	layouts(): Layout[] | null;
	/** Note that defines an entry; null if none (settings, SRD, books not in the vault). */
	pathOf(name: string): string | null;
	get(name: string): Creature | null;
	/** All entries, e.g. to copy traits from. */
	all(): Creature[];
	/** The entry and its ancestors from `extends`, nearest first. */
	extensions(entry: Creature): Creature[];
}

const COMMON_SELECTORS = ["layout", "statblock", "note"];

export function creatureKind(api: FantasyStatblocksApi | undefined): EntryKind {
	return {
		id: "monster",
		noun: "creature",
		collection: "the bestiary",
		flag: "statblock",
		selectors: ["creature", "monster", ...COMMON_SELECTORS],
		layouts: () => api?.getLayouts?.() ?? null,
		pathOf: (name) => api?.getCreaturePath?.(name) ?? null,
		get: (name) => api?.getCreatureFromBestiary?.(name) ?? null,
		all: () => api?.getBestiaryCreatures?.() ?? [],
		extensions: (entry) => api?.getExtensions?.(entry) ?? [entry]
	};
}

export function itemKind(itemary: ItemaryApi): EntryKind {
	return {
		id: "item",
		noun: "item",
		collection: "the itemary",
		flag: "itemblock",
		// The itemary hands `item:` to Fantasy Statblocks as `creature:`.
		selectors: ["item", "creature", ...COMMON_SELECTORS],
		layouts: () => itemary.getLayouts(),
		pathOf: (name) => itemary.getItemPath(name),
		get: (name) => itemary.getItem(name),
		all: () => itemary.getItems(),
		extensions: (entry) => itemary.getExtensions(entry)
	};
}

/** The kind of a rendered statblock; null if the editor can't edit it. */
export function kindOf(
	context: Pick<StatblockRenderContext, "kind">,
	api: FantasyStatblocksApi | undefined,
	itemary: ItemaryApi | undefined
): EntryKind | null {
	if (context.kind == "monster") return creatureKind(api);
	if (context.kind == "item" && itemary) return itemKind(itemary);
	return null;
}

/**
 * A note only holds the entry in its frontmatter if its flag is true; with
 * `inline`, the entry is the note's first code block.
 */
export function inFrontmatter(frontmatter: Record<string, unknown> | undefined, kind: EntryKind): boolean {
	const flag = frontmatter?.[kind.flag];
	return !(typeof flag == "string" && flag.trim().toLowerCase() == "inline");
}
