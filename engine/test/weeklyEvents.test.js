const test = require('node:test')
const assert = require('node:assert')
const {
  rollBetween,
  REFUGEE_TIERS,
  refugeeTier,
  rollRefugees,
  rollLineItems,
  rollCrossingProfitWeek,
  advanceCrossingProfit,
  weekTotal,
  rollComponentRow,
  rollPerks,
  pickWeighted,
  rollCargoFind,
  addToLedger,
  partyItemFor,
} = require('../rules/weeklyEvents')

// rng that makes a d`sides` land on `face`.
const face = (sides, f) => () => (f - 1) / sides + 0.0001
// rng that returns the given values in order, then repeats the last.
const seq = (...vals) => {
  let i = 0
  return () => vals[Math.min(i++, vals.length - 1)]
}

test('rollBetween: inclusive at both ends', () => {
  assert.strictEqual(rollBetween(5, 5), 5)
  assert.strictEqual(
    rollBetween(200, 1200, () => 0),
    200
  )
  assert.strictEqual(
    rollBetween(200, 1200, () => 0.999999),
    1200
  )
})

test('refugeeTier: boundaries match the table', () => {
  assert.strictEqual(refugeeTier(1).id, 'critical')
  assert.strictEqual(refugeeTier(2).id, 'standard')
  assert.strictEqual(refugeeTier(5).id, 'standard')
  assert.strictEqual(refugeeTier(6).id, 'interesting')
  assert.strictEqual(refugeeTier(10).id, 'interesting')
  assert.strictEqual(refugeeTier(11).id, 'remarkable')
  assert.strictEqual(refugeeTier(15).id, 'remarkable')
  assert.strictEqual(refugeeTier(16).id, 'extraordinary')
  assert.strictEqual(refugeeTier(19).id, 'extraordinary')
  assert.strictEqual(refugeeTier(20).id, 'exceptional')
  assert.strictEqual(REFUGEE_TIERS.at(-1).max, 20)
})

test('rollRefugees: d4+3 arrivals, each with a roll and its tier', () => {
  const r = rollRefugees(face(4, 2)) // d4 = 2 -> 5 refugees (every die reads as a 2-ish face)
  assert.strictEqual(r.count, 5)
  assert.strictEqual(r.rolls.length, 5)
  for (const x of r.rolls) {
    assert.ok(x.roll >= 1 && x.roll <= 20)
    assert.strictEqual(x.id, refugeeTier(x.roll).id)
  }
  assert.strictEqual(rollRefugees(() => 0.999999).count, 7)
  assert.strictEqual(rollRefugees(() => 0).count, 4)
})

test('rollLineItems: rolls each range and totals', () => {
  const out = rollLineItems(
    [
      { name: 'a', amount_min: 10, amount_max: 10 },
      { name: 'b', amount_min: 5, amount_max: 15 },
    ],
    () => 0
  )
  assert.deepStrictEqual(
    out.items.map((i) => i.rolled),
    [10, 5]
  )
  assert.strictEqual(out.total, 15)
})

test('rollCrossingProfitWeek: every band lands inside its range', () => {
  const bands = [
    [2, 'Bad week', 200, 1200],
    [5, 'Bad week', 200, 1200],
    [6, 'Normal', 1500, 2500],
    [14, 'Normal', 1500, 2500],
    [15, 'Good week', 2800, 4200],
    [19, 'Good week', 2800, 4200],
    [20, 'Exceptional', 8000, 9500],
  ]
  for (const [roll, band, lo, hi] of bands) {
    // first rng call picks the d20 face, second the in-range value
    for (const second of [0, 0.999999]) {
      const w = rollCrossingProfitWeek(seq((roll - 1) / 20 + 0.001, second))
      assert.strictEqual(w.roll, roll)
      assert.strictEqual(w.band, band)
      assert.ok(w.value >= lo && w.value <= hi, `${band} ${w.value}`)
    }
  }
})

test('rollCrossingProfitWeek: Disaster severity table', () => {
  const sev = (d6) => rollCrossingProfitWeek(seq(0.001, (d6 - 1) / 6 + 0.001))
  assert.strictEqual(sev(1).value, -500)
  assert.strictEqual(sev(2).value, -500)
  assert.strictEqual(sev(3).value, -1000)
  assert.strictEqual(sev(4).value, -1000)
  assert.strictEqual(sev(5).value, -1500)
  assert.strictEqual(sev(6).value, -1500)
  assert.strictEqual(sev(6).band, 'Disaster')
  assert.ok(sev(6).detail.includes('crisis'))
})

// d20 face 10 -> Normal, in-range value from rng 0 -> 1500
const normalWeek = seq(9.5 / 20, 0)

test('advanceCrossingProfit: week 1 is carried forward with no payout', () => {
  const r = advanceCrossingProfit({}, normalWeek)
  assert.strictEqual(r.stage, 'pending')
  assert.strictEqual(r.rolled, true)
  assert.strictEqual(r.week1.value, 1500)
  assert.deepStrictEqual(r.next.pending, { ...r.week1, week: 1 })
  assert.strictEqual(r.next.awaiting, null)
})

test('advanceCrossingProfit: week 2 combines both values into awaiting', () => {
  const pending = {
    roll: 10,
    band: 'Normal',
    value: 2000,
    detail: 'x',
    week: 1,
  }
  const r = advanceCrossingProfit({ pending }, seq(9.5 / 20, 0))
  assert.strictEqual(r.stage, 'awaiting')
  assert.strictEqual(r.rolled, true)
  assert.strictEqual(r.combined, 3500)
  assert.strictEqual(r.week1, pending)
  assert.strictEqual(r.next.pending, null)
  assert.strictEqual(r.next.awaiting.combined, 3500)
})

test('advanceCrossingProfit: an unapplied payout is re-surfaced, never overwritten', () => {
  const awaiting = { week1: { value: 1 }, week2: { value: 2 }, combined: 3 }
  let called = 0
  const r = advanceCrossingProfit({ pending: null, awaiting }, () => {
    called++
    return 0.5
  })
  assert.strictEqual(r.stage, 'awaiting')
  assert.strictEqual(r.rolled, false)
  assert.strictEqual(r.combined, 3)
  assert.strictEqual(called, 0) // no dice thrown
  assert.strictEqual(r.next.awaiting, awaiting)
})

test('weekTotal: income minus expenses when no ship is on the Crossing Profit route', () => {
  const r = weekTotal({
    totalIncome: 6000,
    totalExpenses: 1500,
    crossingProfit: null,
  })
  assert.strictEqual(r.total, 4500)
  assert.strictEqual(r.crossingPayout, 0)
  assert.deepStrictEqual(r.breakdown, [
    { label: 'Income', amount: 6000 },
    { label: 'Expenses', amount: -1500 },
  ])
})

test('weekTotal: a week-1 Crossing Profit roll is carried forward and adds nothing', () => {
  const r = weekTotal({
    totalIncome: 6000,
    totalExpenses: 1500,
    crossingProfit: { stage: 'pending', week1: { value: 2000 } },
  })
  assert.strictEqual(r.total, 4500)
  assert.strictEqual(r.breakdown.length, 2)
})

test('weekTotal: the week the Crossing Profit pays, the combined 2-week payout is in the total', () => {
  const r = weekTotal({
    totalIncome: 6000,
    totalExpenses: 1500,
    crossingProfit: { stage: 'awaiting', combined: 3500 },
  })
  assert.strictEqual(r.total, 8000)
  assert.strictEqual(r.crossingPayout, 3500)
  assert.deepStrictEqual(r.breakdown[2], {
    label: 'Crossing Profit (2-week payout)',
    amount: 3500,
  })
})

test('weekTotal: a disastrous Crossing Profit payout lowers the total', () => {
  const r = weekTotal({
    totalIncome: 1000,
    totalExpenses: 200,
    crossingProfit: { stage: 'awaiting', combined: -2500 },
  })
  assert.strictEqual(r.total, -1700)
})

// ── Perks and cargo finds ────────────────────────────────────────────────

test('rollComponentRow: quantity is within its range, chance gates it', () => {
  const row = { name: 'Pearl', value_gp: 100, quantity_min: 1, quantity_max: 3 }
  assert.deepStrictEqual(
    rollComponentRow(row, () => 0),
    { type: 'Pearl', value_gp: 100, quantity: 1 }
  )
  assert.strictEqual(rollComponentRow(row, () => 0.999999).quantity, 3)
  // chance 0.5: the first draw decides; 0.6 misses, 0.4 hits
  assert.strictEqual(
    rollComponentRow({ ...row, chance: 0.5 }, () => 0.6),
    null
  )
  const hit = rollComponentRow({ ...row, chance: 0.5 }, seq(0.4, 0))
  assert.strictEqual(hit.quantity, 1)
  // a row with no quantity fields is one of it, and a chance of 1 never rolls
  assert.strictEqual(
    rollComponentRow({ name: 'Ink', value_gp: 50 }, () => {
      throw new Error('should not roll')
    }).quantity,
    1
  )
})

test('rollPerks: tags each grant with its shop and totals the value', () => {
  const lines = [
    {
      source: "Calven's",
      perks: [
        { name: 'Pearl', value_gp: 100, quantity_min: 2, quantity_max: 2 },
        { name: 'Ruby dust', value_gp: 50, quantity_min: 1, quantity_max: 1 },
      ],
    },
    { source: 'Winery' }, // no perks: contributes nothing
    {
      source: 'Mine',
      perks: [
        { name: 'Jade dust', value_gp: 25, quantity_min: 3, quantity_max: 3 },
      ],
    },
  ]
  const r = rollPerks(lines, () => 0)
  assert.deepStrictEqual(
    r.grants.map((g) => [g.source, g.type, g.quantity]),
    [
      ["Calven's", 'Pearl', 2],
      ["Calven's", 'Ruby dust', 1],
      ['Mine', 'Jade dust', 3],
    ]
  )
  assert.strictEqual(r.totalValueGp, 2 * 100 + 50 + 3 * 25)
  assert.deepStrictEqual(
    rollPerks([], () => 0),
    { grants: [], totalValueGp: 0 }
  )
})

test('pickWeighted: picks by weight and never an entry of weight 0', () => {
  const table = [
    { name: 'a', weight: 1 },
    { name: 'dead', weight: 0 },
    { name: 'b', weight: 3 },
  ]
  assert.strictEqual(pickWeighted(table, () => 0).name, 'a')
  assert.strictEqual(pickWeighted(table, () => 0.24).name, 'a')
  assert.strictEqual(pickWeighted(table, () => 0.26).name, 'b')
  assert.strictEqual(pickWeighted(table, () => 0.999999).name, 'b')
  assert.strictEqual(
    pickWeighted([], () => 0),
    null
  )
})

test('rollCargoFind: only a 19 or 20 finds anything', () => {
  const config = {
    threshold: 19,
    table: [
      {
        name: 'Pearls',
        components: [
          { name: 'Pearl', value_gp: 100, quantity_min: 3, quantity_max: 3 },
        ],
      },
    ],
  }
  for (let roll = 1; roll <= 18; roll++) {
    const r = rollCargoFind(config, face(20, roll))
    assert.strictEqual(r.roll, roll)
    assert.strictEqual(r.found, false, `roll ${roll}`)
    assert.strictEqual(r.find, null)
  }
  for (const roll of [19, 20]) {
    const r = rollCargoFind(config, seq((roll - 1) / 20 + 0.0001, 0))
    assert.strictEqual(r.roll, roll)
    assert.strictEqual(r.found, true)
    assert.strictEqual(r.find.name, 'Pearls')
    assert.deepStrictEqual(r.find.components, [
      { type: 'Pearl', value_gp: 100, quantity: 3 },
    ])
    assert.strictEqual(r.find.valueGp, 300)
    assert.strictEqual(r.find.item, null)
  }
})

test('rollCargoFind: threshold is configurable, an item find carries its item, an empty table finds nothing', () => {
  const item = {
    catalog_id: 'sending-stones',
    name: 'Sending Stones',
    type: 'wondrous',
  }
  const r = rollCargoFind(
    { threshold: 15, table: [{ name: 'Stones', item }] },
    seq(0.7, 0)
  )
  assert.strictEqual(r.roll, 15)
  assert.strictEqual(r.found, true)
  assert.deepStrictEqual(r.find.item, item)
  assert.deepStrictEqual(r.find.components, [])
  // a natural 20 against an empty (or missing) table is still just a roll
  assert.strictEqual(rollCargoFind({ table: [] }, () => 0.999999).found, false)
  assert.strictEqual(rollCargoFind(undefined, () => 0.999999).found, false)
})

test('rollCargoFind: with no threshold configured it is 19', () => {
  const table = [
    { name: 'x', item: { catalog_id: 'a', name: 'A', type: 'wondrous' } },
  ]
  assert.strictEqual(rollCargoFind({ table }, face(20, 18)).found, false)
  assert.strictEqual(rollCargoFind({ table }, seq(0.9, 0)).found, true)
})

test('addToLedger: merges a matching row, appends a new one, leaves its input alone', () => {
  const before = [
    { type: 'Pearl', value_gp: 100, quantity: 22 },
    { type: 'Pearl', value_gp: 500, quantity: 1 },
  ]
  const after = addToLedger(before, [
    { type: 'pearl', value_gp: 100, quantity: 2, source: "Calven's" }, // same row, any case
    { type: 'Pearl', value_gp: 500, quantity: 1 }, // same name, other value: its own row
    { type: 'Ruby dust', value_gp: 50, quantity: 1 },
  ])
  assert.deepStrictEqual(after, [
    { type: 'Pearl', value_gp: 100, quantity: 24 },
    { type: 'Pearl', value_gp: 500, quantity: 2 },
    { type: 'Ruby dust', value_gp: 50, quantity: 1 },
  ])
  assert.strictEqual(before[0].quantity, 22)
  assert.deepStrictEqual(
    addToLedger(undefined, [{ type: 'Ink', quantity: 2 }]),
    [{ type: 'Ink', value_gp: 0, quantity: 2 }]
  )
})

test('partyItemFor: a reference to the library, held by the party, potions not equippable', () => {
  const potion = partyItemFor({
    catalog_id: 'potion-of-healing',
    name: 'Potion of Healing',
    type: 'consumable',
  })
  assert.strictEqual(potion.catalog_id, 'potion-of-healing')
  assert.strictEqual(potion.carried_by, 'party')
  assert.strictEqual(potion.equipped_by, 'disallowed')
  assert.strictEqual(potion.attuned, false)
  const stones = partyItemFor({
    catalog_id: 'sending-stones',
    name: 'Sending Stones',
    type: 'wondrous',
  })
  assert.strictEqual(stones.equipped_by, null)
  // nothing of the library's own text is copied onto the record
  assert.strictEqual(stones.desc, undefined)
  assert.strictEqual(stones.effect, undefined)
})

// The configured data, not just the code: a typo'd catalog id or a row that
// can never roll would otherwise only surface mid-session, on a 19.
test('finances.json: every perk row and cargo find is well formed and every item is in the library', () => {
  const { lookup } = require('../rules/5e/itemCatalog')
  const finances = require('../../src/data/finances.json')
  const checkRow = (row, where) => {
    assert.ok(row.name, `${where}: needs a name`)
    assert.ok(row.value_gp >= 0, `${where}: needs a value_gp`)
    const min = row.quantity_min ?? 1
    const max = row.quantity_max ?? min
    assert.ok(min >= 1 && max >= min, `${where}: quantity range ${min}-${max}`)
    if (row.chance !== undefined)
      assert.ok(row.chance > 0 && row.chance <= 1, `${where}: chance is 0-1`)
  }
  let perkRows = 0
  for (const line of finances.income) {
    for (const row of line.perks ?? []) {
      checkRow(row, `${line.source} perk ${row.name}`)
      perkRows++
    }
  }
  assert.ok(perkRows > 0, 'at least one shop has a perk')

  const { threshold, table } = finances.cargo_finds
  assert.ok(threshold >= 2 && threshold <= 20)
  assert.ok(table.length > 0)
  for (const entry of table) {
    assert.ok(entry.weight > 0, `${entry.name}: weight`)
    assert.ok(entry.components || entry.item, `${entry.name}: grants nothing`)
    for (const row of entry.components ?? []) checkRow(row, entry.name)
    if (entry.item) {
      const lib = lookup.entry(entry.item.catalog_id)
      assert.ok(
        lib,
        `${entry.name}: "${entry.item.catalog_id}" is not in the item library`
      )
      assert.strictEqual(
        lib.name,
        entry.item.name,
        `${entry.name}: name differs from the library's`
      )
      // single-use goods (a potion, a pinch of dust) are consumables
      assert.ok(
        ['consumable', 'wondrous'].includes(entry.item.type),
        `${entry.name}: type ${entry.item.type}`
      )
      if (lib.category === 'potion')
        assert.strictEqual(entry.item.type, 'consumable', `${entry.name}: type`)
    }
  }
})
