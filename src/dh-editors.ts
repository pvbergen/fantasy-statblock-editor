/** Inputs for Daggerheart fields. */
import { setIcon } from "obsidian";
import { parseExperiences, writeExperiences, type Experience } from "./daggerheart";
import { FieldBase, type EditorHost, type Hint } from "./field-editors";

/** Experiences ("Swordplay +3, Etiquette +2") as rows of name and bonus. */
export class ExperiencesEditor extends FieldBase {
	private rows: Experience[];
	private readonly asList: boolean;
	private listEl: HTMLElement;

	constructor(parent: HTMLElement, host: EditorHost, field: string) {
		super(parent, host, field);
		this.asList = Array.isArray(this.initial);
		this.rows = parseExperiences(this.initial);
		this.listEl = this.inputEl.createDiv("sbe-experiences");
		const add = this.inputEl.createEl("button", { text: "Add experience", cls: "sbe-add" });
		add.addEventListener("click", (evt) => {
			evt.preventDefault();
			this.rows.push({ name: "", bonus: "+2" });
			this.draw();
			this.listEl.querySelector<HTMLInputElement>(".sbe-experience:last-child .sbe-experience-name")?.focus();
		});
		this.draw();
		this.finish();
	}

	private draw() {
		this.listEl.empty();
		this.rows.forEach((row, i) => {
			const el = this.listEl.createDiv("sbe-experience");
			const name = el.createEl("input", { type: "text", cls: "sbe-experience-name" });
			name.value = row.name;
			name.placeholder = "Experience";
			name.addEventListener("input", () => (row.name = name.value));
			const bonus = el.createEl("input", { type: "text", cls: "sbe-bonus" });
			bonus.value = row.bonus;
			bonus.placeholder = "+2";
			bonus.addEventListener("input", () => (row.bonus = bonus.value));
			const remove = el.createDiv("clickable-icon");
			setIcon(remove, "trash-2");
			remove.setAttr("aria-label", "Remove");
			remove.addEventListener("click", () => {
				this.rows.splice(i, 1);
				this.draw();
			});
		});
		this.listEl.dispatchEvent(new Event("input", { bubbles: true }));
	}

	protected read(): unknown {
		const value = writeExperiences(this.rows, this.asList);
		if (value === undefined) {
			const empty = this.initial == null || this.initial === "" || (Array.isArray(this.initial) && !this.initial.length);
			return empty ? this.initial : undefined;
		}
		// Unchanged entries keep the note's exact text (e.g. a trailing comma).
		const before = writeExperiences(parseExperiences(this.initial), this.asList);
		return JSON.stringify(value) == JSON.stringify(before) ? this.initial : value;
	}

	hints(): Hint[] {
		const missing = this.rows.filter((r) => r.name.trim() && !/^[+-]?\d+$/.test(r.bonus.trim())).map((r) => r.name.trim());
		return missing.length ? [{ text: `Without a bonus: ${missing.join(", ")}`, warn: true }] : [];
	}
}
