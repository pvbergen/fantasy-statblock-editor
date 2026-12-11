/**
 * Trait lists (traits, actions, dh_features …) across `extends`.
 *
 * Mirrors Fantasy Statblocks' resolution, from the farthest ancestor to the
 * creature itself:
 *   `P`  defines traits by name (overrides inherited ones in place),
 *   `P-` removes traits by name,
 *   `P~` replaces existing traits by name (ignored if missing),
 *   `P+` appends traits that are always shown.
 * Result: the named traits in order, then all `P+` traits.
 */
import type { Creature } from "./types";

export type Trait = Record<string, unknown> & { name: string; desc?: string };

export type TraitKey = "" | "+" | "-" | "~";

export interface TraitOrigin {
	/** Name of the creature that defines the shown version. */
	creature: string;
	/** True if that creature is the edited one. */
	own: boolean;
	/** Key suffix the trait is defined under. */
	key: TraitKey;
	/** Index in that key's list (own traits only). */
	index: number;
}

export interface ResolvedTrait {
	trait: Trait;
	origin: TraitOrigin;
}

/** Traits of one key, in the formats Fantasy Statblocks accepts. */
export function traitsOf(creature: Creature, key: string): { trait: Trait; index: number }[] {
	const list = creature[key];
	if (!Array.isArray(list)) return [];
	const traits: { trait: Trait; index: number }[] = [];
	list.forEach((entry, index) => {
		if (Array.isArray(entry) && entry.length >= 1) {
			traits.push({
				trait: { name: String(entry[0]), desc: entry.slice(1).join("") },
				index
			});
		} else if (entry && typeof entry == "object" && "name" in entry) {
			traits.push({ trait: entry as Trait, index });
		}
	});
	return traits;
}

/**
 * Resolves a trait list.
 * @param chain The creature and its ancestors, nearest first (as returned by
 *   the API's getExtensions); the first one is the edited creature.
 */
export function resolveTraits(chain: Creature[], property: string): ResolvedTrait[] {
	const named = new Map<string, ResolvedTrait>();
	const additive: ResolvedTrait[] = [];
	const ordered = [...chain].reverse();
	ordered.forEach((creature, i) => {
		const own = i == ordered.length - 1;
		const origin = (key: TraitKey, index: number): TraitOrigin => ({
			creature: String(creature.name ?? ""),
			own,
			key,
			index
		});
		for (const { trait, index } of traitsOf(creature, property)) {
			named.set(trait.name, { trait, origin: origin("", index) });
		}
		for (const { trait } of traitsOf(creature, `${property}-`)) {
			named.delete(trait.name);
		}
		for (const { trait, index } of traitsOf(creature, `${property}~`)) {
			if (named.has(trait.name)) {
				named.set(trait.name, { trait, origin: origin("~", index) });
			}
		}
		for (const { trait, index } of traitsOf(creature, `${property}+`)) {
			additive.push({ trait, origin: origin("+", index) });
		}
	});
	return [...named.values(), ...additive];
}

/** One row of the trait editor. */
export interface TraitRow {
	/** Where the shown trait comes from; null for new rows. */
	origin: TraitOrigin | null;
	/** The trait as it was when the editor opened. */
	original: Trait | null;
	/** The trait as edited. */
	trait: Trait;
	deleted: boolean;
}

export function rowsFor(resolved: ResolvedTrait[]): TraitRow[] {
	return resolved.map(({ trait, origin }) => ({
		origin,
		original: trait,
		trait: { ...trait },
		deleted: false
	}));
}

function sameTrait(a: Trait | null, b: Trait): boolean {
	return a != null && JSON.stringify(a) == JSON.stringify(b);
}

/** Can rows i and i+1 swap places? Only within the same list of the own note. */
export function canSwap(rows: TraitRow[], i: number): boolean {
	const a = rows[i];
	const b = rows[i + 1];
	if (!a || !b) return false;
	const listOf = (row: TraitRow) =>
		row.origin == null ? "new" : row.origin.own ? row.origin.key : null;
	const la = listOf(a);
	return la != null && la != "-" && la == listOf(b);
}

/**
 * Computes the own note's trait keys after editing.
 * @param own The edited creature's frontmatter (not modified).
 * @param rows The editor rows in their displayed order.
 * @param hasParent Whether the creature extends another one. New traits go
 *   to `P+` then (the vault's convention), else to `P`.
 * @returns The new value of each changed key; `undefined` means "delete it".
 */
export function applyTraitRows(
	own: Creature,
	property: string,
	rows: TraitRow[],
	hasParent: boolean
): Record<string, Trait[] | undefined> {
	const source = (key: TraitKey): unknown[] => {
		const value = own[`${property}${key}`];
		return Array.isArray(value) ? value : [];
	};
	/** Entries per key in the new order; null = removed. */
	const lists = new Map<TraitKey, unknown[]>();
	const touched = new Set<TraitKey>();
	const list = (key: TraitKey) => {
		if (!lists.has(key)) lists.set(key, [...source(key)]);
		return lists.get(key)!;
	};
	const removeByName: string[] = [];
	const modify = new Map<string, Trait>();
	const append: { key: TraitKey; trait: Trait }[] = [];

	// Own `P` and `P+` entries: rebuild in the displayed order.
	for (const key of ["", "+"] as TraitKey[]) {
		const shown = rows.filter((r) => r.origin?.own && r.origin.key == key);
		if (!shown.length) continue;
		const entries = source(key);
		const represented = new Set(shown.map((r) => r.origin!.index));
		const rebuilt: unknown[] = [];
		for (const row of shown) {
			if (row.deleted) continue;
			rebuilt.push(sameTrait(row.original, row.trait) ? entries[row.origin!.index] : clean(row.trait));
		}
		// Entries the editor doesn't show (e.g. removed again by `P-`) stay.
		entries.forEach((entry, i) => {
			if (!represented.has(i)) rebuilt.push(entry);
		});
		if (JSON.stringify(rebuilt) != JSON.stringify(entries)) {
			lists.set(key, rebuilt);
			touched.add(key);
		}
	}

	for (const row of rows) {
		const { origin, original, trait } = row;
		if (!origin) {
			if (!row.deleted && trait.name.trim()) {
				append.push({ key: hasParent ? "+" : "", trait: clean(trait) });
			}
			continue;
		}
		if (origin.own && origin.key != "~") continue;
		const changed = !sameTrait(original, trait);
		if (origin.own) {
			// A `~` entry modifies an inherited trait.
			if (!row.deleted && !changed) continue;
			list("~")[origin.index] = null;
			touched.add("~");
			if (original) removeByName.push(original.name);
			if (!row.deleted) {
				if (trait.name == original?.name) {
					list("~")[origin.index] = clean(trait);
					removeByName.pop();
				} else {
					append.push({ key: "+", trait: clean(trait) });
				}
			}
		} else if (row.deleted) {
			if (original) removeByName.push(original.name);
		} else if (changed && original) {
			if (trait.name == original.name) {
				modify.set(trait.name, clean(trait));
			} else {
				removeByName.push(original.name);
				append.push({ key: "+", trait: clean(trait) });
			}
		}
	}

	for (const name of removeByName) {
		const removed = list("-");
		if (!removed.some((t) => (t as Trait | null)?.name == name)) {
			removed.push({ name });
			touched.add("-");
		}
	}
	for (const [name, trait] of modify) {
		const modified = list("~");
		const i = modified.findIndex((t) => (t as Trait | null)?.name == name);
		if (i >= 0) modified[i] = trait;
		else modified.push(trait);
		touched.add("~");
	}
	for (const { key, trait } of append) {
		list(key).push(trait);
		touched.add(key);
	}

	const result: Record<string, Trait[] | undefined> = {};
	for (const key of touched) {
		const values = list(key).filter((t) => t != null) as Trait[];
		result[`${property}${key}`] = values.length ? values : undefined;
	}
	return result;
}

/** Drops empty optional fields the editor may have added. */
function clean(trait: Trait): Trait {
	const copy: Trait = { ...trait, name: trait.name.trim() };
	if (copy.desc == null || copy.desc === "") delete copy.desc;
	return copy;
}
