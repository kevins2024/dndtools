# Linked (shared) spellbooks

Design and rules of the shared spellbook, written so the same feature can be built in the game. The code is
`engine/rules/5e/linkedSpellbook.js` (pure, no fs, browser-safe), `engine/rules/5e/spellSource.js` (where a
spell comes from) and the book branch of `getCharacterSpells` (`engine/rules/5e/characterSpells.js`). Tests:
`engine/test/linkedSpellbook.test.js`, `engine/test/spellSource.test.js`.

## What it is

In the campaign it is one magic item: a set of spellbooks marked with a yellow spine mark. _"Any spell
inscribed in any of the three books is instantly copied to the others. All three always share the same spell
list."_ (feature `pub_linked-spellbook`, homebrew). Today one set is in play, shared by Lenn, Kessara and Lyria
(`sb_1`); Elowenne has a book of her own (a set of one).

In data, the set is **one record** in `spellbooks.json` — `{ id, name, notes, spells: [{ name, level }] }` —
and every character in the set points at it with `spellbook_id`. There are no per-holder copies to keep in
step, so the books cannot drift apart.

## The rules

These are rules of **a spellbook**, not of sharing: they hold for every book record, whether one character
points at it or several. Elowenne's own book follows rules 1–6 exactly as the linked set does; "shared" only
adds that more than one holder reads the same record. Nothing in the engine counts holders, so there is no
separate path for an unshared book (`engine/test/linkedSpellbook.test.js` runs the single-holder case).

1. **A book holds only inscribed spells.** A spell is inscribed when the wizard _learned_ it: a level-up
   pick, a scroll or book copied in. A spell something **gives** is never written in a book: a species
   lineage (a Tiefling's Fire Bolt), a feat (Magic Initiate), a magic item, a house rule (Caster
   Prestidigitation), a class's always-prepared list (Hunter's Mark, Divine Smite), a subclass list, a
   Cleric's domain, a Paladin's oath, a Warlock's patron. Nobody wrote those in a book, so they are not shared.
   (`isInscribed(row)`.)
2. **What is given stays on the character.** Its own sheet keeps the row, with its source and its own free-cast
   counter (Speak with Animals, proficiency bonus times per Long Rest). A free-cast counter is one character's
   resource and must never be shared. (`ownGrantedRows(character)`.)
3. **Prepared is per character.** `prepared_spells` on each character lists what that character prepared from
   the book. Preparing never changes the book or another holder. (A Cleric, Druid, Paladin or Ranger on a book
   still prepares from their own class list; only a Wizard's list is the book.)
4. **A character sees the book plus its own granted spells.** If a granted spell has the same name as a book
   spell, the granted one is the one listed: it needs no preparing and does not count against a cap. This
   matches how the cantrip and prepared counts already treat it (`preparedStatus.js sheetSpells`).
5. **Learning writes to the book, once.** Any learned spell a holder gains goes into the one record (each name
   once, case-insensitive); every holder sees it at once. (`inscribe(book, spells)`.)
6. **Cantrips may be in a book for now.** A wizard's cantrips are listed in the book like any learned spell.
   Whether cantrips should be shared is open (see below).

## The engine API (`linkedSpellbook.js`)

| Function                         | Does                                                                                                                                                    |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `isInscribed(row)`               | Rule 1 for one spell row. Reads only the row's own flags (`featureGranted`, `itemGranted`, `bonusSpell`, `always`, `domain`, `oath`, `racial`, `type`). |
| `routeSpells(spells)`            | Splits rows into `{ inscribed: [{name, level}], granted: [row] }`.                                                                                      |
| `inscribe(book, spells)`         | `{ book, added }`: the book with the learned spells added; the same object if nothing was new.                                                          |
| `routePatchForBook(patch, book)` | For a level-up or creation patch on a book member: `{ book, patch, added }`. The patch keeps only the granted spells.                                   |
| `ownGrantedRows(character)`      | The rows a book member keeps on its sheet (rule 2).                                                                                                     |
| `draftSpells(character, book)`   | The spell list a level-up preview should see: own granted rows plus the book's spells.                                                                  |

Three screens write to a book and all three go through these: `LevelUp.vue` ("Level Up (engine-driven)"),
`LevelUpTool.vue` ("Level Up") and `NewCharacterTool.vue` (a new Wizard's first book). Before this, the old
Level Up screen sent every new spell to the book (including a lineage spell, which would have been shared with
every holder and lost from the character), and a new Wizard's book was filled with its lineage and feat spells.

**Audit** (`auditCharacter`, given `ctx.spellbooks`): `book-granted-spell` (warn) when an entry in the book is
marked as granted; `book-granted-overlap` (info) when a book spell is also granted to this character (allowed:
the character may really have learned it too; the grant is the one listed).

## Where a spell came from (`spellSource.js`)

Every spell `getCharacterSpells` returns carries `source: { kind, name, ... }`. `kind` is `class`, `subclass`,
`species`, `feature`, `item` or `homebrew`; `name` is the exact name ("Gloom Stalker Magic (3rd level)",
"Tiefling: Infernal", "Magic Initiate", "Helm of Brilliance"). The Spellbook shows it in the hover tooltip and
the spell popup.

A **subclass** spell also carries `class` (the class that gave it), `theme` (what that class calls it: a
Cleric's _Domain_, a Paladin's _Oath_, a Druid's _Circle_, a Warlock's _Patron_) and, for Cleric and Paladin,
a `note` with the 2024 rule. This is what makes a **multiclass Cleric/Paladin** readable: each always-prepared
spell is labelled by the class that gave it. The rule (2024 PHB, Cleric and Paladin Spellcasting; checked on
dnd2024.wikidot.com and the SRD 5.2 API, 2026-12-16):

> If another Cleric feature gives you spells that you always have prepared, those spells don't count against the
> number of spells you can prepare with this feature, but those spells otherwise count as Cleric spells for you.

(and the same for Paladin). So a domain spell is a _Cleric_ spell for the character, and Wisdom is the
spellcasting ability for it, whatever their other classes; an oath spell is a Paladin spell, cast with Charisma.

## Porting to the game

- The rules above are the contract; `linkedSpellbook.js` is small and has no dependencies, so it ports as it is.
- Keep the one-record model: a set is one list with many holders, prepared state per holder.
- Decide the fiction first, then the data. Open design questions, none decided:
  - **Cantrips.** The owner likes wizards to feel magical, so more cantrips is fine for now. Sharing them
    through a book is not a 5e rule; a game version may want cantrips to be personal.
  - **Capacity.** A 5e Wizard's book gains two spells per level (six at level 1). With three holders, whose
    level counts? Today each holder's level-up adds its own picks to the shared record, so the set grows
    faster than any one holder's table. Not enforced.
  - **Cost and time.** Copying a spell into a book costs gold and hours in 5e; inscribing here is free and
    instant (the item's magic). A game may want a cost, or may keep it as the item's perk.
  - **Losing a book.** What happens to the set if one holder dies, leaves, or a book is destroyed. The data
    model allows a holder to be removed (`spellbook_id` cleared) without losing the record.
  - **Swapping a wizard's picks.** A Ranger or Paladin may replace one prepared spell per Long Rest; a Cleric,
    Druid or Wizard may change all. That swap limit is a separate rule (see `TODO.md`).
