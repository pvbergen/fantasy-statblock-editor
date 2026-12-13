# Fantasy Statblock Editor

Edit [Fantasy Statblocks](https://github.com/javalent/fantasy-statblocks) visually in Obsidian: click a part of a rendered statblock and change the frontmatter behind it. The frontmatter stays the single source of truth; you can still edit it directly.

Desktop only. Creatures (D&D and Daggerheart) and, with the [Fantasy Statblock Itemary](https://github.com/pvbergen/fantasy-statblock-itemary), items.

Requires Fantasy Statblocks with the plugin API, version 1 (`pluginApiVersion`). Until it's part of a Fantasy Statblocks release, install the `develop` branch of [pvbergen/fantasy-statblocks](https://github.com/pvbergen/fantasy-statblocks/tree/develop). Without it the plugin shows a notice and stays inactive.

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
- Notes in read-only folders (setting; default `5-Compendium/Systems/DND-CLI/`) are never edited. Make a note that extends the creature instead, or add fields in a code block (below).

### Data in the code block

Statblocks can be written into the code block itself, completely (`name:`, `extends:`, `traits+:` …) or on top of a creature (`creature: Goblin` plus `name:` or `hp:`). The editor edits both:

- A field set in the code block is changed there (marked *code block*); *use …'s* removes it from the code block.
- Other fields go to the creature's note. Without an editable note (a creature only in the code block, or a book creature), they go into the code block.
- Only changed keys are rewritten; the rest of the code block keeps its formatting, also inside callouts. Layout options like `columns` stay.
- `name` can be changed if the code block sets it (it doesn't rename a creature that notes refer to).
- If the code block was changed in the meantime, saving stops and asks to open the editor again.

Without `getSection` in the render context, code block fields stay read-only.

### Layout settings (`editor` in the layout JSON)

How the editor shows a field and which calculations help with it is part of the layout, next to what the layout renders. Fantasy Statblocks ignores the extra keys and keeps them when you edit the layout in its settings. (Duplicating a layout keeps only its blocks, like its CSS settings.)

```json
{
  "name": "DnD 2024 Monster",
  "editor": {
    "system": "dnd5e",
    "fields": {
      "size": { "input": "select", "options": ["Tiny", "Small", "Medium", "Large", "Huge", "Gargantuan"] },
      "type": { "input": "multiselect", "options": ["Aberration", "Beast", "…"], "other": true },
      "hp": { "label": "Hit points", "with": ["hit_dice"], "helper": "dnd5e.hitPoints" },
      "actions": { "related": ["bonus_actions", "reactions", "legendary_actions"] }
    }
  },
  "blocks": [
    { "type": "property", "properties": ["ac"], "editor": { "add": ["ac_class"] } }
  ]
}
```

- `system`: the game system whose calculations the layout uses: `dnd5e`, `daggerheart` or none.
- `fields`, per frontmatter field (on the layout, or on a block for that block only):
  - `label`: shown instead of the field name.
  - `input`: `text`, `textarea`, `lines`, `select`, `multiselect`, `checkbox`, `image`, `entries`, `spells`, `scores`, `yaml`, `traits`, or a system's input (`dnd5e.saves`, `dnd5e.skills`, `daggerheart.experiences`). Without it, the block type decides (traits, table → scores, saves/spells → entries, image) and then the value.
  - `options` (select, multiselect; numbers stay numbers), `other` (own values: multiselect adds them as choices, select offers "Other…" with a text field), `keepCase` (new choices written as in `options`, e.g. "Very Close", instead of lowercase; a note's own spelling always stays).
  - `placeholders`: template values that count as empty and are flagged, e.g. `["range", "X/Y"]`.
  - `kinds` (traits): kinds written after the entry's name, shown as a dropdown: `["Passive", "Action", "Reaction"]` turns "Parry - Reaction" into "Parry" + Reaction. `kindSeparator` (default `" - "`).
  - `folder`: image folder to pick from, or the spell notes to link (else the plugin settings).
  - `with`: fields edited together with this one, shown right after it.
  - `related`: lists *Add from another creature…* also searches.
  - `onlyIfSet`: only shown if the note or a parent has the key (old flags).
  - `note`: text under the input. `helper`: a system calculation (below). `averages: false`: no dice averages in this field.
- Blocks: `editor.add` adds fields to the block's editor; `editor.fields` overrides the layout's settings for the block.

Layouts without `editor` use the defaults of the system chosen in the settings (*System for other layouts*); item layouts use that system's item defaults. They're in `presets/` (`dnd5e.json`, `daggerheart.json`, `dnd5e-item.json`, `daggerheart-item.json`), in the same format, and are a good start to copy into a layout.

### Items

Itemblocks (rendered by the [Fantasy Statblock Itemary](https://github.com/pvbergen/fantasy-statblock-itemary)) are edited like creatures: item notes (`itemblock: true`), fields in `itemblock` code blocks, `extends` between items, *Add from another item…* for properties and features. The item layouts' `editor` settings are part of the itemary's layouts (edit them in its settings). Defaults:

- D&D (`dnd5e-item`): type and rarity as dropdowns, attunement and description with notes, properties (`traits`), image.
- Daggerheart (`daggerheart-item`): tier, category, trait, range and burden as dropdowns; damage and thresholds checked (below).

Items with `itemblock: inline` live in their note's code block; edit them there.

### Daggerheart

For layouts with `"system": "daggerheart"`. Nothing is calculated or suggested from the tier: the numbers stay yours. The editor helps with how values are written:

- **Features** show their kind (Passive, Action, Reaction) as a dropdown next to the name; it's written as before ("Parry - Reaction"). Features without a kind are flagged.
- **Type, range, tier** are dropdowns (`dh_type`, `dh_range`, `dh_tier`); type and item category take own values ("Other…", e.g. "Signature Weapon").
- **Experiences** (`daggerheart.experiences`): one row per experience with its bonus, written back as "Swordplay +3, Etiquette +2".
- **Checks** (`daggerheart.thresholds`, `daggerheart.damage`, `daggerheart.attackModifier`): thresholds as `8/15` (Major lower than Severe, or `None`); damage with dice and type (`2d6+3 phy`, `d8 mag`, `5 phy`, `d8+5 (Physical)`); attack modifier with a sign (`2` → `+2`).
- **Template leftovers** of the monster template (`range`, `X/Y`, `XdY+Z phy/mag`, `name`) are flagged and count as empty in dropdowns.
- The attack line (`dh_attack`) edits range and damage with it.

### D&D 5e helpers

For layouts with `"system": "dnd5e"` (the default for layouts without settings). The calculations are named in the layout (`helper`, `input`), so other layouts can use them too. They suggest; nothing changes unless you click or save:

- **Saves** (`dnd5e.saves`): a checkbox per ability; checking fills in modifier + proficiency bonus (from CR). A *calc* link appears when a stored value differs from the calculation, e.g. after changing stats or CR. In the ability block, saves follow the stats you're typing.
- **Skills** (`dnd5e.skills`): listed with *Proficient*/*Expertise*; *Add skill…* adds one with its calculated value. Misspelled skills are flagged with a suggestion (*Atletics → Athletics*).
- **Hit points** (`dnd5e.hitPoints`, `dnd5e.hitDice`): hit dice for size and CON from a number of dice (18 → `18d8 + 72`), and `hp` from the hit dice (filled in together when you use the suggested hit dice) in the vault's format `153 | 90 - 216` (average | range).
- **Senses** (`dnd5e.passivePerception`): `passive Perception` from the Perception skill, else Wisdom.
- **Actions and traits:** attack bonus and save DC per ability above the list; click one to insert it at the cursor. Spells show the spell save DC and attack bonus for Int/Wis/Cha.
- **Dice averages:** when saving edited D&D traits and text blocks, `(2d10)` → `11 (2d10)` and `2d8 + 4` → `13 (2d8 + 4)` (rounded down like the books). Wrong averages are flagged with *Fix*. Dice in `inline code` (dice rollers), without a count (`d20`), after DC or level, and in fields with `"averages": false` are left alone. Systems without averages (Daggerheart) never get them.
- **Size and alignment** are dropdowns, **type** is a set of toggles for the creature types plus your own (e.g. `elf`); the choices come from the layout (`select`, `multiselect`). Values are written lowercase like the vault's notes (or in the note's casing), types as a list.
- **Skills** are kept in alphabetical order when you add or rename one.
- **Spells** you add or edit are linked to the spell notes when saving (setting *Spell notes*), in the books' format `[Fire Bolt](…/spells/fire-bolt-xphb.md)`. "Firebolt" finds "Fire Bolt"; the 2024 version wins if a spell exists twice. Spells without a note are listed.
- **Images:** *Choose…* opens a search over the image folder (setting *Image folder*), newest first, with thumbnails; the editor shows a preview.
- **Armor description** (`ac_class`, shown as "AC 18 (natural armor)") is offered next to AC (`"with": ["ac_class"]`).
- **Legendary** is calculated, not stored: Legendary Actions or a trait starting with "Legendary Resistance". The name editor says whether and why a creature counts as legendary (`dnd5e.legendary`). The layout marks it next to the name (see `scratch/layout-legendary.py` in the vault project).
- **Template leftovers** like `XX`, `+X`, `YdZ`, `name 2` or `desc` are flagged.

Existing formats are kept: saves and skills as `- CON: 7`, `- name: CON / desc: 7`, a map or text, in the note's order and casing.

### Copying traits and actions from other creatures

*Add from another creature…* below a list searches every creature in the bestiary, including the imported books, by entry, creature or list name. A list searches itself first, then the lists the layout names in `related`: in the D&D defaults, actions, bonus actions, reactions, legendary, mythic and lair actions search each other, so e.g. an action can become a legendary action. The chosen entry is added as a new one; adapt its text (e.g. "the dragon") afterwards.

### Reordering traits and actions

Use the arrows to move entries. Moving the note's own entries just reorders them. If an order needs inherited entries to move (e.g. a new action before the parent's), the editor says so and copies the list into the note: the parent's entries are removed with `actions-` and added again with `actions+` in the new order, so later changes to the parent no longer reach them. Entries the parent adds with `actions+` always come first; such orders can't be saved.

### What's read-only

- `name` of a creature in a note: code blocks refer to the creature by name.
- Code block fields, if Fantasy Statblocks can't say where the code block is.
- Creatures defined only in the plugin settings or the SRD, unless a code block adds fields to them.

### Where new keys go

New keys go before the keys in the setting *Keys that stay last* (default `dh_*`, then `qty`), so they land where the vault's notes keep them. Existing keys keep their position. Obsidian rewrites the frontmatter when saving (`processFrontMatter`), so quoting and line breaks may change.

## How it finds the fields

Fantasy Statblocks tags every rendered block with its layout block id. The editor looks the block up in the layout and takes its `properties` plus every `monster.<field>` / `monster["field"]` that its callback, JavaScript code or conditions read, then adds the block's `editor.add` and the fields' `with`. Fields the code only assigns (`monster.pb = …`) are treated as computed. Blocks without any such field (pure JavaScript output) can't be edited.

## Development

```sh
npm install
npm test        # pure logic (fields, traits, values) in Node
npm run build   # typecheck + main.js
```

Copy `main.js`, `manifest.json` and `styles.css` to `<vault>/.obsidian/plugins/fantasy-statblock-editor/`.

## Further Fantasy Statblocks API extensions

Noted during development; not needed for the first version.

1. ~~**Editable fields declared in the layout.**~~ Done in the editor without changing Fantasy Statblocks: blocks and layouts carry an `editor` key (see *Layout settings*).
2. ~~**Render event.**~~ Done: `api.onRender()` (used for edit mode in the editing view). Could also keep the selected block highlighted across re-renders.
3. **Raw creature with path.** `getCreatureSource(name)` returning the unmerged definition and its note; the editor currently re-reads the note itself.
4. ~~**Items.**~~ Done: items render through Fantasy Statblocks' plugin API with the itemary as their store; the editor gets paths, extensions, layouts and items for *Add from another item…* from the itemary's API.
5. **Spell entries.** Tag rendered spell lines with their index (like `data-statblock-trait`), to jump to the clicked line.

## Releasing

```
npm version patch      # or minor: updates package.json, manifest.json, versions.json, commits and tags
git push --follow-tags # the "Release" workflow tests, builds and publishes the release
```

Install a release with [BRAT](https://github.com/TfTHacker/obsidian42-brat) until the plugin is in the community list.
