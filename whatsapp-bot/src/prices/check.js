// Checks which chains' price files can be reached from this computer.
//   node src/prices/check.js            all chains
//   node src/prices/check.js באר שבע     also count stores in a city
import { CHAINS, fetchStores, laibLinks } from "./sources.js";
import { findStoresInCity } from "./catalog.js";

const city = process.argv.slice(2).join(" ");

for (const chain of CHAINS) {
  const t = Date.now();
  try {
    const stores = await fetchStores(chain);
    console.log(`✅ ${chain.name}: ${stores.length} סניפים (${((Date.now() - t) / 1000).toFixed(1)} שניות)`);
  } catch (err) {
    console.log(`❌ ${chain.name}: ${err.message}${err.cause ? ` (${err.cause.code || err.cause.message})` : ""}`);
  }
}

// laibcatalog: show which chains and file names the page lists (for debugging)
try {
  const links = await laibLinks();
  const ids = new Map();
  for (const u of links) {
    const m = decodeURIComponent(u.split("/").pop()).match(/^([A-Za-z]+)(\d{13})/);
    if (m) ids.set(m[2], (ids.get(m[2]) || new Set()).add(m[1]));
  }
  console.log(`\nlaibcatalog: ${links.length} קישורים`);
  for (const [id, kinds] of ids) console.log(`  ${id}: ${[...kinds].join(", ")}`);
  console.log("  דוגמאות:", links.slice(0, 3).join("\n           "));
} catch (err) {
  console.log(`\nlaibcatalog: ${err.message}`);
}

if (city) {
  const { stores, errors } = await findStoresInCity(city);
  console.log(`\nסניפים ב${city}: ${stores.length}`);
  for (const s of stores) console.log(`  ${s.chainName} - ${s.name}`);
  if (errors.length) console.log("שגיאות:", errors.join("\n"));
}
process.exit(0);
