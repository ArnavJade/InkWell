# Inkwell: replication plan

This plan turns the three research documents ([competitors.md](competitors.md), [architecture.md](architecture.md), [oss-integration.md](oss-integration.md)) into concrete implementation decisions and maps each competitor feature to an Inkwell module.

## 1. Final stack decisions (with deviations from research)

| Concern | Decision | Rationale and research reference |
|---|---|---|
| Editor | **Tiptap v3.35** (ProseMirror) | oss §1: v2 is in maintenance only. Several former Pro extensions are MIT in v3: TOC, UniqueID, Details, DragHandle, FileHandler. |
| CRDT | **Yjs 13.6** + `@tiptap/y-tiptap` | arch §2–3. y-tiptap is Tiptap v3's fork of y-prosemirror. We use it on the server too, so the encodings on both ends are identical by construction. |
| Sync server | **Hocuspocus v4.9**, embedded in the Fastify HTTP server through an `upgrade` handler on `/collab` | Same port and same cookie as the REST API. |
| DB | **`node:sqlite`** (built into Node 24) instead of better-sqlite3 | No native module, so nothing to compile on Windows. The repository layer is kept thin so a Postgres adapter can replace it later. |
| Password hashing | **scrypt** (`node:crypto`) instead of argon2 | No native module. scrypt is OWASP-acceptable with N=16384, r=8, p=1. Stored hashes carry a parameter prefix so we can migrate later. |
| OAuth | **arctic v3** (Google), own session table | oss §3: Lucia is deprecated, and its authors recommend exactly this pattern. |
| UI | React **19** + Vite 8 + Tailwind v4 + Radix UI + lucide | oss §6 flagged React 18 vs 19. We chose 19 because every library we picked supports it, and Tiptap v3's React bindings support it. |
| Validation | zod v4, with schemas shared between client and server (`packages/shared`) | |
| Document schema | `packages/schema`, one Tiptap extension list shared by server and client | Import, export, templates and version restore all go through the same schema, so nothing gets dropped. |
| AI | OpenAI-compatible `/chat/completions` streaming, relayed as SSE, with a mock provider when no key is set | arch §6.7. |
| Import/export | mammoth (docx→HTML), `docx` (export), marked and turndown (Markdown), print CSS (PDF) | oss §2.5. Server-side headless-Chromium PDF is deferred; browser print gives selectable-text PDFs now. |
| Licenses | MIT/ISC/BSD/Apache only. DOMPurify is used under Apache-2.0. | oss §4. CKEditor, TinyMCE, ONLYOFFICE, BlockNote XL and Liveblocks are excluded. |

## 2. Feature → implementation map

Milestones: **M1** is this build. **M2** is next.

| Competitor feature (who has it) | Inkwell implementation | Module | Milestone |
|---|---|---|---|
| Email and Google sign-in (all) | `/api/auth/*`, scrypt, arctic Google OIDC, httpOnly session cookie | server `auth/` | M1 |
| Home: recent, starred, shared, trash, folders, search, grid/list (GD, ZW) | `/api/docs` filters, `doc_user_state`, virtualized list | server `routes/`, web `pages/home` | M1 |
| Template gallery (GD, NO) | 5 server-side HTML templates turned into Yjs state | `routes/templates.ts` | M1 (more in M2) |
| Rich text, menu bar, toolbar, slash menu, bubble menu (GD + NO hybrid) | Tiptap extensions plus our chrome | web `editor/` | M1 |
| Page ↔ pageless, page size and margins (GD) | `meta.pageSetup` in Y.Map; CSS page layout; `@page` print CSS | web `editor/` | M1 |
| Headers/footers, page numbers (GD, WW) | Print-only CSS counters; true pagination needs a layout engine | | M2 |
| Outline / TOC (GD) | `@tiptap/extension-table-of-contents` drives the sidebar | web `editor/` | M1 |
| Images, video, audio, files, YouTube (all) | Schema nodes plus NodeViews; `/api/media` with magic-byte sniffing and HTTP Range | schema, server `routes/media.ts`, web `editor/` | M1 |
| Tables with merge and resize (all) | `@tiptap/extension-table` | | M1 |
| Equations (GD, WW, NO) | `inlineMath`/`blockMath` nodes rendered with lazily loaded KaTeX | schema, web `editor/` | M1 |
| Code blocks with highlighting (NO, CF) | CodeBlockLowlight | | M1 |
| Footnotes (GD, WW) | `footnote` inline atom, numbered by a decoration | | M1 |
| Real-time co-editing, cursors, presence (all) | Yjs, Hocuspocus, CollaborationCaret, awareness, PresenceAvatars | server `collab/`, web `collab/` | M1 |
| Offline editing (GD, ZW) | y-indexeddb cache; sync on reconnect is automatic with the CRDT | web `collab/` | M1 |
| Follow a collaborator (GD) | Awareness cursor mapped to a position, then scrolled into view | web `collab/` | M1 |
| Threaded comments, resolve, @mentions (all) | `comment` mark in the Y.Doc plus SQL threads; live refresh by bumping `meta.commentsRev` | server/web `collab/` | M1 (email notifications in M2) |
| Suggestion mode / track changes (GD, WW) | `suggestionInsert`/`suggestionDelete` marks and a transaction filter; accept/reject commands | web `collab/` | M1 |
| Version history: auto, named, restore (GD, WW, NO) | `doc_versions` full-state snapshots (auto every 10 min of activity, max 50 kept); restore is applied as a new CRDT edit | server `collab/versions.ts` | M1 |
| Sharing roles and link sharing (all) | `doc_permissions` plus `documents.link_role`; read-only WebSocket for viewers and commenters | server `routes/sharing.ts` | M1 (domain restriction and expiry in M2) |
| AI rewrite, shorten, expand, grammar, tone, translate, summarize, draft (GD, WW, NO, ZW) | `/api/ai/stream` SSE; selection bubble and Ctrl+J palette | server/web `ai/` | M1 |
| **AI edits as tracked suggestions** (gap G1: nobody does this) | The "Suggest" action inserts `suggestionInsert`/`suggestionDelete` marks with `ai:true` | web `ai/` and `collab/` | M1 (signature feature) |
| Inline diff preview with accept/reject (WW, NO) | `AiInlinePreview` with a word diff (`diff` package) | web `ai/` | M1 |
| Chat with the document (WW, NO, OO) | `AiChatPanel` | web `ai/` | M1 (paragraph anchors in M2) |
| AI presence for collaborators (gap) | Awareness `aiWriting` flag shown on the avatar | web `ai/` | M1 |
| BYO model / AI off (gap G4) | OpenAI-compatible base URL and key; mock when the key is unset | server `ai/` | M1 (per-doc toggle in M2) |
| Import DOCX/MD/HTML/TXT; export DOCX/MD/HTML/TXT/PDF (all) | `/api/import` and `/api/docs/:id/export`; PDF through print | server `io/` | M1 |
| Keyboard shortcuts sheet, dark mode, a11y (all) | Ctrl+/ dialog; `.dark` theme; Radix primitives | web | M1 |
| Authorship lens, draft-privately mode, transcription, RAG, MCP, SSO (gaps and enterprise items) | Not in M1 | | M2+ |

## 2a. M2 additions

The research behind these items and the prioritized task list are in [m2-remaining-features.md](m2-remaining-features.md).

| Feature (who has it) | Inkwell implementation | Module |
|---|---|---|
| Composed editor page, with every dialog and the Download menu (GD, WW) | `pages/editor/EditorPage.tsx` plus `editor/*` | web |
| Server-side PDF with page setup, headers, footers and page numbers (GD, WW) | playwright-core Chromium `page.pdf()`; falls back to browser print | server `io/pdf.ts` |
| DOCX that embeds all media, with lossless round-trip | `docx` plus a jszip post-process (`inkwell/document.json`, `inkwell/media/*`) | server `io/docx.ts` |
| EPUB export (GD) | jszip EPUB3 | server `io/epub.ts` |
| Storage quota, usage and orphan cleanup (Drive, OneDrive) | `doc_media`, `users.quota_bytes`, `/api/storage` | server `routes/storage.ts` |
| Request access, grant expiry, editors-can-share, restrict download, transfer ownership (GD, WW) | `access_requests`, `doc_permissions.expires_at`, document flags | server `routes/sharing.ts`, `routes/access.ts` |
| In-app notifications | `notifications` table, bell icon | server `routes/notifications.ts`, web |
| Admin console with users, policy, audit, metadata-only document view (Google Admin, M365 admin) | `users.is_admin` / `suspended_at`, `settings`, `audit_log` | server `admin/`, web `pages/admin` |

## 3. Data flows (as built)
- **Edit:** a ProseMirror transaction goes through y-tiptap to a Y.Doc update, then over the Hocuspocus WebSocket. The server applies it and broadcasts it to peers. A debounced store (2 s, max 10 s) writes to SQLite `documents.ydoc_state`, `text_preview` and `title`, and possibly an auto-version.
- **Comment:** the client creates a `threadId`.
  - An editor applies the mark locally.
  - A commenter sends relative positions, and the server applies the mark through `ctx.live.transact`.
  - After `POST /comments`, the server bumps `meta.commentsRev` and all clients refetch.
- **Version restore:** the server snapshots the current state as "Before restore", then replaces the fragment content inside one Yjs transaction. Clients receive it as an ordinary update, and undo history stays local.
- **AI rewrite:** the client sends the selection plus a context window to `/api/ai/stream`. The server checks the role and rate limit and builds the prompt with delimited content (an injection guard). The provider stream is relayed as SSE deltas. The client previews the result, then on Accept or Suggest applies it as one transaction, which then syncs like any edit.

## 4. Scaling path (post-M1)
Each step can be done on its own:
1. Postgres adapter.
2. S3 storage adapter.
3. Hocuspocus Redis extension plus sticky routing by `docId` (arch §5.3–5.4).
4. Snapshot-plus-update-log compaction (arch §5.2).
5. Headless-Chromium PDF worker.
6. Move the AI queue to a worker.
