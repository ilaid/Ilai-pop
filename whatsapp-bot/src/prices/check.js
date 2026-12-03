// Checks which chains' price files can be reached from this computer.
//   node src/prices/check.js            all chains
//   node src/prices/check.js באר שבע     also count stores in a city
import { CHAINS, fetchStores, laibLinks, readAspForm, laibDebug } from "./sources.js";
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

// laibcatalog: what the form looks like and which files each chain gets (for debugging)
try {
  const { httpFetch } = await import("./http.js");
  const html = await (await httpFetch("https://laibcatalog.co.il/")).text();
  const form = readAspForm(html);
  console.log("\nlaibcatalog form:");
  for (const s of form.selects) console.log(`  select ${s.name}: ${s.options.slice(0, 6).map((o) => `${o.value}=${o.text}`).join(" | ")}${s.options.length > 6 ? " ..." : ""}`);
  console.log(`  buttons: ${form.buttons.map((b) => `${b.name}(${b.type})`).join(", ")}`);
  for (const chain of CHAINS.filter((c) => c.type === "laib")) {
    const links = await laibLinks(chain.chainId, { kind: "Stores" });
    console.log(`  ${chain.name}: ${links.length} קבצים. ${links.slice(0, 2).map((u) => u.split("/").pop()).join(", ")}`);
  }
  console.log("\nlaibcatalog debug:");
  for (const line of laibDebug) console.log("  " + line);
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
