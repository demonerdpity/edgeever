-- Quick Notes: a memo stays in a notebook but is kept out of ordinary note feeds.
ALTER TABLE memos ADD COLUMN is_quick_note INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_memos_quick_feed
  ON memos(workspace_id, is_deleted, is_quick_note, is_pinned DESC, created_at DESC);
