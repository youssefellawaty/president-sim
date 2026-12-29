/* GOVERNOR — واجهة محافظ كفر الشيخ. كل رقم من /api/gov/* */
const $ = (s) => document.querySelector(s);
const api = async (p, o) => {
  const r = await fetch(p, o);
  if (r.status === 401) { location.replace('/gate.html'); throw new Error('locked'); }
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || ('http ' + r.status)); }
  return r.json();
};
const nf = (v, d = 0) => (v == null || v === '' || Number.isNaN(Number(v)) ? '—' : new Intl.NumberFormat('en-US', { maximumFractionDigits: d }).format(Number(v)));
const egp = (v) => (v == null ? '—' : (Number(v) / 1e6 >= 1000 ? nf(Number(v) / 1e9, 2) + ' مليار' : nf(Number(v) / 1e6, 0) + ' مليون'));
const STAGES = { site_prep: 'تجهيز الموقع', construction: 'أعمال الإنشاء', finishing: 'التشطيبات', ready: 'جاهز للافتتاح', done: 'تم الافتتاح', planned: 'لم يبدأ' };
const SECTORS = { health: 'صحة', education: 'تعليم', roads: 'طرق', industry: 'صناعة', agriculture: 'زراعة', housing: 'إسكان', services: 'خدمات', coast: 'ساحل وبيئة' };

const S = { home: null, tab: 'home', map: null, markers: [] };

function setTab(t) {
  S.tab = t;
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
  render();
}

async function loadHome() {
  S.home = await api('/api/gov/home');
  $('#dayLabel').textContent = 'اليوم ' + nf(S.home.state.day);
  $('#budgetLabel').textContent = 'متاح ' + egp(S.home.state.budget_total - S.home.state.budget_spent);
}

function kpi(label, v) {
  return `<div class="kpi"><div class="v">${nf(v, 0)}%</div><div class="k">${label}</div></div>`;
}

function renderHome() {
  const h = S.home;
  const st = h.state;
  const issues = h.issues.slice(0, 3);
  const projects = h.projects.slice(0, 4);
  $('#screen').innerHTML = `
    <div class="welcome">
      <h1>أهلاً يا سيادة المحافظ</h1>
      <p>محافظة كفر الشيخ — ${nf(h.totals.centers)} مراكز · ${nf(h.totals.villages)} قرية · ${nf(h.totals.population)} نسمة (تقديري)</p>
    </div>
    <div class="budgetbar">
      <div><span class="k">ميزانية</span><span class="v">${egp(st.budget_total)}</span></div>
      <div><span class="k">مصروف</span><span class="v">${egp(st.budget_spent)}</span></div>
      <div><span class="k">متاح</span><span class="v">${egp(st.budget_total - st.budget_spent)}</span></div>
    </div>
    <div class="h">وقت اللعبة <small>اليوم ${nf(st.day)} · سرعة ${st.speed === 0 ? 'موقوف' : st.speed + '×'}</small></div>
    <div class="card" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
      <button class="btn ${st.speed === 0 ? 'gold' : ''}" data-speed="0">⏸ إيقاف</button>
      <button class="btn ${st.speed === 1 ? 'gold' : ''}" data-speed="1">١×</button>
      <button class="btn ${st.speed === 4 ? 'gold' : ''}" data-speed="4">٤×</button>
      <button class="btn ${st.speed === 24 ? 'gold' : ''}" data-speed="24">٢٤×</button>
      <span class="muted" style="font-size:10px">كل دقيقة حقيقية = يوم في اللعبة عند ١× — المشروعات بتتقدم لوحدها</span>
    </div>
    <div class="h">مؤشرات المحافظة <small>تتحرك مع قراراتك</small></div>
    <div class="kpis">
      ${kpi('الخدمات', st.services)}${kpi('الطرق', st.roads)}${kpi('التعليم', st.education)}
      ${kpi('الصحة', st.health)}${kpi('فرص العمل', st.jobs)}${kpi('رضا المواطنين', st.satisfaction)}
    </div>
    <div class="h">مشكلات عاجلة <small>${h.issues.length} مفتوحة</small></div>
    <div class="card">
      ${issues.length ? issues.map((i) => `
        <div class="row" data-issue="${i.id}">
          <div class="g"><b>${i.text_ar}</b><small>${i.center}${i.village ? ' · ' + i.village : ''} · ${nf(i.beneficiaries)} مستفيد</small></div>
          <div class="s"><span class="chip p${i.priority}">${i.priority === 1 ? 'عاجل' : i.priority === 2 ? 'مهم' : 'عادي'}</span></div>
        </div>`).join('') : '<div class="muted">مفيش مشكلات مفتوحة دلوقتي.</div>'}
    </div>
    <div class="h">مشروعات جارية <small>${h.totals.running}</small></div>
    <div class="card">
      ${projects.length ? projects.map((p) => `
        <div class="row">
          <div class="g"><b>${p.name_ar}</b><small>${p.center} · ${egp(p.allocated)} · ${STAGES[p.stage] || p.stage}</small>
            <div class="bar"><i style="width:${Math.max(2, Number(p.progress))}%"></i></div></div>
          <div class="s">${nf(p.progress, 0)}%</div>
        </div>`).join('') : '<div class="muted">لسه مفيش مشروعات — ابدأ من «المشروعات».</div>'}
    </div>
    <button class="btn gold" style="width:100%;margin-top:6px" id="goProjects">مركز التحكم · ابدأ مشروع</button>
    <div class="note">الخريطة والحدود الإدارية مبنية على بيانات مفتوحة (geoBoundaries/CAPMAS 2020 وOpenStreetMap) — مش خريطة مساحية رسمية. الأعداد السكانية تقديرية للعب.</div>`;
  $('#goProjects').addEventListener('click', () => setTab('projects'));
  document.querySelectorAll('[data-speed]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    await api('/api/gov/speed', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ speed: Number(b.dataset.speed) }) });
    await loadHome(); render();
  }));
  document.querySelectorAll('[data-issue]').forEach((el) => el.addEventListener('click', () => openIssue(el.dataset.issue)));
}

function renderMapTab() {
  $('#screen').innerHTML = `
    <div class="h">خريطة المحافظة <small>اضغط على أي مركز</small></div>
    <div id="mapWrap"><div id="map"></div>
      <div class="maplegend">اللون = مستوى الخدمات · النقاط = القرى · 📍 = مشروع</div>
    </div>
    <div class="note">حدود المراكز: geoBoundaries (OCHA/CAPMAS 2020) · القرى: OpenStreetMap.</div>`;
  setTimeout(drawMap, 30);
}

async function drawMap() {
  if (S.map) { S.map.remove(); S.map = null; }
  const map = new maplibregl.Map({
    container: 'map',
    style: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#070b14' } }] },
    center: [30.93, 31.3], zoom: 8.6, attributionControl: false,
  });
  S.map = map;
  map.on('load', async () => {
    const geo = await (await fetch('/data/kfs-markaz.geojson')).json();
    const villages = await (await fetch('/data/kfs-villages.json')).json();
    const byId = new Map(S.home.centers.map((c) => [c.id, c]));
    geo.features.forEach((f) => { f.properties.services = Number(byId.get(f.properties.id)?.services || 50); });
    map.addSource('markaz', { type: 'geojson', data: geo });
    map.addLayer({ id: 'markaz-fill', type: 'fill', source: 'markaz', paint: {
      'fill-color': ['interpolate', ['linear'], ['get', 'services'], 40, '#7a3b32', 55, '#8a6b2a', 70, '#2f6b4a'],
      'fill-opacity': 0.72 } });
    map.addLayer({ id: 'markaz-line', type: 'line', source: 'markaz', paint: { 'line-color': '#e6cf8b', 'line-width': 1.2, 'line-opacity': .7 } });
    map.addSource('villages', { type: 'geojson', data: { type: 'FeatureCollection', features: villages.filter((v) => v.lat).map((v) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [v.lon, v.lat] }, properties: { name: v.name_ar } })) } });
    map.addLayer({ id: 'villages', type: 'circle', source: 'villages', paint: { 'circle-radius': 3, 'circle-color': '#9db4d8', 'circle-opacity': .8 } });
    const proj = S.home.projects.filter((p) => p.lat && p.lon);
    map.addSource('projects', { type: 'geojson', data: { type: 'FeatureCollection', features: proj.map((p) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [Number(p.lon), Number(p.lat)] }, properties: { name: p.name_ar, stage: p.stage } })) } });
    map.addLayer({ id: 'projects', type: 'circle', source: 'projects', paint: {
      'circle-radius': 8,
      'circle-color': ['match', ['get', 'stage'],
        'site_prep', '#8b93a8', 'construction', '#d98324', 'finishing', '#3d6fb5', 'ready', '#e6cf8b', 'done', '#3f8f5f', '#8b93a8'],
      'circle-stroke-width': 2, 'circle-stroke-color': '#0a0f1a' } });
    map.on('click', 'markaz-fill', (e) => openCenter(e.features[0].properties.id));
    map.on('click', 'projects', (e) => { e.originalEvent.stopPropagation(); });
    map.getCanvas().style.cursor = 'pointer';
  });
}

async function renderProjects() {
  const { projects } = await api('/api/gov/projects');
  const h = S.home;
  $('#screen').innerHTML = `
    <div class="h">المشروعات <small>${projects.length}</small></div>
    <button class="btn gold" style="width:100%;margin-bottom:10px" id="newProj">➕ مشروع جديد</button>
    <div class="card">
      ${projects.length ? projects.map((p) => `
        <div class="row">
          <div class="g"><b>${p.name_ar}</b>
            <small>${p.center}${p.village ? ' · ' + p.village : ''} · ${SECTORS[p.sector] || p.sector} · ${egp(p.allocated)} · ${nf(p.jobs)} وظيفة</small>
            <div class="bar"><i style="width:${Math.max(2, Number(p.progress))}%"></i></div>
            <small>${STAGES[p.stage] || p.stage} · ${nf(p.progress, 0)}%</small></div>
          <div class="s">${p.status === 'ready' ? `<button class="btn gold" data-open="${p.id}">افتتاح</button>` : p.status === 'done' ? '✅' : `<span class="stage">${STAGES[p.stage] || p.stage}</span>`}</div>
        </div>`).join('') : '<div class="muted">مفيش مشروعات بعد.</div>'}
    </div>`;
  $('#newProj').addEventListener('click', newProjectFlow);
  document.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      await api(`/api/gov/projects/${b.dataset.open}/open`, { method: 'POST' });
      await loadHome(); await renderProjects();
    } catch (e) { b.disabled = false; alert('مش جاهز للافتتاح بعد'); }
  }));
}

async function renderBudget() {
  const b = await api('/api/gov/budget');
  const st = b.state;
  $('#screen').innerHTML = `
    <div class="h">ميزانية المحافظة</div>
    <div class="budgetbar">
      <div><span class="k">الإجمالي</span><span class="v">${egp(st.budget_total)}</span></div>
      <div><span class="k">المصروف</span><span class="v">${egp(st.budget_spent)}</span></div>
      <div><span class="k">المتاح</span><span class="v">${egp(st.budget_total - st.budget_spent)}</span></div>
    </div>
    <div class="h">التوزيع حسب القطاع</div>
    <div class="card">
      ${b.by_sector.length ? b.by_sector.map((s) => `
        <div class="row"><div class="g"><b>${SECTORS[s.sector] || s.sector}</b><small>${s.n} مشروع</small></div><div class="s">${egp(s.spent)}</div></div>`).join('')
        : '<div class="muted">مفيش مخصصات مصروفة بعد.</div>'}
    </div>
    <div class="note">الميزانية محافظة تقديرية للعب، وكل مشروع بيخصم من المتاح فعليًا.</div>`;
}

async function renderMore() {
  $('#screen').innerHTML = `
    <div class="h">المزيد</div>
    <div class="card">
      <div class="row" data-more="issues"><div class="g"><b>المشكلات والمواطنون</b><small>طلبات المناطق والقرى</small></div><div class="s">›</div></div>
      <div class="row" data-more="centers"><div class="g"><b>المراكز العشرة</b><small>مؤشرات كل مركز</small></div><div class="s">›</div></div>
      <div class="row" data-more="officials"><div class="g"><b>المسؤولون</b><small>السكرتير العام ورؤساء المراكز والقطاعات</small></div><div class="s">›</div></div>
      <div class="row" data-more="meetings"><div class="g"><b>الاجتماعات والقرارات</b><small>أجندة مريم ومقترحاتها</small></div><div class="s">›</div></div>
      <div class="row" data-more="mary"><div class="g"><b>مريم</b><small>السكرتيرة التنفيذية</small></div><div class="s">›</div></div>
      <div class="row" data-more="about"><div class="g"><b>عن اللعبة</b><small>مصادر البيانات</small></div><div class="s">›</div></div>
    </div>`;
  document.querySelectorAll('[data-more]').forEach((el) => el.addEventListener('click', () => {
    const m = el.dataset.more;
    if (m === 'issues') renderIssues();
    if (m === 'centers') renderCenters();
    if (m === 'officials') renderOfficials();
    if (m === 'meetings') renderMeetings();
    if (m === 'mary') renderMary();
    if (m === 'about') renderAbout();
  }));
}

async function renderIssues() {
  const { issues } = await api('/api/gov/issues');
  $('#screen').innerHTML = `<div class="h">المشكلات <small>${issues.filter((i) => i.status === 'open').length} مفتوحة</small></div>
    <div class="card">${issues.map((i) => `
      <div class="row"><div class="g"><b>${i.text_ar}</b><small>${i.center}${i.village ? ' · ' + i.village : ''} · ${nf(i.beneficiaries)} مستفيد · حلّها ${egp(i.cost)}</small></div>
      <div class="s">${i.status === 'open' ? `<button class="btn" data-res="${i.id}">حل</button>` : '✅'}</div></div>`).join('')}</div>`;
  document.querySelectorAll('[data-res]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    await api(`/api/gov/issues/${b.dataset.res}/resolve`, { method: 'POST' });
    await loadHome(); renderIssues();
  }));
}

function renderCenters() {
  $('#screen').innerHTML = `<div class="h">المراكز العشرة</div>
    <div class="card">${S.home.centers.map((c) => `
      <div class="row" data-center="${c.id}"><div class="g"><b>${c.name_ar}</b>
        <small>${nf(c.villages)} قرية · ${nf(c.population)} نسمة · خدمات ${nf(c.services, 0)}% · ${nf(c.issues)} مشكلة</small></div>
      <div class="s">›</div></div>`).join('')}</div>`;
  document.querySelectorAll('[data-center]').forEach((el) => el.addEventListener('click', () => openCenter(el.dataset.center)));
}

async function renderOfficials() {
  const { officials } = await api('/api/gov/officials');
  $('#screen').innerHTML = `<div class="h">المسؤولون <small>${officials.length}</small></div>
    <div class="card">${officials.map((o) => `
      <div class="row" data-off="${o.id}"><div class="g"><b>${o.name}</b>
        <small>${o.role_ar}${o.center ? ' · ' + o.center : ''} · ${(o.tasks || []).filter((t) => t.status === 'open').length} مهمة مفتوحة</small></div>
      <div class="s">${nf(o.performance, 0)}%</div></div>`).join('')}</div>`;
  document.querySelectorAll('[data-off]').forEach((el) => el.addEventListener('click', () => openOfficial(el.dataset.off)));
}

async function openOfficial(id) {
  const { officials } = await api('/api/gov/officials');
  const o = officials.find((x) => String(x.id) === String(id));
  if (!o) return;
  const tasks = Array.isArray(o.tasks) ? o.tasks : [];
  sheet(`<div class="h">${o.name} <small>${nf(o.performance, 0)}%</small></div>
    <div class="muted">${o.role_ar}${o.center ? ' · ' + o.center : ''}</div>
    <div class="h" style="margin-top:10px">تكليف بمهمة</div>
    <input class="field" id="taskText" placeholder="مثال: تقرير عن وحدات الصحة في المركز" />
    <button class="btn gold" style="width:100%" id="taskGo">تكليف</button>
    <div class="h" style="margin-top:12px">المهام <small>${tasks.length}</small></div>
    ${tasks.length ? tasks.map((t, i) => `<div class="row"><div class="g"><b>${t.text}</b><small>${t.status === 'done' ? 'تم ✅' : 'مفتوحة'}</small></div>
      <div class="s">${t.status === 'done' ? '' : `<button class="btn" data-task="${i}">تم</button>`}</div></div>`).join('') : '<div class="muted">مفيش مهام بعد.</div>'}
    <button class="btn" style="width:100%;margin-top:8px" id="closeSheet">إغلاق</button>`);
  $('#closeSheet').addEventListener('click', closeSheet);
  $('#taskGo').addEventListener('click', async () => {
    const t = $('#taskText').value.trim();
    if (!t) return;
    await api(`/api/gov/officials/${o.id}/task`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: t }) });
    openOfficial(o.id);
  });
  document.querySelectorAll('[data-task]').forEach((b) => b.addEventListener('click', async () => {
    await api(`/api/gov/officials/${o.id}/task/${b.dataset.task}/done`, { method: 'POST' });
    openOfficial(o.id);
  }));
}

async function renderMary() {
  $('#screen').innerHTML = `
    <div class="h">مريم — السكرتيرة التنفيذية</div>
    <div class="card" id="maryChat" style="max-height:54vh;overflow-y:auto;min-height:180px"></div>
    <div style="display:flex;gap:6px">
      <input class="field" id="maryText" placeholder="اسأل مريم عن الميزانية أو المشروعات أو المشكلات…" style="margin:0" />
      <button class="btn gold" id="marySend">إرسال</button>
    </div>
    <div class="note">مريم بتقرا الميزانية والمشروعات والمشكلات والمراكز والمسؤولين والاجتماعات من بيانات اللعبة نفسها.</div>`;
  const box = $('#maryChat');
  const push = (role, text) => {
    const d = document.createElement('div');
    d.className = 'row';
    d.innerHTML = `<div class="g"><b>${role === 'user' ? 'أنت' : 'مريم'}</b><small style="font-size:11.5px;color:var(--text);line-height:1.8">${text}</small></div>`;
    box.appendChild(d);
    box.scrollTop = box.scrollHeight;
  };
  const { messages } = await api('/api/gov/mary/history');
  if (messages.length) messages.forEach((m) => push(m.role, m.text_ar));
  else push('assistant', 'تحت أمرك يا سيادة المحافظ. أقدر أقولك الميزانية، المشروعات المتأخرة، أهم المشكلات، أو حالة أي مركز.');
  const send = async () => {
    const t = $('#maryText').value.trim();
    if (!t) return;
    $('#maryText').value = '';
    push('user', t);
    const typing = document.createElement('div');
    typing.className = 'row';
    typing.innerHTML = '<div class="g"><small class="muted">مريم بتكتب…</small></div>';
    box.appendChild(typing);
    try {
      const r = await api('/api/gov/mary/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: t }) });
      typing.remove();
      push('assistant', r.text);
    } catch (e) { typing.remove(); push('assistant', 'تعذر الرد: ' + e.message); }
  };
  $('#marySend').addEventListener('click', send);
  $('#maryText').addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
}

function renderAbout() {
  $('#screen').innerHTML = `<div class="h">عن اللعبة</div>
    <div class="card"><div class="muted" style="line-height:1.9">
      <b>GOVERNOR</b> — محاكاة محافظ كفر الشيخ.<br>
      حدود المراكز: geoBoundaries (مصدر OCHA/CAPMAS 2020، رخصة CC BY 3.0 IGO).<br>
      القرى والمدن: OpenStreetMap (ODbL).<br>
      الخريطة توضيحية للّعب ومش مساحية رسمية.<br>
      الأعداد السكانية تقديرية، والاقتصاد والمؤشرات داخل اللعبة.
    </div></div>`;
}

function sheet(html) {
  $('#sheetCard').innerHTML = html;
  $('#sheet').classList.remove('hidden');
}
const closeSheet = () => $('#sheet').classList.add('hidden');

async function openCenter(id) {
  const d = await api('/api/gov/centers/' + id);
  const c = d.center;
  sheet(`
    <div class="h">${c.name_ar} <small>${nf(c.population)} نسمة</small></div>
    <div class="kpis" style="margin-bottom:10px">
      ${kpi('الخدمات', c.services)}${kpi('الطرق', c.roads)}${kpi('الصحة', c.health)}
      ${kpi('التعليم', c.education)}${kpi('النظافة', c.cleanliness)}${kpi('قرى', c.villages || d.villages.length)}
    </div>
    <div class="h">القرى <small>${d.villages.length}</small></div>
    <div style="max-height:120px;overflow:auto">${d.villages.map((v) => `<span class="chip">${v.name_ar}</span>`).join('') || '<div class="muted">مفيش قرى مسجلة.</div>'}</div>
    <div class="h">مشروعات المركز <small>${d.projects.length}</small></div>
    ${d.projects.map((p) => `<div class="row"><div class="g"><b>${p.name_ar}</b><small>${STAGES[p.stage] || p.stage}</small></div><div class="s">${nf(p.progress, 0)}%</div></div>`).join('') || '<div class="muted">مفيش مشروعات.</div>'}
    <button class="btn gold" style="width:100%;margin-top:10px" id="addHere">➕ مشروع في ${c.name_ar}</button>
    <button class="btn" style="width:100%;margin-top:6px" id="closeSheet">إغلاق</button>`);
  $('#closeSheet').addEventListener('click', closeSheet);
  $('#addHere').addEventListener('click', () => { closeSheet(); newProjectFlow(id); });
}

async function openIssue(id) {
  const i = (S.home.issues || []).find((x) => String(x.id) === String(id));
  if (!i) return;
  sheet(`<div class="h">${i.center}${i.village ? ' · ' + i.village : ''}</div>
    <div class="card"><div style="font-size:12.5px;line-height:1.8">${i.text_ar}</div>
    <div class="muted" style="margin-top:6px">المستفيدون: ${nf(i.beneficiaries)} · تكلفة الحل: ${egp(i.cost)}</div></div>
    <button class="btn gold" style="width:100%" id="solve">اتخاذ قرار بالحل</button>
    <button class="btn" style="width:100%;margin-top:6px" id="closeSheet">إغلاق</button>`);
  $('#closeSheet').addEventListener('click', closeSheet);
  $('#solve').addEventListener('click', async () => {
    await api(`/api/gov/issues/${i.id}/resolve`, { method: 'POST' });
    closeSheet(); await loadHome(); render();
  });
}

function newProjectFlow(centerId) {
  const centers = S.home.centers;
  const cid = centerId || centers[0].id;
  sheet(`
    <div class="h">مشروع جديد</div>
    <label class="muted">المركز</label>
    <select class="field" id="fCenter">${centers.map((c) => `<option value="${c.id}" ${c.id === cid ? 'selected' : ''}>${c.name_ar}</option>`).join('')}</select>
    <label class="muted">القرية (اختياري)</label>
    <select class="field" id="fVillage"><option value="">— مركز فقط —</option></select>
    <label class="muted">نوع المشروع</label>
    <select class="field" id="fType">${S.home.catalog.map((t) => `<option value="${t.id}">${t.name_ar} — ${egp(t.cost)}</option>`).join('')}</select>
    <label class="muted">الميزانية المخصصة (جنيه)</label>
    <input class="field" id="fAlloc" type="number" inputmode="numeric" />
    <div class="note" id="fHint"></div>
    <button class="btn gold" style="width:100%;margin-top:8px" id="fGo">اعتماد وبدء التنفيذ</button>
    <button class="btn" style="width:100%;margin-top:6px" id="closeSheet">إلغاء</button>`);
  const typeSel = $('#fType'), alloc = $('#fAlloc'), hint = $('#fHint'), vSel = $('#fVillage');
  const sync = () => {
    const t = S.home.catalog.find((x) => x.id === typeSel.value);
    alloc.value = t.cost;
    hint.textContent = `التكلفة ${egp(t.cost)} · المدة ${t.days} يوم · ${t.jobs} وظيفة متوقعة`;
  };
  const loadVillages = async () => {
    const d = await api('/api/gov/centers/' + $('#fCenter').value);
    vSel.innerHTML = '<option value="">— مركز فقط —</option>' + d.villages.map((v) => `<option value="${v.id}">${v.name_ar}</option>`).join('');
  };
  typeSel.addEventListener('change', sync);
  $('#fCenter').addEventListener('change', loadVillages);
  sync(); loadVillages();
  $('#closeSheet').addEventListener('click', closeSheet);
  $('#fGo').addEventListener('click', async () => {
    const btn = $('#fGo'); btn.disabled = true; btn.textContent = 'جارٍ الاعتماد…';
    try {
      await api('/api/gov/projects', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ center_id: $('#fCenter').value, village_id: vSel.value || null, type_id: typeSel.value, allocated: Number(alloc.value) }) });
      closeSheet(); await loadHome(); setTab('projects');
    } catch (e) {
      hint.textContent = '⚠️ ' + e.message; btn.disabled = false; btn.textContent = 'اعتماد وبدء التنفيذ';
    }
  });
}

async function render() {
  if (!S.home) await loadHome();
  if (S.tab === 'home') renderHome();
  else if (S.tab === 'map') renderMapTab();
  else if (S.tab === 'projects') await renderProjects();
  else if (S.tab === 'budget') await renderBudget();
  else renderMore();
}

document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
document.getElementById('sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') closeSheet(); });
// ساعة اللعبة: كل ٣٠ ثانية بنسأل السيرفر يقدّم المشروعات
async function gameTick() {
  try {
    const r = await api('/api/gov/tick', { method: 'POST' });
    if (r && (r.projects || r.ready)) { await loadHome(); render(); }
    else if (r && r.day) { $('#dayLabel').textContent = 'اليوم ' + nf(r.day); }
  } catch (e) { /* offline */ }
}
setInterval(gameTick, 30000);
render().then(() => setTimeout(gameTick, 1500)).catch((e) => { $('#screen').innerHTML = '<div class="muted">تعذر التحميل: ' + e.message + '</div>'; });
