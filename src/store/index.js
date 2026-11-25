import Vue from 'vue'
import Vuex from 'vuex'
import dataService from '@/utils/dataService'
import {
  rowsForAmbientSave,
  restoreDrafts,
} from '../../engine/rules/draftSaves'
import {
  applyShortRest,
  applyLongRest,
  rechargeItems,
  SHORT_REST_RECHARGE_TYPES,
  LONG_REST_RECHARGE_TYPES,
} from '@/utils/rest'
import { applyAttunement } from '@/utils/attunement'
import {
  spendUse,
  restoreUse,
  spendCharge,
  restoreCharge,
  spendGrantUse,
  restoreGrantUse,
} from '@/utils/limitedUse'
import {
  transferItemToCharacter,
  transferPoolToCharacter,
} from '@/utils/itemTransfer'
import { reactivationConflicts, reconcileRoster } from '@/utils/partyMembership'
import { addToLedger, partyItemFor } from '@/utils/weeklyEvents'

// The per-party ledger the Weekly Events tool files shop perks and cargo
// finds in: a Gem Pouch-style item whose `contents` rows are
// { type, value_gp, quantity }. Created the first time something is granted.
const COMPONENT_LEDGER_NAME = 'Spell Components'

Vue.use(Vuex)

function nextPartyItemNum(items) {
  const nums = items
    .map((i) => /^items_(\d+)$/.exec(String(i.id ?? ''))?.[1])
    .filter(Boolean)
    .map(Number)
  return nums.length ? Math.max(...nums) + 1 : 0
}

function nextPartyItemId(items) {
  return `items_${nextPartyItemNum(items)}`
}

// Same numeric-suffix-parsing approach as nextPartyItemNum, generalized to
// any "<prefix>_<N>" id convention (npcs_N, assets_N, ...) — see
// JsonIntakeTool.vue, the only caller of ADD_TABLE_ROWS below.
function nextSequentialNum(rows, prefix) {
  const re = new RegExp(`^${prefix}_(\\d+)$`)
  const nums = rows
    .map((r) => re.exec(String(r.id ?? ''))?.[1])
    .filter(Boolean)
    .map(Number)
  return nums.length ? Math.max(...nums) + 1 : 0
}

// The items a character has equipped, as the engine counts them (an un-attuned item that needs attunement
// loses its special effects): what a rest's maximum Hit Points are worked out with.
const equippedBy = (char, partyItems = []) =>
  applyAttunement(
    [...(char.items ?? []), ...partyItems].filter(
      (i) => i.equipped_by === char.name
    )
  )

export default new Vuex.Store({
  state: {
    selectedPlayers: [],
    selectedItem: null,
    diceDrawerOpen: false,
    pendingRoll: null,
    game_day: Number(localStorage.getItem('game_day')) || 1,
    level_cap: null,
    // DM setting: does a Long Rest give Heroic Inspiration to characters whose species says so (Human
    // Resourceful)? Default on, as in the book; saved in user_prefs.
    heroic_inspiration_from_rests: true,
    // Every subclass's data (incl. expanded_spell_list), loaded once at
    // startup — see LOAD_SUBCLASSES and spellUtils.js's bonus-spell
    // derivation, which reads this instead of a per-character copy.
    subclasses: [],
    parties: [],
    characterNavRequest: null,
    placeNavRequest: null,
    levelUpNavRequest: null,
    newCharacterNavRequest: null,
    characters: [],
    npcs: [],
    places: [],
    party_items: [],
    companions: [],
    world: [],
    networks: {
      sending_stone_networks: [],
      sending_stones: [],
      teleportation_circles: [],
    },
    assets: [],
    relationships: [],
    lore: [],
    spellbooks: [],
    mounts: [],
    finances: {},
    calendar_notes: [],
    loaded: false,
    originals: {},
    dirtyTables: [],
    // Names of characters holding an UNSAVED level-up or new-character draft.
    // The ambient autosave holds these back (engine/rules/draftSaves.js);
    // only their explicit Save button writes them. Cleared per name when that
    // character is saved, reverted or removed.
    draftCharacters: [],
    restVersion: 0,
    currentEncounter: null,
    lastEncounter: null,
    showVehicleCombat: false,
    showVehicleWizard: false,
    vehicleCombatSession: null,
    savedEncounters: JSON.parse(
      localStorage.getItem('savedEncounters') || '[]'
    ),
    combatNavRequest: false,
    pendingCombatEnemies: null,
    openEncounterGeneratorRequest: false,
    encounterSeed: null,
    // Mirrors CombatContext.vue's local `phase` ('setup'|'battle') so a
    // different top-level context (Tools) can tell whether a live fight is
    // running, without CombatContext needing to be mounted at all.
    combatPhase: 'setup',
    // A single enemy to push into a LIVE fight's existing roster — distinct
    // from pendingCombatEnemies, which REPLACES the whole enemy list (built
    // for "load a freshly generated encounter", wrong for "reinforcements
    // arrive mid-fight").
    queuedReinforcement: null,
  },

  mutations: {
    SET_DICE_DRAWER_OPEN(state, val) {
      state.diceDrawerOpen = val
    },
    // Hands the dice drawer a pre-filled d20 roll (a check or save from
    // AbilityScoreGrid) and opens the drawer as a side effect, so callers
    // don't have to also commit SET_DICE_DRAWER_OPEN themselves.
    SET_PENDING_ROLL(state, roll) {
      state.pendingRoll = roll
      state.diceDrawerOpen = true
    },
    CLEAR_PENDING_ROLL(state) {
      state.pendingRoll = null
    },
    SET_GAME_DAY(state, day) {
      // Per-party day — update the active party object and persist
      const active = state.parties.find((p) => p.active)
      if (active) {
        active.game_day = day
        dataService
          .patchUserPrefs({ parties: state.parties })
          .catch(console.warn)
      } else {
        state.game_day = day
        localStorage.setItem('game_day', day)
      }
    },
    LOAD_PARTIES(state, parties) {
      // Seed game_day on parties that don't have one yet
      const fallbackDay = state.game_day || 1
      // reconcileRoster drops anyone who has left the party from the saved
      // marching order and watch slots (membership can change without them).
      state.parties = parties.map((p) =>
        reconcileRoster({
          ...p,
          game_day: p.game_day ?? fallbackDay,
          marching_order: p.marching_order ?? [...(p.members ?? [])],
        })
      )
    },
    SET_PARTIES(state, parties) {
      state.parties = parties
      dataService
        .patchUserPrefs({ parties })
        .catch((e) => console.warn('Failed to save parties', e))
    },
    ACTIVATE_PARTY(state, id) {
      // An inactive party is out of the game — it can't be the selected one
      // until it's been reactivated (REACTIVATE_PARTY) and given a date.
      if (state.parties.find((p) => p.id === id)?.inactive) return
      const updated = state.parties.map((p) => ({ ...p, active: p.id === id }))
      state.parties = updated
      dataService
        .patchUserPrefs({ parties: updated })
        .catch((e) => console.warn('Failed to save parties', e))
    },
    // Takes a party out of the game (its characters are untouched — they just
    // lose this grouping). If it was the selected party, the first remaining
    // in-play party becomes the selected one so the app never lands on a
    // party that's supposed to be gone.
    DEACTIVATE_PARTY(state, id) {
      const target = state.parties.find((p) => p.id === id)
      if (!target) return
      const wasSelected = !!target.active
      let updated = state.parties.map((p) =>
        p.id === id ? { ...p, inactive: true, active: false } : p
      )
      if (wasSelected) {
        const next = updated.find((p) => !p.inactive)
        if (next) {
          updated = updated.map((p) => ({ ...p, active: p.id === next.id }))
        }
      }
      state.parties = updated
      dataService
        .patchUserPrefs({ parties: updated })
        .catch((e) => console.warn('Failed to save parties', e))
    },
    // Brings an inactive party back into play, stamping it with the date the
    // DM says it is for that party now (the party's clock was frozen while it
    // was away). A character can only be in one party in play, so this
    // refuses (the UI disables the button and says why) while any member is
    // still in another one — see engine/rules/partyMembership.js. Does not
    // make it the selected party.
    REACTIVATE_PARTY(state, { id, game_day }) {
      if (reactivationConflicts(state.parties, id).length) return
      const updated = state.parties.map((p) => {
        if (p.id !== id) return p
        const { inactive, ...rest } = p // eslint-disable-line no-unused-vars
        return {
          ...rest,
          game_day: game_day ?? p.game_day ?? 1,
        }
      })
      state.parties = updated
      dataService
        .patchUserPrefs({ parties: updated })
        .catch((e) => console.warn('Failed to save parties', e))
    },
    NAV_TO_CHARACTER(state, payload) {
      // payload: { name, tab } or legacy string
      state.characterNavRequest =
        typeof payload === 'string' ? { name: payload, tab: 'sheet' } : payload
    },
    CLEAR_CHARACTER_NAV(state) {
      state.characterNavRequest = null
    },
    NAV_TO_PLACE(state, placeName) {
      state.placeNavRequest = placeName
    },
    CLEAR_PLACE_NAV(state) {
      state.placeNavRequest = null
    },
    NAV_TO_LEVEL_UP(state, name) {
      state.levelUpNavRequest = { name }
    },
    // Same, but to the engine-driven Level Up (the New Character tool hands over a level 0 sheet).
    NAV_TO_LEVEL_UP_ENGINE(state, name) {
      state.levelUpNavRequest = { name, engine: true }
    },
    CLEAR_LEVEL_UP_NAV(state) {
      state.levelUpNavRequest = null
    },
    NAV_TO_NEW_CHARACTER(state, seed) {
      state.newCharacterNavRequest = seed ?? {}
    },
    CLEAR_NEW_CHARACTER_NAV(state) {
      state.newCharacterNavRequest = null
    },
    SET_SELECTED_PLAYERS(state, players) {
      state.selectedPlayers = players
    },
    SET_SELECTED_ITEM(state, item) {
      state.selectedItem = item
    },
    SET_TABLE(state, { table, data }) {
      state[table] = data
    },
    SET_ORIGINALS(state, originals) {
      state.originals = originals
      state.dirtyTables = []
    },
    // Updates the 3-way-merge base for ONE table without touching
    // dirtyTables — unlike SET_ORIGINALS (which always clears ALL of it, the
    // right call after a full saveAll, the wrong one after a single
    // out-of-band save like LevelUpTool.vue's, which shouldn't wipe out some
    // OTHER table's unrelated pending changes).
    SET_ORIGINAL_TABLE(state, { table, data }) {
      state.originals = { ...state.originals, [table]: data }
      // The whole characters table was just saved explicitly: no drafts left.
      if (table === 'characters') state.draftCharacters = []
    },
    // Replaces ONE row of a table by `name` — either in the live table itself
    // (revert-to-baseline, or adopt a just-saved row) or in that table's
    // 3-way-merge base (after a per-row save). Used by LevelUpTool.vue so a
    // single character can be saved or reverted without touching any other
    // character's independent in-progress edits, in either the live table or
    // its saved baseline.
    SET_TABLE_ROW(state, { table, name, data }) {
      // Replacing a character's row wholesale (revert to baseline, or adopt a
      // just-saved row) ends its draft.
      if (table === 'characters')
        state.draftCharacters = state.draftCharacters.filter((n) => n !== name)
      const rows = state[table] || []
      const idx = rows.findIndex((r) => r.name === name)
      state[table] =
        idx === -1
          ? [...rows, data]
          : rows.map((r, i) => (i === idx ? data : r))
    },
    SET_ORIGINAL_ROW(state, { table, name, data }) {
      const rows = state.originals[table] || []
      const idx = rows.findIndex((r) => r.name === name)
      const updated =
        idx === -1
          ? [...rows, data]
          : rows.map((r, i) => (i === idx ? data : r))
      state.originals = { ...state.originals, [table]: updated }
    },
    MARK_DIRTY_TABLE(state, table) {
      if (!state.dirtyTables.includes(table)) {
        state.dirtyTables.push(table)
      }
    },
    PATCH_ASSET(state, patch) {
      const idx = state.assets.findIndex((a) => a.id === patch.id)
      if (idx === -1) return
      const updated = [...state.assets]
      updated[idx] = { ...updated[idx], ...patch }
      state.assets = updated
      if (!state.dirtyTables.includes('assets'))
        state.dirtyTables.push('assets')
    },
    TOGGLE_VEHICLE_COMBAT(state) {
      state.showVehicleCombat = !state.showVehicleCombat
    },
    OPEN_VEHICLE_WIZARD(state) {
      state.showVehicleWizard = true
    },
    CLOSE_VEHICLE_WIZARD(state) {
      state.showVehicleWizard = false
    },
    START_VEHICLE_COMBAT(state, ships) {
      state.vehicleCombatSession = { ships }
      state.showVehicleWizard = false
      state.showVehicleCombat = true
    },
    END_VEHICLE_COMBAT(state) {
      state.vehicleCombatSession = null
      state.showVehicleCombat = false
    },
    PATCH_VEHICLE_SHIP(state, patch) {
      if (!state.vehicleCombatSession) return
      const ships = [...state.vehicleCombatSession.ships]
      const idx = ships.findIndex((s) => s.id === patch.id)
      if (idx === -1) return
      ships[idx] = { ...ships[idx], ...patch }
      state.vehicleCombatSession = { ...state.vehicleCombatSession, ships }
    },
    CLEAR_DIRTY_TABLES(state) {
      state.dirtyTables = []
    },
    SET_LOADED(state, value) {
      state.loaded = value
    },
    // nextPartyItemId: ids are "items_N" strings (every existing entry, per
    // party_items.json), not bare numbers — Math.max(...ids) against those
    // silently produces NaN (Number("items_1") is NaN), so every call here
    // used to mint a broken `id: NaN` item. Parse the numeric suffix instead,
    // same fix pattern as nextCharacterId() in NewCharacterTool.vue.
    ADD_PARTY_ITEM(state, item) {
      const nextId = nextPartyItemId(state.party_items)
      const activeParty = state.parties.find((p) => p.active)
      const newItem = { ...item, id: nextId }
      if (newItem.carried_by === 'party' && !newItem.party_id && activeParty) {
        newItem.party_id = activeParty.id
      }
      state.party_items.push(newItem)
      if (!state.dirtyTables.includes('party_items')) {
        state.dirtyTables.push('party_items')
      }
    },
    // Batch version — mints sequential ids for a whole loadout (e.g. New
    // Character Tool's starting equipment) in one commit, rather than N
    // separate commits each re-scanning party_items for the next id.
    ADD_PARTY_ITEMS(state, items) {
      let nextNum = nextPartyItemNum(state.party_items)
      const activeParty = state.parties.find((p) => p.active)
      for (const item of items ?? []) {
        const newItem = { ...item, id: `items_${nextNum++}` }
        if (
          newItem.carried_by === 'party' &&
          !newItem.party_id &&
          activeParty
        ) {
          newItem.party_id = activeParty.id
        }
        state.party_items.push(newItem)
      }
      if (!state.dirtyTables.includes('party_items')) {
        state.dirtyTables.push('party_items')
      }
    },
    // Generic "append N validated new rows to a table" mutation — used by
    // JsonIntakeTool.vue for the tables that don't already have a dedicated
    // add-mutation (party_items keeps using ADD_PARTY_ITEMS above, since it
    // also needs the active-party-id injection that's specific to items).
    // `idPrefix` mints sequential "<prefix>_<N>" ids the same way
    // nextPartyItemId does (npcs, assets); pass null for tables that don't
    // use a synthetic id at all (places, keyed by name) or that already
    // carry a caller-assigned id (lore's hand-authored slugs).
    ADD_TABLE_ROWS(state, { table, rows, idPrefix }) {
      const existing = state[table] || []
      let nextNum = idPrefix ? nextSequentialNum(existing, idPrefix) : 0
      const newRows = rows.map((row) =>
        idPrefix ? { ...row, id: `${idPrefix}_${nextNum++}` } : row
      )
      state[table] = [...existing, ...newRows]
      if (!state.dirtyTables.includes(table)) {
        state.dirtyTables.push(table)
      }
    },
    // Reassigns every party-pool item (carried_by:'party') from one party to
    // another (or to null — "Unassigned", the existing no-party pool bucket
    // CharacterInventory.vue already treats as a valid state) — used when a
    // party is deleted, so its loose gear doesn't silently orphan onto a
    // party_id that no longer exists.
    REASSIGN_PARTY_POOL(state, { fromPartyId, toPartyId }) {
      state.party_items = state.party_items.map((item) =>
        item.carried_by === 'party' && item.party_id === fromPartyId
          ? { ...item, party_id: toPartyId }
          : item
      )
      if (!state.dirtyTables.includes('party_items'))
        state.dirtyTables.push('party_items')
    },
    // Hands a party's whole pool to one character (what happens to the gear of
    // a party going out of play, when the DM picks a bearer for it).
    GIVE_PARTY_POOL_TO_CHARACTER(state, { fromPartyId, characterName }) {
      state.party_items = transferPoolToCharacter(
        state.party_items,
        fromPartyId,
        characterName
      )
      if (!state.dirtyTables.includes('party_items'))
        state.dirtyTables.push('party_items')
    },
    UPDATE_ITEM(state, updatedItem) {
      const idx = state.party_items.findIndex((i) => i.id === updatedItem.id)
      if (idx !== -1) {
        state.party_items.splice(idx, 1, updatedItem)
        if (!state.dirtyTables.includes('party_items')) {
          state.dirtyTables.push('party_items')
        }
      }
    },
    UPDATE_TABLE_ITEM(state, { table, updatedItem }) {
      const tableData = state[table]
      if (Array.isArray(tableData)) {
        const key =
          updatedItem.id != null
            ? 'id'
            : updatedItem.name != null
            ? 'name'
            : null
        const idx = key
          ? tableData.findIndex(
              (item) => item && item[key] === updatedItem[key]
            )
          : -1
        if (idx !== -1) {
          tableData.splice(idx, 1, updatedItem)
        } else {
          tableData.push(updatedItem)
        }
      } else if (tableData && typeof tableData === 'object') {
        state[table] = { ...tableData, ...updatedItem }
      } else {
        state[table] = updatedItem
      }
      if (!state.dirtyTables.includes(table)) {
        state.dirtyTables.push(table)
      }
    },
    SET_ENCOUNTER(state, encounter) {
      state.lastEncounter = state.currentEncounter
      state.currentEncounter = encounter
    },
    SET_COMBAT_PHASE(state, phase) {
      state.combatPhase = phase
    },
    QUEUE_REINFORCEMENT(state, enemy) {
      state.queuedReinforcement = enemy
    },
    CLEAR_REINFORCEMENT(state) {
      state.queuedReinforcement = null
    },
    // Pushes one enemy onto the encounter a DM hasn't started yet — creates
    // a minimal encounter shell first if none exists. Surfaces automatically
    // through CombatContext's existing "Load Encounter" button, no new UI
    // needed to consume it.
    ENQUEUE_ENCOUNTER_ENEMY(state, enemy) {
      const base = state.currentEncounter ?? {
        id: 'enc_custom_' + Date.now(),
        generatedAt: new Date().toISOString(),
        difficulty: null,
        type: 'Custom',
        typeConfig: 'Enemies added individually via NPC Generator.',
        partySize: null,
        partyLevel: null,
        enemies: [],
      }
      state.currentEncounter = {
        ...base,
        enemies: [...base.enemies, enemy],
      }
    },
    SAVE_ENCOUNTER_SLOT(state, { name, encounter }) {
      state.savedEncounters = [
        {
          name,
          encounter,
          savedAt: new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          }),
        },
        ...state.savedEncounters,
      ].slice(0, 10)
      localStorage.setItem(
        'savedEncounters',
        JSON.stringify(state.savedEncounters)
      )
    },
    DELETE_ENCOUNTER_SLOT(state, idx) {
      state.savedEncounters = state.savedEncounters.filter((_, i) => i !== idx)
      localStorage.setItem(
        'savedEncounters',
        JSON.stringify(state.savedEncounters)
      )
    },
    UPDATE_ENCOUNTER_ENEMY(state, { enemyId, newEnemy }) {
      if (!state.currentEncounter) return
      const idx = state.currentEncounter.enemies.findIndex(
        (e) => e.id === enemyId
      )
      if (idx !== -1) {
        state.currentEncounter.enemies.splice(idx, 1, newEnemy)
      }
    },
    REQUEST_COMBAT_NAV(state) {
      state.combatNavRequest = true
    },
    CLEAR_COMBAT_NAV(state) {
      state.combatNavRequest = false
    },
    SET_PENDING_COMBAT_ENEMIES(state, enemies) {
      state.pendingCombatEnemies = enemies
    },
    CLEAR_PENDING_COMBAT_ENEMIES(state) {
      state.pendingCombatEnemies = null
    },
    REQUEST_OPEN_ENCOUNTER_GENERATOR(state, seed = null) {
      state.encounterSeed = seed
      state.openEncounterGeneratorRequest = true
    },
    CLEAR_OPEN_ENCOUNTER_GENERATOR(state) {
      state.openEncounterGeneratorRequest = false
      state.encounterSeed = null
    },
    LOAD_CALENDAR_NOTES(state, notes) {
      state.calendar_notes = notes ?? []
    },
    LOAD_LEVEL_CAP(state, cap) {
      state.level_cap = cap ?? null
    },
    LOAD_SUBCLASSES(state, subclasses) {
      state.subclasses = subclasses ?? []
    },
    SET_LEVEL_CAP(state, cap) {
      state.level_cap = cap
      dataService.patchUserPrefs({ level_cap: cap }).catch(console.warn)
    },
    LOAD_HEROIC_INSPIRATION_FROM_RESTS(state, on) {
      state.heroic_inspiration_from_rests = on !== false
    },
    SET_HEROIC_INSPIRATION_FROM_RESTS(state, on) {
      state.heroic_inspiration_from_rests = on
      dataService
        .patchUserPrefs({ heroic_inspiration_from_rests: on })
        .catch(console.warn)
    },
    SAVE_CALENDAR_NOTE(state, note) {
      const idx = state.calendar_notes.findIndex((n) => n.id === note.id)
      if (idx !== -1) {
        state.calendar_notes.splice(idx, 1, note)
      } else {
        state.calendar_notes.push(note)
      }
      dataService
        .patchUserPrefs({ calendar_notes: state.calendar_notes })
        .catch(console.warn)
    },
    DELETE_CALENDAR_NOTE(state, id) {
      state.calendar_notes = state.calendar_notes.filter((n) => n.id !== id)
      dataService
        .patchUserPrefs({ calendar_notes: state.calendar_notes })
        .catch(console.warn)
    },
    LONG_REST(state, payload = {}) {
      // Rest rules live in engine/rules/5e/rest.js — this just applies the
      // per-character patch it returns. skipChars: characters whose rest
      // was interrupted (see applyLongRest's `interrupted` option).
      const skipChars = payload?.skipChars ?? []
      state.characters = state.characters.map((char) => ({
        ...char,
        ...applyLongRest(char, {
          interrupted: skipChars.includes(char.name),
          equippedItems: equippedBy(char, state.party_items),
          heroicInspirationFromRests: state.heroic_inspiration_from_rests,
        }).patch,
      }))
      if (!state.dirtyTables.includes('characters'))
        state.dirtyTables.push('characters')
      state.restVersion += 1

      // Item charges — daily and short_rest both recharge on long rest; dice
      // items auto-roll (see LONG_REST_RECHARGE_TYPES in rest.js).
      state.party_items = rechargeItems(
        state.party_items,
        LONG_REST_RECHARGE_TYPES
      )
      if (!state.dirtyTables.includes('party_items'))
        state.dirtyTables.push('party_items')

      // Advance active party's day (immutable update — no patchUserPrefs here;
      // the modal's Save/Skip path calls SET_PARTIES which owns party persistence)
      const activeIdx = state.parties.findIndex((p) => p.active)
      if (activeIdx !== -1) {
        const p = state.parties[activeIdx]
        const updated = [...state.parties]
        updated[activeIdx] = { ...p, game_day: (p.game_day ?? 1) + 1 }
        state.parties = updated
      } else {
        state.game_day += 1
        localStorage.setItem('game_day', state.game_day)
      }
    },
    SHORT_REST(state, spentMap) {
      // spentMap: { [charName]: { diceSpent: number, hpGained: number } }
      state.characters = state.characters.map((char) => ({
        ...char,
        ...applyShortRest(char, {
          ...spentMap[char.name],
          equippedItems: equippedBy(char, state.party_items),
        }).patch,
      }))
      if (!state.dirtyTables.includes('characters'))
        state.dirtyTables.push('characters')
      state.restVersion += 1

      // Item charges — recharge short_rest items
      state.party_items = rechargeItems(
        state.party_items,
        SHORT_REST_RECHARGE_TYPES
      )
      if (!state.dirtyTables.includes('party_items'))
        state.dirtyTables.push('party_items')
    },
    // patch: the `patch` object returned by engine.diffLevelUp (see
    // /api/engine/preview-level-up and LevelUpTool.vue) — applied as-is via
    // a shallow merge, since diffLevelUp already computed every field that
    // actually changed (level, hp, classes, features, spell_slots/pact_magic,
    // stat_* if an ASI/feat was resolved).
    //
    // Deliberately does NOT mark 'characters' dirty — a level-up is a big
    // enough edit that the project owner wants it exempt from the ambient
    // 1.5s autosave (AppLayout.vue's `hasChanges` watcher) and persisted only
    // via LevelUpTool.vue's explicit "Save Changes" button instead.
    APPLY_LEVEL_UP(state, { characterName, patch }) {
      if (!state.draftCharacters.includes(characterName))
        state.draftCharacters = [...state.draftCharacters, characterName]
      state.characters = state.characters.map((char) =>
        char.name === characterName ? { ...char, ...patch } : char
      )
    },
    // A brand-new character built by NewCharacterTool.vue. Deliberately does
    // NOT mark 'characters' dirty, same reasoning as APPLY_LEVEL_UP — new
    // characters go through the explicit save/revert bar
    // (pendingCharacterSaves.js), not the ambient autosave.
    ADD_CHARACTER(state, character) {
      if (!state.draftCharacters.includes(character.name))
        state.draftCharacters = [...state.draftCharacters, character.name]
      state.characters = [...state.characters, character]
    },
    // Discards a character that was never saved — 'characters' has no
    // matching row in `originals` for it at all, so reverting it means
    // removing it, not restoring some baseline that doesn't exist.
    REMOVE_CHARACTER(state, { characterName }) {
      state.draftCharacters = state.draftCharacters.filter(
        (n) => n !== characterName
      )
      state.characters = state.characters.filter(
        (c) => c.name !== characterName
      )
    },
    // Payload is either a bare itemId (spend/restore 1, the original shape —
    // still what CharacterInventory.vue's flat +/- buttons pass) or
    // {itemId, amount} for a specific-cost spend, e.g. BattleItemsPanel
    // casting a spell with a real charge_cost > 1.
    SPEND_CHARGE(state, payload) {
      const { itemId, amount = 1 } =
        typeof payload === 'string' ? { itemId: payload } : payload
      state.party_items = state.party_items.map((item) =>
        item.id === itemId ? spendCharge(item, amount) : item
      )
      if (!state.dirtyTables.includes('party_items'))
        state.dirtyTables.push('party_items')
    },
    RESTORE_CHARGE(state, payload) {
      const { itemId, amount = 1 } =
        typeof payload === 'string' ? { itemId: payload } : payload
      state.party_items = state.party_items.map((item) =>
        item.id === itemId ? restoreCharge(item, amount) : item
      )
      if (!state.dirtyTables.includes('party_items'))
        state.dirtyTables.push('party_items')
    },
    // Spends/restores one use of an independent, non-pooled spell grant (see
    // dnd.normalizeItemSpellGrant's uses_max/uses_current) — e.g. one bead of
    // a Necklace of Prayer Beads. choiceGroup semantics live in
    // engine/rules/5e/limitedUse.js.
    SPEND_GRANT_USE(state, { itemId, spellName, choiceGroup }) {
      state.party_items = state.party_items.map((item) =>
        item.id === itemId && Array.isArray(item.spells_granted)
          ? {
              ...item,
              spells_granted: spendGrantUse(item.spells_granted, {
                spellName,
                choiceGroup,
              }),
            }
          : item
      )
      if (!state.dirtyTables.includes('party_items'))
        state.dirtyTables.push('party_items')
    },
    RESTORE_GRANT_USE(state, { itemId, spellName, choiceGroup }) {
      state.party_items = state.party_items.map((item) =>
        item.id === itemId && Array.isArray(item.spells_granted)
          ? {
              ...item,
              spells_granted: restoreGrantUse(item.spells_granted, {
                spellName,
                choiceGroup,
              }),
            }
          : item
      )
      if (!state.dirtyTables.includes('party_items'))
        state.dirtyTables.push('party_items')
    },
    // Spends/restores one use of a limited-use character/companion feature
    // (Action Surge, Second Wind, Rage, a Battle Master superiority die,
    // etc.) — matched by name since that's how features are already
    // deduped/displayed everywhere else. Real gap found 2026-09-18:
    // uses_max/uses_current were DISPLAYED but nothing could decrement one.
    SPEND_FEATURE_USE(
      state,
      { characterName, table = 'characters', featureName }
    ) {
      state[table] = state[table].map((c) =>
        c.name !== characterName || !c.features
          ? c
          : {
              ...c,
              features: c.features.map((f) =>
                f.name === featureName ? spendUse(f) : f
              ),
            }
      )
      if (!state.dirtyTables.includes(table)) state.dirtyTables.push(table)
    },
    RESTORE_FEATURE_USE(
      state,
      { characterName, table = 'characters', featureName }
    ) {
      state[table] = state[table].map((c) =>
        c.name !== characterName || !c.features
          ? c
          : {
              ...c,
              features: c.features.map((f) =>
                f.name === featureName ? restoreUse(f) : f
              ),
            }
      )
      if (!state.dirtyTables.includes(table)) state.dirtyTables.push(table)
    },
    // Same idea for a spell's own free-cast charge (character.spells[]
    // .uses_max/uses_current/recharge — see diffLevelUp.js's
    // grants_spells.free_cast doc), a separate tracking need from
    // featureGranted: true (that only means "doesn't count against known-
    // spell totals"). Matched by name.
    SPEND_SPELL_USE(state, { characterName, table = 'characters', spellName }) {
      state[table] = state[table].map((c) =>
        c.name !== characterName || !c.spells
          ? c
          : {
              ...c,
              spells: c.spells.map((s) =>
                s.name === spellName ? spendUse(s) : s
              ),
            }
      )
      if (!state.dirtyTables.includes(table)) state.dirtyTables.push(table)
    },
    RESTORE_SPELL_USE(
      state,
      { characterName, table = 'characters', spellName }
    ) {
      state[table] = state[table].map((c) =>
        c.name !== characterName || !c.spells
          ? c
          : {
              ...c,
              spells: c.spells.map((s) =>
                s.name === spellName ? restoreUse(s) : s
              ),
            }
      )
      if (!state.dirtyTables.includes(table)) state.dirtyTables.push(table)
    },
    // Same idea for a weapon's own granted effect (item.weapon_effects[],
    // e.g. Stormcaller's Cutlass's Stormcaller's Strike) — matched by item
    // id + effect name.
    SPEND_WEAPON_EFFECT_USE(state, { itemId, effectName }) {
      state.party_items = state.party_items.map((item) =>
        item.id === itemId && Array.isArray(item.weapon_effects)
          ? {
              ...item,
              weapon_effects: item.weapon_effects.map((e) =>
                e.name === effectName ? spendUse(e) : e
              ),
            }
          : item
      )
      if (!state.dirtyTables.includes('party_items'))
        state.dirtyTables.push('party_items')
    },
    RESTORE_WEAPON_EFFECT_USE(state, { itemId, effectName }) {
      state.party_items = state.party_items.map((item) =>
        item.id === itemId && Array.isArray(item.weapon_effects)
          ? {
              ...item,
              weapon_effects: item.weapon_effects.map((e) =>
                e.name === effectName ? restoreUse(e) : e
              ),
            }
          : item
      )
      if (!state.dirtyTables.includes('party_items'))
        state.dirtyTables.push('party_items')
    },
    DELETE_PARTY_ITEM(state, itemId) {
      const idx = state.party_items.findIndex((i) => i.id === itemId)
      if (idx !== -1) {
        state.party_items.splice(idx, 1)
        if (!state.dirtyTables.includes('party_items')) {
          state.dirtyTables.push('party_items')
        }
      }
    },
    ADJUST_PARTY_GOLD(state, amount) {
      if (!state.finances.party_purse) {
        state.finances.party_purse = { gold: 0 }
      }
      state.finances.party_purse.gold += Number(amount) || 0
      if (!state.dirtyTables.includes('finances')) {
        state.dirtyTables.push('finances')
      }
    },
    // Crossing Profit System (house_rules.json) — `pending` holds week 1's
    // rolled result across the tool's two-week cycle; null between cycles
    // (right after week 2 combines, or before week 1 has ever been rolled).
    // See WeeklyEvents.vue's rollCrossingProfit().
    SET_CROSSING_PROFIT_PENDING(state, pending) {
      state.finances = {
        ...state.finances,
        crossing_profit: { ...(state.finances.crossing_profit || {}), pending },
      }
      if (!state.dirtyTables.includes('finances')) {
        state.dirtyTables.push('finances')
      }
    },
    // Holds the computed 2-week combined result once week 2 has been
    // rolled but before it's actually been applied to party_purse.gold —
    // real gold changing hands is a deliberate explicit action (an "Apply"
    // button), not automatic. See WeeklyEvents.vue's applyCrossingProfit().
    SET_CROSSING_PROFIT_AWAITING(state, awaiting) {
      state.finances = {
        ...state.finances,
        crossing_profit: {
          ...(state.finances.crossing_profit || {}),
          awaiting_application: awaiting,
        },
      }
      if (!state.dirtyTables.includes('finances')) {
        state.dirtyTables.push('finances')
      }
    },
    // The Weekly Events tool's single marker: the day count of the last
    // week-end it has applied. The next roll covers the week ending after it.
    SET_WEEKS_RESOLVED_THROUGH(state, dayCount) {
      state.finances = {
        ...state.finances,
        weekly_resolution: {
          ...(state.finances.weekly_resolution || {}),
          resolved_through: dayCount,
        },
      }
      if (!state.dirtyTables.includes('finances')) {
        state.dirtyTables.push('finances')
      }
    },
    // The goods a Weekly Events week hands over besides gold (shop perks and
    // the cargo find): `components` ({ type, value_gp, quantity } grants) go
    // into the active party's Spell Components ledger, `items` ({ name,
    // catalog_id, type } library items) join the party stock. Both are
    // applied together with the week's gold, never on the roll.
    GRANT_WEEKLY_GOODS(state, { components = [], items = [] }) {
      const partyId = state.parties.find((p) => p.active)?.id ?? null
      let nextNum = nextPartyItemNum(state.party_items)
      if (components.length) {
        const idx = state.party_items.findIndex(
          (i) =>
            i.name === COMPONENT_LEDGER_NAME &&
            i.carried_by === 'party' &&
            Array.isArray(i.contents) &&
            (i.party_id ?? null) === partyId
        )
        if (idx !== -1) {
          const ledger = state.party_items[idx]
          state.party_items.splice(idx, 1, {
            ...ledger,
            contents: addToLedger(ledger.contents, components),
          })
        } else {
          state.party_items.push({
            id: `items_${nextNum++}`,
            name: COMPONENT_LEDGER_NAME,
            type: 'material',
            slot: 'none',
            effect:
              'Spell components set aside by the Dawn Blades’ shops and ships (see the Weekly Events tool). A running per-party ledger; edit the rows when components are used, sold or broken down into Weave Dust.',
            equipped_by: 'disallowed',
            carried_by: 'party',
            party_id: partyId,
            attuned: false,
            notes: '',
            contents: addToLedger([], components),
          })
        }
      }
      for (const item of items) {
        state.party_items.push({
          ...partyItemFor(item),
          id: `items_${nextNum++}`,
          party_id: partyId,
        })
      }
      if (!state.dirtyTables.includes('party_items')) {
        state.dirtyTables.push('party_items')
      }
    },
    SET_CURRENCY(state, { key, value }) {
      if (!state.finances.party_purse) state.finances.party_purse = {}
      state.finances.party_purse[key] = Number(value) || 0
      if (!state.dirtyTables.includes('finances')) {
        state.dirtyTables.push('finances')
      }
    },
    ADJUST_CURRENCY(state, { key, amount }) {
      if (!state.finances.party_purse) state.finances.party_purse = {}
      const current = Number(state.finances.party_purse[key]) || 0
      state.finances.party_purse[key] = current + (Number(amount) || 0)
      if (!state.dirtyTables.includes('finances')) {
        state.dirtyTables.push('finances')
      }
    },
  },

  actions: {
    // Moves an item into a character's bag (drag-and-drop onto a portrait).
    // Returns { before, after } so the caller can offer an undo, or null if
    // nothing changed (unknown item, or the character already has it).
    transferItem({ state, commit }, { itemId, toCharacter }) {
      const before = state.party_items.find((i) => i.id === itemId)
      const after = transferItemToCharacter(before, toCharacter)
      if (!after) return null
      commit('UPDATE_ITEM', after)
      return { before, after }
    },

    async loadAll({ commit }) {
      const tables = [
        'characters',
        'npcs',
        'places',
        'party_items',
        'companions',
        'world',
        'finances',
        'networks',
        'assets',
        'relationships',
        'lore',
        'spellbooks',
        'mounts',
      ]
      const originals = {}
      for (const table of tables) {
        const data = await dataService.get(table)
        if (data !== undefined)
          originals[table] = JSON.parse(JSON.stringify(data))
        commit('SET_TABLE', { table, data })
      }
      commit('SET_ORIGINALS', originals)

      try {
        const res = await fetch('/api/engine/subclasses')
        if (res.ok) commit('LOAD_SUBCLASSES', await res.json())
      } catch (e) {
        console.warn('Failed to load subclasses', e)
      }
      commit('SET_LOADED', true)

      // Load parties from user_prefs (migrating old savedParties format if needed)
      try {
        const prefs = await dataService.getUserPrefs()
        if (prefs.parties?.length) {
          commit('LOAD_PARTIES', prefs.parties)
        } else if (prefs.savedParties?.length) {
          // Migrate old combat-context format → new parties format
          const migrated = prefs.savedParties.map((p, i) => ({
            id: `party_${Date.now()}_${i}`,
            name: p.name,
            members: p.members,
            active: i === 0,
          }))
          commit('LOAD_PARTIES', migrated)
          dataService.patchUserPrefs({ parties: migrated }).catch(console.warn)
        }
        if (prefs.calendar_notes) {
          commit('LOAD_CALENDAR_NOTES', prefs.calendar_notes)
        }
        if (prefs.level_cap != null) {
          commit('LOAD_LEVEL_CAP', prefs.level_cap)
        }
        if (prefs.heroic_inspiration_from_rests === false) {
          commit('LOAD_HEROIC_INSPIRATION_FROM_RESTS', false)
        }
      } catch (e) {
        console.warn('Failed to load user_prefs', e)
      }
    },

    // Saves one table via a 3-way merge against whatever's currently on
    // disk (see dataService.save / server.js). The server may return a
    // merged result that differs from what we sent — e.g. a row a direct
    // file edit added that this tab never loaded — so we resync local
    // state to that merged truth rather than assuming our copy was final.
    //
    // `arg` is a table name, or { table, includeDrafts } — an explicit
    // "save these characters" button passes includeDrafts: true; the ambient
    // autosave never does, so an unsaved level-up or new character is held
    // back (see engine/rules/draftSaves.js).
    async save({ state, commit }, arg) {
      const { table, includeDrafts = false } =
        typeof arg === 'string' ? { table: arg } : arg
      const drafts =
        table === 'characters' && !includeDrafts ? state.draftCharacters : []
      const outgoing =
        table === 'characters'
          ? rowsForAmbientSave(
              state.characters,
              state.originals.characters,
              drafts
            )
          : state[table]
      const result = await dataService.save(
        table,
        outgoing,
        state.originals[table]
      )
      if (result && result.data !== undefined) {
        const data =
          table === 'characters'
            ? restoreDrafts(result.data, state.characters, drafts)
            : result.data
        commit('SET_TABLE', { table, data })
      }
      return result
    },

    async saveAll({ dispatch, commit, state }) {
      const tables = state.dirtyTables.length
        ? [...state.dirtyTables]
        : ['characters', 'npcs', 'places', 'party_items', 'world', 'finances']
      const conflicts = []
      for (const table of tables) {
        const result = await dispatch('save', table)
        if (result?.conflicts?.length) {
          conflicts.push(
            ...result.conflicts.map((path) => `${table}${path.slice(1)}`)
          )
        }
      }
      // Update originals to the merged (post-save) state and clear dirty
      // tracking — state[table] now reflects the merged truth on disk,
      // written by each 'save' dispatch above.
      const newOriginals = {}
      const heldDrafts = [...state.draftCharacters]
      tables.forEach((table) => {
        // A draft character stays at its last-saved baseline — it wasn't
        // written, so it must still read as pending.
        const rows =
          table === 'characters'
            ? rowsForAmbientSave(
                state.characters,
                state.originals.characters,
                heldDrafts
              )
            : state[table]
        newOriginals[table] = JSON.parse(JSON.stringify(rows))
      })
      commit('SET_ORIGINALS', {
        ...state.originals,
        ...newOriginals,
      })
      commit('CLEAR_DIRTY_TABLES')
      return { conflicts }
    },
  },

  getters: {
    // Parties that are in play — everything except ones the DM has marked
    // inactive. Every picker/grouping outside Manage Parties reads this.
    liveParties: (state) => state.parties.filter((p) => !p.inactive),
    activeParty: (state) => state.parties.find((p) => p.active) ?? null,
    activePartyDay: (state) => {
      const active = state.parties.find((p) => p.active)
      return active?.game_day ?? state.game_day
    },
    dirtyTables: (state) => state.dirtyTables,
    hasChanges: (state) => state.dirtyTables.length > 0,
    changes: (state) => {
      const changes = {}
      state.dirtyTables.forEach((table) => {
        if (
          JSON.stringify(state[table]) !==
          JSON.stringify(state.originals[table])
        ) {
          changes[table] = {
            original: state.originals[table],
            current: state[table],
          }
        }
      })
      return changes
    },
  },
})
