/* PRESIDENT — client. Vanilla JS + MapLibre, no build step, mobile first. */
const $ = (s) => document.querySelector(s);
const api = async (p, opts) => {
  const r = await fetch(p, opts);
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
    <div class="h" style="margin-top:12px">آخر التطورات</div>
    ${top.length ? top.map((x) => `<div class="ev" data-open="${x.id}"><div class="t">${x.title_ar}</div><div class="m"><span class="badge ${x.severity}">${sevLabel(x.severity)}</span><span>${fmtTime(x.occurred_at)}</span></div></div>`).join('') : '<div class="skel">لا أحداث بعد.</div>'}`;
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
    <div style="display:flex;gap:6px;margin-top:10px">
      <button class="btn" id="btnEventsCountry">أحداث هذه الدولة</button>
      ${c.is_egypt ? '<button class="btn gold" id="btnGoEgypt">إدارة مصر</button>' : ''}
    </div>`;
  $('#btnEventsCountry')?.addEventListener('click', () => setTab('events'));
  $('#btnGoEgypt')?.addEventListener('click', () => setTab('egypt'));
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
    <div class="h">مصر · لوحة القيادة <small>محافظات: ${state.governorates.length}</small></div>
    <div class="kv">${rows.map(([k, v]) => `<div class="k">${k}</div><div class="v ar">${v}</div>`).join('')}</div>
    <div class="h" style="margin-top:14px">المحافظات</div>
    <div>${state.governorates.map((g) => `
      <div class="govrow" data-gov="${g.id}">
        <div class="g"><span>${g.name_ar}</span><small>${g.governor_name || '—'} · ${num(g.population)} نسمة</small></div>
        <div class="s">${num(g.satisfaction, 0)}%</div>
      </div>`).join('')}</div>
    <div class="note">سكان المحافظات: تقديرات CAPMAS (نوفمبر 2023). المحافظون أسماء افتراضية داخل المحاكاة.</div>`;
  $('#sheetBody').querySelectorAll('[data-gov]').forEach((el) => el.addEventListener('click', () => showGovernorate(el.dataset.gov)));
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
    </div>`);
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
    </div>`);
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
    <div class="h">مريم — السكرتيرة الرئاسية <small>تليجرام</small></div>
    <div class="muted">مريم تبعتلك الأحداث العاجلة والمهمة على تليجرام، والتقرير الصباحي كل يوم ٨ الصبح، وتقدر تكلّمها بالعربي.</div>
    <div id="tgBox" class="note">جارٍ التحقق من الربط…</div>
    <button class="btn gold" id="btnLinkTg" style="margin-top:10px;width:100%">ربط تليجرام</button>`;
  try {
    const st = await api('/api/telegram/status');
    const box = $('#tgBox');
    if (!st.configured) {
      box.innerHTML = 'البوت جاهز في اللعبة بس محتاج توكن البوت على السيرفر (إعداد لمرة واحدة).';
    } else if (st.linked) {
      box.innerHTML = `✅ مربوط بحساب ${st.linked.first_name || st.linked.username || st.linked.chat_id}<br>رسائل في الانتظار: ${st.pending_notifications}`;
    } else {
      box.innerHTML = 'مش مربوط بعد — اضغط «ربط تليجرام» وابعت الكود للبوت.';
    }
  } catch (e) {
    $('#tgBox').textContent = 'تعذر قراءة حالة الربط: ' + e.message;
  }
  $('#btnLinkTg').addEventListener('click', async () => {
    try {
      const r = await api('/api/telegram/link-code', { method: 'POST' });
      $('#tgBox').innerHTML = `كود الربط: <b style="font-size:16px;letter-spacing:2px">${r.code}</b><br>${r.bot ? 'ابعت للبوت @' + r.bot + ':' : 'ابعت للبوت:'}<br><code>/start ${r.code}</code><br><small>الكود صالح ساعة واحدة.</small>`;
    } catch (e) { $('#tgBox').textContent = 'تعذر إنشاء الكود: ' + e.message; }
  });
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
