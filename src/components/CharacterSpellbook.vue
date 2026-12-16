<template>
  <div class="spellbook" v-if="character">
    <!-- ── Top bar: slots + preparation counter ── -->
    <div class="sb-topbar">
      <!-- Spell slots (includes pact magic, if any) -->
      <SpellSlotsTracker :character="character" />

      <!-- Preparation counter (only for classes that prepare) -->
      <div
        v-if="preparationInfo"
        class="sb-prep-counter"
        :title="preparationInfo.tooltip"
      >
        <span class="sb-prep-label">Prepared</span>
        <span
          class="sb-prep-fraction"
          :class="{ 'sb-prep-over': preparationInfo.over }"
        >
          {{ preparationInfo.prepared
          }}<span class="sb-prep-max"> / {{ preparationInfo.max }}</span>
        </span>
        <div class="sb-prep-bar">
          <div
            class="sb-prep-bar-fill"
            :class="{ 'sb-prep-bar-over': preparationInfo.over }"
            :style="{
              width:
                Math.min(
                  100,
                  (preparationInfo.prepared / preparationInfo.max) * 100
                ) + '%',
            }"
          ></div>
        </div>
        <span class="sb-prep-hint"
          >hover for the math · domain spells free · click a dot to toggle</span
        >
      </div>
    </div>

    <!-- ── Readiness legend — the 3-color dot axis (ready/always-ready/not
         ready) plus the source-badge letters, so a new reader doesn't have
         to guess what a colored dot or a lone letter means. ── -->
    <div class="sb-legend">
      <span class="sb-legend-item"
        ><span class="sb-dot sb-dot--ready sb-legend-dot"></span> Prepared</span
      >
      <span class="sb-legend-item"
        ><span class="sb-dot sb-dot--ready sb-dot--fixed sb-legend-dot"></span>
        Always ready</span
      >
      <span class="sb-legend-item"
        ><span class="sb-dot sb-legend-dot"></span> Not prepared</span
      >
      <span class="sb-legend-item sb-legend-badges">
        <span class="sb-badge sb-badge--domain">D</span>omain
        <span class="sb-badge sb-badge--oath">O</span>ath
        <span class="sb-badge sb-badge--bonus">B</span>onus
        <span class="sb-badge sb-badge--homebrew">H</span>omebrew
        <span class="sb-badge sb-badge--feat">F</span>eature
        <span class="sb-badge sb-badge--item">I</span>tem
      </span>
    </div>

    <!-- ── Weave Phase Grid (Weave Attunement subclass only) ── -->
    <WeavePhaseGrid
      v-if="character.weave_phase !== undefined"
      :character="character"
      @open-spell="openSpell"
    />

    <!-- ── Cross-character spell search ── -->
    <div class="sb-search-bar">
      <input
        v-model="spellSearch"
        class="sb-cross-search"
        placeholder="Search spells across all characters…"
        type="search"
      />
      <transition name="fade">
        <span
          v-if="spellSearchLower && !currentCharHasMatch"
          class="sb-search-miss"
        >
          {{ character.name }} doesn't have this spell
          <template v-if="crossCharMatches.length">
            — known by {{ crossCharMatches.join(', ') }}</template
          >
        </span>
        <span
          v-else-if="spellSearchLower && crossCharMatches.length"
          class="sb-search-miss"
        >
          Also known by {{ crossCharMatches.join(', ') }}
        </span>
      </transition>
    </div>

    <!-- ── Spell groups (spells in character record) ── -->
    <div
      v-for="group in filteredSpellGroups"
      :key="group.level"
      class="sb-group"
      :class="{ 'sb-group--filtered': spellSearchLower && !group.hasMatch }"
    >
      <div class="sb-group-header">
        <span class="sb-group-label">{{ group.label }}</span>
        <span v-if="group.slotInfo" class="sb-slot-badge">{{
          group.slotInfo
        }}</span>
        <span
          v-if="
            group.unpreparedCount &&
            preparationInfo &&
            !characterUsesFullClassList
          "
          class="sb-group-sub"
        >
          {{ group.preparedCount }} prepared ·
          {{ group.unpreparedCount }} unprepared
        </span>
      </div>

      <!-- Prepared spells grid -->
      <div class="sb-spell-grid">
        <div
          v-for="spell in group.prepared"
          :key="spell.name + (spell.bonusSpell ? '-bonus' : '')"
          class="sb-spell-entry"
          :class="{
            'sb-entry--match': isMatch(spell),
            'sb-entry--dim': spellSearchLower && !isMatch(spell),
          }"
        >
          <button
            class="sb-dot sb-dot--ready"
            :class="{ 'sb-dot--fixed': !canToggle(spell) }"
            :disabled="!canToggle(spell)"
            :title="prepTitle(spell)"
            @click.stop="togglePrepared(spell)"
          ></button>
          <span
            class="sb-name"
            @click="openSpell(spell)"
            :title="nameTitle(spell)"
            >{{ spell.name }}</span
          >
          <span
            v-if="isDomainSpell(spell)"
            class="sb-badge sb-badge--domain"
            :title="subclassTitle(spell, 'Domain — always prepared')"
            >D</span
          >
          <span
            v-else-if="isOathSpell(spell)"
            class="sb-badge sb-badge--oath"
            :title="subclassTitle(spell, 'Oath — always prepared')"
            >O</span
          >
          <span
            v-else-if="spell.bonusSpell"
            class="sb-badge sb-badge--bonus"
            :title="subclassTitle(spell, 'Subclass bonus spell')"
            >B</span
          >
          <span
            v-else-if="spell.homebrew"
            class="sb-badge sb-badge--homebrew"
            title="Homebrew"
            >H</span
          >
          <span
            v-else-if="spell.featureGranted"
            class="sb-badge sb-badge--feat"
            :title="sourceTitle(spell)"
            >F</span
          >
          <span
            v-else-if="spell.itemGranted"
            class="sb-badge sb-badge--item"
            :title="sourceTitle(spell)"
            >I</span
          >
          <!-- Item spell that only works near the item's pair — marked per
               spell, so the same item's solo spells carry no link. -->
          <PairBadge
            v-if="spell.pair"
            :info="spell.pair"
            :effect="spell.name"
            @open="openSpell(spell)"
          />
          <!-- Free-cast (doesn't consume a spell slot) — a real, separate
               fact from featureGranted's "F" badge above, which only ever
               meant "doesn't count against known-spell totals." Most
               featureGranted spells (a subclass's own bonus spells, a
               domain/oath spell) still cost a normal slot to cast; only
               these (Fey Touched etc., or a species' tiered spell) don't,
               and only they carry uses_max/freeCastAtWill at all. Shown
               alongside the F badge, not instead of it, since both facts
               can be true of the same spell at once. -->
          <span
            v-if="spell.freeCastAtWill"
            class="sb-badge sb-badge--freecast"
            title="Cast at will — no spell slot needed"
            >∞</span
          >
          <template v-else-if="spell.uses_max != null">
            <button
              class="sb-freecast-pip has-tip"
              :disabled="(spell.uses_current ?? spell.uses_max) <= 0"
              :title="`Free cast — no spell slot needed. ${
                spell.uses_current ?? spell.uses_max
              } of ${spell.uses_max} remaining, recharges ${$dnd.rechargeLabel(
                spell.recharge
              )}. Click to spend.`"
              @click.stop="spendSpellUse(spell)"
            >
              {{ spell.uses_current ?? spell.uses_max }}/{{ spell.uses_max }}
            </button>
            <button
              v-if="(spell.uses_current ?? spell.uses_max) < spell.uses_max"
              class="sb-freecast-restore"
              title="Restore one free cast (undo)"
              @click.stop="restoreSpellUse(spell)"
            >
              +1
            </button>
          </template>
          <span
            v-if="spellMeta[spell.name] && spellMeta[spell.name].concentration"
            class="sb-badge sb-badge--conc"
            title="Concentration"
            >C</span
          >
          <span
            v-if="spellMeta[spell.name]"
            class="sb-badge sb-badge--action"
            >{{ actionLabel(spellMeta[spell.name].actionType) }}</span
          >
          <span
            v-if="spellMeta[spell.name] && spellMeta[spell.name].school"
            class="sb-badge sb-badge--school"
            :style="{
              color: $dnd.schoolColorVar(spellMeta[spell.name].school),
              borderColor: $dnd.schoolColorVar(spellMeta[spell.name].school),
            }"
            :title="spellMeta[spell.name].school"
            >{{ schoolAbbr(spellMeta[spell.name].school) }}</span
          >
        </div>
      </div>

      <!-- Unprepared spells (Wizard spellbook only — not shown for full-class-list classes) -->
      <template
        v-if="
          preparationInfo &&
          !characterUsesFullClassList &&
          group.unprepared.length
        "
      >
        <div class="sb-unprepared-divider">
          <span>Not prepared today</span>
        </div>
        <div class="sb-spell-grid sb-spell-grid--dim">
          <div
            v-for="spell in group.unprepared"
            :key="spell.name"
            class="sb-spell-entry"
            :class="{
              'sb-entry--match': isMatch(spell),
              'sb-entry--dim': spellSearchLower && !isMatch(spell),
            }"
          >
            <button
              class="sb-dot"
              :title="prepTitle(spell)"
              @click.stop="togglePrepared(spell)"
            ></button>
            <span
              class="sb-name sb-name--unprepared"
              @click="openSpell(spell)"
              :title="spell.name"
              >{{ spell.name }}</span
            >
            <span
              v-if="
                spellMeta[spell.name] && spellMeta[spell.name].concentration
              "
              class="sb-badge sb-badge--conc"
              title="Concentration"
              >C</span
            >
            <span
              v-if="spellMeta[spell.name]"
              class="sb-badge sb-badge--action"
              >{{ actionLabel(spellMeta[spell.name].actionType) }}</span
            >
            <span
              v-if="spellMeta[spell.name] && spellMeta[spell.name].school"
              class="sb-badge sb-badge--school"
              :style="{
                color: $dnd.schoolColorVar(spellMeta[spell.name].school),
                borderColor: $dnd.schoolColorVar(spellMeta[spell.name].school),
              }"
              :title="spellMeta[spell.name].school"
              >{{ schoolAbbr(spellMeta[spell.name].school) }}</span
            >
          </div>
        </div>
      </template>
    </div>

    <div v-if="!spellGroups.length" class="sb-empty">
      No spells recorded for this character.
    </div>

    <!-- ── Browse class spell list (Cleric, Druid, Paladin, Ranger, Artificer) ── -->
    <div v-if="characterUsesFullClassList && classSpellList" class="sb-browse">
      <div class="sb-browse-header">
        <span class="sb-browse-title"
          >{{ $dnd.classLabel(character) }} Spell List</span
        >
        <span class="sb-browse-count"
          >{{ availableToPrepare.length }} available</span
        >
        <div class="sb-browse-controls">
          <input
            v-model="availableSearch"
            class="sb-search"
            placeholder="Search…"
            type="search"
          />
          <select v-model.number="availableLevelFilter" class="sb-level-select">
            <option :value="0">All levels</option>
            <option v-for="l in maxSpellLevel" :key="l" :value="l">
              Level {{ l }}
            </option>
          </select>
        </div>
      </div>

      <div
        v-if="preparationInfo && preparationInfo.over"
        class="sb-browse-warning"
      >
        Preparation limit reached ({{ preparationInfo.prepared }} /
        {{ preparationInfo.max }}) — unprepare a spell first
      </div>

      <div
        v-if="availableToPrepare.length"
        class="sb-spell-grid sb-spell-grid--dim"
      >
        <div
          v-for="spell in availableToPrepare"
          :key="spell.name"
          class="sb-spell-entry"
          :class="{
            'sb-entry--match': isMatch(spell),
            'sb-entry--dim': spellSearchLower && !isMatch(spell),
          }"
        >
          <button
            class="sb-dot"
            :disabled="preparationInfo && preparationInfo.over"
            :title="
              preparationInfo && preparationInfo.over
                ? 'Preparation limit reached'
                : 'Click to prepare'
            "
            @click.stop="prepareFromClassList(spell)"
          ></button>
          <span
            class="sb-name sb-name--available"
            @click="openSpell(spell)"
            :title="spell.name"
            >{{ spell.name }}</span
          >
          <span class="sb-badge sb-badge--level">{{
            spell.level === 0 ? 'C' : spell.level
          }}</span>
        </div>
      </div>
      <div v-else-if="availableSearch" class="sb-browse-empty">
        No spells match "{{ availableSearch }}"
      </div>
      <div v-else class="sb-browse-empty">
        All {{ $dnd.classLabel(character) }} spells are in your prepared list.
      </div>
    </div>

    <!-- Detail popup -->
    <DetailPopup
      v-if="popupOpen && popupItem"
      :open="popupOpen"
      :item="popupItem"
      @close="popupOpen = false"
    />
  </div>
</template>

<script>
import { dnd } from '@/utils/dnd_utils.js'
import { lookupSpell } from '@/utils/lookupService.js'
import {
  getCharacterSpells,
  getClassSpellList,
  usesFullClassList,
} from '@/utils/spellUtils.js'
import { preparedSpellLimit } from '@/utils/preparedSpells.js'
import DetailPopup from '@/components/DetailPopup.vue'
import PairBadge from '@/components/PairBadge.vue'
import WeavePhaseGrid from '@/components/WeavePhaseGrid.vue'
import SpellSlotsTracker from '@/components/SpellSlotsTracker.vue'
import { pairFields } from '@/utils/pairedItems.js'

export default {
  name: 'CharacterSpellbook',
  components: { DetailPopup, PairBadge, WeavePhaseGrid, SpellSlotsTracker },

  props: {
    character: { type: Object, required: true },
  },

  data() {
    return {
      spellMeta: {},
      resolvedLevels: {},
      popupOpen: false,
      popupItem: null,
      availableSearch: '',
      availableLevelFilter: 0,
      spellSearch: '',
    }
  },

  computed: {
    partyItems() {
      return this.$store.state.party_items ?? []
    },
    allSpells() {
      return getCharacterSpells(
        this.character,
        this.partyItems,
        this.$store.state.subclasses,
        this.$store.state.spellbooks
      )
    },

    classSpellList() {
      return getClassSpellList(this.character)
    },

    characterUsesFullClassList() {
      return usesFullClassList(this.character)
    },

    maxSpellLevel() {
      const slots = this.character.spell_slots ?? {}
      const levels = Object.keys(slots)
        .map((k) => parseInt(k.replace('level_', '')))
        .filter((n) => !isNaN(n) && (slots[`level_${n}`]?.max ?? 0) > 0)
      if (levels.length === 0) return 0
      return Math.max(...levels)
    },

    // Spells from the class list that are NOT currently prepared.
    // For full-class-list classes, any unprepared spell (whether it was removed or
    // still sits in the record with prepared: false) belongs here, not in a limbo section.
    availableToPrepare() {
      if (!this.classSpellList || !this.characterUsesFullClassList) return []
      const preparedNames = new Set(
        this.allSpells.filter((s) => this.isReady(s)).map((s) => s.name)
      )
      const search = this.availableSearch.toLowerCase()
      return this.classSpellList.filter((s) => {
        if (preparedNames.has(s.name)) return false
        if (s.level > this.maxSpellLevel) return false
        if (
          this.availableLevelFilter > 0 &&
          s.level !== this.availableLevelFilter
        )
          return false
        if (search && !s.name.toLowerCase().includes(search)) return false
        return true
      })
    },

    preparationInfo() {
      // The limit itself (each class's 2024 table column, summed across a
      // multiclass) is engine/rules/5e/preparedSpells.js.
      const limit = preparedSpellLimit(this.character)
      if (!limit) return null
      const max = limit.max

      // Only count non-domain, non-oath, non-bonus-spell, non-cantrip spells
      // toward the limit — uses the same isAlwaysReady() union isReady()
      // itself checks, so a hand-entered domain/oath spell (spell.type ===
      // 'domain'/'oath', not the boolean spell.domain flag) is correctly
      // excluded here too. Before this fix, a character like Revven (whose
      // Tempest Domain spells use the type-string convention) would have
      // his always-prepared domain spells wrongly counted against his
      // prepared-spell limit.
      const prepared = this.allSpells.filter(
        (s) => s.level > 0 && !this.isAlwaysReady(s) && this.isReady(s)
      ).length

      return {
        prepared,
        max,
        over: prepared > max,
        tooltip: dnd._formatBreakdown({
          value: max,
          breakdown: limit.breakdown,
        }),
      }
    },

    spellGroups() {
      const byLevel = {}
      for (const spell of this.allSpells) {
        const lvl = spell.level ?? this.resolvedLevels[spell.name] ?? -1
        if (!byLevel[lvl]) byLevel[lvl] = []
        byLevel[lvl].push(spell)
      }

      const slots = this.character.spell_slots ?? {}
      const pm = this.character.pact_magic

      return Object.keys(byLevel)
        .map(Number)
        .sort((a, b) => {
          if (a === -1) return 1
          if (b === -1) return -1
          return a - b
        })
        .map((lvl) => {
          const spells = byLevel[lvl]
          const slotKey = `level_${lvl}`
          let slotInfo = null
          if (lvl > 0) {
            if (slots[slotKey]) {
              const s = slots[slotKey]
              slotInfo = `${this.slotCurrent(s)}/${s.max} slots`
            } else if (pm && pm.slot_level === lvl) {
              slotInfo = `${this.slotCurrent(pm)}/${pm.max} pact`
            }
          }

          // Alphabetized within the level — project owner's ask 2026-09-25,
          // easier to scan a level's spells than hunting through whatever
          // order they happened to be added/granted in.
          const byName = (a, b) => a.name.localeCompare(b.name)
          const prepared = spells.filter((s) => this.isReady(s)).sort(byName)
          const unprepared = this.preparationInfo
            ? spells.filter((s) => !this.isReady(s)).sort(byName)
            : []

          return {
            level: lvl,
            label:
              lvl === -1
                ? 'Feature Spells'
                : lvl === 0
                ? 'Cantrips'
                : `Level ${lvl}`,
            prepared,
            unprepared,
            preparedCount: prepared.length,
            unpreparedCount: unprepared.length,
            slotInfo,
          }
        })
        .filter((g) => g.prepared.length + g.unprepared.length > 0)
    },

    // ── Cross-character spell search ──
    spellSearchLower() {
      return this.spellSearch.trim().toLowerCase()
    },

    allCharacters() {
      return this.$store.state.characters ?? []
    },

    // Map: lowercase spell name → array of OTHER character names who know it
    sharersMap() {
      if (!this.spellSearchLower) return {}
      const map = {}
      const spellbooks = this.$store.state.spellbooks
      const subclasses = this.$store.state.subclasses
      const add = (name, charName) => {
        const key = name.toLowerCase()
        const bucket = (map[key] = map[key] ?? [])
        if (!bucket.includes(charName)) bucket.push(charName)
      }
      for (const char of this.allCharacters) {
        if (char.name === this.character.name) continue
        // getCharacterSpells (not raw char.spells) so a Wizard on a
        // spellbook_id — whose known spells no longer live directly on
        // their own record — still shows up as a sharer.
        for (const spell of getCharacterSpells(
          char,
          this.partyItems,
          subclasses,
          spellbooks
        )) {
          if (spell.name.toLowerCase().includes(this.spellSearchLower)) {
            add(spell.name, char.name)
          }
        }
        // Real gap found 2026-09-24: a full-class-list caster (Cleric/
        // Druid/Paladin/Ranger/Artificer) can prepare ANY spell on their
        // class list at the next long rest, whether or not it's currently
        // sitting in their spells[] record — getCharacterSpells only
        // returns what's actually recorded there, so this search was
        // silently blind to every preparable-but-not-yet-added spell for
        // these 5 classes (the same distinction availableToPrepare already
        // draws for the CURRENTLY VIEWED character, just never extended to
        // the cross-character search). Mirrors that same logic per other
        // character instead of just this.character.
        for (const spell of this.preparableClassListSpells(char)) {
          if (spell.name.toLowerCase().includes(this.spellSearchLower)) {
            add(spell.name, char.name)
          }
        }
      }
      return map
    },

    currentCharHasMatch() {
      if (!this.spellSearchLower) return true
      // this.allSpells (already spellbook-resolved), not raw
      // character.spells — see sharersMap's identical reasoning above.
      if (
        this.allSpells.some((s) =>
          s.name.toLowerCase().includes(this.spellSearchLower)
        )
      )
        return true
      // Same rule sharersMap applies to every OTHER character: a
      // full-class-list caster has any class spell they could prepare, so
      // the viewed character must count it too. Without this, a spell
      // showed as "known by Therynv'l" while someone else was selected and
      // as "Therynv'l doesn't have this spell" once Therynv'l was.
      return this.preparableClassListSpells(this.character).some((s) =>
        s.name.toLowerCase().includes(this.spellSearchLower)
      )
    },

    // All other chars who have any spell matching the search (for the "miss" message)
    crossCharMatches() {
      if (!this.spellSearchLower) return []
      return [...new Set(Object.values(this.sharersMap).flat())]
    },

    // Annotated spell groups that also carry hasMatch flag for group dimming
    filteredSpellGroups() {
      return this.spellGroups.map((g) => ({
        ...g,
        hasMatch:
          !this.spellSearchLower ||
          [...g.prepared, ...(g.unprepared ?? [])].some((s) =>
            s.name.toLowerCase().includes(this.spellSearchLower)
          ),
      }))
    },

    // Fingerprint of all feature-granted spell names — changes when grid spells are swapped
    featureSpellNames() {
      return (this.character.features ?? [])
        .flatMap((f) => f.spells_granted ?? [])
        .join('\n')
    },
  },

  async created() {
    await this.loadMeta()
  },

  watch: {
    'character.id'() {
      this.loadMeta()
    },
    featureSpellNames(newVal, oldVal) {
      if (newVal !== oldVal) this.loadMeta()
    },
  },

  methods: {
    // Class-list spells a full-class-list caster (Cleric/Druid/Paladin/
    // Ranger/Artificer) could prepare, up to the highest spell level they
    // have slots for — whether or not they sit in the spells[] record.
    preparableClassListSpells(char) {
      if (!usesFullClassList(char)) return []
      const classList = getClassSpellList(char)
      if (!classList) return []
      const slots = char.spell_slots ?? {}
      const levels = Object.keys(slots)
        .map((k) => parseInt(k.replace('level_', '')))
        .filter((n) => !isNaN(n) && (slots[`level_${n}`]?.max ?? 0) > 0)
      const charMaxLevel = levels.length ? Math.max(...levels) : 0
      return classList.filter((spell) => spell.level <= charMaxLevel)
    },

    isMatch(spell) {
      return (
        !!this.spellSearchLower &&
        spell.name.toLowerCase().includes(this.spellSearchLower)
      )
    },

    slotCurrent(slot) {
      return slot.current ?? slot.max
    },

    // Two different tagging conventions for "always prepared, doesn't
    // count against the limit" spells have accumulated across characters
    // built in different sessions: a boolean flag (spell.domain,
    // spell.bonusSpell — what getBonusSpells' auto-derived entries use) and
    // a string spell.type ('domain', 'oath' — what several hand-entered
    // Cleric/Paladin characters use instead, e.g. Revven's Tempest Domain
    // spells). Only the boolean flags were ever checked here, so a
    // hand-entered domain/oath spell silently rendered as an ordinary
    // toggle-it-yourself prepared spell — no badge, no "always ready"
    // color — even though it's mechanically identical to one
    // auto-derived via getBonusSpells. This is the real cause of "cantrips
    // and unprepared spells look the same on some characters, all one
    // color on others" (see TODO.md's spellbook color-coding entry):
    // it's a data-tagging inconsistency, not a rendering bug.
    // The engine's spell.source says which class's subclass gave the spell (spellSource.js), so a Cleric's
    // domain spell and a Paladin's oath spell are told apart on a multiclass character too; the older
    // flags and `type` stay as the fallback for a row with no source.
    isOathSpell(spell) {
      return spell.type === 'oath' || spell.source?.theme === 'Oath'
    },
    isDomainSpell(spell) {
      return (
        !this.isOathSpell(spell) &&
        (!!spell.domain ||
          spell.type === 'domain' ||
          spell.source?.theme === 'Domain')
      )
    },

    // The tooltip on a subclass spell's badge: its subclass, the class that gave it and what that class
    // calls it ("Tempest Domain · Cleric domain spell — always prepared").
    subclassTitle(spell, fallback) {
      const s = spell.source
      return s?.kind === 'subclass' && s.class
        ? `${s.name} · ${
            s.class
          } ${s.theme.toLowerCase()} spell — always prepared`
        : fallback
    },
    isAlwaysReady(spell) {
      return (
        this.isDomainSpell(spell) ||
        this.isOathSpell(spell) ||
        spell.bonusSpell ||
        spell.featureGranted ||
        spell.itemGranted ||
        spell.homebrew
      )
    },

    isReady(spell) {
      if (spell.level === 0) return true
      if (this.isAlwaysReady(spell)) return true
      if ('prepared' in spell) return !!spell.prepared
      return true
    },

    canToggle(spell) {
      if (!this.preparationInfo) return false
      if (spell.level === 0) return false
      if (this.isAlwaysReady(spell)) return false
      return 'prepared' in spell
    },

    // Where the spell comes from, named by the engine (spell.source, spellSource.js).
    sourceName(spell) {
      return spell.source?.name ?? spell._source
    },

    sourceTitle(spell) {
      return `From ${this.sourceName(spell)}`
    },

    // The name's tooltip: always-ready spells add where they come from.
    nameTitle(spell) {
      return !this.canToggle(spell) && spell.source
        ? `${spell.name} — from ${spell.source.name}`
        : spell.name
    },

    prepTitle(spell) {
      if (spell.level === 0) return 'Cantrips are always available'
      if (this.isDomainSpell(spell))
        return this.subclassTitle(spell, 'Domain spell — always prepared')
      if (this.isOathSpell(spell))
        return this.subclassTitle(spell, 'Oath spell — always prepared')
      if (spell.bonusSpell)
        return this.subclassTitle(
          spell,
          'Subclass bonus spell — always prepared'
        )
      if (spell.itemGranted)
        return `Granted by ${this.sourceName(
          spell
        )} — always available while attuned`
      if (spell.featureGranted || spell.homebrew)
        return `Granted by ${this.sourceName(spell)} — always available`
      if (!this.preparationInfo) return 'Known spell — always available'
      return spell.prepared
        ? 'Prepared — click to unprepare'
        : 'Not prepared — click to prepare'
    },

    actionLabel(type) {
      if (type === 'bonus_action') return 'Bns'
      if (type === 'reaction') return 'Rxn'
      if (type === 'action') return 'Act'
      return 'Psv'
    },

    schoolAbbr(school) {
      const map = {
        abjuration: 'Abj',
        conjuration: 'Con',
        divination: 'Div',
        enchantment: 'Enc',
        evocation: 'Evo',
        illusion: 'Ill',
        necromancy: 'Nec',
        transmutation: 'Tra',
      }
      return map[school.toLowerCase()] ?? school.slice(0, 3)
    },

    // A free-cast spell's own charge (SPEND_SPELL_USE/RESTORE_SPELL_USE —
    // mirrors FeaturePillsPanel's spendUse/restoreUse for feature uses).
    // Deliberately separate from togglePrepared below: this doesn't affect
    // whether the spell is prepared at all, only whether THIS specific free
    // cast is still available.
    spendSpellUse(spell) {
      if ((spell.uses_current ?? spell.uses_max) <= 0) return
      this.$store.commit('SPEND_SPELL_USE', {
        characterName: this.character.name,
        spellName: spell.name,
      })
    },
    restoreSpellUse(spell) {
      this.$store.commit('RESTORE_SPELL_USE', {
        characterName: this.character.name,
        spellName: spell.name,
      })
    },
    togglePrepared(spell) {
      if (!this.canToggle(spell)) return
      // Wizard with a spellbook_id: "known" lives on the (possibly shared)
      // spellbook entry, but "prepared" is always this character's own —
      // just add/remove the name from their personal prepared_spells list.
      // Simpler than the object-patching below by construction: there's no
      // "does this spell already have a record on me" question, since the
      // spellbook entry (not the character) is what holds the spell's own
      // data.
      if (this.character.spellbook_id) {
        const current = this.character.prepared_spells ?? []
        const updated = spell.prepared
          ? current.filter((name) => name !== spell.name)
          : [...current, spell.name]
        this.$store.commit('UPDATE_TABLE_ITEM', {
          table: 'characters',
          updatedItem: { ...this.character, prepared_spells: updated },
        })
        return
      }
      let updated
      if (this.characterUsesFullClassList && spell.prepared) {
        // Remove entirely so it resurfaces in the class-list browse section
        updated = (this.character.spells ?? []).filter(
          (s) => s.name !== spell.name
        )
      } else {
        updated = (this.character.spells ?? []).map((s) =>
          s.name === spell.name ? { ...s, prepared: !s.prepared } : s
        )
      }
      this.$store.commit('UPDATE_TABLE_ITEM', {
        table: 'characters',
        updatedItem: { ...this.character, spells: updated },
      })
    },

    // Add a spell from the class list to the character's prepared list.
    prepareFromClassList(spell) {
      if (this.preparationInfo?.over) return
      const existing = (this.character.spells ?? []).find(
        (s) => s.name === spell.name
      )
      let updated
      if (existing) {
        // Already in record (e.g. was unprepared) — just flip the flag
        updated = this.character.spells.map((s) =>
          s.name === spell.name ? { ...s, prepared: true } : s
        )
      } else {
        // Brand new — add to character's spell record
        updated = [
          ...(this.character.spells ?? []),
          { name: spell.name, level: spell.level, prepared: true },
        ]
      }
      this.$store.commit('UPDATE_TABLE_ITEM', {
        table: 'characters',
        updatedItem: { ...this.character, spells: updated },
      })
    },

    async loadMeta() {
      const meta = {}
      const levels = {}
      await Promise.all(
        this.allSpells.map(async (s) => {
          const data = await lookupSpell(s.name)
          if (!data) return
          const ct = (data.casting_time ?? '').toLowerCase()
          let actionType = 'passive'
          if (ct.includes('bonus action')) actionType = 'bonus_action'
          else if (ct.includes('reaction')) actionType = 'reaction'
          else if (ct.includes('action')) actionType = 'action'
          meta[s.name] = {
            concentration: !!data.concentration,
            actionType,
            school: data.school ?? '',
          }
          if (s.level === null && data.level != null)
            levels[s.name] = data.level
        })
      )
      this.spellMeta = meta
      this.resolvedLevels = levels
    },

    async openSpell(spell) {
      const data = await lookupSpell(spell.name)
      const fields = []
      if (spell.source?.name)
        fields.push({ label: 'Source', value: spell.source.name })
      if (data?.casting_time)
        fields.push({ label: 'Cast', value: data.casting_time })
      if (data?.range) fields.push({ label: 'Range', value: data.range })
      if (data?.duration)
        fields.push({ label: 'Duration', value: data.duration })
      if (data?.concentration) fields.push({ label: 'Conc', value: 'Yes' })
      if (data?.components)
        fields.push({
          label: 'Comp',
          value: data.components_label ?? data.components,
        })
      if (data?.save) fields.push({ label: 'Save', value: data.save })
      if (data?.damage_type)
        fields.push({ label: 'Dmg', value: data.damage_type })
      if (spell.pair) fields.push(...pairFields(spell.pair))
      const lvl = spell.level ?? this.resolvedLevels[spell.name]
      const levelStr =
        lvl === 0 ? 'Cantrip' : lvl != null ? `Level ${lvl}` : 'Spell'
      const school = data?.school ?? ''
      this.popupItem = {
        title: spell.name,
        subtitle: school ? `${levelStr} · ${school}` : levelStr,
        description: data?.description ?? null,
        fields,
        note: spell.source?.note ?? null,
        itemType: 'spell',
        editable: {
          name: spell.name,
          level: spell.level,
          description: data?.description ?? null,
          school: data?.school ?? null,
          casting_time: data?.casting_time ?? null,
          range: data?.range ?? null,
          duration: data?.duration ?? null,
          concentration: data?.concentration ?? false,
          components: data?.components ?? null,
          material: data?.material ?? null,
          save: data?.save ?? null,
          damage_type: data?.damage_type ?? null,
          spell_list: data?.spell_list ?? null,
        },
      }
      this.popupOpen = true
    },
  },
}
</script>

<style scoped>
.spellbook {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
  padding: 0.75rem 1rem 1rem;
  overflow-y: auto;
  height: 100%;
}

/* ── Top bar ── */
.sb-topbar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 0.75rem 2rem;
  padding-bottom: 0.6rem;
  border-bottom: 1px solid var(--color-border);
}

.sb-legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem 1rem;
  padding: 0.4rem 0;
  font-size: var(--font-size-xs);
  color: var(--color-text-low);
}
.sb-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
}
.sb-dot.sb-legend-dot {
  width: 9px;
  height: 9px;
  cursor: default;
  pointer-events: none;
}
.sb-legend-badges {
  gap: 0.15rem;
}
.sb-legend-badges .sb-badge {
  margin-left: 0.5rem;
  margin-right: 0.15rem;
}
.sb-legend-badges .sb-badge:first-child {
  margin-left: 0;
}

/* Preparation counter */
.sb-prep-counter {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.sb-prep-label {
  font-size: var(--font-size-xs);
  color: var(--color-text-low);
}

.sb-prep-fraction {
  font-size: var(--font-size-base);
  font-weight: 600;
  color: var(--color-success);
  line-height: 1;
}
.sb-prep-fraction.sb-prep-over {
  color: #c0442a;
}
.sb-prep-max {
  font-weight: normal;
  color: var(--color-text-low);
}

.sb-prep-bar {
  width: 80px;
  height: 5px;
  background: var(--color-border);
  border-radius: 3px;
  overflow: hidden;
}
.sb-prep-bar-fill {
  height: 100%;
  background: var(--color-success);
  border-radius: 3px;
  transition: width 0.2s;
}
.sb-prep-bar-fill.sb-prep-bar-over {
  background: #c0442a;
}

.sb-prep-hint {
  font-size: var(--font-size-xs);
  color: var(--color-text-low);
  font-style: italic;
}

/* ── Spell groups ── */
/* ── Cross-character search bar ── */
.sb-search-bar {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.4rem 0.75rem;
  border-bottom: 1px solid var(--color-border);
  background: var(--color-bg-panel-dark);
  flex-shrink: 0;
}

.sb-cross-search {
  /* Was flex: 1 (took the whole row) -- real bug found 2026-09-24: the
     results span next to it is where the actual answer lives ("known by:
     ..."), and a long list of character names had almost no room to
     display, forced onto one nowrap line. Fixed width share instead, so
     the results side gets the space it actually needs. */
  flex: 0 0 33%;
  background: var(--color-bg-surface);
  border: 1px solid var(--color-border);
  border-radius: 4px;
  color: var(--color-text);
  font-family: var(--font-body);
  font-size: var(--font-size-base);
  padding: 0.25rem 0.5rem;
  outline: none;
}
.sb-cross-search:focus {
  border-color: var(--color-accent);
}

.sb-search-miss {
  flex: 1;
  min-width: 0;
  font-size: var(--font-size-base);
  color: var(--color-text-low);
  white-space: normal;
  font-style: italic;
}

/* ── Search match highlighting ── */
.sb-entry--match {
  background: rgba(var(--color-accent-rgb), 0.08) !important;
  border-radius: 4px;
  outline: 1px solid rgba(var(--color-accent-rgb), 0.3);
}
.sb-entry--match .sb-name {
  color: var(--color-accent) !important;
}

.sb-entry--dim {
  color: var(--color-text-low);
}
.sb-entry--dim .sb-name {
  color: var(--color-text-low);
}

.sb-group--filtered {
  color: var(--color-text-low);
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.15s;
}
.fade-enter,
.fade-leave-to {
  opacity: 0;
}

.sb-group {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.sb-group-header {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
  padding-bottom: 0.15rem;
  border-bottom: 1px solid var(--color-border);
}

.sb-group-label {
  font-family: var(--font-display);
  font-size: var(--font-size-base);
  color: var(--color-accent);
}

.sb-slot-badge {
  font-size: var(--font-size-xs);
  color: var(--color-text-low);
  border: 1px solid var(--color-border);
  border-radius: 4px;
  padding: 0 5px;
}

.sb-group-sub {
  margin-left: auto;
  font-size: var(--font-size-xs);
  color: var(--color-text-low);
}

/* ── Spell grid ── */
.sb-spell-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 2px 0.5rem;
}

.sb-spell-entry {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.18rem 0.3rem;
  border-radius: 3px;
  min-width: 0;
  transition: background 0.1s;
}
.sb-spell-entry:hover {
  background: rgba(255, 255, 255, 0.05);
}

/* Prepared dot */
.sb-dot {
  width: 15px;
  height: 15px;
  border-radius: 50%;
  border: 1.5px solid var(--color-border);
  background: transparent;
  cursor: pointer;
  padding: 0;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  line-height: 1;
  transition: border-color 0.1s, background 0.1s, opacity 0.1s;
}
/* Unprepared: hover shows green + (will prepare) */
.sb-dot:not(.sb-dot--ready):not(.sb-dot--fixed):not(:disabled):hover {
  border-color: var(--color-success);
  background: rgba(var(--color-success-rgb), 0.2);
}
.sb-dot:not(.sb-dot--ready):not(.sb-dot--fixed):not(:disabled):hover::after {
  content: '+';
  color: var(--color-success);
  font-weight: 700;
}
/* Prepared toggleable: hover dims to show it will be unprepared */
.sb-dot--ready:not(.sb-dot--fixed):hover {
  background: rgba(var(--color-success-rgb), 0.35);
  border-color: var(--color-success);
}
.sb-dot--ready:not(.sb-dot--fixed):hover::after {
  content: '−';
  color: #fff;
  font-weight: 700;
}
.sb-dot:disabled {
  cursor: not-allowed;
  opacity: 0.35;
}
.sb-dot--ready {
  background: var(--color-success);
  border-color: var(--color-success);
}
.sb-dot--fixed {
  cursor: default;
}
.sb-dot--ready.sb-dot--fixed {
  background: var(--color-accent);
  border-color: var(--color-accent);
}

/* Spell name */
.sb-name {
  font-size: var(--font-size-base);
  color: var(--color-text);
  cursor: pointer;
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: color 0.1s;
}
.sb-name:hover {
  color: var(--color-accent);
}
.sb-name--unprepared {
  color: var(--color-text-muted);
}
.sb-name--unprepared:hover {
  color: var(--color-text);
}
.sb-name--available {
  color: var(--color-text-muted);
}

/* Compact badges */
.sb-badge {
  font-size: var(--font-size-xs);
  font-weight: 600;
  padding: 0 3px;
  border-radius: 2px;
  border: 1px solid transparent;
  white-space: nowrap;
  flex-shrink: 0;
  line-height: 1.4;
  letter-spacing: 0.02em;
}
.sb-badge--domain {
  border-color: var(--color-accent);
  color: var(--color-accent);
}
.sb-badge--oath {
  border-color: #6699cc;
  color: #6699cc;
}
.sb-badge--bonus {
  border-color: #4488cc;
  color: #4488cc;
}
.sb-badge--homebrew {
  border-color: #cc7744;
  color: #cc7744;
}
.sb-badge--feat {
  border-color: #88aa44;
  color: #88aa44;
}
.sb-badge--item {
  border-color: #bb7733;
  color: #bb7733;
}
.sb-badge--freecast {
  border-color: #44bbaa;
  color: #44bbaa;
}
.sb-freecast-pip,
.sb-freecast-restore {
  flex-shrink: 0;
  margin-left: 0.2em;
  font-size: 0.7em;
  line-height: 1;
  padding: 0.1em 0.35em;
  border-radius: 3px;
  border: 1px solid #44bbaa;
  background: none;
  color: #44bbaa;
  cursor: pointer;
}
.sb-freecast-pip:hover:not(:disabled),
.sb-freecast-restore:hover {
  background: #44bbaa;
  color: var(--color-bg);
}
.sb-freecast-pip:disabled {
  border-color: var(--color-border);
  color: var(--color-text-low);
  cursor: not-allowed;
}
.sb-freecast-restore {
  border-color: var(--color-border);
  color: var(--color-text-low);
}
.sb-badge--conc {
  border-color: #8866dd;
  color: #8866dd;
}
.sb-badge--action {
  border-color: var(--color-border);
  color: var(--color-text-low);
}
.sb-badge--school {
  border-color: var(--color-border);
  color: var(--color-text-low);
}
.sb-badge--level {
  border-color: var(--color-border);
  color: var(--color-text-low);
  min-width: 12px;
  text-align: center;
}

/* Unprepared divider */
.sb-unprepared-divider {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-top: 0.2rem;
}
.sb-unprepared-divider span {
  font-size: var(--font-size-xs);
  color: var(--color-text-low);
  white-space: nowrap;
  font-style: italic;
}
.sb-unprepared-divider::before,
.sb-unprepared-divider::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--color-bg-surface-alt);
}

/* ── Browse section ── */
.sb-browse {
  border-top: 1px solid var(--color-border);
  padding-top: 0.75rem;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.sb-browse-header {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.sb-browse-title {
  font-family: var(--font-display);
  font-size: var(--font-size-base);
  color: var(--color-accent);
  white-space: nowrap;
}

.sb-browse-count {
  font-size: var(--font-size-xs);
  color: var(--color-text-low);
  white-space: nowrap;
}

.sb-browse-controls {
  display: flex;
  gap: 0.4rem;
  margin-left: auto;
}

.sb-search {
  background: var(--color-bg-panel-dark);
  border: 1px solid var(--color-border);
  border-radius: 4px;
  color: var(--color-text);
  font-family: var(--font-body);
  font-size: var(--font-size-sm);
  padding: 0.2rem 0.5rem;
  width: 140px;
  outline: none;
}
.sb-search:focus {
  border-color: var(--color-accent);
}

.sb-level-select {
  background: var(--color-bg-panel-dark);
  border: 1px solid var(--color-border);
  border-radius: 4px;
  color: var(--color-text);
  font-family: var(--font-body);
  font-size: var(--font-size-sm);
  padding: 0.2rem 0.4rem;
  outline: none;
  cursor: pointer;
}
.sb-level-select:focus {
  border-color: var(--color-accent);
}

.sb-browse-warning {
  font-size: var(--font-size-xs);
  color: #c0442a;
  font-style: italic;
}

.sb-browse-empty {
  font-size: var(--font-size-xs);
  color: var(--color-text-low);
  font-style: italic;
  padding: 0.5rem 0;
}

/* Empty state */
.sb-empty {
  color: var(--color-text-low);
  font-size: var(--font-size-base);
  padding: 2rem;
  text-align: center;
}
</style>
