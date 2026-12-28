// Seeds reference data (real, sourced) and creates the single game world with its simulated state.
import fs from 'node:fs/promises';
import path from 'node:path';
import { db, migrate } from './db.mjs';
import { makeRng, hashString } from './sim/rng.mjs';
import { splitFeature } from '../scripts/antimeridian.mjs';

const D = (p) => path.resolve('data', p);
const readJson = async (p) => JSON.parse(await fs.readFile(D(p), 'utf8'));

const SOURCE_META = {
  natural_earth: 'Natural Earth 1:110m via world-atlas 2.x',
  mledoze: 'mledoze/countries dataset (ISO codes, capitals, currencies, borders)',
  worldbank: 'World Bank Open Data API',
  wikidata: 'Wikidata (form of government, capital names in Arabic)',
  geoboundaries: 'geoBoundaries gbOpen EGY ADM1',
  wikipedia_capmas: 'CAPMAS Nov 2023 governorate estimates via Wikipedia "Subdivisions of Egypt"',
};

const FICTIONAL_FIRST = ['أندريه','كارلوس','ماركوس','إيلينا','ريتشارد','توماس','أولغا','جوليا','بيتر','هنري','ماريو','خوان','يوهان','ديمتري','سيرجي','إريك','فيكتور','لوران','بول','عمر','خالد','حسن','راشد','فيصل','طارق','ياسر','سلمان','نور','أمينة','ليلى','سارة'];
const FICTIONAL_LAST = ['فولكوف','مارتينيز','أوكادا','بيريز','ليندكفيست','هولت','رومانوف','دوبوا','كامبوس','ناوارو','بتروف','أندرسن','فيريرا','هانسن','كوزلوف','ألبيرتو','رينولدز','سيلفا','أوشيما','المنصوري','الحربي','الطائي','بن سليمان','النجار','الشامي','العمري','الرشيد','الكاتب','الحسن','الفهد'];

function fictionalLeader(seed, iso3) {
  const r = makeRng(hashString(`leader:${seed}:${iso3}`));
  const first = FICTIONAL_FIRST[Math.floor(r() * FICTIONAL_FIRST.length)];
  const last = FICTIONAL_LAST[Math.floor(r() * FICTIONAL_LAST.length)];
  return `${first} ${last}`;
}

const EGYPT_GOVERNORATES = {
  'EG-ALX': ['الإسكندرية', 'الإسكندرية', 'Alexandria'],
  'EG-ASN': ['أسوان', 'أسوان', 'Aswan'],
  'EG-AST': ['أسيوط', 'أسيوط', 'Asyut'],
  'EG-BA': ['البحر الأحمر', 'الغردقة', 'Red Sea'],
  'EG-BH': ['البحيرة', 'دمنهور', 'Beheira'],
  'EG-BNS': ['بني سويف', 'بني سويف', 'Beni Suef'],
  'EG-C': ['القاهرة', 'القاهرة', 'Cairo'],
  'EG-DK': ['الدقهلية', 'المنصورة', 'Dakahlia'],
  'EG-DT': ['دمياط', 'دمياط', 'Damietta'],
  'EG-FYM': ['الفيوم', 'الفيوم', 'Faiyum'],
  'EG-GH': ['الغربية', 'طنطا', 'Gharbia'],
  'EG-GZ': ['الجيزة', 'الجيزة', 'Giza'],
  'EG-IS': ['الإسماعيلية', 'الإسماعيلية', 'Ismailia'],
  'EG-JS': ['جنوب سيناء', 'الطور', 'South Sinai'],
  'EG-KB': ['القليوبية', 'بنها', 'Qalyubiyya'],
  'EG-KFS': ['كفر الشيخ', 'كفر الشيخ', 'Kafr El Sheikh'],
  'EG-KN': ['قنا', 'قنا', 'Qena'],
  'EG-LX': ['الأقصر', 'الأقصر', 'Luxor'],
  'EG-MN': ['المنيا', 'المنيا', 'Minya'],
  'EG-MNF': ['المنوفية', 'شبين الكوم', 'Monufia'],
  'EG-MT': ['مطروح', 'مرسى مطروح', 'Matrouh'],
  'EG-PTS': ['بورسعيد', 'بورسعيد', 'Port Said'],
  'EG-SHG': ['سوهاج', 'سوهاج', 'Sohag'],
  'EG-SHR': ['الشرقية', 'الزقازيق', 'Sharqia'],
  'EG-SIN': ['شمال سيناء', 'العريش', 'North Sinai'],
  'EG-SUZ': ['السويس', 'السويس', 'Suez'],
  'EG-WAD': ['الوادي الجديد', 'الخارجة', 'New Valley'],
};

const REGION_AR = {
  Africa: 'أفريقيا', Americas: 'الأمريكتان', Asia: 'آسيا', Europe: 'أوروبا', Oceania: 'أوقيانوسيا', Antarctic: 'القارة القطبية الجنوبية',
};

const SPECIAL = [
  { id: 'XKX', iso3: 'XKX', iso2: 'XK', name_ar: 'كوسوفو', name_en: 'Kosovo', capital_ar: 'بريشتينا', capital_en: 'Pristina', region: 'Europe', subregion: 'Southeast Europe', area_km2: 10887, lat: 42.6, lon: 21.2, un: false },
  { id: 'XNC', iso3: 'XNC', iso2: 'XC', name_ar: 'شمال قبرص', name_en: 'N. Cyprus', capital_ar: 'شمال نيقوسيا', capital_en: 'North Nicosia', region: 'Asia', subregion: 'Western Asia', area_km2: 3355, lat: 35.2, lon: 33.4, un: false },
  { id: 'XSO', iso3: 'XSO', iso2: 'XS', name_ar: 'صوماليلاند', name_en: 'Somaliland', capital_ar: 'هرجيسا', capital_en: 'Hargeisa', region: 'Africa', subregion: 'Eastern Africa', area_km2: 177000, lat: 9.6, lon: 46.2, un: false },
];

export async function seed({ reset = false } = {}) {
  await migrate();
  const d = await db();
  const sources = await readJson('sources.json');
  const geo = await readJson('countries-110m.geojson');
  const mledoze = JSON.parse(await fs.readFile(D('mledoze.json'), 'utf8').catch(async () => {
    const r = await fetch('https://raw.githubusercontent.com/mledoze/countries/master/countries.json');
    return JSON.stringify(await r.json());
  }));
  const wb = await readJson('worldbank.json');
  const govForms = await readJson('gov_forms.json');
  const capitalsAr = await readJson('capitals_ar.json');

  const byCcn3 = new Map();
  const byIso3 = new Map();
  for (const c of mledoze) {
    if (c.ccn3) byCcn3.set(String(c.ccn3), c);
    byIso3.set(c.cca3, c);
  }

  // --- reference data ---
  for (const s of sources.sources) {
    await d.query(
      `INSERT INTO data_sources (id,name,url,license,retrieved_at,note) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (id) DO UPDATE SET retrieved_at=EXCLUDED.retrieved_at, note=EXCLUDED.note`,
      [s.id, s.name, s.url, s.license, sources.retrieved_at, SOURCE_META[s.id] || null],
    );
  }
  for (const key of ['mledoze', 'wikidata', 'wikipedia_capmas']) {
    if (SOURCE_META[key]) {
      await d.query(
        `INSERT INTO data_sources (id,name,url,license,retrieved_at,note) VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (id) DO UPDATE SET retrieved_at=EXCLUDED.retrieved_at`,
        [key, SOURCE_META[key], key === 'wikidata' ? 'https://query.wikidata.org/' : key === 'mledoze' ? 'https://github.com/mledoze/countries' : 'https://en.wikipedia.org/wiki/Subdivisions_of_Egypt',
          key === 'wikipedia_capmas' ? 'CC BY-SA (Wikipedia) / CAPMAS' : 'ODbL', sources.retrieved_at, null],
      );
    }
  }

  const pick = (obj, iso3) => (obj && obj[iso3] ? Number(obj[iso3].value) : null);
  const yearOf = (obj, iso3) => (obj && obj[iso3] ? Number(obj[iso3].year) : null);

  let inserted = 0;
  for (const f of geo.features) {
    const fid = f.id ? String(f.id) : null;
    const m = fid ? byCcn3.get(fid) : null;
    const special = m ? null : SPECIAL.find((s) => s.name_en === f.properties.name);
    if (!m && !special) {
      console.warn('unmatched feature', f.properties.name);
      continue;
    }
    const iso3 = m ? m.cca3 : special.iso3;
    const nameAr = m ? (m.translations?.ara?.common || m.name.common) : special.name_ar;
    const nameEn = m ? m.name.common : special.name_en;
    const capitalAr = m ? capitalsAr[iso3] || null : special.capital_ar;
    const capitalEn = m ? (m.capital?.[0] || null) : special.capital_en;
    const region = m ? m.region : special.region;
    const subregion = m ? m.subregion : special.subregion;
    const area = m ? m.area : special.area_km2;
    const curCode = m ? Object.keys(m.currencies || {})[0] || null : null;
    const curName = m ? (m.currencies?.[curCode]?.name || null) : null;
    const borders = m ? (m.borders || []).map((b) => byIso3.get(b)?.ccn3).filter(Boolean) : [];
    const lat = m ? m.latlng?.[0] ?? null : special.lat;
    const lon = m ? m.latlng?.[1] ?? null : special.lon;
    const id = m ? String(m.ccn3) : special.id;

    await d.query(
      `INSERT INTO countries (id,iso2,iso3,name_ar,name_en,capital_ar,capital_en,region,subregion,area_km2,currency_code,currency_name,
         population,gdp_usd,gdp_year,gdp_per_capita,inflation,unemployment,military_share,reserves_usd,debt_share,fx_rate,borders,lat,lon,is_un_member,is_egypt,data_source,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29)
       ON CONFLICT (id) DO UPDATE SET name_ar=EXCLUDED.name_ar, name_en=EXCLUDED.name_en, capital_ar=EXCLUDED.capital_ar,
         population=EXCLUDED.population, gdp_usd=EXCLUDED.gdp_usd, gdp_year=EXCLUDED.gdp_year, gdp_per_capita=EXCLUDED.gdp_per_capita,
         inflation=EXCLUDED.inflation, unemployment=EXCLUDED.unemployment, military_share=EXCLUDED.military_share,
         reserves_usd=EXCLUDED.reserves_usd, debt_share=EXCLUDED.debt_share, fx_rate=EXCLUDED.fx_rate, updated_at=EXCLUDED.updated_at`,
      [
        id, m ? m.cca2 : special.iso2, iso3, nameAr, nameEn, capitalAr, capitalEn,
        REGION_AR[region] || region, subregion, area, curCode, curName,
        pick(wb.population, iso3), pick(wb.gdp, iso3), yearOf(wb.gdp, iso3), pick(wb.gdp_per_capita, iso3),
        pick(wb.inflation, iso3), pick(wb.unemployment, iso3), pick(wb.military_share, iso3),
        pick(wb.reserves, iso3), pick(wb.debt_share, iso3), pick(wb.fx_rate, iso3),
        borders.map(String), lat, lon, m ? !!m.unMember : false, iso3 === 'EGY',
        `worldbank ${yearOf(wb.gdp, iso3) || ''}`.trim(), sources.retrieved_at,
      ],
    );
    inserted++;
  }
  console.log('countries upserted:', inserted);

  // --- governorates ---
  const govParsed = await readJson('egypt-governorates.json');
  const byName = new Map(govParsed.map((g) => [g.name_en.toLowerCase(), g]));
  const adm1 = await readJson('egypt-adm1.geojson');
  for (const f of adm1.features) {
    const iso = f.properties.shapeISO;
    const meta = EGYPT_GOVERNORATES[iso];
    if (!meta) { console.warn('unknown gov', iso); continue; }
    const en = meta[2];
    const stats = byName.get(en.toLowerCase()) || {};
    await d.query(
      `INSERT INTO governorates (id,name_ar,name_en,region_ar,capital_ar,area_km2,population,budget_egp,hospitals,schools,satisfaction,data_source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (id) DO UPDATE SET name_ar=EXCLUDED.name_ar, area_km2=EXCLUDED.area_km2, population=EXCLUDED.population`,
      [iso, meta[0], en, null, meta[1], stats.area_km2 ?? null, stats.population ?? null, null, null, null, null, 'CAPMAS Nov 2023 via Wikipedia'],
    );
  }
  console.log('governorates seeded');

  // --- world ---
  let world = (await d.query('SELECT * FROM worlds ORDER BY id LIMIT 1')).rows[0];
  if (!world) {
    const simStart = '2026-12-28T00:00:00+02:00';
    world = (await d.query(
      `INSERT INTO worlds (name, seed, sim_start_at, last_tick_at, tick_seconds)
       VALUES ($1,$2,$3,$3,$4) RETURNING *`,
      ['عالم الرئيس', 20261228, simStart, 300],
    )).rows[0];
  }
  const wid = world.id;

  // simulated country state: leaders are fictional inside the simulation
  const countries = (await d.query('SELECT id, iso3, population, gdp_usd, inflation, unemployment, region FROM countries')).rows;
  for (const c of countries) {
    const r = makeRng(hashString(`state:${world.seed}:${c.iso3}`));
    const stability = Math.round((55 + r() * 40) * 10) / 10;
    const tension = c.iso3 === 'EGY' ? 0 : Math.round(r() * 45 * 10) / 10;
    await d.query(
      `INSERT INTO country_state (world_id,country_id,gov_type,leader_name,leader_title,stability,tension_with_egypt,relation_label,gdp_usd,inflation,unemployment,unrest,military_index,population,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,now())
       ON CONFLICT (world_id,country_id) DO NOTHING`,
      [wid, c.id, govForms[c.iso3] || null, c.iso3 === 'EGY' ? 'الرئيس يوسف عبد الرحيم' : fictionalLeader(world.seed, c.iso3),
        c.iso3 === 'EGY' ? 'رئيس الجمهورية' : 'رئيس الدولة', stability, tension, relationLabel(tension),
        c.gdp_usd, c.inflation, c.unemployment, Math.round((100 - stability) * 10) / 10, null, c.population],
    );
  }

  // Egypt national state from real baseline
  const egypt = countries.find((c) => c.iso3 === 'EGY');
  const egyptGdp = Number(pick(wb.gdp, 'EGY'));
  const egyptDebt = Number(pick(wb.debt_share, 'EGY') || 0);
  const existingEgy = (await d.query('SELECT world_id FROM egypt_state WHERE world_id=$1', [wid])).rows[0];
  if (!existingEgy) {
    await d.query(
      `INSERT INTO egypt_state (world_id,gdp_usd,gdp_growth,inflation,fx_egp_usd,unemployment,reserves_usd,debt_usd,budget_revenue,budget_expense,population,tourism_revenue,stability,public_satisfaction,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,now())`,
      [wid, egyptGdp, 4.0, pick(wb.inflation, 'EGY'), pick(wb.fx_rate, 'EGY'), pick(wb.unemployment, 'EGY'), pick(wb.reserves, 'EGY'),
        // budget figures are in EGP: GDP(USD) x FX x share of GDP
        egyptGdp * (egyptDebt ? egyptDebt / 100 : 0.9), egyptGdp * pick(wb.fx_rate, 'EGY') * 0.21, egyptGdp * pick(wb.fx_rate, 'EGY') * 0.27,
        pick(wb.population, 'EGY'), null, 62, 58],
    );
  }

  // governorate simulation state with fictional governors
  const govs = (await d.query('SELECT id, name_ar, population FROM governorates')).rows;
  for (const g of govs) {
    const r = makeRng(hashString(`gov:${world.seed}:${g.id}`));
    await d.query(
      `INSERT INTO governorate_state (world_id,governorate_id,governor_name,satisfaction,projects_active,projects_delayed,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,now()) ON CONFLICT (world_id,governorate_id) DO NOTHING`,
      [wid, g.id, fictionalLeader(world.seed + 7, g.id), Math.round((50 + r() * 35) * 10) / 10, Math.round(r() * 6), Math.round(r() * 3)],
    );
  }

  // copy geo assets into the served folder
  await fs.mkdir('public/data', { recursive: true });
  for (const f of ['countries-110m.geojson', 'egypt-adm1.geojson']) {
    await fs.copyFile(D(f), path.resolve('public/data', f));
  }

  return { worldId: wid, countries: inserted, governorates: govs.length };
}

export function relationLabel(tension) {
  if (tension < 10) return 'تحالف قوي';
  if (tension < 20) return 'علاقات وثيقة';
  if (tension < 30) return 'تعاون عادي';
  if (tension < 40) return 'علاقات متوترة';
  return 'توتر حاد';
}

if (process.argv[1] && process.argv[1].endsWith('seed.mjs')) {
  seed().then(async (r) => { console.log(r); const d = await db(); await d.close(); }).catch((e) => { console.error(e); process.exit(1); });
}

// Builds the client map layers (ids + Arabic names merged in) from the database.
export async function buildMapAssets() {
  const d = await db();
  const fs2 = await import('node:fs/promises');
  const geo = JSON.parse(await fs2.readFile(path.resolve('data/countries-110m.geojson'), 'utf8'));
  const rows = (await d.query('SELECT id, iso3, name_ar, name_en FROM countries')).rows;
  const byId = new Map(rows.map((r) => [String(r.id), r]));
  const byEn = new Map(rows.map((r) => [r.name_en, r]));
  const specials = new Map([
    ['N. Cyprus', 'XNC'], ['Somaliland', 'XSO'], ['Kosovo', 'XKX'],
  ]);
  const out = { type: 'FeatureCollection', features: [] };
  for (const f0 of geo.features) {
    const id = f0.id ? String(f0.id) : specials.get(f0.properties.name);
    const meta = byId.get(id) || byEn.get(f0.properties.name);
    if (!meta) continue;
    const f = splitFeature(f0);
    out.features.push({
      type: 'Feature',
      id: meta.id,
      properties: { id: meta.id, iso3: meta.iso3, name_ar: meta.name_ar, name_en: meta.name_en },
      geometry: f.geometry,
    });
  }
  await fs2.writeFile(path.resolve('public/data/world.geojson'), JSON.stringify(out));

  const adm1 = JSON.parse(await fs2.readFile(path.resolve('data/egypt-adm1.geojson'), 'utf8'));
  const govRows = (await d.query('SELECT id, name_ar FROM governorates')).rows;
  const govById = new Map(govRows.map((r) => [r.id, r]));
  const govOut = { type: 'FeatureCollection', features: [] };
  for (const f of adm1.features) {
    const meta = govById.get(f.properties.shapeISO);
    if (!meta) continue;
    govOut.features.push({
      type: 'Feature',
      id: meta.id,
      properties: { id: meta.id, name_ar: meta.name_ar },
      geometry: f.geometry,
    });
  }
  await fs2.writeFile(path.resolve('public/data/egypt-governorates.geojson'), JSON.stringify(govOut));
  return { worldFeatures: out.features.length, govFeatures: govOut.features.length };
}
