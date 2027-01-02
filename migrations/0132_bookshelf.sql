-- Bookshelf: EPUB/PDF/TXT books imported into a workspace, their highlights and
-- bookmarks, and the remote catalog sources (OPDS, Legado, web documentation).
CREATE TABLE books (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL,
  title TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  format TEXT NOT NULL CHECK (format IN ('epub', 'pdf', 'txt')),
  status TEXT NOT NULL DEFAULT 'reading' CHECK (status IN ('reading', 'want', 'finished')),
  collection_name TEXT NOT NULL DEFAULT '',
  file_hash TEXT NOT NULL,
  file_size INTEGER NOT NULL DEFAULT 0,
  object_key TEXT NOT NULL,
  cover_object_key TEXT,
  source_url TEXT,
  progress_percent REAL NOT NULL DEFAULT 0,
  current_location TEXT,
  total_units INTEGER NOT NULL DEFAULT 0,
  last_read_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE INDEX idx_books_workspace_feed
  ON books(workspace_id, deleted_at, last_read_at DESC, updated_at DESC);

-- Importing the same file twice resolves to the existing shelf entry.
CREATE UNIQUE INDEX idx_books_workspace_hash
  ON books(workspace_id, file_hash)
  WHERE deleted_at IS NULL;

CREATE TABLE book_annotations (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'highlight' CHECK (kind IN ('highlight', 'underline', 'wavy', 'bookmark')),
  color TEXT NOT NULL DEFAULT 'amber',
  quote TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  anchor TEXT NOT NULL,
  location_label TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_book_annotations_book
  ON book_annotations(workspace_id, book_id, created_at ASC);

CREATE TABLE book_sources (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('opds', 'legado', 'webbook')),
  url TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  allow_private_network INTEGER NOT NULL DEFAULT 0,
  config_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_book_sources_workspace
  ON book_sources(workspace_id, enabled, created_at DESC);
