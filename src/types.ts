/**
 * The parts of the Fantasy Statblocks API and layout format this plugin uses.
 * Kept local so the plugin builds without the Fantasy Statblocks sources.
 */
import type { Menu } from "obsidian";

export type Creature = Record<string, unknown> & {
	name?: string;
	extends?: string | string[];
	path?: string;
};

export interface LayoutBlock {
	id: string;
	type: string;
	properties?: string[];
	nested?: LayoutBlock[];
	conditions?: { condition: string; nested: LayoutBlock[] }[];
	/** Block type "layout": id of the nested layout. */
	layout?: string;
	heading?: string;
	display?: string;
	headers?: string[];
	callback?: string;
	code?: string;
	text?: string;
	diceCallback?: string;
	conditioned?: boolean;
	/** Table: show modifiers, calculated by `modifier` code if set. */
	calculate?: boolean;
	modifier?: string | null;
}

export interface Layout {
	id: string;
	name: string;
	blocks: LayoutBlock[];
}

export interface StatblockRenderContext {
	kind: "monster" | "item";
	name: string;
	source: Creature;
	layout: Layout;
	sourcePath: string;
	params: Record<string, unknown>;
	containerEl: HTMLElement;
	/**
	 * Re-renders with unsaved changes; `null` shows the saved state again.
	 * `changes` are the creature's (note), `paramChanges` the code block's.
	 */
	preview?: (changes: Record<string, unknown> | null, paramChanges?: Record<string, unknown> | null) => Promise<void>;
	/** Lines of the code block in the note at `sourcePath` (from Fantasy Statblocks). */
	getSection?: () => { lineStart: number; lineEnd: number } | null;
	/** Shows blocks without data as placeholders (`.statblock-empty`). */
	setShowEmpty?: (show: boolean) => void;
}

export interface FantasyStatblocksApi {
	registerMenuItems?(
		callback: (menu: Menu, context: StatblockRenderContext) => void
	): () => void;
	/** Called for every rendered block; the returned function when it's removed. */
	onRender?(callback: (context: StatblockRenderContext) => void | (() => void)): () => void;
	getLayouts?(kind?: "monster" | "item"): Layout[];
	getCreaturePath?(name: string): string | null;
	getExtensions?(creature: Creature): Creature[];
	/** All creatures in the bestiary (notes and imported books). */
	getBestiaryCreatures?(): Creature[];
	getCreatureFromBestiary?(name: string): Creature | null;
	/** Replaces links with placeholders so YAML can parse them. */
	transformLinks?(source: string): string;
	/** Turns placeholders back into links. */
	stringifyLinks?(source: string): string;
}

declare global {
	interface Window {
		FantasyStatblocks?: FantasyStatblocksApi;
	}
}
