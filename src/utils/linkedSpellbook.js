// Thin wrapper around engine/rules/5e/linkedSpellbook.js (pure; the rules of the shared spellbook, see
// LINKED_SPELLBOOK.md). Imports the leaf file directly, never the engine/index.js barrel.
const linkedSpellbookEngine = require('../../engine/rules/5e/linkedSpellbook')

export const isInscribed = linkedSpellbookEngine.isInscribed
export const routeSpells = linkedSpellbookEngine.routeSpells
export const inscribe = linkedSpellbookEngine.inscribe
export const routePatchForBook = linkedSpellbookEngine.routePatchForBook
export const ownGrantedRows = linkedSpellbookEngine.ownGrantedRows
export const draftSpells = linkedSpellbookEngine.draftSpells
