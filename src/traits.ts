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

/** Entries a parent adds with `P+`: Fantasy Statblocks always shows them; a child can't change or remove them. */
export function isFixed(row: TraitRow): boolean {
	return row.origin != null && !row.origin.own && row.origin.key == "+";
}

/** Can rows i and i+1 swap places? Any two rows can; see planTraitRows. */
export function canSwap(rows: TraitRow[], i: number): boolean {
	return i >= 0 && i + 1 < rows.length;
}

export interface TraitPlan {
	/** Frontmatter changes; `undefined` deletes a key. */
	changes: Record<string, Trait[] | undefined>;
	/**
	 * The order needed copying the list into the note: inherited entries are
	 * removed with `P-` and added again with `P+` (or the whole list goes to
	 * `P` without a parent), so they no longer follow the parent.
	 */
	copied: boolean;
	/** The order can't be stored, e.g. inherited `P+` entries moved. */
	impossible: boolean;
}

/**
 * Plans the trait keys for the rows in their displayed order. Small edits go
 * to `P`/`P+`/`P-`/`P~` (see applyTraitRows); if the resulting order differs
 * from the rows' order, the list is copied into the note.
 * @param ancestors The creature's ancestors, nearest first. Without them the
 *   order can only be checked for creatures without a parent.
 */
export function planTraitRows(
	own: Creature,
	property: string,
	rows: TraitRow[],
	hasParent: boolean,
	ancestors: Creature[] = []
): TraitPlan {
	const changes = incrementalChanges(own, property, rows, hasParent);
	if (hasParent && !ancestors.length) return { changes, copied: false, impossible: false };
	// Fixed entries stay as they are, whatever was typed into them.
	const wanted = rows
		.filter((r) => isFixed(r) || (!r.deleted && r.trait.name.trim()))
		.map((r) => (isFixed(r) ? r.original!.name : r.trait.name.trim()));
	const shownOrder = (c: Record<string, unknown>) => {
		const next: Creature = { ...own };
		for (const [key, value] of Object.entries(c)) {
			if (value === undefined) delete next[key];
			else next[key] = value;
		}
		return resolveTraits([next, ...ancestors], property).map((t) => t.trait.name);
	};
	const same = (a: string[]) => JSON.stringify(a) == JSON.stringify(wanted);
	if (same(shownOrder(changes))) return { changes, copied: false, impossible: false };

	// Copy: the whole list in the wanted order.
	const entry = (row: TraitRow) => (sameTrait(row.original, row.trait) ? row.original! : clean(row.trait));
	const kept = rows.filter((r) => !r.deleted && r.trait.name.trim());
	const copy: Record<string, Trait[] | undefined> = {};
	const drop = (key: string) => {
		if (key in own) copy[key] = undefined;
	};
	if (!ancestors.length) {
		copy[property] = kept.map(entry);
		for (const key of ["+", "-", "~"]) drop(`${property}${key}`);
	} else {
		// Inherited `P+` entries are always shown first and can't be removed.
		const fixed = (r: TraitRow) => r.origin != null && !r.origin.own && r.origin.key == "+";
		const names = new Set(
			resolveTraits(ancestors, property)
				.filter((t) => t.origin.key != "+")
				.map((t) => t.trait.name)
		);
		copy[`${property}-`] = names.size ? [...names].map((name) => ({ name })) : undefined;
		if (!copy[`${property}-`]) drop(`${property}-`);
		const added = kept.filter((r) => !fixed(r)).map(entry);
		copy[`${property}+`] = added.length ? added : undefined;
		if (!added.length) drop(`${property}+`);
		drop(property);
		drop(`${property}~`);
	}
	return { changes: copy, copied: true, impossible: !same(shownOrder(copy)) };
}

/** The trait keys after editing; see planTraitRows. */
export function applyTraitRows(
	own: Creature,
	property: string,
	rows: TraitRow[],
	hasParent: boolean,
	ancestors: Creature[] = []
): Record<string, Trait[] | undefined> {
	return planTraitRows(own, property, rows, hasParent, ancestors).changes;
}

/**
 * Computes the own note's trait keys after editing.
 * @param own The edited creature's frontmatter (not modified).
 * @param rows The editor rows in their displayed order.
 * @param hasParent Whether the creature extends another one. New traits go
 *   to `P+` then (the vault's convention), else to `P`.
 * @returns The new value of each changed key; `undefined` means "delete it".
 */
function incrementalChanges(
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
		// Added by a parent with `P+`: always shown, `P~`/`P-` can't reach it.
		if (isFixed(row)) continue;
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

export interface CatalogTrait {
	trait: Trait;
	/** Name of the creature it comes from. */
	creature: string;
	/** The list it comes from, e.g. "bonus_actions". */
	property: string;
}

/**
 * All entries of one list (e.g. every creature's `actions`) to copy from,
 * including `P+`/`P~` entries. Identical entries are listed once; the
 * creature being edited is left out.
 */
export function traitCatalog(creatures: Creature[], property: string | string[], exclude?: string): CatalogTrait[] {
	const properties = Array.isArray(property) ? property : [property];
	const seen = new Set<string>();
	const catalog: CatalogTrait[] = [];
	for (const creature of creatures) {
		const name = String(creature.name ?? "");
		if (!name || name == exclude) continue;
		for (const list of properties) {
			for (const key of ["", "+", "~"]) {
				for (const { trait } of traitsOf(creature, `${list}${key}`)) {
					if (!String(trait.name ?? "").trim()) continue;
					const id = `${trait.name}\u0000${trait.desc ?? ""}`;
					if (seen.has(id)) continue;
					seen.add(id);
					catalog.push({ trait: { ...trait }, creature: name, property: list });
				}
			}
		}
	}
	// The list being edited first, then by name.
	const rank = (c: CatalogTrait) => properties.indexOf(c.property);
	return catalog.sort(
		(a, b) => rank(a) - rank(b) || a.trait.name.localeCompare(b.trait.name) || a.creature.localeCompare(b.creature)
	);
}

/**
 * Splits "Parry - Reaction" into name and kind when the kind is one of
 * `kinds` (case-insensitive) or, failing that, any last part after the
 * separator that looks like one word.
 */
export function splitKind(name: string, kinds: string[], separator = " - "): { base: string; kind: string } {
	// The separator with any spaces around it ("Parry -Reaction"), but not a hyphen inside a word.
	const sep = separator.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const match = name.match(new RegExp(`^(.*\\S)\\s+${sep}\\s*(\\S.*)$`));
	if (!match) return { base: name, kind: "" };
	const base = match[1];
	const kind = match[2].trim();
	const known = kinds.find((k) => k.toLowerCase() == kind.toLowerCase());
	if (known != null) return { base, kind };
	return /^[\p{L}]+$/u.test(kind) && base ? { base, kind } : { base: name, kind: "" };
}

/** "Parry" + "Reaction" → "Parry - Reaction"; without a kind just the name. */
export function joinKind(base: string, kind: string, separator = " - "): string {
	return kind.trim() ? `${base.trimEnd()}${separator}${kind.trim()}` : base;
}
