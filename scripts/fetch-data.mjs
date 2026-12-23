#!/usr/bin/env node
// Standalone National Pokédex data export.
//
// Fetches every Pokémon species from PokéAPI and the Gen 1–9 Smogon singles
// sets from Pokémon Showdown, then writes one JSON file with each species'
// latest English Pokédex entry, types, base stats, abilities, primary
// competitive singles build, and alternate sets. Species with no Smogon
// singles set anywhere get a clearly-labeled suggested starter build
// derived from base stats (buildSource: "suggested").
//
// Usage:  node scripts/fetch-data.mjs [output-path]   (default data/pokemon.json)
// Requires Node 18+ or Bun. No dependencies, no API keys, no secrets.

import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const UA = { "user-agent": "national-pokedex-personal-app/1.0" };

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

// --- Smogon / Showdown sets -------------------------------------------------

const CORE_FORMATS = [
  ["ou", "OU"], ["ubers", "Ubers"], ["uu", "UU"], ["ru", "RU"], ["nu", "NU"],
  ["pu", "PU"], ["zu", "ZU"], ["lc", "LC"], ["nationaldex", "National Dex"],
];
const SECONDARY_FORMATS = [
  ["monotype", "Monotype"], ["anythinggoes", "Anything Goes"], ["1v1", "1v1"],
  ["battlestadiumsingles", "Battle Stadium Singles"],
  ["battlespotsingles", "Battle Spot Singles"], ["letsgoou", "Let's Go OU"],
  ["nationaldexmonotype", "National Dex Monotype"],
];

const normName = (s) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const emptyStats = () => ({ hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 });
const fullIvs = () => ({ hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 });
const stringOrSlash = (v) =>
  typeof v === "string" ? v : Array.isArray(v) ? v.filter(Boolean).join(" / ") : "";

function statBlockFrom(v, defaults) {
  const out = { ...defaults };
  if (v && typeof v === "object") {
    for (const key of Object.keys(out)) if (typeof v[key] === "number") out[key] = v[key];
  }
  return out;
}

function normalizeSet(setName, formName, format, gen, raw) {
  return {
    setName,
    formName,
    format,
    gen,
    nature: stringOrSlash(raw.nature) || "—",
    item: stringOrSlash(raw.item) || "—",
    ability: stringOrSlash(raw.ability) || "—",
    teraType: typeof raw.teraType === "string" ? raw.teraType : null,
    moves: (raw.moves ?? []).map(stringOrSlash).filter(Boolean),
    evs: statBlockFrom(raw.evs, emptyStats()),
    ivs: statBlockFrom(raw.ivs, fullIvs()),
  };
}

async function fetchSetIndex() {
  const index = new Map();
  const gens = [9, 8, 7, 6, 5, 4, 3, 2, 1];
  const payloads = await pool(gens, 9, async (gen) => {
    try {
      return { gen, data: await fetchJson(`https://play.pokemonshowdown.com/data/sets/gen${gen}.json`) };
    } catch {
      return { gen, data: null };
    }
  });
  for (const { gen, data } of payloads) {
    if (!data) continue;
    for (const [formats, category] of [[CORE_FORMATS, "core"], [SECONDARY_FORMATS, "secondary"]]) {
      formats.forEach(([suffix, label], priority) => {
        const dex = data[`gen${gen}${suffix}`]?.dex ?? {};
        for (const [formName, setMap] of Object.entries(dex)) {
          const sets = Object.entries(setMap).map(([setName, raw]) =>
            normalizeSet(setName, formName, label, gen, raw),
          );
          if (!sets.length) continue;
          const key = normName(formName);
          if (!index.has(key)) index.set(key, []);
          index.get(key).push({ gen, formatLabel: label, category, priority, formName, sets });
        }
      });
    }
  }
  return index;
}

function entriesForSpecies(index, slug) {
  const speciesNorm = normName(slug);
  const exact = index.get(speciesNorm) ?? [];
  const forms = [];
  for (const [key, entries] of index) {
    if (key === speciesNorm) continue;
    for (const entry of entries) {
      const parts = entry.formName.split("-");
      for (let k = 1; k < parts.length; k++) {
        if (normName(parts.slice(0, k).join("-")) === speciesNorm) {
          forms.push(entry);
          break;
        }
      }
    }
  }
  return { exact, forms };
}

const sortEntries = (entries) =>
  [...entries].sort(
    (a, b) =>
      (a.category === "core" ? 0 : 1) - (b.category === "core" ? 0 : 1) ||
      b.gen - a.gen ||
      a.priority - b.priority,
  );

// --- Suggested starter build (no Smogon set anywhere) ------------------------

function suggestedBuild(name, stats, abilities) {
  const physical = stats.atk >= stats.spa + 10;
  const special = stats.spa >= stats.atk + 10;
  const mainOff = Math.max(stats.atk, stats.spa);
  const bulky = stats.hp >= 80 && stats.def + stats.spd >= 170;
  const base = {
    setName: "Suggested starter build", formName: name, format: "Suggested", gen: 0,
    nature: "Hardy", item: "Leftovers", ability: abilities[0]?.name ?? "—",
    teraType: null, moves: [], evs: emptyStats(), ivs: fullIvs(),
  };
  if ((bulky && mainOff < 100) || mainOff < 70) {
    return stats.def <= stats.spd
      ? { ...base, nature: "Bold", evs: { ...emptyStats(), hp: 252, def: 252, spd: 4 }, ivs: { ...fullIvs(), atk: 0 } }
      : { ...base, nature: "Calm", evs: { ...emptyStats(), hp: 252, def: 4, spd: 252 }, ivs: { ...fullIvs(), atk: 0 } };
  }
  if (mainOff >= 90 && stats.spe >= 70) {
    if (!physical && !special)
      return { ...base, nature: "Naive", item: "Life Orb", evs: { ...emptyStats(), atk: 128, spa: 128, spe: 252 } };
    if (physical)
      return { ...base, nature: stats.spe >= 90 ? "Jolly" : "Adamant", item: "Life Orb", evs: { ...emptyStats(), atk: 252, spd: 4, spe: 252 } };
    return { ...base, nature: stats.spe >= 90 ? "Timid" : "Modest", item: "Life Orb", evs: { ...emptyStats(), def: 4, spa: 252, spe: 252 }, ivs: { ...fullIvs(), atk: 0 } };
  }
  if (stats.spe <= 50 && mainOff >= 80) {
    return special
      ? { ...base, nature: "Quiet", item: "Life Orb", evs: { ...emptyStats(), hp: 252, def: 4, spa: 252 }, ivs: { ...fullIvs(), atk: 0, spe: 0 } }
      : { ...base, nature: "Brave", item: "Life Orb", evs: { ...emptyStats(), hp: 252, atk: 252, spd: 4 }, ivs: { ...fullIvs(), spe: 0 } };
  }
  return special
    ? { ...base, nature: "Modest", evs: { ...emptyStats(), hp: 252, def: 4, spa: 252 }, ivs: { ...fullIvs(), atk: 0 } }
    : { ...base, nature: "Adamant", evs: { ...emptyStats(), hp: 252, atk: 252, spd: 4 } };
}

// --- PokéAPI -----------------------------------------------------------------

const GENERATIONS = {
  "generation-i": 1, "generation-ii": 2, "generation-iii": 3, "generation-iv": 4,
  "generation-v": 5, "generation-vi": 6, "generation-vii": 7, "generation-viii": 8,
  "generation-ix": 9, "generation-x": 10,
};
const prettify = (slug) =>
  slug.split("-").map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(" ");

async function buildEntry(id, slug, setIndex) {
  const [species, mon] = await Promise.all([
    fetchJson(`https://pokeapi.co/api/v2/pokemon-species/${id}`),
    fetchJson(`https://pokeapi.co/api/v2/pokemon/${id}`),
  ]);
  const name = species.names.find((n) => n.language.name === "en")?.name ?? prettify(slug);
  const genus = species.genera.find((g) => g.language.name === "en")?.genus ?? "";

  let flavor = "";
  let flavorVersion = "";
  let bestVersionId = -1;
  for (const entry of species.flavor_text_entries) {
    if (entry.language.name !== "en") continue;
    const versionId = Number(/\/version\/(\d+)\//.exec(entry.version.url)?.[1] ?? 0);
    if (versionId > bestVersionId) {
      bestVersionId = versionId;
      flavor = entry.flavor_text.replace(/[\f\n\r]+/g, " ").replace(/\s+/g, " ").trim();
      flavorVersion = entry.version.name;
    }
  }

  const types = [...mon.types].sort((a, b) => a.slot - b.slot).map((t) => t.type.name);
  const statNameMap = {
    hp: "hp", attack: "atk", defense: "def",
    "special-attack": "spa", "special-defense": "spd", speed: "spe",
  };
  const stats = emptyStats();
  for (const s of mon.stats) if (statNameMap[s.stat.name]) stats[statNameMap[s.stat.name]] = s.base_stat;
  const abilities = [...mon.abilities]
    .sort((a, b) => a.slot - b.slot)
    .map((a) => ({ name: prettify(a.ability.name), hidden: a.is_hidden }));

  const { exact, forms } = entriesForSpecies(setIndex, slug);
  const sortedExact = sortEntries(exact);
  const primarySet = sortedExact[0]?.sets[0];
  const build = primarySet ?? suggestedBuild(name, stats, abilities);
  const alternateSets = [];
  for (const entry of sortedExact)
    for (const set of entry.sets) if (set !== primarySet) alternateSets.push(set);
  for (const entry of sortEntries(forms))
    for (const set of entry.sets) alternateSets.push(set);

  return {
    id,
    slug,
    name,
    genus,
    generation: GENERATIONS[species.generation.name] ?? 1,
    types,
    stats,
    bst: Object.values(stats).reduce((a, b) => a + b, 0),
    abilities,
    heightDm: mon.height,
    weightHg: mon.weight,
    flavor,
    flavorVersion,
    buildSource: primarySet ? "smogon" : "suggested",
    build,
    alternateSets: alternateSets.slice(0, 40),
    sprite: `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/${id}.png`,
    artwork: `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${id}.png`,
  };
}

async function main() {
  const output = process.argv[2] ?? "data/pokemon.json";
  console.log("Fetching Smogon sets (Gen 1–9) and species list…");
  const [setIndex, speciesList] = await Promise.all([
    fetchSetIndex(),
    fetchJson("https://pokeapi.co/api/v2/pokemon-species?limit=2000"),
  ]);
  const refs = speciesList.results
    .map((r) => ({ id: Number(/\/pokemon-species\/(\d+)\//.exec(r.url)?.[1] ?? 0), slug: r.name }))
    .filter((r) => r.id > 0)
    .sort((a, b) => a.id - b.id);
  console.log(`Fetching ${refs.length} species from PokéAPI…`);
  let done = 0;
  const entries = await pool(refs, 16, async (ref) => {
    const entry = await buildEntry(ref.id, ref.slug, setIndex);
    if (++done % 100 === 0) console.log(`  ${done}/${refs.length}`);
    return entry;
  });
  const smogon = entries.filter((e) => e.buildSource === "smogon").length;
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(entries, null, 2));
  console.log(
    `Wrote ${entries.length} Pokémon to ${output} ` +
      `(${smogon} Smogon builds, ${entries.length - smogon} suggested).`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
