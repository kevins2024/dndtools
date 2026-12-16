// The shared ("linked") spellbook: only inscribed (learned) spells are shared; granted spells stay on
// the character; what is prepared is each character's own. Simulated sheets and books; no real data.
const test = require('node:test')
const assert = require('node:assert/strict')
const {
  isInscribed,
  routeSpells,
  inscribe,
  routePatchForBook,
  ownGrantedRows,
} = require('../rules/5e/linkedSpellbook')
const { getCharacterSpells } = require('../rules/5e/characterSpells')
const { auditCharacter } = require('../rules/5e/auditCharacter')
const { createCharacter2024 } = require('../rules/5e/newCharacter')

const book = (spells = []) => ({
  id: 'sb_t',
  name: 'Test Book',
  notes: '',
  spells,
})
const wiz = (extra = {}) => ({
  name: 'Wiz',
  classes: [{ name: 'Wizard', level: 3 }],
  spellbook_id: 'sb_t',
  features: [],
  spells: [],
  prepared_spells: [],
  ...extra,
})

test('a learned spell is inscribed; a spell anything GIVES is not', () => {
  assert.equal(
    isInscribed({ name: 'Web', level: 2, prepared: false, type: 'chosen' }),
    true
  )
  assert.equal(
    isInscribed({ name: 'Fire Bolt', level: 0, type: 'cantrip' }),
    true
  )
  assert.equal(
    isInscribed({ name: 'Homebrew Bolt', level: 1, homebrew: true }),
    true
  )
  for (const granted of [
    { featureGranted: true }, // species, feat, house rule, class always-prepared
    { itemGranted: true },
    { bonusSpell: true }, // subclass list
    { always: true },
    { domain: true },
    { oath: true },
    { racial: true },
    { type: 'domain' },
    { type: 'oath' },
    { type: 'racial' },
    { type: 'patron' },
  ])
    assert.equal(
      isInscribed({ name: 'X', level: 1, ...granted }),
      false,
      JSON.stringify(granted)
    )
})

test('routeSpells splits learned from granted and keeps only name and level for the book', () => {
  const { inscribed, granted } = routeSpells([
    { name: 'Web', level: 2, prepared: false, type: 'chosen' },
    {
      name: 'Fire Bolt',
      level: 0,
      featureGranted: true,
      _source: 'Tiefling: Infernal',
    },
    { name: 'Shield', level: 1, prepared: false },
  ])
  assert.deepEqual(inscribed, [
    { name: 'Web', level: 2 },
    { name: 'Shield', level: 1 },
  ])
  assert.deepEqual(
    granted.map((g) => g.name),
    ['Fire Bolt']
  )
})

test('inscribe adds each learned spell once, ignores granted ones, and returns the same book when nothing is new', () => {
  const b = book([{ name: 'Web', level: 2 }])
  const r = inscribe(b, [
    { name: 'web', level: 2 }, // already there, any case
    { name: 'Shield', level: 1 },
    { name: 'Shield', level: 1 }, // twice in one patch
    { name: 'Fire Bolt', level: 0, featureGranted: true },
  ])
  assert.deepEqual(r.added, ['Shield'])
  assert.deepEqual(
    r.book.spells.map((s) => s.name),
    ['Web', 'Shield']
  )
  assert.deepEqual(
    b.spells.map((s) => s.name),
    ['Web'],
    'the original book is not changed'
  )
  assert.equal(inscribe(b, [{ name: 'Web', level: 2 }]).book, b)
})

test('a level-up patch for a character on a book: learned spells go in the book, the patch keeps only what stays on the character', () => {
  const sheetRow = {
    name: 'Speak with Animals',
    level: 1,
    featureGranted: true,
    _source: 'Gnome: Forest Gnome',
    uses_max: 2,
  }
  const patch = {
    level: 4,
    spells: [
      sheetRow,
      { name: 'Web', level: 2, prepared: false, type: 'chosen' },
      { name: 'Mirror Image', level: 2, prepared: false, type: 'chosen' },
      {
        name: 'Thaumaturgy',
        level: 0,
        featureGranted: true,
        _source: 'Tiefling',
      },
    ],
  }
  const r = routePatchForBook(patch, book())
  assert.deepEqual(r.added, ['Web', 'Mirror Image'])
  assert.deepEqual(r.book.spells, [
    { name: 'Web', level: 2 },
    { name: 'Mirror Image', level: 2 },
  ])
  assert.equal(r.patch.level, 4)
  assert.deepEqual(
    r.patch.spells.map((s) => s.name),
    ['Speak with Animals', 'Thaumaturgy']
  )
  assert.deepEqual(
    r.patch.spells[0],
    sheetRow,
    'the grant keeps its own free-cast counter'
  )
  // a patch that touches no spells is returned as it is
  const none = { level: 5 }
  assert.equal(routePatchForBook(none, book()).patch, none)
})

test('a new Wizard made by the engine: its lineage and feat spells are not inscribed in a fresh book', () => {
  const { character } = createCharacter2024({
    species: 'Tiefling',
    background: 'Sage',
    className: 'Wizard',
    speciesPicks: { legacy: 'Infernal', spellAbility: 'int' },
  })
  const { inscribed, granted } = routeSpells(character.spells)
  const grantedNames = granted.map((g) => g.name).sort()
  assert.ok(grantedNames.includes('Fire Bolt'))
  assert.ok(grantedNames.includes('Thaumaturgy'))
  assert.deepEqual(
    inscribed
      .map((s) => s.name)
      .filter((n) => ['Fire Bolt', 'Thaumaturgy'].includes(n)),
    []
  )
})

test('a character on a book is shown the book plus its OWN granted spells; the granted one shadows a book spell of the same name', () => {
  const c = wiz({
    genus: 'Elf',
    subgenus: 'High Elf',
    prepared_spells: ['Shield'],
    spells: [
      {
        name: 'Minor Illusion',
        level: 0,
        featureGranted: true,
        prepared: true,
        _source: 'Elf: High Elf',
      },
      { name: 'Stale Learned Row', level: 1, prepared: true }, // a learned row left on the sheet: the book is authoritative
    ],
  })
  const b = book([
    { name: 'Minor Illusion', level: 0 },
    { name: 'Shield', level: 1 },
    { name: 'Web', level: 2 },
  ])
  const list = getCharacterSpells(c, [], [], [b])
  const names = list.map((s) => s.name)
  assert.deepEqual(
    names.filter((n) => n === 'Minor Illusion').length,
    1,
    'listed once'
  )
  assert.equal(
    list.find((s) => s.name === 'Minor Illusion').source.kind,
    'species'
  )
  assert.ok(!names.includes('Stale Learned Row'))
  assert.equal(list.find((s) => s.name === 'Shield').prepared, true)
  assert.equal(list.find((s) => s.name === 'Web').prepared, false)
  assert.deepEqual(
    ownGrantedRows(c).map((s) => s.name),
    ['Minor Illusion']
  )
})

test("two characters on one book share its spells but not each other's grants or prepared spells", () => {
  const b = book([
    { name: 'Shield', level: 1 },
    { name: 'Web', level: 2 },
  ])
  const a = wiz({
    name: 'A',
    prepared_spells: ['Shield'],
    spells: [
      {
        name: 'Fire Bolt',
        level: 0,
        featureGranted: true,
        prepared: true,
        _source: 'Tiefling: Infernal',
      },
    ],
  })
  const z = wiz({ name: 'Z', prepared_spells: ['Web'] })
  const la = getCharacterSpells(a, [], [], [b])
  const lz = getCharacterSpells(z, [], [], [b])
  assert.deepEqual(la.map((s) => s.name).sort(), ['Fire Bolt', 'Shield', 'Web'])
  assert.deepEqual(lz.map((s) => s.name).sort(), ['Shield', 'Web'])
  assert.equal(la.find((s) => s.name === 'Shield').prepared, true)
  assert.equal(lz.find((s) => s.name === 'Shield').prepared, false)
  assert.equal(lz.find((s) => s.name === 'Web').prepared, true)
})

test('the audit flags a granted spell written in a shared book, and notes one the character also has granted', () => {
  const c = wiz({
    features: [{ name: 'Magic Initiate', id: 'x', spells_granted: ['Shield'] }],
  })
  const bad = book([{ name: 'Web', level: 2, featureGranted: true }])
  const warn = auditCharacter(c, { spellbooks: [bad] }).find(
    (i) => i.code === 'book-granted-spell'
  )
  assert.ok(warn && warn.severity === 'warn' && /Web/.test(warn.message))
  const overlap = book([{ name: 'Shield', level: 1 }])
  const info = auditCharacter(c, { spellbooks: [overlap] }).find(
    (i) => i.code === 'book-granted-overlap'
  )
  assert.ok(info && info.severity === 'info' && /Shield/.test(info.message))
  const clean = book([{ name: 'Web', level: 2 }])
  assert.ok(
    !auditCharacter(c, { spellbooks: [clean] }).some((i) =>
      /^book-/.test(i.code)
    )
  )
})

test('the same rules hold for a book with ONE holder (not linked to anyone)', () => {
  const own = {
    id: 'sb_own',
    name: "Solo's Spellbook",
    notes: '',
    spells: [{ name: 'Shield', level: 1 }],
  }
  const c = wiz({
    spellbook_id: 'sb_own',
    prepared_spells: ['Shield'],
    spells: [
      {
        name: 'Fire Bolt',
        level: 0,
        featureGranted: true,
        prepared: true,
        _source: 'Tiefling: Infernal',
      },
    ],
  })
  // learning goes in the book; a granted spell does not
  const r = routePatchForBook(
    {
      spells: [
        ...c.spells,
        { name: 'Web', level: 2, prepared: false, type: 'chosen' },
        { name: 'Thaumaturgy', level: 0, featureGranted: true },
      ],
    },
    own
  )
  assert.deepEqual(r.added, ['Web'])
  assert.deepEqual(
    r.book.spells.map((s) => s.name),
    ['Shield', 'Web']
  )
  assert.deepEqual(
    r.patch.spells.map((s) => s.name),
    ['Fire Bolt', 'Thaumaturgy']
  )
  // the sheet shows the book plus its own granted spell
  const names = getCharacterSpells(c, [], [], [own]).map((s) => s.name)
  assert.ok(names.includes('Shield') && names.includes('Fire Bolt'))
  // the audit flags a granted spell written in this book too
  const bad = {
    ...own,
    spells: [
      ...own.spells,
      { name: 'Thaumaturgy', level: 0, featureGranted: true },
    ],
  }
  const codes = auditCharacter(c, { spellbooks: [bad] }).map((i) => i.code)
  assert.ok(codes.includes('book-granted-spell'))
})
