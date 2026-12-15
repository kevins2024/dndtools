// The Weekly Events tool's rolls: weekly income/expense ranges, the refugee
// arrivals table, shop perks and the weekly cargo find, and the Crossing
// Profit System's two-week ship-cargo
// cycle (a house rule — see src/data/house_rules.json for the table-facing
// text). Extracted 2026-10-01 from src/components/WeeklyEvents.vue, where
// the tables and the week-1/week-2 state machine lived inline.
//
// Same split as d20Test.js: dice come from an injectable `rng` (a () =>
// number in [0, 1), default Math.random) so tests pin them. Pure otherwise —
// results are plain data, nothing here touches finances/state (the store
// applies them).
//
// Zero fs/path dependencies — browser code require()s this directly; see
// src/utils/weeklyEvents.js.

const { rollDie } = require('./5e/dice')

// Inclusive integer in [min, max].
function rollBetween(min, max, rng = Math.random) {
  if (min === max) return min
  return min + Math.floor(rng() * (max - min + 1))
}

// Refugee tiers by d20 roll: the first tier whose `max` is >= the roll.
const REFUGEE_TIERS = [
  {
    id: 'critical',
    max: 1,
    label: 'Critically desperate — may need immediate intervention',
  },
  {
    id: 'standard',
    max: 5,
    label: 'Standard — needs shelter, stability, and time',
  },
  {
    id: 'interesting',
    max: 10,
    label: 'Interesting — notable skill or unusual background',
  },
  {
    id: 'remarkable',
    max: 15,
    label: 'Remarkable — significant history or connections',
  },
  {
    id: 'extraordinary',
    max: 19,
    label: 'Extraordinary — rare circumstances, clear story thread',
  },
  {
    id: 'exceptional',
    max: 20,
    label: 'Exceptional — major NPC potential, unique situation',
  },
]

function refugeeTier(roll) {
  return REFUGEE_TIERS.find((t) => roll <= t.max) ?? null
}

// d4+3 arrivals, each rolled on the tier table.
function rollRefugees(rng = Math.random) {
  const count = rollDie(4, rng) + 3
  const rolls = Array.from({ length: count }, () => {
    const roll = rollDie(20, rng)
    const tier = refugeeTier(roll)
    return { roll, id: tier.id, label: tier.label }
  })
  return { count, rolls }
}

// Rolls each { amount_min, amount_max } line item and totals them.
function rollLineItems(items, rng = Math.random) {
  const rolled = items.map((item) => ({
    ...item,
    rolled: rollBetween(item.amount_min, item.amount_max, rng),
  }))
  return { items: rolled, total: rolled.reduce((s, i) => s + i.rolled, 0) }
}

// Crossing Profit System, one week. d20 → band → gold value. A 1 is a
// Disaster with a d6 severity; every other band rolls within its range.
function rollCrossingProfitWeek(rng = Math.random) {
  const roll = rollDie(20, rng)
  if (roll === 1) {
    const severity = rollDie(6, rng)
    if (severity <= 2) {
      return {
        roll,
        band: 'Disaster',
        value: -500,
        detail: 'Cargo spoiled or lost overboard',
      }
    }
    if (severity <= 4) {
      return {
        roll,
        band: 'Disaster',
        value: -1000,
        detail: 'Cargo destroyed outright',
      }
    }
    if (severity === 5) {
      return {
        roll,
        band: 'Disaster',
        value: -1500,
        detail: 'Ship damaged badly, needs repair',
      }
    }
    return {
      roll,
      band: 'Disaster',
      value: -1500,
      detail: "'Or worse' — a genuine crisis, worth developing as a story beat",
    }
  }
  if (roll <= 5) {
    return {
      roll,
      band: 'Bad week',
      value: rollBetween(200, 1200, rng),
      detail: 'Reduced but recoverable profit',
    }
  }
  if (roll <= 14) {
    return {
      roll,
      band: 'Normal',
      value: rollBetween(1500, 2500, rng),
      detail: 'Standard baseline profit',
    }
  }
  if (roll <= 19) {
    return {
      roll,
      band: 'Good week',
      value: rollBetween(2800, 4200, rng),
      detail: 'Above-average trade conditions',
    }
  }
  return {
    roll,
    band: 'Exceptional',
    value: rollBetween(8000, 9500, rng),
    detail: 'Major profit spike or a valuable discovery',
  }
}

// Two weekly rolls make one cycle: week 1's value is kept as an unpaid
// intermediate, and at the end of week 2 the two are added — that total is
// what pays out. State: { pending, awaiting } where `pending` is week 1's
// result (null between cycles) and `awaiting` is a combined result not yet
// applied to the party purse (null when nothing is waiting).
//
// Returns { stage, rolled, next: { pending, awaiting }, ...display }. Does
// NOT roll when a combined result is still awaiting application (it just
// re-surfaces it, rolled: false — never silently overwrite an unpaid
// payout), so the caller only persists `next` when `rolled` is true.
function advanceCrossingProfit(
  { pending = null, awaiting = null } = {},
  rng = Math.random
) {
  if (awaiting) {
    return {
      stage: 'awaiting',
      rolled: false,
      ...awaiting,
      next: { pending, awaiting },
    }
  }
  const thisWeek = rollCrossingProfitWeek(rng)
  if (!pending) {
    return {
      stage: 'pending',
      rolled: true,
      week1: thisWeek,
      next: { pending: { ...thisWeek, week: 1 }, awaiting: null },
    }
  }
  const result = {
    week1: pending,
    week2: thisWeek,
    combined: pending.value + thisWeek.value,
  }
  return {
    stage: 'awaiting',
    rolled: true,
    ...result,
    next: { pending: null, awaiting: result },
  }
}

// ── Perks and cargo finds ────────────────────────────────────────────────
// Goods the week hands over besides gold. They are data in finances.json (the
// table-facing rules are the owner's to tune); this file only rolls them.
//
// A COMPONENT ROW is { name, value_gp, quantity_min, quantity_max, chance }
// (chance 0–1, default 1; quantity defaults to 1). A shop's `perks` on its
// income line, and the `components` of a cargo find, are lists of these. The
// result is a grant: { type, value_gp, quantity } — the same shape as a row of
// a per-party ledger (the Gem Pouch's `contents`), so applying one is just
// addToLedger.

function rollComponentRow(row, rng = Math.random) {
  const chance = row.chance ?? 1
  if (chance < 1 && rng() >= chance) return null
  const min = row.quantity_min ?? row.quantity ?? 1
  const quantity = rollBetween(min, row.quantity_max ?? min, rng)
  if (quantity <= 0) return null
  return { type: row.name, value_gp: row.value_gp ?? 0, quantity }
}

function grantsValueGp(grants) {
  return grants.reduce((sum, g) => sum + g.value_gp * g.quantity, 0)
}

// Each income line may carry `perks`: component rows its business sets aside
// for the party that week. Returns the grants (each tagged with its source)
// and their combined gold value.
function rollPerks(incomeLines, rng = Math.random) {
  const grants = []
  for (const line of incomeLines ?? []) {
    for (const row of line.perks ?? []) {
      const grant = rollComponentRow(row, rng)
      if (grant) grants.push({ ...grant, source: line.source })
    }
  }
  return { grants, totalValueGp: grantsValueGp(grants) }
}

// Picks one entry of a table of { weight, ... }; a missing weight counts as 1.
function pickWeighted(table, rng = Math.random) {
  const weights = table.map((e) => Math.max(0, e.weight ?? 1))
  const total = weights.reduce((s, w) => s + w, 0)
  if (!total) return null
  let roll = rng() * total
  for (let i = 0; i < table.length; i++) {
    roll -= weights[i]
    if (roll < 0) return table[i]
  }
  return table[table.length - 1]
}

// The weekly cargo roll for ships on the route: 1d20, and a roll at or above
// `threshold` (default 19, so 19–20) turns up something worth having, picked
// from `config.table`. A table entry is
//   { name, description?, weight?, components?: [component rows],
//     item?: { catalog_id, name, type } }
// A find may hold components, an item, or both. Returns
//   { roll, found, find } — find is null unless found.
//
// A GREAT FIND: a roll at or above `config.great_find.from_roll` (default 20)
// does not use the table. The d20 is rolled again for the item's rarity
// (`rarity_by_roll`: the first tier whose `max` is >= the roll, so a second
// high roll is a legendary) and the item is drawn at random from `pool`, the
// item library as [{ id, name, category, rarity, ... }], minus
// `great_find.exclude_ids`. With no pool (the library did not load) or no
// candidate of that rarity, it falls back to the table.
const DEFAULT_RARITY_BY_ROLL = [
  { max: 4, rarity: 'rare' },
  { max: 14, rarity: 'very rare' },
  { max: 20, rarity: 'legendary' },
]

// The party_items `type` for a library item's category. Staves, wands and rods
// are filed as wondrous: their own mechanics (a staff as a weapon) are set when
// someone takes them, not guessed here.
function itemTypeFor(category) {
  if (category === 'potion' || category === 'scroll') return 'consumable'
  if (category === 'weapon') return 'weapon'
  if (category === 'armor' || category === 'shield') return 'armor'
  if (category === 'ring') return 'ring'
  return 'wondrous'
}

function rollGreatFind(great, pool, rng = Math.random) {
  const rarityRoll = rollDie(20, rng)
  const tiers = great?.rarity_by_roll ?? DEFAULT_RARITY_BY_ROLL
  const rarity = (tiers.find((t) => rarityRoll <= t.max) ?? tiers.at(-1)).rarity
  const excluded = new Set(great?.exclude_ids ?? [])
  const candidates = (pool ?? []).filter(
    (i) => i.rarity === rarity && !excluded.has(i.id)
  )
  if (!candidates.length) return null
  const item = candidates[Math.floor(rng() * candidates.length)]
  return {
    name: item.name,
    description: `${rarity[0].toUpperCase()}${rarity.slice(1)}${
      item.requires_attunement ? ', requires attunement' : ''
    }${item.source ? ` — ${item.source}` : ''}.`,
    components: [],
    item: {
      catalog_id: item.id,
      name: item.name,
      type: itemTypeFor(item.category),
    },
    valueGp: 0,
    great: true,
    rarity,
    rarityRoll,
  }
}

function rollCargoFind(config, rng = Math.random, pool = []) {
  const roll = rollDie(20, rng)
  const threshold = config?.threshold ?? 19
  const table = config?.table ?? []
  if (roll < threshold) return { roll, found: false, find: null }
  const great = config?.great_find
  if (great && pool.length && roll >= (great.from_roll ?? 20)) {
    const find = rollGreatFind(great, pool, rng)
    if (find) return { roll, found: true, find }
  }
  if (!table.length) return { roll, found: false, find: null }
  const entry = pickWeighted(table, rng)
  if (!entry) return { roll, found: false, find: null }
  const components = (entry.components ?? [])
    .map((row) => rollComponentRow(row, rng))
    .filter(Boolean)
  return {
    roll,
    found: true,
    find: {
      name: entry.name,
      description: entry.description ?? '',
      components,
      item: entry.item ?? null,
      valueGp: grantsValueGp(components),
    },
  }
}

// Adds grants to a ledger's `contents` rows, merging into a row with the same
// type and value (case-insensitive on type) and appending otherwise. Returns a
// new array; the input is not touched.
function addToLedger(contents, grants) {
  const rows = (contents ?? []).map((r) => ({ ...r }))
  for (const g of grants ?? []) {
    const row = rows.find(
      (r) =>
        String(r.type).toLowerCase() === String(g.type).toLowerCase() &&
        (r.value_gp ?? 0) === (g.value_gp ?? 0)
    )
    if (row) row.quantity = (row.quantity || 0) + g.quantity
    else
      rows.push({
        type: g.type,
        value_gp: g.value_gp ?? 0,
        quantity: g.quantity,
      })
  }
  return rows
}

// The party_items record for a cargo find's item. Items are stored by
// reference (catalog_id), so nothing of the library's text is copied here.
// Consumables can't be equipped, same as the rest of the stock.
function partyItemFor(item) {
  return {
    name: item.name,
    catalog_id: item.catalog_id,
    type: item.type,
    equipped_by: item.type === 'consumable' ? 'disallowed' : null,
    carried_by: 'party',
    attuned: false,
    notes: item.notes ?? 'Turned up in the weekly cargo.',
  }
}

// What a week actually moves in the party purse: income minus expenses,
// plus the Crossing Profit System's payout in the week it pays. The system
// only pays every second week (week 1 is carried forward unpaid), so in a
// week-1 roll it contributes nothing. `crossingProfit` is the object
// advanceCrossingProfit returned (or null when no ship is on the route).
// Returns the total plus the lines that make it up, as plain data.
function weekTotal({
  totalIncome = 0,
  totalExpenses = 0,
  crossingProfit = null,
}) {
  const breakdown = [
    { label: 'Income', amount: totalIncome },
    { label: 'Expenses', amount: -totalExpenses },
  ]
  const crossingPayout =
    crossingProfit?.stage === 'awaiting' ? crossingProfit.combined : 0
  if (crossingProfit?.stage === 'awaiting') {
    breakdown.push({
      label: 'Crossing Profit (2-week payout)',
      amount: crossingPayout,
    })
  }
  return {
    total: breakdown.reduce((sum, line) => sum + line.amount, 0),
    crossingPayout,
    breakdown,
  }
}

module.exports = {
  rollBetween,
  REFUGEE_TIERS,
  refugeeTier,
  rollRefugees,
  rollLineItems,
  rollCrossingProfitWeek,
  advanceCrossingProfit,
  rollComponentRow,
  rollPerks,
  pickWeighted,
  rollCargoFind,
  rollGreatFind,
  itemTypeFor,
  DEFAULT_RARITY_BY_ROLL,
  addToLedger,
  partyItemFor,
  weekTotal,
}
