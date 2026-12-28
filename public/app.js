/* PRESIDENT — client. Vanilla JS + MapLibre, no build step, mobile first. */
const $ = (s) => document.querySelector(s);
const api = async (p, opts) => {
  const r = await fetch(p, opts);
  if (r.status === 401) { location.replace('/gate.html'); throw new Error('locked'); }
  if (!r.ok) throw new Error(`${p} ${r.status}`);
  return r.json();
};
const nf = new Intl.NumberFormat('ar-EG');
const num = (v, d = 0) => (v == null || v === '' || Number.isNaN(Number(v)) ? '—' : new Intl.NumberFormat('en-US', { maximumFractionDigits: d }).format(Number(v)));

const state = {
  countries: [],
  byId: new Map(),
  selected: null,
  map: null,
  gouvVisible: false,
  tab: 'country',
  events: [],
  egypt: null,
  governorates: [],
  clockOffset: 0,
};

/* ---------- clock ---------- */
function cairoParts(date) {
  // 12-hour clock with Arabic AM/PM, as the president asked (٩:٥٨ م).
  const fmt = new Intl.DateTimeFormat('ar-EG', {
    timeZone: 'Africa/Cairo', hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true,
  });
  const d = new Intl.DateTimeFormat('ar-EG', {
    timeZone: 'Africa/Cairo', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });
  return { time: fmt.format(date), date: d.format(date) };
}
function tickClock() {
  const now = new Date(Date.now() + state.clockOffset);
  const p = cairoParts(now);
  $('#clock').textContent = p.time;
  $('#date').textContent = p.date;
}
setInterval(tickClock, 1000);

/* ---------- map ---------- */
// Muted map palette: the world reads as slate, relations tint it, Egypt is gold.
const relationColor = (t) => {
  const v = Number(t ?? 25);
  if (v < 15) return '#24483a';
  if (v < 30) return '#1e3145';
  if (v < 42) return '#3a3424';
  return '#3e231d';
};

async function initMap() {
  const map = new maplibregl.Map({
    container: 'map',
    style: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#050a14' } }] },
    center: [20, 15], zoom: 0.4, attributionControl: false, dragRotate: false, maxZoom: 7, minZoom: -1,
  });
  state.map = map;
  map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: 'حدود: Natural Earth · بيانات: World Bank / Wikidata' }), 'bottom-left');

  await new Promise((res) => map.on('load', res));
  map.fitBounds([[-172, -56], [180, 76]], { padding: 4, animate: false });
  const geo = await api('/data/world.geojson');
  state.worldGeo = geo;
  geo.features.forEach((f) => { f.properties.color = '#1b2a41'; });
  map.addSource('world', { type: 'geojson', data: geo, promoteId: 'id' });
  map.addLayer({ id: 'world-fill', type: 'fill', source: 'world', paint: { 'fill-color': ['coalesce', ['get', 'color'], '#1b2a41'], 'fill-opacity': 1 } });
  map.addLayer({ id: 'world-line', type: 'line', source: 'world', paint: { 'line-color': 'rgba(200,162,74,.35)', 'line-width': 0.6 } });
  map.addLayer({ id: 'world-hover', type: 'line', source: 'world', paint: { 'line-color': '#e4cd8e', 'line-width': 2 }, filter: ['==', ['get', 'id'], '—'] });

  map.on('click', 'world-fill', (e) => {
    const id = e.features?.[0]?.properties?.id;
    if (id) selectCountry(String(id));
  });
  map.on('mousemove', 'world-fill', (e) => {
    map.getCanvas().style.cursor = 'pointer';
    const id = e.features?.[0]?.properties?.id;
    map.setFilter('world-hover', ['==', ['get', 'id'], String(id ?? '—')]);
  });
  map.on('mouseleave', 'world-fill', () => { map.getCanvas().style.cursor = ''; });

  // Egypt governorates layer (hidden until asked)
  const govGeo = await api('/data/egypt-governorates.geojson');
  map.addSource('govs', { type: 'geojson', data: govGeo, promoteId: 'id' });
  map.addLayer({ id: 'gov-fill', type: 'fill', source: 'govs', layout: { visibility: 'none' }, paint: { 'fill-color': 'rgba(200,162,74,.10)', 'fill-opacity': 0.9 } });
  map.addLayer({ id: 'gov-line', type: 'line', source: 'govs', layout: { visibility: 'none' }, paint: { 'line-color': 'rgba(228,205,142,.55)', 'line-width': 0.9 } });
  map.on('click', 'gov-fill', (e) => {
    const id = e.features?.[0]?.properties?.id;
    if (id) showGovernorate(id);
  });
}

function paintCountries() {
  const map = state.map;
  if (!map || !map.getSource('world') || !state.worldGeo) return;
  const geo = state.worldGeo;
  for (const f of geo.features) {
    const c = state.byId.get(String(f.properties.id));
    if (!c) continue;
    f.properties.color = c.is_egypt ? '#c8a24a' : relationColor(c.tension_with_egypt);
  }
  map.getSource('world').setData(geo);
}

function focusEgypt() {
  state.map.fitBounds([[24.6, 21.9], [36.9, 31.8]], { padding: 24, duration: 900 });
  showGovernorates(true);
}
function focusWorld() {
  state.map.flyTo({ center: [22, 20], zoom: 1.3, duration: 800 });
  showGovernorates(false);
}
function showGovernorates(on) {
  state.gouvVisible = on;
  const v = on ? 'visible' : 'none';
  if (state.map.getLayer('gov-fill')) {
    state.map.setLayoutProperty('gov-fill', 'visibility', v);
    state.map.setLayoutProperty('gov-line', 'visibility', v);
  }
}

/* ---------- data ---------- */
async function loadAll() {
  const [world, countries, egypt, events, absence] = await Promise.all([
    api('/api/world'), api('/api/countries'), api('/api/egypt'), api('/api/events?limit=40'), api('/api/absence-report'),
  ]);
  state.clockOffset = new Date(world.server_time).getTime() - Date.now();
  state.countries = countries.countries;
  state.byId = new Map(state.countries.map((c) => [String(c.id), c]));
  state.egypt = egypt.egypt;
  state.governorates = egypt.governorates;
  state.events = events.events;
  paintCountries();
  renderEconomy(world);
  renderStatus(world);
  if (absence && absence.hours_away != null && absence.hours_away > 0.5) showAbsence(absence);
  const params = new URLSearchParams(location.search);
  const wantedCountry = params.get('country');
  const wantedTab = params.get('tab');
  const wantedEvent = params.get('event');
  if (wantedEvent) {
    setTab('events');
    setTimeout(() => {
      const el = document.querySelector(`[data-event="${wantedEvent}"]`);
      if (el) { el.scrollIntoView({ block: 'center' }); el.style.borderColor = 'rgba(228,205,142,.8)'; }
    }, 400);
  }
  if (wantedCountry && state.byId.get(wantedCountry)) { selectCountry(wantedCountry); }
  else if (wantedTab) { setTab(wantedTab); }
  else if (state.tab === 'country' && !state.selected) renderBriefing(world);
  else renderTab();
  return world;
}

function renderStatus(world) {
  const el = $('#worldStatus');
  const t = $('#worldStatusText');
  const n = world.events_today || 0;
  t.textContent = `العالم يعمل · ${nf.format(n)} حدث اليوم`;
  el.classList.toggle('warn', n > 45);
}

function renderEconomy(world) {
  const e = world.egypt || {};
  const chips = [
    ['الناتج المحلي', `${num(Number(e.gdp_usd) / 1e9, 0)} مليار$`],
    ['التضخم', `${num(e.inflation, 1)}%`],
    ['سعر الدولار', `${num(e.fx_egp_usd, 2)} ج.م`],
    ['الاحتياطي', `${num(Number(e.reserves_usd) / 1e9, 1)} مليار$`],
    ['الدين العام', `${num(Number(e.debt_usd) / 1e9, 0)} مليار$`],
    ['رضا الشارع', `${num(e.public_satisfaction, 0)}%`],
    ['الاستقرار', `${num(e.stability, 0)}%`],
  ];
  $('#econStrip').innerHTML = chips.map(([k, v]) => `<div class="chip"><span class="k">${k}</span><span class="v small">${v}</span></div>`).join('');
}

/* ---------- sheet ---------- */
function setTab(tab) {
  state.tab = tab;
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  renderTab();
}

function renderTab() {
  if (state.tab === 'country') renderCountry();
  if (state.tab === 'egypt') renderEgypt();
  if (state.tab === 'gov') renderGovernment();
  if (state.tab === 'events') renderEvents();
  if (state.tab === 'assistant') renderAssistant();
}

function selectCountry(id) {
  if (!id) return;
  const c = state.byId.get(String(id));
  if (!c) return;
  state.selected = c;
  setTab('country');
  if (c.is_egypt) {
    state.map.fitBounds([[24.6, 21.9], [36.9, 31.8]], { padding: 18, duration: 900 });
    showGovernorates(true);
  }
}

const AGREEMENT_KINDS = [
  { id: 'trade', label_ar: 'اتفاقية تجارية' },
  { id: 'energy', label_ar: 'اتفاقية طاقة' },
  { id: 'security', label_ar: 'تفاهم أمني' },
  { id: 'culture', label_ar: 'بروتوكول ثقافي' },
];

const flagEmoji = (iso2) => (iso2 && iso2.length === 2 ? iso2.toUpperCase().replace(/./g, (ch) => String.fromCodePoint(127397 + ch.charCodeAt(0))) : '🏳');

function renderBriefing(world) {
  const e = state.egypt || {};
  const top = (state.events || []).slice(0, 3);
  const unread = (world.notifications || []).filter((n) => !n.read_at).length;
  $('#sheetBody').innerHTML = `
    <div class="h">إحاطة الرئيس <small>${world.events_today || 0} حدث اليوم</small></div>
    <div class="muted">العالم يعمل بالوقت الحقيقي. اختر أي دولة من الخريطة لعرض ملفها، أو افتح «مصر» لإدارة المحافظات.</div>
    <div class="kv" style="margin-top:8px">
      <div class="k">استقرار الدولة</div><div class="v ar">${num(e.stability, 0)}%</div>
      <div class="k">رضا الشارع</div><div class="v ar">${num(e.public_satisfaction, 0)}%</div>
      <div class="k">إشعارات تحتاج انتباهك</div><div class="v ar">${num(unread)}</div>
    </div>
    <div id="dipBlock"></div>
    <div class="h" style="margin-top:12px">آخر التطورات</div>
    ${top.length ? top.map((x) => `<div class="ev" data-open="${x.id}"><div class="t">${x.title_ar}</div><div class="m"><span class="badge ${x.severity}">${sevLabel(x.severity)}</span><span>${fmtTime(x.occurred_at)}</span></div></div>`).join('') : '<div class="skel">لا أحداث بعد.</div>'}`;
}

async function loadAgenda() {
  const box = $('#agendaList');
  if (!box) return;
  try {
    const { meetings } = await api('/api/agenda');
    const count = $('#agendaCount');
    if (count) count.textContent = meetings.length ? `${meetings.length} موعد` : '';
    if (!meetings.length) { box.innerHTML = 'لا مواعيد بعد — اطلب زيارة أو مناسبة من الأزرار.'; return; }
    box.innerHTML = meetings.map((m) => `
      <div class="prow">
        <div class="pn">${m.title_ar}<small>${fmtTime(m.starts_at)} · ${m.place_ar || ''} · ${m.status === 'confirmed' ? 'معتمد' : 'مقترح'}</small></div>
        <div class="pp">${m.status === 'confirmed' ? '✅' : `<button class="btn" data-conf="${m.id}">اعتماد</button>`}</div>
      </div>`).join('');
    box.querySelectorAll('[data-conf]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      await api(`/api/meetings/${b.dataset.conf}/confirm`, { method: 'POST' });
      await loadAgenda();
    }));
  } catch (e) { box.textContent = 'تعذر تحميل الجدول.'; }
}

async function loadDiplomacy() {
  const box = $('#dipBlock');
  if (!box) return;
  try {
    const d = await api('/api/diplomacy');
    box.innerHTML = `
      <div class="h" style="margin-top:12px">الدبلوماسية <small>${d.agreements.length} اتفاقية</small></div>
      <div class="muted">أقرب الدول: ${d.partners.slice(0, 3).map((p) => p.name_ar).join(' · ')}</div>
      <div class="muted" style="margin-top:3px">أكثر توترًا: ${d.tense.slice(0, 3).map((p) => p.name_ar).join(' · ')}</div>
      ${d.markets.length ? `<div class="muted" style="margin-top:6px">الأسواق: ${d.markets.slice(0, 4).map((m) => `${m.commodity} ${num(m.price_usd, 1)}`).join(' · ')}</div>` : ''}`;
  } catch (e) { /* ignore */ }
}

function renderCountry() {
  const c = state.selected;
  if (!c) { $('#sheetBody').innerHTML = '<div class="skel">اختر دولة من الخريطة لعرض ملفها.</div>'; return; }
  const rel = Number(c.tension_with_egypt ?? 25);
  const gdp = Number(c.gdp_usd || 0);
  const rows = [
    ['النظام السياسي', c.gov_type || 'غير متوفر في البيانات'],
    ['رئيس الدولة', c.leader_name || '—'],
    ['العاصمة', c.capital_ar || c.capital_en || '—'],
    ['السكان', num(c.population)],
    ['المساحة', `${num(c.area_km2)} كم²`],
    ['الناتج المحلي', gdp ? `${num(gdp / 1e9, 1)} مليار$` : '—'],
    ['التضخم', c.inflation != null ? `${num(c.inflation, 1)}%` : '—'],
    ['البطالة', c.unemployment != null ? `${num(c.unemployment, 1)}%` : '—'],
    ['العملة', c.currency_code || '—'],
    ['العلاقة بمصر', c.relation_label || '—'],
    ['مؤشر الاستقرار', `${num(c.stability, 0)}%`],
    ['مؤشر الاضطراب', `${num(c.unrest, 0)}%`],
  ];
  $('#sheetBody').innerHTML = `
    <div class="flagline">
      <div class="flag">${flagEmoji(c.iso2)}</div>
      <div>
        <div class="nm">${c.name_ar}${c.is_egypt ? ' <span class="badge">الدولة التي تديرها</span>' : ''}</div>
        <div class="sub">${c.name_en} · ${c.region || ''}</div>
      </div>
    </div>
    <div class="kv">${rows.map(([k, v]) => `<div class="k">${k}</div><div class="v ar">${v}</div>`).join('')}</div>
    <div class="note">الأرقام الاقتصادية والسكانية من World Bank (${c.gdp_year || '—'}) كخط أساس حقيقي. القيادة والشخصيات أسماء افتراضية داخل المحاكاة، وليست أشخاصًا حقيقيين.</div>
    <div style="display:flex;gap:6px;margin-top:10px;flex-wrap:wrap">
      <button class="btn" id="btnEventsCountry">أحداث هذه الدولة</button>
      ${c.is_egypt ? '<button class="btn gold" id="btnGoEgypt">إدارة مصر</button>' : ''}
    </div>
    ${c.is_egypt ? '' : `<div class="h" style="margin-top:12px">الدبلوماسية <small>${c.relation_label || ''} · توتر ${num(rel, 0)}</small></div>
    <div style="display:flex;gap:6px;flex-wrap:wrap">
      ${AGREEMENT_KINDS.map((k) => `<button class="btn" data-agree="${k.id}">${k.label_ar}</button>`).join('')}
    </div>
    <div id="agreeResult" class="note">اختر نوع الاتفاقية لتعرضها على ${c.name_ar}.</div>
    <div class="h" style="margin-top:10px">إجراءات دبلوماسية</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap">
      ${[['summit', 'دعوة لقمة'], ['summon', 'استدعاء السفير'], ['aid', 'حزمة مساعدات'], ['sanction', 'عقوبات'], ['treaty', 'معاهدة صداقة']]
        .map(([id, label]) => `<button class="btn" data-dact="${id}">${label}</button>`).join('')}
    </div>
    <div id="dactResult" class="note"></div>`}`;
  $('#btnEventsCountry')?.addEventListener('click', () => setTab('events'));
  $('#btnGoEgypt')?.addEventListener('click', () => setTab('egypt'));
  document.querySelectorAll('[data-dact]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const box = $('#dactResult');
    box.textContent = 'جارٍ التنفيذ…';
    try {
      const r = await api(`/api/diplomacy/${c.id}/act`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: b.dataset.dact }) });
      box.innerHTML = `<b>${r.result}</b><br><small>التوتر: ${num(r.tension_before, 0)} ← ${num(r.tension_after, 0)} · ${r.label}</small>`;
      state.countries = (await api('/api/countries')).countries;
      state.byId = new Map(state.countries.map((x) => [String(x.id), x]));
      paintCountries();
    } catch (e) { box.textContent = 'تعذر تنفيذ الإجراء: ' + e.message; }
    b.disabled = false;
  }));
  document.querySelectorAll('[data-agree]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const box = $('#agreeResult');
    box.textContent = 'جارٍ العرض على الدولة…';
    try {
      const r = await api(`/api/diplomacy/${c.id}/propose`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: b.dataset.agree }) });
      box.innerHTML = `<b>${r.result}</b>`;
      state.countries = (await api('/api/countries')).countries;
      state.byId = new Map(state.countries.map((x) => [String(x.id), x]));
      paintCountries();
    } catch (e) { box.textContent = 'تعذر إرسال المقترح: ' + e.message; }
    b.disabled = false;
  }));
}

// small helper: mledoze data keeps iso3 only in this table; map back from our country list
const ISO3_TO_ISO2 = {};
function iso2FromIso3(iso3) {
  if (!ISO3_TO_ISO2[iso3]) {
    const found = state.countries.find((x) => x.iso3 === iso3);
    ISO3_TO_ISO2[iso3] = found ? found.iso2 : '';
  }
  return ISO3_TO_ISO2[iso3] || '';
}

function renderEgypt() {
  const e = state.egypt || {};
  const rows = [
    ['الناتج المحلي', `${num(Number(e.gdp_usd) / 1e9, 0)} مليار$`],
    ['النمو', `${num(e.gdp_growth, 1)}%`],
    ['التضخم', `${num(e.inflation, 1)}%`],
    ['سعر الصرف', `${num(e.fx_egp_usd, 2)} ج.م/$`],
    ['الاحتياطي الأجنبي', `${num(Number(e.reserves_usd) / 1e9, 1)} مليار$`],
    ['الدين العام', `${num(Number(e.debt_usd) / 1e9, 0)} مليار$`],
    ['إيرادات الموازنة', `${num(Number(e.budget_revenue) / 1e9, 0)} مليار ج.م`],
    ['مصروفات الموازنة', `${num(Number(e.budget_expense) / 1e9, 0)} مليار ج.م`],
    ['السكان', num(e.population)],
    ['رضا الشارع', `${num(e.public_satisfaction, 0)}%`],
  ];
  $('#sheetBody').innerHTML = `
    <div class="h">جدول الرئيس <small id="agendaCount"></small></div>
    <div id="agendaList" class="muted">جارٍ تحميل الجدول…</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0 12px">
      <button class="btn" data-cer="opening">افتتاح</button>
      <button class="btn" data-cer="delegation">استقبال وفد</button>
      <button class="btn" data-cer="conference">مؤتمر صحفي</button>
      <button class="btn" data-cer="honor">تكريم</button>
      <button class="btn" data-cer="condolence">عزاء</button>
    </div>
    <div class="h">مصر · لوحة القيادة <small>محافظات: ${state.governorates.length}</small></div>
    <div class="kv">${rows.map(([k, v]) => `<div class="k">${k}</div><div class="v ar">${v}</div>`).join('')}</div>
    <div class="h" style="margin-top:14px">المحافظات</div>
    <div>${state.governorates.map((g) => `
      <div class="govrow" data-gov="${g.id}">
        <div class="g"><span>${g.name_ar}</span><small>${g.governor_name || '—'} · ${num(g.population)} نسمة</small></div>
        <div class="s">${num(g.satisfaction, 0)}%</div>
      </div>`).join('')}</div>
    <div class="h" style="margin-top:14px">الاقتصاد القطاعي <small id="econNote"></small></div>
    <div id="econBox" class="muted">جارٍ التحميل…</div>
    <div class="h" style="margin-top:14px">الأمن القومي <small id="secNote"></small></div>
    <div id="secBox" class="muted">جارٍ التحميل…</div>
    <div class="note">سكان المحافظات: تقديرات CAPMAS (نوفمبر 2023). المحافظون أسماء افتراضية داخل المحاكاة. نِسَب القطاعات ومعدلات نموها قيم محاكاة مشتقة من هيكل الاقتصاد، مش أرقام رسمية.</div>`;
  $('#sheetBody').querySelectorAll('[data-gov]').forEach((el) => el.addEventListener('click', () => showGovernorate(el.dataset.gov)));
  $('#sheetBody').querySelectorAll('[data-cer]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      await api('/api/ceremonies', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: b.dataset.cer, place: 'قصر الاتحادية' }) });
      await loadAgenda();
    } catch (e) { /* ignore */ }
    b.disabled = false;
  }));
  loadAgenda();
  loadEconomy();
  loadSecurity();
}

async function loadEconomy() {
  const box = document.getElementById('econBox');
  if (!box) return;
  try {
    const e = await api('/api/economy');
    document.getElementById('econNote').textContent = 'نمو ' + num(e.economy?.gdp_growth, 1) + '% · تضخم ' + num(e.economy?.inflation, 1) + '%';
    box.innerHTML = e.sectors.map((s) => `
      <div class="govrow"><div class="g"><span>${s.name_ar}</span><small>${num(s.share_pct, 1)}% من الاقتصاد</small></div>
      <div class="s" style="color:${Number(s.growth_pct) >= 0 ? '#6cc48b' : '#e08a72'}">${Number(s.growth_pct) >= 0 ? '+' : ''}${num(s.growth_pct, 1)}%</div></div>`).join('')
      + `<div class="note">أسرع نمو: ${e.top_growing.map((x) => x.name_ar).join(' · ')} — الأضعف: ${e.weakest.map((x) => x.name_ar).join(' · ')}</div>`;
  } catch (err) { box.textContent = 'تعذر تحميل الاقتصاد.'; }
}

async function loadSecurity() {
  const box = document.getElementById('secBox');
  if (!box) return;
  try {
    const s = await api('/api/security');
    document.getElementById('secNote').textContent = 'تهديد ' + num(s.security?.threat_level, 0) + '%';
    box.innerHTML = `
      <div class="kv">
        <div class="k">مستوى التهديد</div><div class="v ar">${num(s.security?.threat_level, 0)}%</div>
        <div class="k">جاهزية القوات</div><div class="v ar">${num(s.security?.army_readiness, 0)}%</div>
        <div class="k">أحداث أمنية (٢٤ ساعة)</div><div class="v ar">${num(s.security?.border_incidents, 0)}</div>
      </div>
      ${s.events.length ? s.events.slice(0, 4).map((ev) => `<div class="govrow"><div class="g"><span>${ev.title_ar}</span><small>${ev.severity}</small></div></div>`).join('') : '<div class="note">مفيش أحداث أمنية مسجلة.</div>'}`;
  } catch (err) { box.textContent = 'تعذر تحميل الأمن.'; }
}

function showGovernorate(id) {
  const g = state.governorates.find((x) => x.id === id);
  if (!g) return;
  setTab('egypt');
  $('#sheetBody').insertAdjacentHTML('afterbegin', `
    <div class="ev" style="border-color:rgba(200,162,74,.4)">
      <div class="t">${g.name_ar} — محافظة</div>
      <div class="b">المحافظ: ${g.governor_name || '—'} · السكان: ${num(g.population)} · المساحة: ${num(g.area_km2)} كم²<br>
      مشروعات جارية: ${num(g.projects_active)} · متعثرة: ${num(g.projects_delayed)} · رضا المواطنين: ${num(g.satisfaction, 0)}%</div>
      <div style="margin-top:6px"><button class="btn gold" data-visit="${g.id}">ترتيب زيارة ميدانية</button></div>
    </div>`);
  document.querySelector('[data-visit]')?.addEventListener('click', async (ev) => {
    ev.target.disabled = true; ev.target.textContent = '…';
    try {
      const r = await api('/api/visits', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ governorate_id: g.id, purpose: 'زيارة ميدانية وتفقد المشروعات' }) });
      ev.target.textContent = 'تم تجهيز الزيارة ✅';
      await loadAgenda();
    } catch (e) { ev.target.textContent = 'تعذر'; }
  });
}

let govCache = null;
async function renderGovernment() {
  const body = $('#sheetBody');
  if (!govCache) body.innerHTML = '<div class="skel">جارٍ تحميل الحكومة…</div>';
  try {
    govCache = govCache || await api('/api/government');
  } catch (e) {
    body.innerHTML = `<div class="skel">تعذر تحميل الحكومة: ${e.message}</div>`;
    return;
  }
  const g = govCache;
  const b = g.budget || {};
  const bn = (v) => (v == null ? '—' : `${num(Number(v) / 1e9, 0)} مليار`);
  body.innerHTML = `
    <div class="h">مجلس الوزراء <small>${g.pm ? 'رئيس الوزراء: ' + g.pm.name : ''}</small></div>
    <div class="budgetbar">
      <div><span class="k">إيرادات</span><span class="v">${bn(b.revenue)}</span></div>
      <div><span class="k">مصروفات</span><span class="v">${bn(b.expense)}</span></div>
      <div><span class="k">عجز</span><span class="v">${bn(b.deficit)}</span></div>
    </div>
    <div class="mgrid">
      ${g.ministries.map((m) => `
        <div class="mcard" data-ministry="${m.id}">
          <div class="nm">${m.name_ar.replace('وزارة ', '')}</div>
          <div class="mn">${m.minister_name || '—'}</div>
          <div class="bar"><i style="width:${Math.max(4, Math.min(100, Number(m.performance) || 0))}%"></i></div>
          <div class="meta"><span>${num(Number(m.budget_egp) / 1e9, 0)} مليار</span><span>${num(m.performance, 0)}%</span></div>
        </div>`).join('')}
    </div>
    <div class="h" style="margin-top:14px">المشروعات الجارية <small>${g.projects.length}</small></div>
    ${g.projects.slice(0, 10).map((p) => `
      <div class="prow"><div class="pn">${p.name_ar}<small>${p.ministry || ''} · ${p.governorate || ''}</small></div>
      <div class="pp">${num(p.progress, 0)}%</div></div>`).join('')}
    <div class="note">الوزراء والمحافظون شخصيات افتراضية داخل المحاكاة. الميزانيات مبنية على نسبة من مصروفات الموازنة الفعلية.</div>`;
  body.querySelectorAll('[data-ministry]').forEach((el) => el.addEventListener('click', () => showMinistry(el.dataset.ministry)));
}

async function showMinistry(id) {
  const m = (govCache?.ministries || []).find((x) => x.id === id);
  if (!m) return;
  const projects = (govCache?.projects || []).filter((p) => p.ministry === m.name_ar);
  $('#sheetBody').insertAdjacentHTML('afterbegin', `
    <div class="ev" style="border-color:rgba(200,162,74,.4)">
      <div class="t">${m.name_ar}</div>
      <div class="b">${m.portfolio_ar || ''}<br>الوزير: ${m.minister_name || '—'} · الموظفون: ${num(m.employees)}<br>
      الميزانية: ${num(Number(m.budget_egp) / 1e9, 1)} مليار ج.م · المصروف: ${num(Number(m.spent_egp) / 1e9, 1)} مليار<br>
      الأداء: ${num(m.performance, 0)}% · الرضا: ${num(m.satisfaction, 0)}% · المؤشر: ${m.kpi_ar || '—'}</div>
      <div style="display:flex;gap:6px;margin-top:8px">
        <input id="mOrder" placeholder="توجيه للوزير…" style="flex:1;padding:9px;border-radius:10px;border:1px solid var(--line);background:#0a1220;color:var(--text);font-family:inherit;font-size:12px" />
        <button class="btn gold" id="mOrderSend">إرسال</button>
      </div>
      <div class="note" id="mOrderMsg"></div>
    </div>`);
  $('#mOrderSend').addEventListener('click', async () => {
    const t = $('#mOrder').value.trim();
    if (!t) return;
    $('#mOrderSend').disabled = true;
    try {
      await api(`/api/ministries/${id}/order`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: t }) });
      $('#mOrder').value = '';
      $('#mOrderMsg').textContent = '✅ اتسجل التوجيه وبعته للوزير.';
    } catch (e) { $('#mOrderMsg').textContent = 'تعذر إرسال التوجيه.'; }
    $('#mOrderSend').disabled = false;
  });
}

function renderEvents() {
  const list = state.events || [];
  const label = { emergency: 'طوارئ', social: 'اجتماعي', economic: 'اقتصادي', political: 'سياسي', positive: 'إيجابي', international: 'دولي' };
  $('#sheetBody').innerHTML = `
    <div class="h">سجل الأحداث <small>${nf.format(list.length)} حدث</small></div>
    ${list.length ? list.map((e) => `
      <div class="ev" data-event="${e.id}" data-open="${e.id}">
        <div class="t">${e.title_ar}</div>
        <div class="b">${e.body_ar || ''}</div>
        <div class="m"><span class="badge ${e.severity}">${sevLabel(e.severity)}</span><span>${label[e.category] || e.category}</span><span>${e.place_ar || ''}</span><span>${fmtTime(e.occurred_at)}</span></div>
      </div>`).join('') : '<div class="skel">لا أحداث بعد.</div>'}`;
  wireEventClicks();
}

async function openEvent(id) {
  const body = $('#sheetBody');
  body.innerHTML = '<div class="skel">جارٍ تحميل الحدث…</div>';
  try {
    const { event: ev, actions } = await api('/api/events/' + id);
    body.innerHTML = `
      <div class="h">${ev.title_ar}</div>
      <div class="muted">${ev.body_ar || ''}</div>
      <div class="kv" style="margin-top:8px">
        <div class="k">الوقت</div><div class="v ar">${fmtTime(ev.occurred_at)}</div>
        <div class="k">التصنيف</div><div class="v ar">${ev.category}</div>
        <div class="k">الأهمية</div><div class="v ar">${sevLabel(ev.severity)}</div>
        <div class="k">المكان</div><div class="v ar">${ev.place_ar || '—'}</div>
        ${ev.governorate_name ? `<div class="k">المحافظة</div><div class="v ar">${ev.governorate_name}${ev.governor_name ? ' — ' + ev.governor_name : ''}</div>` : ''}
        <div class="k">الحالة</div><div class="v ar">${ev.status === 'actioned' ? 'تم اتخاذ إجراء' : 'مفتوح'}</div>
      </div>
      <div class="h" style="margin-top:12px">قرارات متاحة</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px">
        ${actions.map((a) => `<button class="btn" data-act="${a.id}">${a.label_ar}</button>`).join('')}
      </div>
      <div class="note">كل إجراء بيتسجل كقرار رئاسي ويطلع منه حدث متابعة بتقرير مطلوب خلال ٤٨ ساعة.</div>`;
    body.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true; b.textContent = '…';
      try {
        const r = await api(`/api/events/${id}/action`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: b.dataset.act }) });
        b.textContent = 'تم ✅';
        state.events = (await api('/api/events?limit=40')).events;
        if (r.follow_event_id) setTimeout(() => openEvent(r.follow_event_id), 700);
      } catch (e) { b.textContent = 'فشل'; }
    }));
  } catch (e) {
    body.innerHTML = `<div class="skel">تعذر تحميل الحدث: ${e.message}</div>`;
  }
}

function wireEventClicks() {
  document.querySelectorAll('[data-open]').forEach((el) => el.addEventListener('click', (e) => {
    if (e.target.closest('a')) return;
    openEvent(el.dataset.open);
  }));
}

async function renderAssistant() {
  const body = $('#sheetBody');
  body.innerHTML = `
    <div class="h"><img class="avatar" src="/mariam-96.jpg" alt="مريم" /><span>مريم — المساعدة الرئاسية</span> <small id="aiState"></small></div>
    <div id="chat" class="chat"></div>
    <div class="chat-input">
      <input id="chatText" placeholder="اكتب طلبك… مثال: تقرير وزارة الصحة" />
      <button class="btn gold" id="chatSend">إرسال</button>
    </div>
    <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">
      <button class="btn" data-q="تقرير عام">تقرير عام</button>
      <button class="btn" data-q="آخر الأحداث">آخر الأحداث</button>
      <button class="btn" data-q="عايز أقابل وزير الصحة بكرة">اجتماع مع وزير</button>
      <button class="btn" id="btnOfficials">الشخصيات</button>
      <button class="btn gold" id="btnInstitution">المؤسسة الرئاسية</button>
      <button class="btn" id="btnCall">📞 اتصل بمريم</button>
      <button class="btn" id="btnLinkTg">ربط تليجرام</button>
    </div>
    <div id="tgBox" class="note" style="margin-top:8px">…</div>`;

  const chat = $('#chat');
  const add = (role, text, extra = '') => {
    const div = document.createElement('div');
    div.className = 'msg ' + role;
    div.innerHTML = `<div class="bubble">${text.replace(/\n/g, '<br>')}</div>${extra}`;
    chat.appendChild(div);
    chat.scrollTop = chat.scrollHeight;
  };

  try {
    const hist = await api('/api/conversations');
    if (hist.messages.length) hist.messages.forEach((m) => add(m.role === 'user' ? 'me' : 'her', m.text_ar));
    else add('her', 'تحت أمرك يا سيادة الرئيس. أقدر أطلعلك تقارير، أجهز اجتماعات وزيارات، أو أسجل توجيهات لأي وزارة.');
    const st = await api('/api/assistant/status');
    $('#aiState').textContent = st.ai_ready ? 'ذكاء اصطناعي مفعّل' : 'وضع القواعد';
  } catch (e) { add('her', 'تعذر تحميل المحادثة.'); }

  const send = async (text) => {
    if (!text.trim()) return;
    add('me', text);
    const typing = document.createElement('div');
    typing.className = 'msg her';
    typing.innerHTML = '<div class="bubble">…</div>';
    chat.appendChild(typing); chat.scrollTop = chat.scrollHeight;
    try {
      const r = await api('/api/assistant', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
      typing.remove();
      let extra = '';
      if (r.meeting_id) extra = `<div style="margin-top:4px"><button class="btn gold" data-confirm="${r.meeting_id}">اعتماد الموعد</button></div>`;
      add('her', r.text, extra);
      if (r.meeting_id) {
        chat.querySelector(`[data-confirm="${r.meeting_id}"]`)?.addEventListener('click', async (ev) => {
          ev.target.disabled = true;
          await api(`/api/meetings/${r.meeting_id}/confirm`, { method: 'POST' });
          ev.target.textContent = 'تم الاعتماد ✅';
          state.agenda = null;
        });
      }
    } catch (e) {
      typing.remove();
      add('her', 'حصل خطأ: ' + e.message);
    }
  };

  $('#chatSend').addEventListener('click', () => { const v = $('#chatText').value; $('#chatText').value = ''; send(v); });
  $('#chatText').addEventListener('keydown', (e) => { if (e.key === 'Enter') { const v = e.target.value; e.target.value = ''; send(v); } });
  body.querySelectorAll('[data-q]').forEach((b) => b.addEventListener('click', () => send(b.dataset.q)));
  $('#btnOfficials').addEventListener('click', renderOfficials);
  $('#btnInstitution').addEventListener('click', renderInstitution);
  $('#btnCall').addEventListener('click', () => openCall('out'));

  try {
    const tg = await api('/api/telegram/status');
    const box = $('#tgBox');
    box.innerHTML = tg.configured
      ? (tg.linked ? `✅ مريم مربوطة بتليجرام (${tg.linked.first_name || tg.linked.chat_id}) · في انتظار الإرسال: ${tg.pending_notifications}` : 'مريم جاهزة على تليجرام — اضغط «ربط تليجرام» وابعت الكود للبوت.')
      : 'بوت تليجرام محتاج إعداد على السيرفر.';
  } catch (e) { /* ignore */ }
  try {
    const vs = await api('/api/voice/status');
    const line = document.createElement('div');
    line.className = 'note';
    line.style.marginTop = '6px';
    line.textContent = (vs.engine === 'live' ? '🔊 مكالمات مريم: صوت Gemini Live مباشر. ' : '🔊 مكالمات مريم: صوت المتصفح. ') + vs.note_ar;
    $('#tgBox').insertAdjacentElement('afterend', line);
  } catch (e) { /* ignore */ }
  $('#btnLinkTg').addEventListener('click', async () => {
    try {
      const r = await api('/api/telegram/link-code', { method: 'POST' });
      $('#tgBox').innerHTML = `كود الربط: <b style="font-size:15px;letter-spacing:2px">${r.code}</b><br>${r.bot ? 'ابعت للبوت @' + r.bot + ':' : ''}<br><code>/start ${r.code}</code>`;
    } catch (e) { $('#tgBox').textContent = 'تعذر إنشاء الكود'; }
  });
}

async function renderInstitution() {
  const body = $('#sheetBody');
  body.innerHTML = '<div class="skel">جارٍ تحميل المؤسسة الرئاسية…</div>';
  let d;
  try { d = await api('/api/institution'); } catch (e) { body.innerHTML = '<div class="skel">تعذر التحميل.</div>'; return; }
  const row = (o) => `<div class="govrow" data-off="${o.id}">
      <div class="g"><span>${o.name}</span><small>${o.role_ar}${o.office_ar ? ' · ' + o.office_ar : ''}</small></div>
      <div class="s">${o.memories ? o.memories + ' ذكرى' : ''}</div>
    </div>`;
  const pend = d.initiatives.filter((i) => i.status === 'pending');
  body.innerHTML = `
    <div class="h">المؤسسة الرئاسية <small>${(d.advisers.length + d.secretariat.length + (d.chief_of_staff ? 1 : 0))} شخص</small></div>
    ${d.chief_of_staff ? `<div class="note" style="margin:6px 0">رئيس المكتب</div>${row(d.chief_of_staff)}` : ''}
    <div class="note" style="margin:10px 0 6px">المستشارون</div>
    ${d.advisers.map(row).join('')}
    <div class="note" style="margin:10px 0 6px">السكرتارية</div>
    ${d.secretariat.map(row).join('')}
    <div class="h" style="margin-top:14px">مبادرات مريم <small>${pend.length} تنتظر قرارك</small></div>
    ${pend.length ? pend.map((i) => `
      <div class="card" style="margin:8px 0;padding:10px;border:1px solid var(--line);border-radius:12px;background:#0b1524">
        <div style="font-weight:700;font-size:12.5px">${i.title_ar}${i.source === 'governor' ? ' <small style="color:var(--gold-soft)">· من المحافظ</small>' : ''}</div>
        <div style="font-size:11.5px;color:var(--muted);line-height:1.7;margin:4px 0 8px">${i.body_ar || ''}</div>
        <div style="display:flex;gap:6px">
          <button class="btn gold" data-init="${i.id}" data-act="accept">اعتمد</button>
          <button class="btn" data-init="${i.id}" data-act="dismiss">تجاهل</button>
        </div>
      </div>`).join('') : '<div class="note">مفيش مبادرات معلقة دلوقتي — مريم بتراجع الموقف كل ٥ دقايق.</div>'}
    <div class="h" style="margin-top:14px">الإعلام والشكاوى <small id="mediaCount"></small></div>
    <div id="mediaBox" class="note">…</div>
    <div class="h" style="margin-top:14px">القرارات <small>${(d.decisions || []).length}</small></div>
    ${(d.decisions || []).length ? d.decisions.slice(0, 8).map((c) => `
      <div class="govrow" data-dec="${c.id}">
        <div class="g"><span>${c.title_ar}</span><small>${c.status === 'done' ? 'منفّذ ✅' : c.status === 'executing' ? 'قيد التنفيذ' : 'مسودة'}${c.effects && c.effects.text ? ' · ' + c.effects.text : ''}</small></div>
        <div class="s">${c.status === 'done' ? '' : '<button class="btn gold" data-exec="' + c.id + '">نفّذ</button>'}</div>
      </div>`).join('') : '<div class="note">مفيش قرارات لسه.</div>'}
    <div class="h" style="margin-top:14px">الملفات <small>${d.documents.length}</small></div>
    ${d.documents.length ? d.documents.map((f) => `<div class="govrow" data-doc="${f.id}">
        <div class="g"><span>${f.title_ar}</span><small>${f.kind}${f.signed_at ? ' · موقّع ✅' : ''}</small></div>
        <div class="s">${f.signed_at ? '' : '<button class="btn" data-sign="' + f.id + '">توقيع</button>'}</div>
      </div>`).join('') : '<div class="note">لسه مفيش ملفات.</div>'}`;
  body.querySelectorAll('[data-off]').forEach((el) => el.addEventListener('click', () => openOfficial(el.dataset.off)));
  loadMedia();
  body.querySelectorAll('[data-exec]').forEach((el) => el.addEventListener('click', async (ev) => {
    ev.stopPropagation();
    el.disabled = true;
    try {
      await api(`/api/decisions/${el.dataset.exec}/execute`, { method: 'POST' });
      renderInstitution();
    } catch (e) { el.disabled = false; }
  }));
  body.querySelectorAll('[data-sign]').forEach((el) => el.addEventListener('click', async (ev) => {
    ev.stopPropagation();
    el.disabled = true;
    try {
      await api(`/api/documents/${el.dataset.sign}/sign`, { method: 'POST' });
      renderInstitution();
    } catch (e) { el.disabled = false; }
  }));
  body.querySelectorAll('[data-init]').forEach((el) => el.addEventListener('click', async () => {
    el.disabled = true;
    try {
      await api(`/api/initiatives/${el.dataset.init}/act`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: el.dataset.act }) });
      renderInstitution();
    } catch (e) { el.disabled = false; }
  }));
}

async function loadMedia() {
  const box = document.getElementById('mediaBox');
  if (!box) return;
  try {
    const m = await api('/api/media');
    const open = m.complaints.filter((c) => c.status === 'open');
    document.getElementById('mediaCount').textContent = `${m.posts.length} خبر · ${open.length} شكوى مفتوحة`;
    box.innerHTML = `
      <div style="font-size:11.5px;color:var(--muted);margin-bottom:6px">رضا الشارع ${num(m.satisfaction, 0)}% · الاستقرار ${num(m.stability, 0)}%</div>
      ${m.posts.slice(0, 4).map((p) => `<div class="govrow"><div class="g"><span>${p.headline_ar}</span><small>${p.outlet}</small></div><div class="s">${p.tone === 'hostile' ? '⚔️' : p.tone === 'critical' ? '⚠️' : p.tone === 'positive' ? '✅' : '•'}</div></div>`).join('')}
      ${open.slice(0, 4).map((c) => `<div class="govrow"><div class="g"><span>${c.text_ar.slice(0, 90)}</span><small>${c.governorate || ''}</small></div><div class="s"><button class="btn" data-compl="${c.id}">حل</button></div></div>`).join('')}`;
    box.querySelectorAll('[data-compl]').forEach((el) => el.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      el.disabled = true;
      try { await api(`/api/complaints/${el.dataset.compl}/resolve`, { method: 'POST' }); loadMedia(); } catch (e) { el.disabled = false; }
    }));
  } catch (e) { box.textContent = 'تعذر تحميل الإعلام.'; }
}

async function renderOfficials() {
  const body = $('#sheetBody');
  body.innerHTML = '<div class="skel">جارٍ تحميل الشخصيات…</div>';
  const { officials } = await api('/api/officials');
  body.innerHTML = `
    <div class="h">الشخصيات <small>${officials.length}</small></div>
    ${officials.map((o) => `
      <div class="govrow" data-off="${o.id}">
        <div class="g"><span>${o.name}</span><small>${o.role_ar}${o.office_ar ? ' · ' + o.office_ar : ''}</small></div>
        <div class="s">${o.memories ? o.memories + ' ذكرى' : ''}</div>
      </div>`).join('')}`;
  body.querySelectorAll('[data-off]').forEach((el) => el.addEventListener('click', () => openOfficial(el.dataset.off)));
}

async function openOfficial(id) {
  const body = $('#sheetBody');
  body.innerHTML = '<div class="skel">…</div>';
  const d = await api('/api/officials/' + id);
  const o = d.official;
  body.innerHTML = `
    <div class="h">${o.name} <small>${o.role_ar}${o.office_ar ? ' · ' + o.office_ar : ''}</small></div>
    <div class="muted">شخصية افتراضية داخل المحاكاة، ولها ذاكرة بما دار بينكما.</div>
    <div id="chat" class="chat" style="margin-top:8px">
      ${d.conversation.length ? d.conversation.map((m) => `<div class="msg ${m.role === 'user' ? 'me' : 'her'}"><div class="bubble">${m.text_ar.replace(/\n/g, '<br>')}</div></div>`).join('') : '<div class="msg her"><div class="bubble">تحت أمر سيادة الرئيس، أنا في الخدمة.</div></div>'}
    </div>
    <div class="chat-input">
      <input id="offText" placeholder="اكتب ما تريد أن تقوله له…" />
      <button class="btn gold" id="offSend">إرسال</button>
    </div>
    ${d.memory.length ? `<div class="h" style="margin-top:12px">الذاكرة <small>${d.memory.length}</small></div>` + d.memory.slice(0, 6).map((m) => `<div class="prow"><div class="pn">${m.text_ar.slice(0, 120)}</div></div>`).join('') : ''}`;
  const chat = $('#chat');
  const add = (role, text) => {
    const div = document.createElement('div');
    div.className = 'msg ' + role;
    div.innerHTML = `<div class="bubble">${text.replace(/\n/g, '<br>')}</div>`;
    chat.appendChild(div); chat.scrollTop = chat.scrollHeight;
  };
  const send = async (text) => {
    if (!text.trim()) return;
    add('me', text);
    try {
      const r = await api(`/api/officials/${id}/talk`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
      add('her', r.reply);
    } catch (e) { add('her', 'تعذر الرد: ' + e.message); }
  };
  $('#offSend').addEventListener('click', () => { const v = $('#offText').value; $('#offText').value = ''; send(v); });
  $('#offText').addEventListener('keydown', (e) => { if (e.key === 'Enter') { const v = e.target.value; e.target.value = ''; send(v); } });
}

const sevLabel = (s) => ({ critical: 'عاجل جدًا', high: 'عاجل', medium: 'مهم', low: 'عادي' }[s] || s);
const fmtTime = (iso) => new Date(iso).toLocaleString('ar-EG', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function showAbsence(a) {
  const label = { emergency: 'طوارئ', social: 'اجتماعي', economic: 'اقتصادي', political: 'سياسي', positive: 'إيجابي', international: 'دولي' };
  const stats = Object.entries(a.by_category || {}).map(([k, v]) => `<span>${label[k] || k}: ${v}</span>`).join('');
  $('#absenceBody').innerHTML = `
    <div>عدت بعد ${a.hours_away} ساعة. العالم لم يتوقف: <b>${a.total}</b> حدثًا جديدًا أثناء غيابك.</div>
    <div class="stat">${stats}</div>
    ${(a.events || []).slice(0, 6).map((e) => `<div class="ev"><div class="t">${e.title_ar}</div><div class="m"><span>${fmtTime(e.occurred_at)}</span><span>${label[e.category] || ''}</span></div></div>`).join('')}`;
  $('#absenceModal').hidden = false;
}

/* ---------- wiring ---------- */
document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
$('#btnEgypt').addEventListener('click', focusEgypt);
$('#btnWorld').addEventListener('click', focusWorld);
$('#btnGov').addEventListener('click', () => { showGovernorates(!state.gouvVisible); if (!state.gouvVisible) focusWorld(); else focusEgypt(); });
$('#absenceClose').addEventListener('click', () => { $('#absenceModal').hidden = true; });
$('#sheetHandle').addEventListener('click', () => $('#sheet').classList.toggle('expanded'));

(async function boot() {
  // One-time unlock link: /?k=… sets the access cookie, then the URL is cleaned.
  const token = new URLSearchParams(location.search).get('k');
  if (token) {
    try {
      const r = await fetch('/api/gate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: token }) });
      if (r.ok) history.replaceState(null, '', location.pathname);
    } catch (_) { /* offline */ }
  }
  tickClock();
  try {
    await initMap();
    await loadAll();
    setInterval(async () => {
      try { await api('/api/advance', { method: 'POST' }); } catch (e) { /* offline: keep the clock running */ }
    }, 60000);
  } catch (e) {
    console.error(e);
    $('#sheetBody').innerHTML = `<div class="skel">تعذر تحميل البيانات: ${e.message}</div>`;
  }
})();

/* ══════════════════════════════════════════════════════════════════
   مريم بالصوت — مكالمات حقيقية جوه اللعبة (Web Speech أساسي)
   ══════════════════════════════════════════════════════════════════ */
const voice = {
  open: false, dir: 'out', engine: 'web', callId: null, turns: 0,
  startedAt: 0, timer: null, rec: null, listening: false, speaking: false,
  muted: false, speaker: true, ringing: null, status: null, busy: false,
};

function voiceEl() {
  let el = document.getElementById('callOverlay');
  if (el) return el;
  el = document.createElement('div');
  el.id = 'callOverlay';
  el.className = 'call hidden';
  el.innerHTML = `
    <div class="call-card">
      <div class="call-glow"></div>
      <img class="call-photo" src="/mariam.jpg" alt="مريم" />
      <div class="call-name">مريم</div>
      <div class="call-role">السكرتيرة الرئاسية</div>
      <div class="call-status" id="callStatus">…</div>
      <div class="call-timer" id="callTimer">00:00</div>
      <div class="call-live" id="callLive"></div>
      <div class="call-typed" id="callTyped">
        <input id="callInput" placeholder="اكتب لو الميكروفون مش شغال…" />
        <button class="btn" id="callSend">إرسال</button>
      </div>
      <div class="call-actions" id="callActions"></div>
      <div class="call-note" id="callNote"></div>
    </div>`;
  document.body.appendChild(el);
  return el;
}

function voiceSupported() {
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

function pickArabicVoice() {
  const vs = window.speechSynthesis ? speechSynthesis.getVoices() : [];
  return vs.find((v) => /ar[-_]EG/i.test(v.lang)) || vs.find((v) => /^ar/i.test(v.lang)) || null;
}

function speakMary(text, onDone) {
  if (!window.speechSynthesis || !voice.speaker) { onDone && onDone(); return; }
  try { speechSynthesis.cancel(); } catch (_) {}
  const u = new SpeechSynthesisUtterance(text);
  const v = pickArabicVoice();
  if (v) u.voice = v;
  u.lang = 'ar-EG';
  u.rate = 1.02;
  u.pitch = 1.05;
  let started = false, finished = false;
  const live = document.getElementById('callLive');
  if (live) live.textContent = 'مريم: ' + text;
  const finish = () => { if (finished) return; finished = true; voice.speaking = false; onDone && onDone(); };
  u.onstart = () => { started = true; voice.speaking = true; setCallStatus('مريم بتتكلم…', 'speaking'); };
  u.onend = finish;
  u.onerror = finish;
  speechSynthesis.speak(u);
  // أمان: بعض الأجهزة مالهاش صوت عربي مركّب، فالصوت ممكن ما يبدأش خالص.
  setTimeout(() => { if (!started) finish(); }, 1200);
  setTimeout(finish, Math.max(4000, text.length * 90));
}

function setCallStatus(txt, kind) {
  const el = document.getElementById('callStatus');
  if (!el) return;
  el.textContent = txt;
  el.className = 'call-status' + (kind ? ' ' + kind : '');
}

function callTimerStart() {
  voice.startedAt = Date.now();
  clearInterval(voice.timer);
  voice.timer = setInterval(() => {
    const s = Math.floor((Date.now() - voice.startedAt) / 1000);
    const el = document.getElementById('callTimer');
    if (el) el.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }, 1000);
}

function renderCallActions() {
  const box = document.getElementById('callActions');
  if (!box) return;
  if (voice.ringing) {
    box.innerHTML = `
      <button class="callbtn decline" id="cbDecline" aria-label="رفض"><span>رفض</span></button>
      <button class="callbtn answer" id="cbAnswer" aria-label="رد"><span>رد</span></button>`;
    document.getElementById('cbAnswer').onclick = () => answerCall();
    document.getElementById('cbDecline').onclick = () => endCall(true);
    return;
  }
  box.innerHTML = `
    <button class="callbtn end" id="cbEnd" aria-label="إنهاء"><span>إنهاء</span></button>
    <button class="callbtn ${voice.muted ? 'on' : ''}" id="cbMute" aria-label="كتم"><span>${voice.muted ? 'إلغاء الكتم' : 'كتم'}</span></button>
    <button class="callbtn ${voice.speaker ? 'on' : ''}" id="cbSpk" aria-label="الصوت"><span>الصوت</span></button>`;
  document.getElementById('cbEnd').onclick = () => endCall();
  document.getElementById('cbMute').onclick = () => { voice.muted = !voice.muted; if (voice.muted) stopListening(); else if (!voice.speaking) startListening(); renderCallActions(); };
  document.getElementById('cbSpk').onclick = () => { voice.speaker = !voice.speaker; if (!voice.speaker) { try { speechSynthesis.cancel(); } catch (_) {} } renderCallActions(); };
}

function ringStart() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const beep = (t, f) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = f; o.type = 'sine';
      o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + t + 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.45);
      o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.5);
    };
    const loop = () => { beep(0, 620); beep(0.5, 780); };
    loop();
    voice.ringingCtx = ctx;
    voice.ringing = setInterval(loop, 2200);
  } catch (_) {}
}

function ringStop() {
  clearInterval(voice.ringing);
  voice.ringing = null;
  try { voice.ringingCtx && voice.ringingCtx.close(); } catch (_) {}
}

async function incomingCallCheck() {
  if (voice.open) return;
  try {
    const r = await api('/api/voice/incoming');
    if (r && r.call) openCall('in', r);
  } catch (_) {}
}

async function openCall(dir, meta = {}) {
  const el = voiceEl();
  el.classList.remove('hidden');
  voice.open = true; voice.dir = dir; voice.turns = 0; voice.muted = false; voice.speaker = true;
  document.getElementById('callTimer').textContent = '00:00';
  document.getElementById('callLive').textContent = '';
  document.getElementById('callTyped').style.display = 'flex';
  try { voice.status = await api('/api/voice/status'); voice.engine = voice.status.engine || 'web'; } catch (_) { voice.engine = 'web'; }
  const note = document.getElementById('callNote');
  if (note) note.textContent = (voice.status && voice.status.note_ar) || '';
  if (dir === 'in') {
    setCallStatus(meta.reason ? `بتتصل بخصوص: ${meta.reason}` : 'مكالمة واردة من مريم', 'incoming');
    renderCallActions();
    ringStart();
  } else {
    setCallStatus('جارٍ الاتصال بمريم…', 'calling');
    renderCallActions();
    setTimeout(() => answerCall('out'), 1400);
  }
}

async function answerCall(dir) {
  ringStop();
  voice.ringing = null;
  renderCallActions();
  callTimerStart();
  try {
    const r = await api('/api/voice/call', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'start', engine: voice.engine, direction: voice.dir }) });
    voice.callId = r.call_id;
  } catch (_) {}
  if (voice.engine === 'live') {
    setCallStatus('بفتح خط مباشر مع مريم…', 'calling');
    try {
      await liveStart();
      return;
    } catch (e) {
      console.warn('live start failed', e);
      voice.engine = 'web';
      setCallStatus('الخط المباشر مش متاح — صوت المتصفح', 'warn');
    }
  }
  const hello = voice.dir === 'out'
    ? 'أيوه يا سيادة الرئيس، مريم معاك. تحت أمرك.'
    : 'مساء الخير يا سيادة الرئيس، مريم. فيه حاجة محتاجة قرارك بسرعة، تحب أقولها دلوقتي؟';
  setCallStatus('مريم بتتكلم…', 'speaking');
  speakMary(hello, () => { if (!voice.muted) startListening(); });
}

function stopListening() {
  voice.listening = false;
  try { voice.rec && voice.rec.stop(); } catch (_) {}
  voice.rec = null;
}

function startListening() {
  if (!voice.open || voice.muted || voice.busy) return;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { setCallStatus('الميكروفون مش متاح — اكتب طلبك تحت', 'warn'); return; }
  stopListening();
  const rec = new SR();
  rec.lang = 'ar-EG';
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  let finalText = '';
  rec.onstart = () => { voice.listening = true; setCallStatus('مريم بتسمعك…', 'listening'); };
  rec.onresult = (ev) => {
    // مقاطعة: لو الرئيس بدأ يتكلم ومريم بتتكلم، نوقف صوتها فورًا.
    if (voice.speaking) { try { speechSynthesis.cancel(); } catch (_) {} voice.speaking = false; }
    let interim = '';
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const t = ev.results[i][0].transcript;
      if (ev.results[i].isFinal) finalText += t; else interim += t;
    }
    const live = document.getElementById('callLive');
    if (live) live.textContent = (finalText + interim).trim();
    if (finalText.trim().length > 1 && (ev.results[ev.results.length - 1].isFinal)) {
      const said = finalText.trim(); finalText = '';
      stopListening();
      handleVoiceTurn(said);
    }
  };
  rec.onerror = (e) => {
    voice.listening = false;
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') setCallStatus('محتاج إذن الميكروفون — من إعدادات المتصفح', 'warn');
    else if (e.error === 'no-speech') setTimeout(() => { if (voice.open && !voice.speaking) startListening(); }, 400);
  };
  rec.onend = () => {
    voice.listening = false;
    // لو المكالمة لسه شغالة ومريم مش بتتكلم، نرجع نسمع تاني
    if (voice.open && !voice.speaking && !voice.busy && !voice.muted) setTimeout(() => { if (voice.open && !voice.listening && !voice.speaking) startListening(); }, 500);
  };
  try { rec.start(); } catch (_) {}
  voice.rec = rec;
}

async function handleVoiceTurn(text) {
  if (!text || voice.busy) return;
  voice.busy = true;
  voice.turns += 1;
  setCallStatus('لحظة…', 'thinking');
  const live = document.getElementById('callLive');
  if (live) live.textContent = 'أنت: ' + text;
  try {
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 15000);
    const r = await api('/api/voice/turn', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }), signal: ctrl.signal });
    clearTimeout(to);
    voice.busy = false;
    speakMary(r.text, () => { if (voice.open && !voice.muted) startListening(); });
  } catch (e) {
    voice.busy = false;
    speakMary('معلش يا سيادة الرئيس، حصلت مشكلة في الاتصال. ممكن تجرب تاني؟', () => { if (voice.open && !voice.muted) startListening(); });
  }
}

async function endCall(declined) {
  ringStop();
  clearInterval(voice.timer);
  try { speechSynthesis.cancel(); } catch (_) {}
  stopListening();
  try { liveTeardown(); } catch (_) {}
  const el = document.getElementById('callOverlay');
  if (el) el.classList.add('hidden');
  voice.open = false;
  if (voice.callId) {
    try { await api('/api/voice/call', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'end', call_id: voice.callId, turns: voice.turns }) }); } catch (_) {}
  }
  voice.callId = null;
}

// إرسال مكتوب من داخل المكالمة (بديل الميكروفون)
document.addEventListener('click', (ev) => {
  if (ev.target && ev.target.id === 'callSend') {
    const inp = document.getElementById('callInput');
    const t = (inp.value || '').trim();
    if (!t) return;
    inp.value = '';
    stopListening();
    handleVoiceTurn(t);
  }
});

setTimeout(() => { try { pickArabicVoice(); } catch (_) {} incomingCallCheck(); }, 2500);
setInterval(() => { incomingCallCheck(); }, 90000);

/* ═══ محرك Gemini Live (الصوت الأساسي) — Web Speech بديل تلقائي ═══ */
const live = { session: null, inCtx: null, outCtx: null, stream: null, proc: null, nextT: 0, sources: [] };

function livePlayPcm(b64, rate = 24000) {
  if (!live.outCtx) return;
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const i16 = new Int16Array(bytes.buffer);
    const f32 = new Float32Array(i16.length);
    for (let i = 0; i < i16.length; i++) f32[i] = i16[i] / 32768;
    const buf = live.outCtx.createBuffer(1, f32.length, rate);
    buf.copyToChannel(f32, 0);
    const src = live.outCtx.createBufferSource();
    src.buffer = buf;
    src.connect(live.outCtx.destination);
    const t = Math.max(live.outCtx.currentTime + 0.06, live.nextT || 0);
    src.start(t);
    live.nextT = t + buf.duration;
    voice.speaking = true;
    live.sources.push(src);
    src.onended = () => { live.sources = live.sources.filter((s) => s !== src); if (!live.sources.length) voice.speaking = false; };
  } catch (_) {}
}

function liveStopAudio() {
  for (const s of live.sources) { try { s.stop(); } catch (_) {} }
  live.sources = [];
  live.nextT = 0;
  voice.speaking = false;
}

function liveOnMessage(m) {
  const sc = m && m.serverContent;
  if (!sc) return;
  if (sc.interrupted) liveStopAudio();
  const liveBox = document.getElementById('callLive');
  if (sc.inputTranscription && sc.inputTranscription.text) {
    setCallStatus('مريم بتسمعك…', 'listening');
    if (liveBox) liveBox.textContent = 'أنت: ' + sc.inputTranscription.text;
  }
  if (sc.outputTranscription && sc.outputTranscription.text) {
    setCallStatus('مريم بتتكلم…', 'speaking');
    if (liveBox) liveBox.textContent = 'مريم: ' + sc.outputTranscription.text;
  }
  const parts = sc.modelTurn && sc.modelTurn.parts;
  if (parts) for (const p of parts) if (p.inlineData && p.inlineData.data) livePlayPcm(p.inlineData.data);
  if (sc.turnComplete) setCallStatus('مريم بتسمعك…', 'listening');
}

async function liveStart() {
  const cfg = await api('/api/voice/token', { method: 'POST' });
  const mod = await import('https://esm.sh/@google/genai');
  const { GoogleGenAI, Modality } = mod;
  const ai = new GoogleGenAI({ apiVersion: 'v1beta', apiKey: cfg.token });
  const Ctx = window.AudioContext || window.webkitAudioContext;
  live.outCtx = new Ctx({ sampleRate: 24000 });
  live.session = await ai.live.connect({
    model: cfg.model,
    config: {
      responseModalities: [Modality.AUDIO],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: cfg.voice } } },
      systemInstruction: { parts: [{ text: cfg.instruction }] },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
    },
    callbacks: {
      onopen: () => setCallStatus('متصلة بمريم…', 'listening'),
      onmessage: liveOnMessage,
      onerror: (e) => console.warn('live error', e),
      onclose: () => {
        if (voice.open && voice.engine === 'live') {
          setCallStatus('الصوت المباشر قفل — بتحول لصوت المتصفح', 'warn');
          liveTeardown();
          voice.engine = 'web';
          speakMary('معلش يا سيادة الرئيس، الخط قفل لحظة. كمّل معايا من المتصفح.', () => { if (voice.open && !voice.muted) startListening(); });
        }
      },
    },
  });
  await liveMicStart();
  try {
    live.session.sendClientContent({ turns: [{ role: 'user', parts: [{ text: 'ابدئي المكالمة بتحية قصيرة للرئيس.' }] }], turnComplete: true });
  } catch (_) {}
}

async function liveMicStart() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  live.stream = stream;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  live.inCtx = new Ctx({ sampleRate: 16000 });
  const src = live.inCtx.createMediaStreamSource(stream);
  const proc = live.inCtx.createScriptProcessor(4096, 1, 1);
  const silent = live.inCtx.createGain();
  silent.gain.value = 0;
  src.connect(proc);
  proc.connect(silent);
  silent.connect(live.inCtx.destination);
  proc.onaudioprocess = (e) => {
    if (voice.muted || !live.session) return;
    const f = e.inputBuffer.getChannelData(0);
    const i16 = new Int16Array(f.length);
    for (let i = 0; i < f.length; i++) { const s = Math.max(-1, Math.min(1, f[i])); i16[i] = s < 0 ? s * 0x8000 : s * 0x7fff; }
    const bytes = new Uint8Array(i16.buffer);
    let bin = '';
    const CH = 0x8000;
    for (let i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    try { live.session.sendRealtimeInput({ audio: { data: btoa(bin), mimeType: 'audio/pcm;rate=16000' } }); } catch (_) {}
  };
  live.proc = proc;
}

function liveTeardown() {
  try { live.proc && live.proc.disconnect(); } catch (_) {}
  try { live.stream && live.stream.getTracks().forEach((t) => t.stop()); } catch (_) {}
  try { live.session && live.session.close(); } catch (_) {}
  try { live.inCtx && live.inCtx.close(); } catch (_) {}
  try { live.outCtx && live.outCtx.close(); } catch (_) {}
  live.session = null; live.proc = null; live.stream = null; live.inCtx = null; live.outCtx = null;
  liveStopAudio();
}
