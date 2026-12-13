/** Inputs with choices from the layout: `"input": "select"` and `"multiselect"` with `"options"`. */
import { matchCase } from "./dnd5e";
import { FieldBase, isPlaceholder, type EditorHost } from "./field-editors";

/**
 * A choice written in the casing the vault uses for this field: like the
 * note's value, else lowercase (or as in the layout with `keepCase`).
 * Numbers stay numbers.
 */
function vaultCase(choice: string | number, example: unknown, keepCase = false): string | number {
	if (typeof choice == "number") return choice;
	if (typeof example == "string" && example.trim()) return matchCase(choice, example);
	return keepCase ? choice : matchCase(choice, "x");
}

const same = (a: unknown, b: unknown) => String(a).trim().toLowerCase() == String(b).trim().toLowerCase();

/** Value of the "Other…" choice (`"other": true`). */
const OTHER = "other";

/**
 * One of the layout's options; a different value in the note stays
 * selectable. With `"other": true`, "Other…" takes an own value.
 */
export class SelectEditor extends FieldBase {
	private select: HTMLSelectElement;
	private values: (string | number)[] = [];
	private otherInput: HTMLInputElement | null = null;

	constructor(parent: HTMLElement, host: EditorHost, field: string) {
		super(parent, host, field);
		const options = this.config.options ?? [];
		this.select = this.inputEl.createEl("select", { cls: "dropdown sbe-choice" });
		this.select.createEl("option", { text: "—", value: "" });
		// A template placeholder ("range") counts as empty.
		const initial = this.initial;
		const current = initial == null || typeof initial == "object" || isPlaceholder(initial, this.config) ? "" : initial;
		let selected = "";
		const add = (text: string, value: string | number) => {
			const index = this.values.push(value) - 1;
			this.select.createEl("option", { text, value: String(index) });
			if (current !== "" && same(value, current)) selected = String(index);
		};
		for (const option of options) {
			// The note's own spelling wins over the layout's.
			const value = current !== "" && same(option, current) ? current : vaultCase(option, current, this.config.keepCase);
			add(String(option), value as string | number);
		}
		if (this.config.other) {
			this.select.createEl("option", { text: "Other…", value: OTHER });
			const input = this.inputEl.createEl("input", { type: "text", cls: "sbe-choice-other" });
			input.placeholder = "Own value";
			this.otherInput = input;
			// A value that isn't one of the options is an own value.
			if (current !== "" && selected == "") {
				input.value = String(current);
				selected = OTHER;
			}
			const toggle = () => input.toggle(this.select.value == OTHER);
			this.select.addEventListener("change", () => {
				toggle();
				if (this.select.value == OTHER) input.focus();
			});
			toggle();
		} else if (current !== "" && selected == "") {
			add(String(current), current as string | number);
		}
		this.select.value = selected;
		this.otherInput?.toggle(selected == OTHER);
		this.finish();
	}

	protected read(): unknown {
		if (this.select.value == OTHER && this.otherInput) {
			const text = this.otherInput.value.trim();
			if (text) return String(this.initial ?? "").trim() == text ? this.initial : text;
		}
		if (this.select.value == "" || this.select.value == OTHER) {
			// Nothing chosen: keep an empty value (or placeholder) as it was.
			const empty = this.initial == null || this.initial === "" || isPlaceholder(this.initial, this.config);
			return empty ? this.initial : undefined;
		}
		return this.values[Number(this.select.value)];
	}
}

/** Several of the layout's options (e.g. creature types), plus own values with `"other": true`. */
export class MultiSelectEditor extends FieldBase {
	private selected: string[];
	private chipsEl: HTMLElement;
	private asList: boolean;
	private readonly options: string[];

	constructor(parent: HTMLElement, host: EditorHost, field: string) {
		super(parent, host, field);
		this.options = (this.config.options ?? []).map(String);
		const initial = this.initial;
		// Lists stay lists; a comma-separated text stays text.
		this.asList = Array.isArray(initial) || !hasText(initial);
		this.selected = (Array.isArray(initial) ? initial : String(initial ?? "").split(/\s*,\s*/))
			.map((t) => String(t ?? "").trim())
			.filter(Boolean);
		this.chipsEl = this.inputEl.createDiv("sbe-types");
		if (this.config.other) {
			const other = this.inputEl.createEl("input", { type: "text", cls: "sbe-type-other" });
			other.placeholder = "Other, Enter to add";
			other.setAttr("data-sbe-enter", "local");
			other.addEventListener("keydown", (evt) => {
				if (evt.key != "Enter") return;
				evt.preventDefault();
				const value = other.value.trim();
				if (value && !this.has(value)) this.selected.push(value);
				other.value = "";
				this.draw();
			});
		}
		this.draw();
		this.finish();
	}

	private has(value: string) {
		return this.selected.some((t) => same(t, value));
	}

	private draw() {
		const el = this.chipsEl;
		el.empty();
		const example = this.selected[0];
		const own = this.selected.filter((t) => !this.options.some((o) => same(o, t)));
		for (const value of [...this.options, ...own]) {
			const on = this.has(value);
			const chip = el.createEl("button", { text: value, cls: "sbe-type" });
			chip.toggleClass("is-active", on);
			chip.setAttr("aria-pressed", String(on));
			chip.addEventListener("click", (evt) => {
				evt.preventDefault();
				if (this.has(value)) this.selected = this.selected.filter((t) => !same(t, value));
				else this.selected.push(String(vaultCase(value, example, this.config.keepCase)));
				this.draw();
			});
		}
		el.dispatchEvent(new Event("input", { bubbles: true }));
	}

	protected read(): unknown {
		if (!this.selected.length) {
			const empty = this.initial == null || this.initial === "" || (Array.isArray(this.initial) && !this.initial.length);
			return empty ? this.initial : undefined;
		}
		return this.asList ? [...this.selected] : this.selected.join(", ");
	}
}

function hasText(value: unknown) {
	return typeof value == "string" && value.trim() != "";
}
