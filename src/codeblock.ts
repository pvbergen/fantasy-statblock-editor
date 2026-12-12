/**
 * Statblock data written in the code block itself: finding the block in its
 * note and changing single top-level keys, so the rest keeps its formatting.
 */
import { keyGroup } from "./values";

export interface BlockLocation {
	/** Line of the opening fence. */
	start: number;
	/** Line of the closing fence. */
	end: number;
	/** What precedes the fence on each line: indentation or "> " of a callout. */
	prefix: string;
}

const OPENING = /^((?:[ \t]*>)*[ \t]*)(`{3,}|~{3,})[ \t]*(statblock|itemblock)\b/;

/**
 * The statblock code block within a section of lines (`getSectionInfo`
 * gives the block itself, or e.g. the whole callout around it). Null if
 * there's no such block or several of them.
 */
export function locateBlock(lines: string[], section: { lineStart: number; lineEnd: number }): BlockLocation | null {
	const found: BlockLocation[] = [];
	for (let i = section.lineStart; i <= Math.min(section.lineEnd, lines.length - 1); i++) {
		const open = lines[i].match(OPENING);
		if (!open) continue;
		const [, prefix, fence] = open;
		const close = new RegExp(`^${escape(prefix.trimEnd())}[ \\t]*${fence[0]}{${fence.length},}[ \\t]*$`);
		let end = -1;
		for (let j = i + 1; j < lines.length; j++) {
			if (close.test(lines[j])) {
				end = j;
				break;
			}
		}
		if (end < 0) return null;
		found.push({ start: i, end, prefix });
		i = end;
	}
	return found.length == 1 ? found[0] : null;
}

/** The YAML between the fences, without the callout or indentation prefix. */
export function blockBody(lines: string[], at: BlockLocation): string[] {
	return lines.slice(at.start + 1, at.end).map((line) => unprefix(line, at.prefix));
}

/** The note's lines with a new body between the fences. */
export function replaceBody(lines: string[], at: BlockLocation, body: string[]): string[] {
	const prefix = at.prefix;
	const bare = prefix.trimEnd();
	const withPrefix = body.map((line) => (line.trim() ? prefix + line : bare));
	return [...lines.slice(0, at.start + 1), ...withPrefix, ...lines.slice(at.end)];
}

function unprefix(line: string, prefix: string): string {
	if (line.startsWith(prefix)) return line.slice(prefix.length);
	// Blank lines in callouts are often just ">".
	const bare = prefix.trimEnd();
	if (line.trimEnd() == bare || !line.trim()) return "";
	return line;
}

function escape(text: string) {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

interface KeySpan {
	key: string;
	/** First line (the `key:` line) and the line after the last one. */
	start: number;
	end: number;
}

const TOP_KEY = /^(?:"([^"]+)"|'([^']+)'|([^\s#\-"'][^:]*?))[ \t]*:(?:[ \t]|$)/;

/** Top-level keys and their lines (values, nested lists, comments up to the next key). */
export function keySpans(body: string[]): KeySpan[] {
	const spans: KeySpan[] = [];
	body.forEach((line, i) => {
		const m = line.match(TOP_KEY);
		if (!m) return;
		if (spans.length) spans[spans.length - 1].end = i;
		spans.push({ key: m[1] ?? m[2] ?? m[3], start: i, end: body.length });
	});
	return spans;
}

/**
 * Applies changes to the body: changed keys are rewritten in place,
 * removed ones (`undefined`) deleted, new ones inserted before the
 * `lastKeys` groups (like the frontmatter). Other lines stay as they are.
 */
export function patchBody(
	body: string[],
	changes: Record<string, unknown>,
	stringify: (key: string, value: unknown) => string,
	lastKeys: string[] = []
): string[] {
	let lines = [...body];
	for (const [key, value] of Object.entries(changes)) {
		const spans = keySpans(lines);
		const span = spans.find((s) => s.key == key);
		const text = value === undefined ? [] : stringify(key, value).replace(/\n+$/, "").split("\n");
		if (span) {
			// Keep blank lines that separate the key from the next one.
			let last = span.end;
			while (last > span.start + 1 && !lines[last - 1].trim()) last--;
			lines.splice(span.start, last - span.start, ...text);
		} else if (text.length) {
			const group = keyGroup(key, lastKeys);
			const before = spans.find((s) => keyGroup(s.key, lastKeys) > group);
			let at = before ? before.start : lines.length;
			// After the last key's own lines, not after trailing blank lines.
			if (!before) while (at > 0 && !lines[at - 1].trim()) at--;
			lines.splice(at, 0, ...text);
		}
	}
	return lines;
}

/** Replaces strings deep in a parsed value (e.g. to turn link placeholders back into links). */
export function mapStrings(value: unknown, fn: (text: string) => string): unknown {
	if (typeof value == "string") return fn(value);
	if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn));
	if (value && typeof value == "object") {
		return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, fn)]));
	}
	return value;
}
