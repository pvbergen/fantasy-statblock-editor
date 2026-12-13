/**
 * Editor settings that live in the layout JSON, next to what the layout
 * renders. Fantasy Statblocks ignores the extra `editor` keys.
 *
 * Layout (all blocks):
 *   "editor": { "system": "dnd5e", "fields": { "size": { "input": "select", "options": [...] } } }
 * Block (overrides the layout for this block):
 *   "editor": { "add": ["ac_class"], "fields": { "ac_class": { "label": "Armor" } } }
 *
 * A layout without `editor` uses the preset of the default system
 * (`presets/*.json`, same format), so presets are what a layout would say.
 */
import dnd5ePreset from "../presets/dnd5e.json";
import daggerheartPreset from "../presets/daggerheart.json";
import dnd5eItemPreset from "../presets/dnd5e-item.json";
import daggerheartItemPreset from "../presets/daggerheart-item.json";
import type { Layout, LayoutBlock } from "./types";

/** How the editor shows and helps with one frontmatter field. */
export interface FieldConfig {
	/** Label in the editor (default: from the field name). */
	label?: string;
	/**
	 * Input: text, textarea, lines, select, multiselect, checkbox, image,
	 * entries, spells, scores, yaml, traits, or one of a system's inputs
	 * ("dnd5e.saves", "dnd5e.skills"). Default: from the block type and value.
	 */
	input?: string;
	/** Choices of select and multiselect. Numbers are written as numbers. */
	options?: (string | number)[];
	/**
	 * select, multiselect: write new choices as the options are written
	 * ("Very Close"), not lowercase. A note's own spelling is always kept.
	 */
	keepCase?: boolean;
	/** Template values that count as empty and are flagged (e.g. "range", "X/Y"). */
	placeholders?: string[];
	/**
	 * traits: kinds of entries, written after the name ("Parry - Reaction");
	 * the editor shows them as a dropdown.
	 */
	kinds?: string[];
	/** traits: between name and kind (default " - "). */
	kindSeparator?: string;
	/** Multiselect: own values can be added. */
	other?: boolean;
	/** image: folder to pick from; spells: folder with the notes to link. */
	folder?: string;
	/** traits: lists to copy entries from (the field itself is always searched). */
	related?: string[];
	/** Fields edited together with this one, shown right after it. */
	with?: string[];
	/** Only shown if the note (or a parent) has the key, e.g. an old flag. */
	onlyIfSet?: boolean;
	/** Note under the input. */
	note?: string;
	/** Calculation of the system that suggests values, e.g. "dnd5e.hitPoints". */
	helper?: string;
	/** Dice averages in this text (default: the system decides). */
	averages?: boolean;
}

export interface EditorConfig {
	/** Rules for calculations and helpers: "dnd5e", "daggerheart" or none. */
	system?: string;
	fields?: Record<string, FieldConfig>;
}

export interface BlockConfig {
	/** Fields this block edits besides the ones found in the layout. */
	add?: string[];
	fields?: Record<string, FieldConfig>;
}

/** Defaults per system; item layouts use `<system>-item`. */
export const PRESETS: Record<string, EditorConfig> = {
	dnd5e: dnd5ePreset as EditorConfig,
	daggerheart: daggerheartPreset as EditorConfig,
	"dnd5e-item": dnd5eItemPreset as EditorConfig,
	"daggerheart-item": daggerheartItemPreset as EditorConfig
};

export type ConfiguredLayout = Layout & { editor?: EditorConfig };
export type ConfiguredBlock = LayoutBlock & { editor?: BlockConfig };

/**
 * The layout's editor settings, or the preset of `fallback` if it has none
 * (`<fallback>-item` for item layouts).
 */
export function layoutConfig(layout: Layout, fallback: string | null, kind = "monster"): EditorConfig {
	const own = (layout as ConfiguredLayout).editor;
	if (own && typeof own == "object") return own;
	if (!fallback) return {};
	return (kind == "monster" ? PRESETS[fallback] : PRESETS[`${fallback}-${kind}`]) ?? {};
}

/** Settings of every field shown for a block: layout settings, then the block's. */
export class FieldSettings {
	constructor(
		readonly layout: EditorConfig,
		readonly block: BlockConfig = {}
	) {}

	get system(): string | null {
		return this.layout.system ?? null;
	}

	of(field: string): FieldConfig {
		return { ...this.layout.fields?.[field], ...this.block.fields?.[field] };
	}

	/**
	 * Fields to show, in order: the found ones plus the block's `add`, each
	 * followed by its `with` fields; `onlyIfSet` fields only if `isSet`.
	 */
	arrange(found: string[], isSet: (field: string) => boolean): string[] {
		const result: string[] = [];
		const visit = (field: string) => {
			if (result.includes(field)) return;
			if (this.of(field).onlyIfSet && !isSet(field)) return;
			result.push(field);
			for (const other of this.of(field).with ?? []) visit(other);
		};
		for (const field of [...found, ...(this.block.add ?? [])]) visit(field);
		return result;
	}
}

export function blockConfig(block: LayoutBlock): BlockConfig {
	const config = (block as ConfiguredBlock).editor;
	return config && typeof config == "object" ? config : {};
}
