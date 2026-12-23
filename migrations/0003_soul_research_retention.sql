-- Research notes expire 30 days after created_at unless a territory leader keeps them.
-- Keep requests and prompt bookkeeping live here. Audit rows stay append-only.

ALTER TABLE research_notes ADD COLUMN expires_at TEXT;
ALTER TABLE research_notes ADD COLUMN keep_state TEXT NOT NULL DEFAULT 'none';
ALTER TABLE research_notes ADD COLUMN prompted_at TEXT;
ALTER TABLE research_notes ADD COLUMN prompt_expires_at TEXT;

UPDATE research_notes
SET expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+30 days')
WHERE expires_at IS NULL;

CREATE TABLE research_keep_requests (
  id TEXT PRIMARY KEY,
  note_id TEXT NOT NULL,
  house_id TEXT NOT NULL,
  territory_id TEXT,
  requested_by TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied', 'expired')),
  decided_by TEXT,
  decided_at TEXT
);

CREATE INDEX idx_research_notes_expires ON research_notes(expires_at);
CREATE INDEX idx_research_keep_note ON research_keep_requests(note_id);
CREATE INDEX idx_research_keep_status ON research_keep_requests(status);
