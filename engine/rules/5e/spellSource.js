// Where a spell on a character's list comes from, as one named source: { kind, name }.
//
// The sheet's spell rows record their origin in several ways (a `_source` string, a `featureGranted` /
// `itemGranted` / `bonusSpell` flag, an old `type` of domain / oath / racial, the literal `'class'`), and
// a `_source` is sometimes a name followed by a note ("Book of Ancient Secrets -- ritual casting only").
// This reads them all and answers once, so a screen prints `source.name` and never works it out itself.
//
//   kind  'class'     the class's own list (name: the casting class, or "Cleric / Wizard" if several)
//         'subclass'  a subclass's always-prepared spells, a domain, an oath (name: the subclass)
//         'species'   the species or lineage ("Tiefling", "Gnome: Forest Gnome")
//         'feature'   a feature, feat or house rule that names the spell ("Magic Initiate")
//         'item'      an equipped magic item (name: the item)
//         'homebrew'  a homebrew spell with no more specific source
//
// Pure: no fs, no data tables, so browser code may require() it (see characterSpells.js).

const CASTER_CLASSES = [
  'Artificer',
  'Bard',
  'Cleric',
  'Druid',
  'Paladin',
  'Ranger',
  'Sorcerer',
  'Warlock',
  'Wizard',
]
// Subclasses that give a non-caster class its own spellcasting.
const THIRD_CASTER = {
  'Eldritch Knight': 'Fighter',
  'Arcane Trickster': 'Rogue',
}

const norm = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[’']/g, "'")
    .trim()

// "Name -- a note" / "Name — a note" -> "Name". The bare word 'class' is a marker, not a name.
function cleanName(raw) {
  const head = String(raw ?? '')
    .split(/\s+(?:--|—)\s+/)[0]
    .trim()
  return norm(head) === 'class' ? '' : head
}

function casterClassNames(character) {
  return (character.classes ?? [])
    .filter(
      (c) =>
        CASTER_CLASSES.includes(c.name) || THIRD_CASTER[c.subclass] === c.name
    )
    .map((c) => c.name)
}

// The subclass of the character's class `className` (never another class's: a Paladin's oath is not
// the Barbarian's path), or null.
function subclassName(character, className) {
  return (
    (character.classes ?? []).find((c) => c.name === className && c.subclass)
      ?.subclass ?? null
  )
}

// What a class calls its subclass spells (a Cleric's domain, a Paladin's oath).
const THEME = {
  Cleric: 'Domain',
  Paladin: 'Oath',
  Druid: 'Circle',
  Warlock: 'Patron',
}

// 2024 PHB, Cleric and Paladin Spellcasting (checked against dnd2024.wikidot.com and the SRD 5.2 API,
// 2026-12-16): "If another [Class] feature gives you spells that you always have prepared, those spells
// don't count against the number of spells you can prepare with this feature, but those spells otherwise
// count as [Class] spells for you." The class's own spellcasting ability then applies to them.
const ALWAYS_PREPARED_CLASSES = { Cleric: 'Wisdom', Paladin: 'Charisma' }

// The class that holds the subclass called `subclass`.
function classWithSubclass(character, subclass) {
  return (
    (character.classes ?? []).find((c) => c.subclass && c.subclass === subclass)
      ?.name ?? null
  )
}

// A subclass's spell: its name, the class it belongs to, what that class calls it ("Domain"), and for
// a class where the rule is checked, what it means for a multiclass character.
function subclassSource(name, className) {
  const theme = THEME[className] ?? 'Subclass'
  const ability = ALWAYS_PREPARED_CLASSES[className]
  return {
    kind: 'subclass',
    name,
    ...(className ? { class: className } : {}),
    theme,
    ...(ability
      ? {
          note: `${className} ${theme.toLowerCase()} spell: always prepared, and it does not count against the spells you can prepare. It counts as a ${className} spell for you, so ${ability} is the spellcasting ability for it, whatever your other classes.`,
        }
      : {}),
  }
}

function speciesName(character) {
  const genus = character.genus ?? ''
  const sub = character.subgenus
  return sub && !norm(genus).includes(norm(sub)) ? `${genus} (${sub})` : genus
}

function spellSource(spell, character) {
  const raw = cleanName(spell._source)
  const type = spell.type

  if (spell.itemGranted) return { kind: 'item', name: raw || 'Magic item' }

  if (spell.bonusSpell)
    return subclassSource(
      spell.subclass ?? 'Subclass',
      spell.fromClass ?? classWithSubclass(character, spell.subclass)
    )

  // an older row flags an oath spell `domain: true` as well, so the precise `type` decides first
  const oath = spell.oath || type === 'oath'
  const domain = !oath && (spell.domain || type === 'domain')
  if (domain || oath || type === 'patron') {
    const className = domain ? 'Cleric' : oath ? 'Paladin' : 'Warlock'
    return subclassSource(
      subclassName(character, className) ??
        (domain ? 'Domain' : oath ? 'Oath' : 'Patron'),
      className
    )
  }

  if (spell.racial || type === 'racial')
    return { kind: 'species', name: speciesName(character) || 'Species' }

  if (spell.homebrew) return { kind: 'homebrew', name: raw || 'Homebrew' }

  if (spell.featureGranted && raw) {
    if ((character.classes ?? []).some((c) => c.name === raw))
      return { kind: 'class', name: raw }
    // a lineage row is written "<Species>: <Lineage>"
    const head = raw.split(':')[0]
    const species = [character.genus, character.subgenus].map(norm)
    if (raw.includes(':') && species.includes(norm(head)))
      return { kind: 'species', name: raw }
    return { kind: 'feature', name: raw }
  }

  const names = casterClassNames(character)
  return {
    kind: 'class',
    name: names.length
      ? names.join(' / ')
      : character.classes?.[0]?.name ?? 'Class',
  }
}

module.exports = { spellSource, cleanName }
