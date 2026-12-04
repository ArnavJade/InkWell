/** Append-only list of migrations. Never edit an applied migration; add a new one. */
export const migrations: { id: number; sql: string }[] = [
  {
    id: 1,
    sql: /* sql */ `
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  avatar_url TEXT,
  password_hash TEXT,
  google_sub TEXT UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY,           -- sha256 of the opaque cookie token
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE folders (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX folders_owner ON folders(owner_id, parent_id);

CREATE TABLE documents (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT 'Untitled document',
  ydoc_state BLOB,                    -- full Y.encodeStateAsUpdate
  text_preview TEXT NOT NULL DEFAULT '',
  link_role TEXT,                     -- anyone-with-link role or NULL
  trashed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX documents_owner ON documents(owner_id, trashed_at);
CREATE INDEX documents_folder ON documents(folder_id);

-- per-user state on a document (star, last opened) — also used for "Recent"
CREATE TABLE doc_user_state (
  doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  starred INTEGER NOT NULL DEFAULT 0,
  last_opened_at TEXT,
  PRIMARY KEY (doc_id, user_id)
);

CREATE TABLE doc_permissions (
  doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL,                 -- editor | commenter | viewer (owner is documents.owner_id)
  created_at TEXT NOT NULL,
  PRIMARY KEY (doc_id, user_id)
);
CREATE INDEX doc_permissions_user ON doc_permissions(user_id);

CREATE TABLE doc_versions (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  ydoc_state BLOB NOT NULL,           -- full state at that point in time
  name TEXT,
  auto INTEGER NOT NULL DEFAULT 1,
  author_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX doc_versions_doc ON doc_versions(doc_id, created_at);

CREATE TABLE comment_threads (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  quote TEXT NOT NULL DEFAULT '',
  resolved INTEGER NOT NULL DEFAULT 0,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX comment_threads_doc ON comment_threads(doc_id);

CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES comment_threads(id) ON DELETE CASCADE,
  author_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX comments_thread ON comments(thread_id, created_at);

CREATE TABLE media (
  id TEXT PRIMARY KEY,
  doc_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  path TEXT NOT NULL,                 -- relative to uploads dir
  created_at TEXT NOT NULL
);

CREATE TABLE oauth_states (
  state TEXT PRIMARY KEY,
  code_verifier TEXT NOT NULL,
  redirect_to TEXT,
  created_at TEXT NOT NULL
);
`,
  },
  {
    id: 2,
    sql: /* sql */ `
-- M2: admin, access control, storage, notifications, audit
ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN suspended_at TEXT;
ALTER TABLE users ADD COLUMN quota_bytes INTEGER;          -- NULL = default from settings
ALTER TABLE users ADD COLUMN last_login_at TEXT;

ALTER TABLE documents ADD COLUMN editors_can_share INTEGER NOT NULL DEFAULT 1;
ALTER TABLE documents ADD COLUMN restrict_download INTEGER NOT NULL DEFAULT 0;

ALTER TABLE doc_permissions ADD COLUMN expires_at TEXT;
ALTER TABLE doc_permissions ADD COLUMN granted_by TEXT;

-- many-to-many: which documents reference which media
CREATE TABLE doc_media (
  doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  media_id TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (doc_id, media_id)
);
CREATE INDEX doc_media_media ON doc_media(media_id);
INSERT OR IGNORE INTO doc_media (doc_id, media_id, created_at)
  SELECT doc_id, id, created_at FROM media WHERE doc_id IS NOT NULL;
CREATE INDEX media_owner ON media(owner_id);

CREATE TABLE access_requests (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',     -- pending | approved | denied
  created_at TEXT NOT NULL,
  resolved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  resolved_at TEXT
);
CREATE INDEX access_requests_doc ON access_requests(doc_id, status);
CREATE INDEX access_requests_user ON access_requests(user_id, doc_id);

CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  doc_id TEXT REFERENCES documents(id) ON DELETE CASCADE,
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  data TEXT NOT NULL DEFAULT '{}',
  read_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX notifications_user ON notifications(user_id, created_at);

CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  target_label TEXT,
  data TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX audit_log_created ON audit_log(created_at);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`,
  },
];
