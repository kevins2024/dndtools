// Every spell on a character's list says where it comes from, as one named source { kind, name }, so a
// screen prints source.name and never works the origin out from flags. Simulated sheets only.
const test = require('node:test')
const assert = require('node:assert/strict')
const { spellSource, cleanName } = require('../rules/5e/spellSource')
const { getCharacterSpells } = require('../rules/5e/characterSpells')
const { listSubclasses } = require('../rules/5e/subclasses')

const sheet = (classes, extra = {}) => ({ classes, ...extra })

test('a plain class spell names the casting class; a non-caster class beside it is not named', () => {
  const ranger = sheet([
    { name: 'Ranger', level: 5 },
    { name: 'Rogue', level: 2 },
    { name: 'Fighter', level: 2 },
  ])
  assert.deepEqual(
    spellSource({ name: 'Longstrider', _source: 'class' }, ranger),
    {
      kind: 'class',
      name: 'Ranger',
    }
  )
})

test('two casting classes are both named, and a third-caster subclass makes its class a caster', () => {
  assert.equal(
    spellSource(
      { name: 'Shield', _source: 'class' },
      sheet([
        { name: 'Cleric', level: 3 },
        { name: 'Wizard', level: 3 },
      ])
    ).name,
    'Cleric / Wizard'
  )
  assert.equal(
    spellSource(
      { name: 'Shield', _source: 'class' },
      sheet([{ name: 'Fighter', subclass: 'Eldritch Knight', level: 3 }])
    ).name,
    'Fighter'
  )
})

test('a feature-granted spell names the feature, without the note written after it', () => {
  const c = sheet([{ name: 'Wizard', level: 5 }])
  const row = {
    name: 'Find Familiar',
    featureGranted: true,
    _source:
      "Book of Ancient Secrets -- ritual casting only (can't be cast as a normal spell)",
  }
  assert.deepEqual(spellSource(row, c), {
    kind: 'feature',
    name: 'Book of Ancient Secrets',
  })
  assert.equal(
    cleanName('High Elf racial (Cantrip trait) — free, does not count'),
    'High Elf racial (Cantrip trait)'
  )
  // a name that merely contains a dash or a colon is kept whole
  assert.equal(
    cleanName('Gloom Stalker Magic (3rd level)'),
    'Gloom Stalker Magic (3rd level)'
  )
})

test("a class always-prepared spell (Hunter's Mark) names the class; a lineage row names the species", () => {
  const c = sheet([{ name: 'Ranger', level: 5 }], {
    genus: 'Gnome',
    subgenus: 'Forest Gnome',
  })
  assert.deepEqual(
    spellSource(
      { name: "Hunter's Mark", featureGranted: true, _source: 'Ranger' },
      c
    ),
    { kind: 'class', name: 'Ranger' }
  )
  assert.deepEqual(
    spellSource(
      {
        name: 'Minor Illusion',
        featureGranted: true,
        _source: 'Gnome: Forest Gnome',
      },
      c
    ),
    { kind: 'species', name: 'Gnome: Forest Gnome' }
  )
})

test('an older racial row names the species', () => {
  const c = sheet([{ name: 'Ranger', level: 5 }], { genus: 'Tiefling' })
  assert.deepEqual(
    spellSource({ name: 'Thaumaturgy', type: 'racial', _source: 'class' }, c),
    {
      kind: 'species',
      name: 'Tiefling',
    }
  )
})

test("an oath or domain spell names that class's own subclass, never another class's", () => {
  const c = sheet([
    { name: 'Barbarian', subclass: 'Path of the Giant', level: 6 },
    { name: 'Paladin', subclass: 'Oath of the Ancients', level: 3 },
  ])
  // an old row carries domain: true AND type: 'oath'; the type decides
  assert.deepEqual(
    spellSource(
      {
        name: 'Ensnaring Strike',
        domain: true,
        type: 'oath',
        _source: 'class',
      },
      c
    ),
    {
      kind: 'subclass',
      name: 'Oath of the Ancients',
      class: 'Paladin',
      theme: 'Oath',
      note: spellSource(
        { name: 'x', type: 'oath' },
        sheet([{ name: 'Paladin', subclass: 'Oath of the Ancients', level: 3 }])
      ).note,
    }
  )
  const noOath = sheet([
    { name: 'Barbarian', subclass: 'Path of the Giant', level: 6 },
    { name: 'Paladin', level: 2 },
  ])
  assert.equal(
    spellSource({ name: 'Ensnaring Strike', type: 'oath' }, noOath).name,
    'Oath'
  )
  assert.equal(
    spellSource(
      { name: 'Fog Cloud', type: 'domain' },
      sheet([{ name: 'Cleric', subclass: 'Tempest Domain', level: 3 }])
    ).name,
    'Tempest Domain'
  )
})

test('getCharacterSpells gives every spell a source: subclass bonus spells, features, items and class picks', () => {
  const c = {
    name: 'Tester',
    classes: [{ name: 'Cleric', subclass: 'Tempest Domain', level: 3 }],
    features: [{ name: 'Magic Initiate', spells_granted: ['Guidance'] }],
    spells: [{ name: 'Bless', level: 1, prepared: true }],
  }
  const items = [
    {
      id: 'i1',
      name: 'Wand of Tests',
      equipped_by: 'Tester',
      spells_granted: ['Shield'],
    },
  ]
  const by = Object.fromEntries(
    getCharacterSpells(c, items, listSubclasses()).map((s) => [
      s.name,
      s.source,
    ])
  )
  assert.deepEqual(by.Bless, { kind: 'class', name: 'Cleric' })
  assert.deepEqual(by.Guidance, { kind: 'feature', name: 'Magic Initiate' })
  assert.deepEqual(by.Shield, { kind: 'item', name: 'Wand of Tests' })
  assert.equal(by.Thunderwave.kind, 'subclass')
  assert.equal(by.Thunderwave.name, 'Tempest Domain')
  assert.equal(by.Thunderwave.class, 'Cleric')
  assert.equal(by.Thunderwave.theme, 'Domain')
  for (const s of getCharacterSpells(c, items, listSubclasses()))
    assert.ok(s.source?.kind && s.source?.name, `${s.name} has a source`)
})

// Multiclassing: each subclass spell is labelled by the class that gave it, with that class's own word
// (a Cleric's domain, a Paladin's oath) and the 2024 rule about what it means for the character.
test('a Cleric/Paladin names a domain spell and an oath spell separately, each with its own class and ability', () => {
  const c = {
    name: 'Both',
    classes: [
      { name: 'Cleric', subclass: 'Tempest Domain', level: 3 },
      { name: 'Paladin', subclass: 'Oath of Devotion', level: 3 },
    ],
    features: [],
    spells: [],
  }
  const by = Object.fromEntries(
    getCharacterSpells(c, [], listSubclasses()).map((s) => [s.name, s.source])
  )
  const domain = by.Thunderwave
  assert.equal(domain.name, 'Tempest Domain')
  assert.equal(domain.class, 'Cleric')
  assert.equal(domain.theme, 'Domain')
  assert.match(domain.note, /Wisdom/)
  assert.match(domain.note, /does not count against/)
  const oath = Object.entries(by).find(([, v]) => v.theme === 'Oath')
  assert.ok(oath, 'an oath spell is listed')
  assert.equal(oath[1].name, 'Oath of Devotion')
  assert.equal(oath[1].class, 'Paladin')
  assert.match(oath[1].note, /Charisma/)
})

test('a subclass of a class whose rule is not checked here gets its name and class, but no rule note', () => {
  const s = spellSource(
    {
      name: 'Fireball',
      bonusSpell: true,
      subclass: 'Circle of the Land',
      fromClass: 'Druid',
    },
    sheet([{ name: 'Druid', subclass: 'Circle of the Land', level: 5 }])
  )
  assert.deepEqual(s, {
    kind: 'subclass',
    name: 'Circle of the Land',
    class: 'Druid',
    theme: 'Circle',
  })
})
