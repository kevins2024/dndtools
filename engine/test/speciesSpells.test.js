// The spells a species gives at level 1 (lineage cantrips, fixed trait spells) must be on the sheet.
// Creation writes them; a sheet converted from the 2014 rules once carried the trait text without the
// spell (Fire Bolt for an Infernal Tiefling, Minor Illusion + Speak with Animals for a Forest Gnome).
// Simulated characters only; no real sheet is read.
const test = require('node:test')
const assert = require('node:assert/strict')
const { createCharacter2024 } = require('../rules/5e/newCharacter')
const { missingSpeciesSpells } = require('../rules/5e/lineageSpells')
const { auditCharacter } = require('../rules/5e/auditCharacter')
const { buildCharacter } = require('./helpers/autoLevel')
const SPECIES_CHOICES = require('../data/5e2024/species-choices.json')

const names = (rows) => rows.map((s) => s.name).sort()

// The 2024 PHB species text, written out here rather than read from the engine's tables.
test('a sheet with the Infernal legacy but no Fire Bolt is short exactly Fire Bolt', () => {
  const sheet = {
    genus: 'Tiefling',
    level: 9,
    classes: [{ name: 'Ranger', level: 9 }],
    features: [
      {
        name: 'Otherworldly Presence',
        id: 'pub24_species_tiefling-otherworldly-presence',
        type: 'speciesTrait',
      },
      { name: 'Tiefling Lineage: Infernal', id: null, type: 'speciesTrait' },
    ],
    spells: [{ name: 'Thaumaturgy', level: 0, prepared: true, type: 'racial' }],
  }
  assert.deepEqual(names(missingSpeciesSpells(sheet)), ['Fire Bolt'])
  const fixed = {
    ...sheet,
    spells: [...sheet.spells, ...missingSpeciesSpells(sheet)],
  }
  assert.deepEqual(missingSpeciesSpells(fixed), [])
})

test('a converted Forest Gnome gets Minor Illusion and Speak with Animals, with free casts by proficiency bonus', () => {
  const sheet = {
    genus: 'Gnome',
    subgenus: 'Forest Gnome',
    level: 1,
    classes: [{ name: 'Barbarian', level: 1 }],
    features: [
      {
        name: 'Gnomish Lineage',
        id: 'pub24_species_gnome-gnomish-lineage',
        type: 'speciesTrait',
      },
      {
        name: 'Forest Gnome',
        id: 'pub24_species_gnome-forest-gnome',
        type: 'speciesTrait',
      },
    ],
    spells: [],
  }
  const rows = missingSpeciesSpells(sheet)
  assert.deepEqual(names(rows), ['Minor Illusion', 'Speak with Animals'])
  const sp = rows.find((r) => r.name === 'Speak with Animals')
  assert.equal(sp.uses_max, 2) // proficiency bonus +2 at level 1
  assert.equal(sp.recharge, 'long_rest')
  assert.deepEqual(sp.uses_formula, { type: 'proficiency_bonus' })
  assert.equal(rows.find((r) => r.name === 'Minor Illusion').level, 0)
  assert.equal(rows.find((r) => r.name === 'Minor Illusion').type, 'cantrip')
})

test('a Rock Gnome with Prestidigitation from a feat is short only Mending', () => {
  const sheet = {
    genus: 'Gnome',
    subgenus: 'Rock Gnome',
    level: 9,
    classes: [{ name: 'Artificer', level: 9 }],
    features: [],
    spells: [
      {
        name: 'Prestidigitation',
        level: 0,
        prepared: true,
        featureGranted: true,
        _source: 'Magic Initiate',
      },
    ],
  }
  assert.deepEqual(names(missingSpeciesSpells(sheet)), ['Mending'])
})

test('a spell a feature already grants by name (a house rule, an older sheet) is not missing', () => {
  const sheet = {
    genus: 'Wood Elf',
    level: 1,
    classes: [{ name: 'Druid', level: 1 }],
    features: [
      { name: 'Caster Prestidigitation', spells_granted: ['Druidcraft'] },
    ],
    spells: [],
  }
  assert.deepEqual(missingSpeciesSpells(sheet), [])
})

test('a character created by the engine is never short of a species spell, for every species and lineage', () => {
  let checked = 0
  for (const [species, spec] of Object.entries(SPECIES_CHOICES)) {
    if (species.startsWith('_')) continue
    const lineages = spec.lineageChoice
      ? spec.choices.find((c) => c.id === spec.lineageChoice).options
      : [null]
    for (const lineage of lineages) {
      const picks = {
        ...(lineage ? { [spec.lineageChoice]: lineage } : {}),
        ...(spec.spellAbilityChoice
          ? { [spec.spellAbilityChoice]: 'wis' }
          : {}),
      }
      const { character } = createCharacter2024({
        species,
        background: 'Sage',
        className: 'Fighter',
        speciesPicks: picks,
      })
      assert.deepEqual(
        missingSpeciesSpells(character),
        [],
        `${species} ${lineage ?? ''}`
      )
      checked++
    }
  }
  assert.ok(checked >= 10)
})

test('the audit names a species spell missing from the sheet, and is quiet once it is there', () => {
  const base = buildCharacter({
    className: 'Fighter',
    subclass: 'Champion',
    toLevel: 3,
  }).character
  const sheet = {
    ...base,
    genus: 'Tiefling',
    features: [
      ...base.features,
      { name: 'Tiefling Lineage: Infernal', id: null, type: 'speciesTrait' },
    ],
    spells: [],
  }
  const hit = auditCharacter(sheet).find(
    (i) => i.code === 'species-spell-missing'
  )
  assert.ok(hit)
  assert.match(hit.message, /Fire Bolt/)
  const repaired = {
    ...sheet,
    spells: [...missingSpeciesSpells(sheet)],
  }
  assert.ok(
    !auditCharacter(repaired).some(
      (i) => i.code === 'species-spell-missing' && /Fire Bolt/.test(i.message)
    )
  )
})
