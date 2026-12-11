/**
 * Links spell names to spell notes, in the format the imported books use:
 * `[Fire Bolt](5-Compendium/Systems/DND-CLI/spells/fire-bolt-xphb.md)`.
 */

export interface SpellNote {
	/** Display name, e.g. "Fire Bolt". */
	name: string;
	/** Vault path of the note. */
	path: string;
}

/** Spell notes by normalized name ("firebolt"). */
export type SpellIndex = Map<string, SpellNote>;

/** "Fire Bolt", "fire-bolt", "Firebolt" → "firebolt". */
export function spellKey(name: string): string {
	return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Builds the index. Several notes for one spell (e.g. 2014 and 2024 books):
 * the one whose path matches `preferred` wins (default: the 2024 rules).
 */
export function buildSpellIndex(notes: SpellNote[], preferred = /-xphb\.md$/): SpellIndex {
	const index: SpellIndex = new Map();
	for (const note of notes) {
		const key = spellKey(note.name);
		const existing = index.get(key);
		if (!existing || (!preferred.test(existing.path) && preferred.test(note.path))) index.set(key, note);
	}
	return index;
}

export function spellLink(note: SpellNote): string {
	return `[${note.name}](${note.path.replace(/ /g, "%20")})`;
}

/** Splits at commas outside brackets and parentheses. */
function splitList(text: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (c == "(" || c == "[") depth++;
		else if ((c == ")" || c == "]") && depth > 0) depth--;
		else if (c == "," && depth == 0) {
			parts.push(text.slice(start, i));
			start = i + 1;
		}
	}
	parts.push(text.slice(start));
	return parts;
}

export interface LinkResult {
	text: string;
	/** Spells that got a link. */
	linked: string[];
	/** Items without a matching spell note. */
	unknown: string[];
}

/**
 * Links a comma-separated spell list: "fireball, mage armor (self only)" →
 * "[Fireball](…), [Mage Armor](…) (self only)". Linked items stay as they are.
 */
export function linkSpellList(text: string, index: SpellIndex): LinkResult {
	const linked: string[] = [];
	const unknown: string[] = [];
	const parts = splitList(text).map((part) => {
		const m = part.match(/^(\s*)(.*?)(\s*)$/s)!;
		const [, lead, item, trail] = m;
		if (!item || /\]\(|\[\[/.test(item)) return part;
		// Name, then optional notes: "Mage Armor (self only)", "Fly*".
		const parsed = item.match(/^([^(*]+?)(\s*[(*].*)?$/s);
		if (!parsed) return part;
		const [, name, rest = ""] = parsed;
		const note = index.get(spellKey(name));
		if (!note) {
			unknown.push(name.trim());
			return part;
		}
		linked.push(note.name);
		return `${lead}${spellLink(note)}${rest}${trail}`;
	});
	return { text: parts.join(","), linked, unknown };
}

/**
 * Links the spells of a `spells` value: values of `{level: list}` entries and
 * strings like "At will: fireball". Intro text (no short "label:" prefix) is
 * left alone. `skip(i)` leaves entry i unchanged (e.g. untouched entries).
 */
export function linkSpellEntries(value: unknown, index: SpellIndex, skip: (i: number) => boolean = () => false): {
	value: unknown;
	linked: string[];
	unknown: string[];
} {
	const linked: string[] = [];
	const unknown: string[] = [];
	const link = (text: string) => {
		const result = linkSpellList(text, index);
		linked.push(...result.linked);
		unknown.push(...result.unknown);
		return result.text;
	};
	if (!Array.isArray(value)) return { value, linked, unknown };
	const result = value.map((entry, i) => {
		if (skip(i)) return entry;
		if (typeof entry == "string") {
			const m = entry.match(/^([^:]{1,30}):(\s*)(.+)$/s);
			return m ? `${m[1]}:${m[2]}${link(m[3])}` : entry;
		}
		if (entry != null && typeof entry == "object" && !Array.isArray(entry)) {
			const [key, list] = Object.entries(entry)[0] ?? [];
			if (key != null && typeof list == "string") return { [plainLevel(key)]: link(list) };
		}
		return entry;
	});
	return { value: result, linked, unknown };
}

/** The layout sets spell levels in italics: "_At will_" → "At will". */
export function plainLevel(level: string): string {
	const m = level.trim().match(/^([_*]{1,2})(.+)\1$/s);
	return m ? m[2].trim() : level.trim();
}
