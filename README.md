# Fantasy Statblock Editor

Edit [Fantasy Statblocks](https://github.com/javalent/fantasy-statblocks) visually in Obsidian: click a part of a rendered statblock and change the frontmatter behind it. The frontmatter stays the single source of truth; you can still edit it directly.

Desktop only. Monsters only for now (D&D and Daggerheart layouts); items are easier to manage in the frontmatter.

Requires a Fantasy Statblocks build with the editor API (`registerMenuItems`, `onRender`, `getLayouts`, `getCreaturePath`, `getExtensions` and the `data-statblock-*` attributes), see [pvbergen/fantasy-statblocks](https://github.com/pvbergen/fantasy-statblocks) branch `feature/itemary`.

## Usage

1. Open the note in the **editing view** (Live Preview): its statblocks are editable right away (dashed outline and a toolbar). In the reading view, use the statblock's ⋮ menu → **Edit statblock**. The setting *Edit in the editing view* turns the automatic start off.
2. Hover to see the parts you can edit, click one. An editor opens beside the statblock with the **stored fields** that part shows, not the rendered text: the type line opens `size`, `type`, `subtype` and `alignment`; the HP line opens `hp` (or `hit_points` in notes that use it) and `hit_dice`; the 2024 ability block opens `stats` and `saves`. Further fields a line's code reads (e.g. `legendary` for initiative) only appear when the note uses them.
3. **Enter** saves (only the fields you changed) and closes the editor, wherever the focus is in the editor; in multi-line fields Enter adds a line break and **Ctrl/Cmd+Enter** saves. **Esc** cancels. Changes show on the statblock while you type; Cancel/Esc shows the saved state again.
4. **Empty parts** of the layout (e.g. HP without hit points, Bonus Actions, Legendary Actions) appear dimmed in their place while editing, so you can click and fill them in. (With an older Fantasy Statblocks without `setShowEmpty`, the toolbar has an **Add…** menu instead.)
5. **Done** (or ⋮ → Stop editing) ends edit mode for that statblock.

### Inherited values (`extends`)

Each field shows where its value comes from: *this note*, *from Assassin (XMM)* (inherited), *code block* or *empty*.

- Changing an inherited value writes an override into this note. *use …'s* removes this note's value so the inherited one applies again. Clearing an inherited value writes an empty override.
- Trait lists (traits, actions, reactions, `dh_features` …) show the resolved list with each entry's origin:
  - editing an inherited entry writes it to `actions~` (Fantasy Statblocks 4.10.3: replaces the trait by name, keeps its position);
  - deleting an inherited entry adds its name to `actions-`;
  - renaming an inherited entry removes the old one (`actions-`) and adds the new one (`actions+`);
  - new entries go to `actions+` if the creature extends another one, else to `actions`;
  - own entries can be reordered within their list.
- Notes in read-only folders (setting; default `5-Compendium/Systems/DND-CLI/`) are never edited. Make a note that extends the creature instead.

### D&D 5e helpers

On by default (settings *D&D 5e helpers* and *Add dice averages*). They suggest; nothing changes unless you click or save:

- **Saves:** a checkbox per ability; checking fills in modifier + proficiency bonus (from CR). A *calc* link appears when a stored value differs from the calculation, e.g. after changing stats or CR. In the ability block, saves follow the stats you're typing.
- **Skills:** listed with *Proficient*/*Expertise*; *Add skill…* adds one with its calculated value. Misspelled skills are flagged with a suggestion (*Atletics → Athletics*).
- **Hit points:** hit dice for size and CON from a number of dice (18 → `18d8 + 72`), and `hp` from the hit dice (filled in together when you use the suggested hit dice) in the vault's format `153 | 90 - 216` (average | range).
- **Senses:** `passive Perception` from the Perception skill, else Wisdom.
- **Actions and traits:** attack bonus and save DC per ability above the list; click one to insert it at the cursor. Spells show the spell save DC and attack bonus for Int/Wis/Cha.
- **Dice averages:** when saving edited D&D traits and text blocks, `(2d10)` → `11 (2d10)` and `2d8 + 4` → `13 (2d8 + 4)` (rounded down like the books). Wrong averages are flagged with *Fix*. Dice in `inline code` (dice rollers), without a count (`d20`) and in Daggerheart fields (`dh_*`) are left alone.
- **Size and alignment** are dropdowns, **type** is a set of toggles for the creature types plus your own (e.g. `elf`). Values are written lowercase like the vault's notes (or in the note's casing), types as a list.
- **Skills** are kept in alphabetical order when you add or rename one.
- **Spells** you add or edit are linked to the spell notes when saving (setting *Spell notes*), in the books' format `[Fire Bolt](…/spells/fire-bolt-xphb.md)`. "Firebolt" finds "Fire Bolt"; the 2024 version wins if a spell exists twice. Spells without a note are listed.
- **Images:** *Choose…* opens a search over the image folder (setting *Image folder*), newest first, with thumbnails; the editor shows a preview.
- **Armor description** (`ac_class`, shown as "AC 18 (natural armor)") is always offered next to AC.
- **Legendary** is calculated, not stored: Legendary Actions or a trait starting with "Legendary Resistance". The name editor says whether and why a creature counts as legendary. The layout marks it next to the name (see `scratch/layout-legendary.py` in the vault project).
- **Template leftovers** like `XX`, `+X`, `YdZ`, `name 2` or `desc` are flagged.

Existing formats are kept: saves and skills as `- CON: 7`, `- name: CON / desc: 7`, a map or text, in the note's order and casing.

### Copying traits and actions from other creatures

*Add from another creature…* below a list searches every creature in the bestiary, including the imported books, by entry, creature or list name. Traits search traits; actions, bonus actions, reactions, legendary, mythic and lair actions search each other (the list being edited first), so e.g. an action can become a legendary action. The chosen entry is added as a new one; adapt its text (e.g. "the dragon") afterwards.

### Reordering traits and actions

Use the arrows to move entries. Moving the note's own entries just reorders them. If an order needs inherited entries to move (e.g. a new action before the parent's), the editor says so and copies the list into the note: the parent's entries are removed with `actions-` and added again with `actions+` in the new order, so later changes to the parent no longer reach them. Entries the parent adds with `actions+` always come first; such orders can't be saved.

### What's read-only

- `name`: code blocks refer to the creature by name.
- Fields set in the code block itself (other than `creature`/`layout`).
- Creatures that aren't defined in a note (SRD, settings, code-block-only statblocks).

### Where new keys go

New keys are inserted where the vault's notes keep them: general and D&D fields first, then `dh_*`, then `qty`. Existing keys keep their position. Obsidian rewrites the frontmatter when saving (`processFrontMatter`), so quoting and line breaks may change.

## How it finds the fields

Fantasy Statblocks tags every rendered block with its layout block id. The editor looks the block up in the layout and takes its `properties` plus every `monster.<field>` / `monster["field"]` that its callback, JavaScript code or conditions read. Fields the code only assigns (`monster.pb = …`) are treated as computed. Blocks without any such field (pure JavaScript output) can't be edited.

## Development

```sh
npm install
npm test        # pure logic (fields, traits, values) in Node
npm run build   # typecheck + main.js
```

Copy `main.js`, `manifest.json` and `styles.css` to `<vault>/.obsidian/plugins/fantasy-statblock-editor/`.

## Further Fantasy Statblocks API extensions

Noted during development; not needed for the first version.

1. **Editable fields declared in the layout.** Field detection scans callback code. A block option like `editFields: ["hp", "hit_dice"]` (and a way to mark computed values) would make it exact, e.g. for code that builds field names dynamically.
2. ~~**Render event.**~~ Done: `api.onRender()` (used for edit mode in the editing view). Could also keep the selected block highlighted across re-renders.
3. **Raw creature with path.** `getCreatureSource(name)` returning the unmerged definition and its note; the editor currently re-reads the note itself.
4. **Items.** `ItemAPI` equivalents of `getCreaturePath`/`getExtensions`, if items get an editor later.
5. **Spell entries.** Tag rendered spell lines with their index (like `data-statblock-trait`), to jump to the clicked line.

Found along the way (a bug, not an extension): when an *ancestor* of a rendered creature changes, `StatBlockRenderer` sets `this.monster` to the ancestor (`fantasy-statblocks:bestiary:creature-added` handler in `src/view/statblock.ts`), so the statblock may show the parent until the note is reopened.
