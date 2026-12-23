-- Soul winning research notes. Expiry columns are added in 0003_soul_research_retention.sql.
-- contains_minor must stay 0. Sources are public social or public listings only.

CREATE TABLE research_notes (
  id TEXT PRIMARY KEY,
  house_id TEXT NOT NULL,
  territory_id TEXT,
  request_id TEXT,
  address_key TEXT,
  summary TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  contains_minor INTEGER NOT NULL DEFAULT 0 CHECK (contains_minor = 0),
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE research_sources (
  id TEXT PRIMARY KEY,
  note_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('public_social', 'public_listing')),
  url TEXT NOT NULL,
  title TEXT,
  retrieved_at TEXT NOT NULL,
  FOREIGN KEY (note_id) REFERENCES research_notes(id)
);

CREATE TABLE research_note_access (
  id TEXT PRIMARY KEY,
  note_id TEXT NOT NULL,
  uid TEXT NOT NULL,
  accessed_at TEXT NOT NULL,
  FOREIGN KEY (note_id) REFERENCES research_notes(id)
);

CREATE TABLE research_audit (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  actor TEXT NOT NULL,
  note_id TEXT,
  at TEXT NOT NULL,
  detail TEXT
);

CREATE INDEX idx_research_notes_house ON research_notes(house_id);
CREATE INDEX idx_research_sources_note ON research_sources(note_id);
