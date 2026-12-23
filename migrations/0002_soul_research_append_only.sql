-- Append-only audit and access logs. Note expiry is added in 0003_soul_research_retention.sql.
-- research_audit records house_id on deletes. Access rows keep note_id after a hard delete.

ALTER TABLE research_audit ADD COLUMN house_id TEXT;

CREATE TABLE research_note_access_v2 (
  id TEXT PRIMARY KEY,
  note_id TEXT NOT NULL,
  uid TEXT NOT NULL,
  accessed_at TEXT NOT NULL
);

INSERT INTO research_note_access_v2 (id, note_id, uid, accessed_at)
SELECT id, note_id, uid, accessed_at FROM research_note_access;

DROP TABLE research_note_access;
ALTER TABLE research_note_access_v2 RENAME TO research_note_access;

CREATE TRIGGER research_audit_no_update
BEFORE UPDATE ON research_audit
BEGIN
  SELECT RAISE(ABORT, 'research_audit is append-only');
END;

CREATE TRIGGER research_audit_no_delete
BEFORE DELETE ON research_audit
BEGIN
  SELECT RAISE(ABORT, 'research_audit is append-only');
END;

CREATE TRIGGER research_note_access_no_update
BEFORE UPDATE ON research_note_access
BEGIN
  SELECT RAISE(ABORT, 'research_note_access is append-only');
END;

CREATE TRIGGER research_note_access_no_delete
BEFORE DELETE ON research_note_access
BEGIN
  SELECT RAISE(ABORT, 'research_note_access is append-only');
END;
