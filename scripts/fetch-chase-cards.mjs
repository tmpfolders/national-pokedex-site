#!/usr/bin/env node
// Standalone chase-card export.
//
// For every Pokémon, finds its most expensive card from every English,
// Japanese, and Simplified Chinese Pokémon TCG set (expansions, special
// expansions, promos, decks, boxes, prize and tie-in sets), raw ungraded.
//
// Data: CardCorpus open dataset (catalogue + species links) and its daily
// price files (TCGplayer market USD / Cardmarket trend EUR per variant).
// Ranking is by USD-equivalent: TCGplayer market where listed, otherwise
// Cardmarket trend converted at the ECB rate. A species/set with no tracked
// price falls back to its highest-rarity card, labeled unpriced.
//
// Usage:  node scripts/fetch-chase-cards.mjs [output-path]
//         (default data/chase-cards.json)
// Requires Node 18+ or Bun. No dependencies, no API keys, no secrets.

import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const UA = { "user-agent": "national-pokedex-personal-app/1.0" };
const CATALOGS = [
  { id: "english", language: "en" },
  { id: "japanese", language: "ja" },
  { id: "zh-hans", language: "zh-Hans" },
];

async function fetchJson(url) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, { headers: UA });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return await res.json();
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

async function fetchJsonOrNull(url) {
  try {
    const res = await fetch(url, { headers: UA });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function pool(items, size, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  return results;
}

const VARIANT_AXIS_LABELS = {
  first_edition: "1st Edition",
  shadowless: "Shadowless",
  holo: "Holo",
  reverse_holo: "Reverse Holo",
  pokeball_pattern: "Poké Ball pattern",
  masterball_pattern: "Master Ball pattern",
  mirror_holo: "Mirror Holo",
};

function variantLabel(variant) {
  if (variant.name && variant.name !== "Standard") return variant.name;
  const parts = [];
  for (const axis of ["edition", "finish", "stamp", "material", "serialCode"]) {
    const value = variant[axis];
    if (value && value !== "non_holo" && value !== "unlimited") {
      parts.push(
        VARIANT_AXIS_LABELS[value] ??
          value.split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join(" "),
      );
    }
  }
  return parts.length ? [...new Set(parts)].join(" · ") : "Standard";
}

async function winnersForSet(catalog, setMeta, usdPerEur, rarityRank) {
  const [setData, prices] = await Promise.all([
    fetchJsonOrNull(`https://pokemon.cardcorpus.com/v1/sets/${setMeta.id}.json`),
    fetchJsonOrNull(`https://prices.cardcorpus.com/${setMeta.id}.json`),
  ]);
  if (!setData) return [];
  const priceCards = prices?.cards ?? {};
  const priceSummary = prices?.summary ?? {};
  const best = new Map();

  for (const card of setData.cards ?? []) {
    const speciesIds = (card.species ?? [])
      .map((sp) => sp.id)
      .filter((id) => typeof id === "number" && id > 0);
    if (!speciesIds.length) continue;
    const rank = rarityRank.get(card.rarity) ?? 0;
    for (const variant of card.variants ?? []) {
      if (variant.role === "test" || variant.role === "oversized") continue;
      const variantPrices = priceCards[card.id]?.[variant.id] ?? {};
      const tcgplayerUsd = variantPrices.tcgplayer?.price ?? null;
      const cardmarketEur = variantPrices.cardmarket?.price ?? null;
      const priceUsd =
        tcgplayerUsd ?? (cardmarketEur !== null ? cardmarketEur * usdPerEur : null);
      const priceSource =
        tcgplayerUsd !== null ? "tcgplayer" : cardmarketEur !== null ? "cardmarket" : "";
      const change30d = priceSummary[card.id]?.[variant.id]?.change30d?.[priceSource] ?? null;
      for (const dexId of speciesIds) {
        const row = {
          dexId,
          catalog,
          language: setMeta.language,
          setId: setMeta.id,
          setName: setMeta.name,
          setEnglishName: setMeta.englishName ?? setMeta.name,
          setCode: setMeta.printedCode ?? setMeta.code ?? "",
          setType: setMeta.type,
          eraName: setMeta.era?.englishName ?? setMeta.era?.name ?? "",
          released: setMeta.released?.date ?? "",
          cardId: card.id,
          cardName: card.name,
          cardEnglishName: card.englishName ?? "",
          numberPrinted: card.number?.printed ?? "",
          rarity: card.rarity ?? "",
          variantId: variant.id,
          variantName: variantLabel(variant),
          variantRole: variant.role ?? "",
          pictureId: variant.picture?.front?.image ?? card.picture?.front?.image ?? "",
          priceUsd,
          tcgplayerUsd,
          cardmarketEur,
          priceSource,
          change30d,
          priceDay: priceUsd !== null ? (prices?.day ?? "") : "",
        };
        const score = priceUsd ?? -1;
        const current = best.get(dexId);
        if (!current || score > current.score || (score === current.score && rank > current.rank)) {
          best.set(dexId, { score, rank, row });
        }
      }
    }
  }
  return [...best.values()].map((c) => c.row);
}

async function main() {
  const output = process.argv[2] ?? "data/chase-cards.json";
  const [rates, vocab] = await Promise.all([
    fetchJsonOrNull("https://prices.cardcorpus.com/rates.json"),
    fetchJsonOrNull("https://pokemon.cardcorpus.com/v1/vocabulary.json"),
  ]);
  const usdPerEur = rates?.rates?.USD ?? 1.08;
  const tierRank = new Map(
    Object.entries(vocab?.rarityTier ?? {}).map(([tier, info]) => [tier, info.rank ?? 0]),
  );
  const rarityRank = new Map(
    Object.entries(vocab?.rarity ?? {}).map(([rarity, info]) => [
      rarity,
      tierRank.get(info.tier) ?? 0,
    ]),
  );

  const allRows = [];
  for (const { id: catalog, language } of CATALOGS) {
    const { sets } = await fetchJson(`https://pokemon.cardcorpus.com/v1/sets/${catalog}.json`);
    const mine = sets.filter((s) => s.language === language);
    console.log(`${catalog}: ${mine.length} sets…`);
    let done = 0;
    const perSet = await pool(mine, 10, async (setMeta) => {
      const rows = await winnersForSet(catalog, setMeta, usdPerEur, rarityRank);
      if (++done % 50 === 0) console.log(`  ${catalog} ${done}/${mine.length}`);
      return rows;
    });
    allRows.push(...perSet.flat());
  }

  allRows.sort((a, b) => a.dexId - b.dexId || (b.priceUsd ?? -1) - (a.priceUsd ?? -1));
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(allRows, null, 2));
  const priced = allRows.filter((r) => r.priceUsd !== null).length;
  console.log(
    `Wrote ${allRows.length} chase cards (${priced} priced) to ${output}.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
