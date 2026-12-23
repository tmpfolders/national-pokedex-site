# National Pokédex — GitHub Pages edition

A fully static National Pokédex: all 1,025 Pokémon with their latest English
Pokédex entry, types, base stats, abilities, a competitive **singles** build
(Nature, IVs, EVs, held item, ability, moves, Tera type — Smogon sets labeled
by generation/format, with clearly labeled suggested starter builds where no
Smogon singles set exists), and **chase cards**: the most expensive card from
every English (324 sets), Japanese (451), and Simplified Chinese (141) set,
raw ungraded, priced from TCGplayer (USD) and Cardmarket (EUR).

No server, no database, no build step. Favorites, caught marks, and notes
save in your browser (localStorage). **Update prices** re-fetches chase-card
prices live from CardCorpus for that visit; the bundled snapshot returns on
reload.

## Run it

Any static host works, including a subpath (all paths are relative):

```sh
python3 -m http.server 8000   # then open http://localhost:8000/
```

## GitHub Pages

Publish this folder's contents (`index.html`, `assets/`, `.nojekyll`) to the
`gh-pages` branch (or a `docs/` folder / Pages source of your choice) and
enable Pages for that source. The site then opens at
`https://<user>.github.io/<repo>/`.

## Refreshing the snapshot

The data in `assets/data/` is a dated snapshot (see the site footer for the
dex and price dates), generated from the standalone export scripts in
`scripts/`:

```sh
node scripts/fetch-data.mjs          # PokéAPI + Smogon/Showdown sets
node scripts/fetch-chase-cards.mjs   # CardCorpus catalogue + daily prices
```

then compacted into the lazy-loaded per-generation chunks the page reads
(`dex.json`, `sets.json`, `detail-1…9.json`, `chase-1…9.json`).

## Data sources

| Data | Source |
| --- | --- |
| Species, entries, types, stats, abilities | [PokéAPI](https://pokeapi.co) |
| Competitive builds | Pokémon Showdown sets JSON (`play.pokemonshowdown.com/data/sets/gen{1..9}.json`), mirroring Smogon analyses |
| Artwork & sprites | PokéAPI sprites repo (loaded from GitHub) |
| Chase-card catalogue & pictures | [CardCorpus](https://github.com/cardcorpus/pokemon-card-dataset) open dataset (CC-BY) |
| Chase-card prices | CardCorpus daily price files: TCGplayer market (USD), Cardmarket trend (EUR), ECB rates for USD-equivalent ranking |

Traditional Chinese sets aren't price-tracked by the source, so "Chinese"
here is Simplified Chinese. Tag Team / multi-Pokémon cards count for each
Pokémon shown; a set with no tracked price shows its highest-rarity card,
labeled unpriced.

Pokémon and all respective names are trademark & © of Nintendo / Creatures
Inc. / GAME FREAK inc. This is a personal, non-commercial fan project.
Smogon set data belongs to its contributors.
