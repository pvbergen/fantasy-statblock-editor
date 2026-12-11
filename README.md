# Fantasy Statblock Editor

Edit [Fantasy Statblocks](https://github.com/javalent/fantasy-statblocks) visually in Obsidian: click a part of a rendered statblock and change the frontmatter behind it. The frontmatter stays the single source of truth; you can still edit it directly.

Desktop only. Monsters only for now (D&D and Daggerheart layouts); items are easier to manage in the frontmatter.

Requires a Fantasy Statblocks build with the editor API (`registerMenuItems`, `onRender`, `getLayouts`, `getCreaturePath`, `getExtensions` and the `data-statblock-*` attributes), see [pvbergen/fantasy-statblocks](https://github.com/pvbergen/fantasy-statblocks) branch `feature/itemary`.

## Usage

1. Open the note in the **editing view** (Live Preview): its statblocks are editable right away (dashed outline and a toolbar). In the reading view, use the statblock's ⋮ menu → **Edit statblock**. The setting *Edit in the editing view* turns the automatic start off.
2. Hover to see the parts you can edit, click one. An editor opens beside the statblock with the **stored fields** that part shows, not the rendered text: the type line opens `size`, `type`, `subtype` and `alignment`; the HP line opens `hit_points` (the field the note uses; the layout's own field is `hp`); the 2024 ability block opens `stats` and `saves`. Further fields a line's code reads (e.g. `legendary` for initiative) only appear when the note uses them.
3. **Enter** saves (only the fields you changed) and closes the editor, wherever the focus is in the editor; in multi-line fields Enter adds a line break and **Ctrl/Cmd+Enter** saves. **Esc** cancels. Changes show on the statblock while you type; Cancel/Esc shows the saved state again.
4. **Add…** in the toolbar lists the parts of the layout that are hidden because their fields are empty (e.g. Bonus Actions, Legendary Actions), so you can fill them in.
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

1. **Editable fields declared in the layout.** Field detection scans callback code. A block option like `editFields: ["hit_points"]` (and a way to mark computed values) would make it exact, e.g. for code that builds field names dynamically.
2. ~~**Render event.**~~ Done: `api.onRender()` (used for edit mode in the editing view). Could also keep the selected block highlighted across re-renders.
3. **Raw creature with path.** `getCreatureSource(name)` returning the unmerged definition and its note; the editor currently re-reads the note itself.
4. **Items.** `ItemAPI` equivalents of `getCreaturePath`/`getExtensions`, if items get an editor later.
5. **Spell entries.** Tag rendered spell lines with their index (like `data-statblock-trait`), to jump to the clicked line.

Found along the way (a bug, not an extension): when an *ancestor* of a rendered creature changes, `StatBlockRenderer` sets `this.monster` to the ancestor (`fantasy-statblocks:bestiary:creature-added` handler in `src/view/statblock.ts`), so the statblock may show the parent until the note is reopened.
