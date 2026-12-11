import type { Creature, Layout, LayoutBlock } from "./types";

/** Block types that only arrange other blocks. */
const CONTAINER_TYPES = new Set(["group", "inline", "collapse", "ifelse", "layout"]);

/** Child blocks of a block, following nested layouts. */
export function childBlocks(block: LayoutBlock, layouts: Layout[]): LayoutBlock[] {
	if (block.type == "layout") {
		return layouts.find((l) => l.id == block.layout)?.blocks ?? [];
	}
	if (block.type == "ifelse") {
		return (block.conditions ?? []).flatMap((c) => c.nested ?? []);
	}
	return block.nested ?? [];
}

/** Finds a block by id in a layout, including nested blocks and layouts. */
export function findBlock(
	blocks: LayoutBlock[],
	id: string,
	layouts: Layout[],
	seen: Set<string> = new Set()
): LayoutBlock | null {
	for (const block of blocks) {
		if (block.id == id) return block;
		if (block.type == "layout") {
			if (!block.layout || seen.has(block.layout)) continue;
			seen.add(block.layout);
		}
		const found = findBlock(childBlocks(block, layouts), id, layouts, seen);
		if (found) return found;
	}
	return null;
}

/** All blocks that show data themselves (no groups), in layout order. */
export function leafBlocks(
	blocks: LayoutBlock[],
	layouts: Layout[],
	seen: Set<string> = new Set()
): LayoutBlock[] {
	const leaves: LayoutBlock[] = [];
	for (const block of blocks) {
		if (CONTAINER_TYPES.has(block.type)) {
			if (block.type == "layout") {
				if (!block.layout || seen.has(block.layout)) continue;
				seen.add(block.layout);
			}
			leaves.push(...leafBlocks(childBlocks(block, layouts), layouts, seen));
		} else {
			leaves.push(block);
		}
	}
	return leaves;
}

const ACCESS =
	/\b(?:monster|item)\s*(?:\.\s*([A-Za-z_$][\w$]*)|\[\s*(["'`])([^"'`]+)\2\s*\])(\s*=(?!=))?/g;

/**
 * Fields read in layout code (callbacks, JavaScript blocks, conditions).
 * Fields the code only assigns (`monster.pb = …`) are computed, not data.
 */
export function fieldsInCode(code: string | undefined): string[] {
	if (!code) return [];
	const read = new Set<string>();
	const assigned = new Set<string>();
	for (const match of code.matchAll(ACCESS)) {
		const field = match[1] ?? match[3];
		if (!field) continue;
		(match[4] ? assigned : read).add(field);
	}
	return [...read].filter((f) => !assigned.has(f));
}

/** Text of a block with `{{monster.field}}` placeholders. */
function fieldsInTemplate(text: string | undefined): string[] {
	if (!text) return [];
	return [...text.matchAll(/\{\{\s*(?:monster|item)\.([\w$]+)\s*\}\}/g)].map((m) => m[1]);
}

/**
 * Fields a block shows: its linked properties plus what its code reads.
 * Container blocks return the fields of all their children.
 */
export function fieldsOfBlock(block: LayoutBlock, layouts: Layout[]): string[] {
	const fields: string[] = [...(block.properties ?? [])];
	if (CONTAINER_TYPES.has(block.type)) {
		for (const child of leafBlocks([block], layouts)) {
			fields.push(...fieldsOfBlock(child, layouts));
		}
	}
	fields.push(
		...fieldsInCode(block.callback),
		...fieldsInCode(block.code),
		...fieldsInCode(block.diceCallback),
		...fieldsInTemplate(block.text)
	);
	for (const condition of block.conditions ?? []) {
		fields.push(...fieldsInCode(condition.condition));
	}
	return [...new Set(fields)].filter((f) => f.length);
}

/** Readable name of a field: `damage_immunities` → "Damage immunities". */
export function fieldLabel(field: string): string {
	const known: Record<string, string> = {
		ac: "Armor class",
		hp: "Hit points",
		cr: "Challenge rating",
		skillsaves: "Skills",
		dh_hp: "HP",
		dh_atk: "Attack modifier",
		dh_desc: "Description"
	};
	if (known[field]) return known[field];
	const words = field.replace(/^dh_/, "").replace(/[_-]+/g, " ").trim();
	return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Readable name of a block, for the editor's title and the "Add" menu. */
export function blockLabel(block: LayoutBlock, layouts: Layout[]): string {
	if (block.heading) return block.heading;
	if (block.display) return block.display;
	if (block.type == "heading" && block.properties?.includes("name")) return "Name";
	if (block.type == "subheading") return "Type line";
	if (block.type == "table" && block.properties?.includes("stats")) return "Ability scores";
	const fields = fieldsOfBlock(block, layouts);
	if (fields.includes("stats")) return "Ability scores";
	return fields.length ? fields.map(fieldLabel).join(", ") : block.type;
}

/** True if a value would be shown (Fantasy Statblocks' notion of "set"). */
export function hasValue(value: unknown): boolean {
	if (value == null) return false;
	if (typeof value == "string") return value.length > 0;
	if (Array.isArray(value)) return value.length > 0;
	if (typeof value == "number" || typeof value == "boolean") return true;
	if (typeof value == "object") return Object.keys(value as object).length > 0;
	return false;
}

/**
 * Blocks that aren't shown because none of their fields has a value, so
 * they can't be clicked. The editor offers them in its "Add" menu.
 */
export function hiddenBlocks(
	layout: Layout,
	layouts: Layout[],
	resolved: Creature,
	visibleIds: Set<string>
): LayoutBlock[] {
	return leafBlocks(layout.blocks, layouts).filter((block) => {
		if (visibleIds.has(block.id)) return false;
		if (block.type == "javascript" && !fieldsOfBlock(block, layouts).length) return false;
		const fields = fieldsOfBlock(block, layouts);
		if (!fields.length) return false;
		return !fields.some((f) => hasValue(resolved[f]));
	});
}
