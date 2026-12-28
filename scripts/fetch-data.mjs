// Pulls real geographic + country baseline data. Every file records its source and fetch date.
import fs from 'node:fs/promises';
import path from 'node:path';
import * as topojson from 'topojson-client';

const OUT = path.resolve('data');
const today = new Date().toISOString();
const UA = { 'User-Agent': 'president-world-sim/0.1 (single-user game data fetch)' };

async function getJson(url) {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`${url} -> ${r.status}`);
  return r.json();
}

// 1. Country polygons: Natural Earth 110m via world-atlas (public domain).
const topo = await getJson('https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json');
const fc = topojson.feature(topo, topo.objects.countries);
await fs.writeFile(path.join(OUT, 'countries-110m.geojson'), JSON.stringify(fc));
console.log('countries features:', fc.features.length);

// 2. Country facts: REST Countries (free, keyless).
const rc = await getJson('https://restcountries.com/v3.1/all?fields=cca2,cca3,ccn3,name,capital,region,subregion,population,area,currencies,languages,flag,latlng,borders,independent,unMember');
await fs.writeFile(path.join(OUT, 'restcountries.json'), JSON.stringify(rc));
console.log('restcountries:', rc.length);

// 3. World Bank indicators (free, keyless): GDP, population, inflation, GDP per capita.
const indicators = {
  gdp: 'NY.GDP.MKTP.CD',
  population: 'SP.POP.TOTL',
  inflation: 'FP.CPI.TOTL.ZG',
  gdp_per_capita: 'NY.GDP.PCAP.CD',
  military_share: 'MS.MIL.XPND.GD.ZS',
  unemployment: 'SL.UEM.TOTL.ZS',
  reserves: 'FI.RES.TOTL.CD',
  debt_share: 'GC.DOD.TOTL.GD.ZS',
};
const wb = {};
for (const [key, code] of Object.entries(indicators)) {
  const url = `https://api.worldbank.org/v2/country/all/indicator/${code}?format=json&per_page=20000&date=2015:2025`;
  try {
    const j = await getJson(url);
    const rows = j[1] || [];
    const byIso = {};
    for (const row of rows) {
      if (row.value === null || !row.countryiso3code) continue;
      const y = Number(row.date);
      const prev = byIso[row.countryiso3code];
      if (!prev || y > prev.year) byIso[row.countryiso3code] = { year: y, value: row.value };
    }
    wb[key] = byIso;
    console.log(key, 'countries:', Object.keys(byIso).length);
  } catch (e) {
    console.error('worldbank failed', key, e.message);
  }
}
await fs.writeFile(path.join(OUT, 'worldbank.json'), JSON.stringify(wb));

// 4. Egypt governorates: geoBoundaries ADM1 (open, CC-BY).
try {
  const meta = await getJson('https://www.geoboundaries.org/api/current/gbOpen/EGY/ADM1/');
  const url = meta.gjDownloadURL || (Array.isArray(meta) && meta[0] && meta[0].gjDownloadURL);
  if (url) {
    const gj = await getJson(url);
    await fs.writeFile(path.join(OUT, 'egypt-adm1.geojson'), JSON.stringify(gj));
    console.log('egypt adm1 features:', gj.features.length);
  }
} catch (e) {
  console.error('geoboundaries failed', e.message);
}

await fs.writeFile(
  path.join(OUT, 'sources.json'),
  JSON.stringify(
    {
      retrieved_at: today,
      sources: [
        { id: 'natural_earth', name: 'Natural Earth 1:110m (via world-atlas 2.x)', url: 'https://www.naturalearthdata.com/', license: 'Public domain' },
        { id: 'restcountries', name: 'REST Countries v3.1', url: 'https://restcountries.com/', license: 'Open data' },
        { id: 'worldbank', name: 'World Bank Open Data API', url: 'https://api.worldbank.org/v2/', license: 'CC BY 4.0', note: 'Latest available year per indicator, 2015-2025 window' },
        { id: 'geoboundaries', name: 'geoBoundaries gbOpen EGY ADM1', url: 'https://www.geoboundaries.org/', license: 'CC BY 4.0' },
      ],
    },
    null,
    2,
  ),
);
console.log('done', today);
