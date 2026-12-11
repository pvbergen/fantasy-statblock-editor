/** How the editor shows a field, and conversion between frontmatter and inputs. */
import type { LayoutBlock } from "./types";

export type FieldKind = "text" | "lines" | "stats" | "entries" | "yaml";

const ENTRY_FIELDS = new Set(["saves", "skillsaves", "spells"]);

export function fieldKind(field: string, block: LayoutBlock, value: unknown): FieldKind {
	if (field == "stats") return "stats";
	if (ENTRY_FIELDS.has(field) || ((block.type == "saves" || block.type == "spells") && block.properties?.[0] == field)) {
		return isEntries(value) ? "entries" : "yaml";
	}
	if (value == null || typeof value != "object") return "text";
	if (Array.isArray(value)) {
		if (value.every((v) => typeof v == "string" || typeof v == "number")) return "lines";
		if (isEntries(value)) return "entries";
	}
	return "yaml";
}

/** Lists of strings and `{key: value}` pairs, or a plain `{key: value}` map. */
function isEntries(value: unknown): boolean {
	if (value == null) return true;
	if (Array.isArray(value)) {
		return value.every(
			(v) =>
				typeof v == "string" ||
				(v != null && typeof v == "object" && !Array.isArray(v) && Object.keys(v).length == 1 && isScalar(Object.values(v)[0]))
		);
	}
	return typeof value == "object" && Object.values(value as object).every(isScalar);
}

function isScalar(v: unknown) {
	return v == null || ["string", "number", "boolean"].includes(typeof v);
}

/**
 * Text input → frontmatter value. Numbers become numbers (as YAML would
 * read them); `like` keeps booleans booleans.
 */
export function parseScalar(text: string, like?: unknown): string | number | boolean | undefined {
	const trimmed = text.trim();
	if (!trimmed.length) return undefined;
	if (typeof like == "boolean" && /^(true|false)$/i.test(trimmed)) return trimmed.toLowerCase() == "true";
	if (/^-?\d+(\.\d+)?$/.test(trimmed) && !/^-?0\d/.test(trimmed)) return Number(trimmed);
	return text.replace(/\s+$/, "");
}

export function formatScalar(value: unknown): string {
	return value == null ? "" : String(value);
}

export function linesFrom(value: unknown): string {
	if (Array.isArray(value)) return value.map(String).join("\n");
	return value == null ? "" : String(value);
}

export function linesTo(text: string): (string | number)[] | undefined {
	const lines = text
		.split("\n")
		.map((l) => l.trim())
		.filter((l) => l.length);
	if (!lines.length) return undefined;
	return lines.map((l) => {
		const v = parseScalar(l);
		return typeof v == "number" ? v : l;
	});
}

export const ABILITIES = ["Str", "Dex", "Con", "Int", "Wis", "Cha"];

export function statsFrom(value: unknown): string[] {
	const stats = Array.isArray(value) ? value : [];
	return ABILITIES.map((_, i) => formatScalar(stats[i]));
}

export function statsTo(values: string[]): (number | string)[] | undefined {
	if (values.every((v) => !v.trim())) return undefined;
	return values.map((v) => parseScalar(v) ?? 10) as (number | string)[];
}

/** One row of a list of entries: `key: value`, or plain text without key. */
export interface Entry {
	key: string;
	value: string;
}

export function entriesFrom(value: unknown): Entry[] {
	if (value == null) return [];
	if (Array.isArray(value)) {
		return value.map((v) => {
			if (v != null && typeof v == "object") {
				const [key, val] = Object.entries(v)[0] ?? ["", ""];
				return { key, value: formatScalar(val) };
			}
			return { key: "", value: formatScalar(v) };
		});
	}
	return Object.entries(value as object).map(([key, val]) => ({ key, value: formatScalar(val) }));
}

/**
 * Rows → frontmatter. A map stays a map (`saves: {con: 7}`) if it was one
 * and every row has a key; otherwise a list (`- con: 7`, `- "text"`).
 */
export function entriesTo(rows: Entry[], original: unknown): unknown {
	const kept = rows.filter((r) => r.key.trim() || r.value.trim());
	if (!kept.length) return undefined;
	if (original != null && typeof original == "object" && !Array.isArray(original) && kept.every((r) => r.key.trim())) {
		return Object.fromEntries(kept.map((r) => [r.key.trim(), parseScalar(r.value) ?? ""]));
	}
	return kept.map((r) => {
		const value = parseScalar(r.value) ?? "";
		return r.key.trim() ? { [r.key.trim()]: value } : value;
	});
}

/** Same value? (Order-sensitive, like YAML output.) */
export function sameValue(a: unknown, b: unknown): boolean {
	return JSON.stringify(a ?? null) == JSON.stringify(b ?? null);
}

/**
 * Position of a new key in the frontmatter, following the vault's order:
 * general and D&D fields, then `dh_*` fields, then `qty`.
 */
export function keyGroup(key: string): number {
	if (key == "qty") return 2;
	if (key.startsWith("dh_")) return 1;
	return 0;
}

/** Inserts or replaces keys of `frontmatter` in place, keeping the order. */
export function applyChanges(frontmatter: Record<string, unknown>, changes: Record<string, unknown>) {
	const entries = Object.entries(frontmatter);
	for (const [key, value] of Object.entries(changes)) {
		const i = entries.findIndex(([k]) => k == key);
		if (value === undefined) {
			if (i >= 0) entries.splice(i, 1);
		} else if (i >= 0) {
			entries[i] = [key, value];
		} else {
			// Before the first key of a later group, e.g. D&D fields before dh_*.
			const group = keyGroup(key);
			const at = entries.findIndex(([k]) => keyGroup(k) > group);
			entries.splice(at < 0 ? entries.length : at, 0, [key, value]);
		}
	}
	for (const key of Object.keys(frontmatter)) delete frontmatter[key];
	for (const [key, value] of entries) frontmatter[key] = value;
}
