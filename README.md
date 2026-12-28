# PRESIDENT – WORLD SIMULATION

عالم محاكاة رئاسي مستمر لمصر والعالم، يعمل بالوقت الحقيقي.

## Stack
- Node.js + Express (API + static client), MapLibre GL JS (map), no build step.
- Postgres (Neon free tier in production, embedded PGlite locally).
- Simulation: deterministic rule engine, 5-minute windows, idempotent ledger (`sim_ticks`).
- AI is not used for any number or for time.

## Run locally
```
npm install
node src/seed.mjs        # reference data + world
npm start                # http://localhost:3000
```

## Data sources (real, sourced, dated)
- Natural Earth 110m country polygons (public domain) via world-atlas.
- mledoze/countries: ISO codes, capitals, currencies, borders.
- World Bank Open Data API: GDP, population, inflation, unemployment, reserves, debt, FX.
- Wikidata: form of government, Arabic capital names.
- geoBoundaries EGY ADM1 + CAPMAS Nov 2023 governorate estimates (via Wikipedia).

Simulated values are stored separately from reference data (`country_state`, `egypt_state`, `governorate_state`)
and every event is marked `source_kind = 'simulation'`.
