-- PRESIDENT – WORLD SIMULATION :: schema v0.1
-- Simulation data lives in world-scoped tables; real-world reference data lives in reference tables.
-- Nothing simulated is ever written into a reference table.

CREATE TABLE IF NOT EXISTS data_sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT,
  license TEXT,
  retrieved_at TIMESTAMPTZ NOT NULL,
  note TEXT
);

CREATE TABLE IF NOT EXISTS worlds (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  seed BIGINT NOT NULL,
  sim_start_at TIMESTAMPTZ NOT NULL,
  last_tick_at TIMESTAMPTZ NOT NULL,
  tick_seconds INTEGER NOT NULL DEFAULT 300,
  last_seen_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Idempotency ledger: one row per applied simulation window.
CREATE TABLE IF NOT EXISTS sim_ticks (
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  window_index BIGINT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (world_id, window_index)
);

CREATE TABLE IF NOT EXISTS countries (
  id TEXT PRIMARY KEY,
  iso2 TEXT,
  iso3 TEXT,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  capital_ar TEXT,
  capital_en TEXT,
  region TEXT,
  subregion TEXT,
  area_km2 NUMERIC,
  currency_code TEXT,
  currency_name TEXT,
  population BIGINT,
  gdp_usd NUMERIC,
  gdp_year INTEGER,
  gdp_per_capita NUMERIC,
  inflation NUMERIC,
  unemployment NUMERIC,
  military_share NUMERIC,
  reserves_usd NUMERIC,
  debt_share NUMERIC,
  fx_rate NUMERIC,
  borders TEXT[],
  lat NUMERIC,
  lon NUMERIC,
  is_un_member BOOLEAN DEFAULT FALSE,
  is_egypt BOOLEAN DEFAULT FALSE,
  data_source TEXT,
  updated_at TIMESTAMPTZ
);

-- Per-world simulated state of every country.
CREATE TABLE IF NOT EXISTS country_state (
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  country_id TEXT NOT NULL REFERENCES countries(id) ON DELETE CASCADE,
  gov_type TEXT,
  leader_name TEXT,
  leader_title TEXT,
  stability NUMERIC,
  tension_with_egypt NUMERIC,
  relation_label TEXT,
  gdp_usd NUMERIC,
  inflation NUMERIC,
  unemployment NUMERIC,
  unrest NUMERIC,
  military_index NUMERIC,
  population BIGINT,
  updated_at TIMESTAMPTZ,
  PRIMARY KEY (world_id, country_id)
);

CREATE TABLE IF NOT EXISTS egypt_state (
  world_id INTEGER PRIMARY KEY REFERENCES worlds(id) ON DELETE CASCADE,
  gdp_usd NUMERIC,
  gdp_growth NUMERIC,
  inflation NUMERIC,
  fx_egp_usd NUMERIC,
  unemployment NUMERIC,
  reserves_usd NUMERIC,
  debt_usd NUMERIC,
  budget_revenue NUMERIC,
  budget_expense NUMERIC,
  population BIGINT,
  tourism_revenue NUMERIC,
  stability NUMERIC,
  public_satisfaction NUMERIC,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS governorates (
  id TEXT PRIMARY KEY,
  name_ar TEXT NOT NULL,
  name_en TEXT,
  region_ar TEXT,
  capital_ar TEXT,
  area_km2 NUMERIC,
  population BIGINT,
  budget_egp NUMERIC,
  hospitals INTEGER,
  schools INTEGER,
  satisfaction NUMERIC,
  data_source TEXT
);

CREATE TABLE IF NOT EXISTS governorate_state (
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  governorate_id TEXT NOT NULL REFERENCES governorates(id) ON DELETE CASCADE,
  governor_name TEXT,
  satisfaction NUMERIC,
  projects_active INTEGER DEFAULT 0,
  projects_delayed INTEGER DEFAULT 0,
  updated_at TIMESTAMPTZ,
  PRIMARY KEY (world_id, governorate_id)
);

CREATE TABLE IF NOT EXISTS events (
  id BIGSERIAL PRIMARY KEY,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  window_index BIGINT,
  occurred_at TIMESTAMPTZ NOT NULL,
  category TEXT NOT NULL,
  severity TEXT NOT NULL,
  title_ar TEXT NOT NULL,
  body_ar TEXT,
  place_ar TEXT,
  country_id TEXT,
  governorate_id TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  actions JSONB DEFAULT '[]'::jsonb,
  meta JSONB DEFAULT '{}'::jsonb,
  source_kind TEXT NOT NULL DEFAULT 'simulation',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS events_world_time ON events (world_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS events_category ON events (world_id, category, occurred_at DESC);

CREATE TABLE IF NOT EXISTS notifications (
  id BIGSERIAL PRIMARY KEY,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  event_id BIGINT REFERENCES events(id) ON DELETE CASCADE,
  level TEXT NOT NULL,
  title_ar TEXT NOT NULL,
  body_ar TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  delivered_telegram_at TIMESTAMPTZ,
  read_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS notifications_world ON notifications (world_id, created_at DESC);

CREATE TABLE IF NOT EXISTS decisions (
  id BIGSERIAL PRIMARY KEY,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  title_ar TEXT NOT NULL,
  description_ar TEXT,
  body_ar TEXT,
  cost_egp NUMERIC,
  duration_days INTEGER,
  status TEXT NOT NULL DEFAULT 'draft',
  effects JSONB DEFAULT '{}'::jsonb,
  started_at TIMESTAMPTZ,
  due_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS world_log (
  id BIGSERIAL PRIMARY KEY,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  window_index BIGINT,
  at TIMESTAMPTZ NOT NULL,
  kind TEXT NOT NULL,
  text_ar TEXT NOT NULL,
  meta JSONB DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS world_log_time ON world_log (world_id, at DESC);

-- ===== Phase 3: government, ministries, projects =====
CREATE TABLE IF NOT EXISTS ministries (
  id TEXT PRIMARY KEY,
  name_ar TEXT NOT NULL,
  portfolio_ar TEXT,
  share_of_budget NUMERIC,
  employees INTEGER,
  kpi_ar TEXT,
  priority INTEGER DEFAULT 3
);

CREATE TABLE IF NOT EXISTS ministry_state (
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  ministry_id TEXT NOT NULL REFERENCES ministries(id) ON DELETE CASCADE,
  minister_name TEXT,
  minister_title TEXT DEFAULT 'وزير',
  performance NUMERIC DEFAULT 60,
  budget_egp NUMERIC,
  spent_egp NUMERIC DEFAULT 0,
  satisfaction NUMERIC DEFAULT 60,
  issues JSONB DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ,
  PRIMARY KEY (world_id, ministry_id)
);

CREATE TABLE IF NOT EXISTS officials (
  id BIGSERIAL PRIMARY KEY,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  role_ar TEXT NOT NULL,
  office_ar TEXT,
  ministry_id TEXT,
  governorate_id TEXT,
  traits JSONB DEFAULT '{}'::jsonb,
  memory JSONB DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS projects (
  id BIGSERIAL PRIMARY KEY,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  name_ar TEXT NOT NULL,
  ministry_id TEXT,
  governorate_id TEXT,
  cost_egp NUMERIC,
  spent_egp NUMERIC DEFAULT 0,
  progress NUMERIC DEFAULT 0,
  started_at TIMESTAMPTZ,
  due_at TIMESTAMPTZ,
  status TEXT DEFAULT 'running',
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS projects_world ON projects (world_id, status);

-- ===== Telegram secretary (مريم) =====
CREATE TABLE IF NOT EXISTS telegram_links (
  chat_id BIGINT PRIMARY KEY,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  username TEXT,
  first_name TEXT,
  linked_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS telegram_codes (
  code TEXT PRIMARY KEY,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT now(),
  used_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS telegram_log (
  id BIGSERIAL PRIMARY KEY,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  direction TEXT NOT NULL,
  chat_id BIGINT,
  text TEXT,
  meta JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS telegram_log_time ON telegram_log (world_id, created_at DESC);

CREATE TABLE IF NOT EXISTS telegram_state (
  world_id INTEGER PRIMARY KEY REFERENCES worlds(id) ON DELETE CASCADE,
  last_digest_on DATE,
  last_poll_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- ===== Phase 5: AI assistant and characters =====
CREATE TABLE IF NOT EXISTS character_memory (
  id BIGSERIAL PRIMARY KEY,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  official_id BIGINT REFERENCES officials(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'note',
  text_ar TEXT NOT NULL,
  event_id BIGINT,
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS character_memory_off ON character_memory (world_id, official_id, created_at DESC);

CREATE TABLE IF NOT EXISTS conversations (
  id BIGSERIAL PRIMARY KEY,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  channel TEXT NOT NULL DEFAULT 'app',
  official_id BIGINT,
  role TEXT NOT NULL,
  text_ar TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS conversations_time ON conversations (world_id, created_at DESC);

CREATE TABLE IF NOT EXISTS meetings (
  id BIGSERIAL PRIMARY KEY,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  title_ar TEXT NOT NULL,
  with_official_id BIGINT REFERENCES officials(id) ON DELETE SET NULL,
  with_name_ar TEXT,
  place_ar TEXT,
  starts_at TIMESTAMPTZ NOT NULL,
  duration_minutes INTEGER DEFAULT 30,
  status TEXT NOT NULL DEFAULT 'proposed',
  notes_ar TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS meetings_time ON meetings (world_id, starts_at);

-- ===== Phase 6: diplomacy and world economy =====
CREATE TABLE IF NOT EXISTS agreements (
  id BIGSERIAL PRIMARY KEY,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  country_id TEXT NOT NULL REFERENCES countries(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title_ar TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposed',
  terms JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT now(),
  decided_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS agreements_world ON agreements (world_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS diplomatic_actions (
  id BIGSERIAL PRIMARY KEY,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  country_id TEXT NOT NULL,
  action TEXT NOT NULL,
  note_ar TEXT,
  result_ar TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS world_markets (
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  commodity TEXT NOT NULL,
  price_usd NUMERIC,
  change_pct NUMERIC DEFAULT 0,
  updated_at TIMESTAMPTZ,
  PRIMARY KEY (world_id, commodity)
);

ALTER TABLE meetings ADD COLUMN IF NOT EXISTS kind TEXT DEFAULT 'meeting';

-- Phase A: safety net
CREATE TABLE IF NOT EXISTS backups (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ DEFAULT now(),
  kind TEXT NOT NULL DEFAULT 'auto',
  bytes INTEGER,
  tables INTEGER,
  payload JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS backups_created ON backups (created_at DESC);

CREATE TABLE IF NOT EXISTS error_log (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ DEFAULT now(),
  path TEXT,
  method TEXT,
  message TEXT,
  stack TEXT
);
CREATE INDEX IF NOT EXISTS error_log_created ON error_log (created_at DESC);

-- ===== Phase B: presidential institution =====
ALTER TABLE officials ADD COLUMN IF NOT EXISTS role_kind TEXT DEFAULT 'minister';
CREATE INDEX IF NOT EXISTS officials_kind ON officials (world_id, role_kind);

CREATE TABLE IF NOT EXISTS initiatives (
  id BIGSERIAL PRIMARY KEY,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  title_ar TEXT NOT NULL,
  body_ar TEXT,
  kind TEXT,
  source TEXT DEFAULT 'mariam',
  status TEXT DEFAULT 'pending',
  created_at TIMESTAMPTZ DEFAULT now(),
  decided_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS initiatives_world ON initiatives (world_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS documents (
  id BIGSERIAL PRIMARY KEY,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  title_ar TEXT NOT NULL,
  body_ar TEXT,
  kind TEXT DEFAULT 'report',
  ref_type TEXT,
  ref_id TEXT,
  created_by TEXT DEFAULT 'mariam',
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS documents_world ON documents (world_id, created_at DESC);

-- Phase C: signatures on documents
ALTER TABLE documents ADD COLUMN IF NOT EXISTS signed_at TIMESTAMPTZ;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS signed_by TEXT;

-- ===== Voice calls (مريم بالصوت) =====
CREATE TABLE IF NOT EXISTS voice_calls (
  id BIGSERIAL PRIMARY KEY,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  engine TEXT NOT NULL DEFAULT 'web',
  direction TEXT DEFAULT 'out',
  turns INTEGER DEFAULT 0,
  started_at TIMESTAMPTZ DEFAULT now(),
  ended_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS voice_calls_world ON voice_calls (world_id, started_at DESC);

-- Phase E: decision lifecycle
ALTER TABLE decisions ADD COLUMN IF NOT EXISTS assignee_kind TEXT;
ALTER TABLE decisions ADD COLUMN IF NOT EXISTS assignee_id TEXT;
CREATE INDEX IF NOT EXISTS decisions_world_status ON decisions (world_id, status, due_at);

-- Phase H: media, public opinion, complaints
CREATE TABLE IF NOT EXISTS complaints (
  id BIGSERIAL PRIMARY KEY,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  governorate_id TEXT,
  source TEXT DEFAULT 'citizen',
  kind TEXT,
  text_ar TEXT NOT NULL,
  status TEXT DEFAULT 'open',
  created_at TIMESTAMPTZ DEFAULT now(),
  resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS complaints_world ON complaints (world_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS media_posts (
  id BIGSERIAL PRIMARY KEY,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  outlet TEXT NOT NULL,
  tone TEXT DEFAULT 'neutral',
  headline_ar TEXT NOT NULL,
  body_ar TEXT,
  event_id BIGINT,
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS media_posts_world ON media_posts (world_id, created_at DESC);

-- Phase G: economy sectors + national security
CREATE TABLE IF NOT EXISTS sectors (
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  sector TEXT NOT NULL,
  name_ar TEXT NOT NULL,
  share_pct NUMERIC,
  growth_pct NUMERIC,
  source_kind TEXT DEFAULT 'simulation',
  updated_at TIMESTAMPTZ,
  PRIMARY KEY (world_id, sector)
);

CREATE TABLE IF NOT EXISTS security_state (
  world_id INTEGER PRIMARY KEY REFERENCES worlds(id) ON DELETE CASCADE,
  threat_level NUMERIC DEFAULT 35,
  army_readiness NUMERIC DEFAULT 72,
  border_incidents INTEGER DEFAULT 0,
  last_incident_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

-- ===== GOVERNOR: محافظة كفر الشيخ =====
CREATE TABLE IF NOT EXISTS gov_centers (
  id TEXT PRIMARY KEY,
  name_ar TEXT NOT NULL,
  name_en TEXT,
  population INTEGER,
  services NUMERIC DEFAULT 55,
  roads NUMERIC DEFAULT 55,
  education NUMERIC DEFAULT 55,
  health NUMERIC DEFAULT 55,
  cleanliness NUMERIC DEFAULT 55,
  jobs NUMERIC DEFAULT 45,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS gov_villages (
  id BIGSERIAL PRIMARY KEY,
  center_id TEXT NOT NULL REFERENCES gov_centers(id) ON DELETE CASCADE,
  name_ar TEXT NOT NULL,
  name_en TEXT,
  lat NUMERIC,
  lon NUMERIC,
  kind TEXT,
  population INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS gov_villages_center ON gov_villages (center_id);

CREATE TABLE IF NOT EXISTS gov_state (
  world_id INTEGER PRIMARY KEY REFERENCES worlds(id) ON DELETE CASCADE,
  budget_total NUMERIC DEFAULT 4200000000,
  budget_spent NUMERIC DEFAULT 0,
  revenue NUMERIC DEFAULT 0,
  services NUMERIC DEFAULT 55,
  roads NUMERIC DEFAULT 55,
  education NUMERIC DEFAULT 55,
  health NUMERIC DEFAULT 55,
  jobs NUMERIC DEFAULT 45,
  economy NUMERIC DEFAULT 50,
  satisfaction NUMERIC DEFAULT 60,
  cleanliness NUMERIC DEFAULT 55,
  budget_efficiency NUMERIC DEFAULT 70,
  balance NUMERIC DEFAULT 60,
  governor_name TEXT DEFAULT 'المحافظ',
  day INTEGER DEFAULT 1,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS gov_officials (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  role_ar TEXT NOT NULL,
  scope TEXT,
  center_id TEXT,
  performance NUMERIC DEFAULT 65,
  tasks JSONB DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS gov_projects (
  id BIGSERIAL PRIMARY KEY,
  center_id TEXT NOT NULL,
  village_id BIGINT,
  sector TEXT NOT NULL,
  type_id TEXT NOT NULL,
  name_ar TEXT NOT NULL,
  cost NUMERIC NOT NULL,
  allocated NUMERIC DEFAULT 0,
  duration_days INTEGER DEFAULT 90,
  progress NUMERIC DEFAULT 0,
  stage TEXT DEFAULT 'planned',
  jobs INTEGER DEFAULT 0,
  lat NUMERIC,
  lon NUMERIC,
  status TEXT DEFAULT 'approved',
  started_at TIMESTAMPTZ,
  due_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS gov_projects_center ON gov_projects (center_id, status);

CREATE TABLE IF NOT EXISTS gov_issues (
  id BIGSERIAL PRIMARY KEY,
  center_id TEXT NOT NULL,
  village_id BIGINT,
  kind TEXT,
  text_ar TEXT NOT NULL,
  priority INTEGER DEFAULT 2,
  beneficiaries INTEGER DEFAULT 0,
  cost NUMERIC,
  status TEXT DEFAULT 'open',
  created_at TIMESTAMPTZ DEFAULT now(),
  resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS gov_issues_status ON gov_issues (status, priority);

-- GOVERNOR: وقت اللعبة وتسريعها
ALTER TABLE gov_state ADD COLUMN IF NOT EXISTS speed NUMERIC DEFAULT 1;
ALTER TABLE gov_state ADD COLUMN IF NOT EXISTS last_tick_at TIMESTAMPTZ DEFAULT now();
ALTER TABLE gov_state ADD COLUMN IF NOT EXISTS game_minutes NUMERIC DEFAULT 0;

-- GOVERNOR: الاجتماعات والقرارات
CREATE TABLE IF NOT EXISTS gov_meetings (
  id BIGSERIAL PRIMARY KEY,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  title_ar TEXT NOT NULL,
  topic_ar TEXT,
  official_id BIGINT,
  kind TEXT DEFAULT 'routine',
  status TEXT DEFAULT 'proposed',
  decision_ar TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  decided_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS gov_meetings_status ON gov_meetings (status, created_at DESC);

-- GOVERNOR: محادثة مريم
CREATE TABLE IF NOT EXISTS gov_chat (
  id BIGSERIAL PRIMARY KEY,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  text_ar TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS gov_chat_world ON gov_chat (world_id, created_at DESC);
