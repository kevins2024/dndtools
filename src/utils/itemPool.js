// The official item library as a slim list, for the Weekly Events tool's great
// cargo find (engine/rules/weeklyEvents.js rollGreatFind): just what the roll
// needs to pick an item by rarity and file it by reference, with none of the
// item text.
//
// Loaded with a dynamic import() so the ~1.7 MB item library stays in its own
// chunk, fetched only when the Weekly Events tool opens (same arrangement as
// itemLibrary.js). Requires the leaf itemCatalog.js, never the engine barrel.
const { listItemCatalog } = require('../../engine/rules/5e/itemCatalog')

// Official books only: the campaign's own items (a unique relic, a party copy)
// are not cargo. Artifacts and items with no fixed rarity never match a
// rarity roll, so they need no filter here.
export function itemPool() {
  return listItemCatalog()
    .filter((i) => i.library === 'official')
    .map(({ id, name, category, rarity, requires_attunement, source }) => ({
      id,
      name,
      category,
      rarity,
      requires_attunement,
      source,
    }))
}
