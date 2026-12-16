// Spellbook rules, as pure functions. Design and reasoning: LINKED_SPELLBOOK.md.
//
// These rules belong to the BOOK, not to sharing: they hold for any spellbook record, whether one character
// points at it (Elowenne's own book) or several do (the linked set). Nothing here counts holders.
//
// A book is a record { id, name, notes, spells: [{ name, level }] } that several characters point at with
// `spellbook_id`. In play it is one magic item: "Any spell inscribed in any of the three books is instantly
// copied to the others. All three always share the same spell list." From that:
//
//   1. A book holds spells that were INSCRIBED: learned (a level-up pick, copied from a scroll). A spell a
//      species, feat, item, house rule, class or subclass GIVES is never written in a book, so it is never
//      shared. It stays on the character's own sheet (`spells`), with its own free casts and source.
//   2. What is prepared is each character's own (`prepared_spells`), never the book's.
//   3. A character on a book is shown the book's spells plus its own granted spells; where a granted spell
//      has the same name as a book spell, the granted one is the one listed (it needs no preparing and does
//      not count against a cap).
//
// No fs, no data tables: browser code may require() this directly (src/utils/linkedSpellbook.js).

// A row's `type` that marks a granted spell on an older hand-entered sheet.
const GRANTED_TYPES = ['oath', 'domain', 'racial', 'patron']

const keyOf = (name) =>
  String(name ?? '')
    .toLowerCase()
    .replace(/[’']/g, "'")
    .trim()

// True when the row is a spell the character learned and could inscribe: not given by a species, feat,
// item, house rule, class always-prepared list, domain, oath or patron. (Homebrew spell content can be
// learned; `homebrew` is about the spell, not about how it was obtained.)
function isInscribed(row) {
  return !(
    row.featureGranted ||
    row.itemGranted ||
    row.bonusSpell ||
    row.always ||
    row.domain ||
    row.oath ||
    row.racial ||
    GRANTED_TYPES.includes(row.type)
  )
}

// Splits spell rows into what is written in the book and what stays on the character.
// { inscribed: [{ name, level }], granted: [row, ...] }
function routeSpells(spells = []) {
  const inscribed = []
  const granted = []
  for (const row of spells) {
    if (isInscribed(row)) inscribed.push({ name: row.name, level: row.level })
    else granted.push(row)
  }
  return { inscribed, granted }
}

// The book with `spells` inscribed in it (each name once, learned spells only).
// { book, added: [names] }; `book` is the same object when nothing was added.
function inscribe(book, spells = []) {
  const have = new Set((book.spells ?? []).map((s) => keyOf(s.name)))
  const add = []
  for (const s of routeSpells(spells).inscribed) {
    if (have.has(keyOf(s.name))) continue
    have.add(keyOf(s.name))
    add.push(s)
  }
  if (!add.length) return { book, added: [] }
  return {
    book: { ...book, spells: [...(book.spells ?? []), ...add] },
    added: add.map((s) => s.name),
  }
}

// A level-up (or creation) patch for a character on `book`: new learned spells go into the book, and the
// patch keeps only the spells that stay on the character. { book, patch, added }; a patch with no `spells`
// is returned as it is.
function routePatchForBook(patch, book) {
  if (!patch?.spells) return { book, patch, added: [] }
  const { spells, ...rest } = patch
  const { granted } = routeSpells(spells)
  const result = inscribe(book, spells)
  return {
    book: result.book,
    patch: { ...rest, spells: granted },
    added: result.added,
  }
}

// The spells a character on a book keeps on its own sheet: the granted rows. The book's spells are read from
// the book, so a learned row left on the sheet is not listed twice.
function ownGrantedRows(character) {
  return (character.spells ?? []).filter((row) => !isInscribed(row))
}

// The spell list a level-up preview sees for a character on a book: its own granted spells (so a lineage
// or feat spell it already has is not granted twice) and the book's spells, each prepared as this
// character prepared it. The preview is a working copy; routePatchForBook sends the result back.
function draftSpells(character, book) {
  const prepared = new Set(character.prepared_spells ?? [])
  return [
    ...ownGrantedRows(character),
    ...(book?.spells ?? []).map((s) => ({
      name: s.name,
      level: s.level,
      prepared: prepared.has(s.name),
    })),
  ]
}

module.exports = {
  draftSpells,
  isInscribed,
  routeSpells,
  inscribe,
  routePatchForBook,
  ownGrantedRows,
}
