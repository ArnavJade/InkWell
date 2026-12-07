# Inkwell

Inkwell is a fast, self-hostable collaborative document editor in the style of Google Docs. It supports multimedia, real-time co-editing, AI editing, per-document access control, and an admin dashboard.

## Features

- **Sign in**: email and password, or Google OAuth (optional).
- **Home**:
  - Views for My documents, Shared, Starred, Recent and Trash, plus folders and search.
  - Grid view or a virtualized list view.
  - Templates, and drag-and-drop import of `.docx`, `.md`, `.html` and `.txt` files.
  - Storage usage meter in sidebar.
- **Editor** (built on Tiptap v3 / ProseMirror):
  - Menu bar, toolbar, bubble menus and a `/` slash menu.
  - Fonts, colours, lists and checklists, tables (merge and resize).
  - Images (resize, align, caption), video, audio, file attachments and YouTube embeds.
  - Equations (KaTeX), code blocks with syntax highlighting, footnotes, collapsible sections and page breaks.
  - Find and replace, an outline sidebar, page view or pageless view (Letter/A4, margins, headers/footers), print/PDF, and dark mode.
- **Real-time collaboration** (built on Yjs and Hocuspocus):
  - Live cursors and presence, follow mode, and offline editing (IndexedDB).
  - Threaded comments with @mentions, suggestion mode (track changes) and version history (automatic and named snapshots, restore).
  - Sharing with owner, editor, commenter and viewer roles, plus link sharing (Google Docs model + request access).
  - Access requests with notifications; live role upgrades/downgrades on approval/revocation/expiry.
  - Per-document settings: "Editors can share", "Restrict download/print/copy".
- **AI editing**:
  - Improve, fix grammar, shorten, expand, simplify, change tone, translate, summarize, continue writing and custom prompts.
  - Results stream in with an inline diff preview. You can then **Accept**, **Insert below**, or **Suggest** (tracked suggestion credited to AI).
  - A chat side panel answers questions about the document.
  - Works with any OpenAI-compatible API. With no API key it uses a built-in mock provider.
- **Export**: DOCX (with embedded media + lossless round-trip via `inkwell/` part), PDF (server-side headless Chromium), EPUB, Markdown, HTML, TXT.
- **Storage**: Per-user quotas, usage breakdown, orphan garbage collection, file preview.
- **Admin dashboard** (metadata-only, Google Workspace model):
  - `ADMIN_EMAILS` become admins; outside production the first registered user does too.
  - User management: suspend/unsuspend, admin role, quota, sign out everywhere, transfer/delete documents.
  - Document metadata: disable link, trash/restore, transfer ownership.
  - Sharing & policy: link sharing, max link role, allowed domains, default quota.
  - Audit log with filters.
  - Admins cannot read document content unless shared.

## What's new in M2

- **Full rich-text editor at `/d/:id`**: menu bar, toolbar, slash menu, bubble menus, find/replace, outline, page setup (Letter/A4, orientation, margins, header/footer with `{page}` `{pages}` `{title}` `{date}`, page numbers), pageless mode, zoom, comments, suggestions, version history, presence and AI.
- **Export to PDF, DOCX, EPUB, Markdown, HTML and TXT** (File → Download):
  - **PDF** is rendered server-side by headless Chromium (`playwright-core`) using the document's page setup. If no Chromium is available the API answers `501 {fallback:'print'}` and the editor falls back to the browser's print dialog.
  - **DOCX works like a Word file**: images are native Word images; video, audio and attachments are embedded in the `.docx` with a linked placeholder; equations are kept. A private `inkwell/` part (`inkwell/document.json` + `inkwell/media/*`) lets Inkwell **re-import its own DOCX losslessly** (media, math, attachments and page setup survive).
- **Storage & quotas**: every upload counts against a per-user quota (admin default 5 GB, per-user override, 0 = unlimited). Uploads over quota fail with 413. See usage in the sidebar meter and on the **Storage page** (`/storage`): quota bar, breakdown by kind, largest files with links to their documents. Media stays readable from duplicates after the original is deleted; unreferenced files are garbage-collected.
- **Per-document sharing, Google style**: add people as Viewer, Commenter or Editor (optional expiry, notify + message); general access *Restricted* or *Anyone with the link* with a link role of Viewer, Commenter or Editor. Link visitors open the document **under their own Inkwell account** and never get more than the link role. Owner settings: "Editors can share" and "Restrict download/print/copy" (enforced server-side). Ownership transfer.
- **Access requests**: users without (enough) access see a "You need access" page or a "Request edit access" button. The owner (and editors, when they can share) approve or deny from the Share dialog; approval upgrades the requester's open editor **live**, without a reload.
- **Notifications**: in-app bell for shares, access requests/decisions, @mentions, comment replies and ownership transfers.
- **Admin console at `/admin`**: overview, users, documents, policy and audit log. Admins are the users listed in `ADMIN_EMAILS` or, outside production when no admin exists, the **first registered user**. The model is **metadata-only**: admins manage users (suspend, admin role, quota, sign out everywhere, transfer/delete), documents (disable link, trash/restore, transfer) and policy (sign-ups, link sharing, max link role, allowed domains, default quota), but cannot open document content unless it is shared with them. The last active admin can't be removed. Every action is audited.

See [docs/API.md](docs/API.md) for the REST and WebSocket contracts.

## Quick start

Requires Node 22.12 or later (Node 24 recommended) and pnpm 9 or later. No Docker or native build tools are needed: the database is the built-in `node:sqlite`.

```bash
pnpm install
cp .env.example .env        # optional: set AI_API_KEY / GOOGLE_CLIENT_ID / ADMIN_EMAILS ...
pnpm dev                    # web on http://localhost:5173, API + WebSocket on :4000
```

For production:

```bash
pnpm --filter @inkwell/web build
NODE_ENV=production pnpm start   # serves the SPA (apps/web/dist), the API and /collab on :4000
```

In production set `WEB_ORIGIN` to the public URL (e.g. `https://docs.example.com`); session cookies are marked `Secure` when `NODE_ENV=production`.

In development the first account you register becomes the administrator; in production (`NODE_ENV=production`) list admins in `ADMIN_EMAILS`; open `/admin` to manage users and policy.

### PDF export (Chromium)

PDF export needs a Chromium binary that `playwright-core` can launch. Either install Playwright's browser once (`pnpm exec playwright install chromium`, which also serves the e2e tests) or point `PDF_CHROMIUM_PATH` at an existing Chromium/Chrome executable. Without one, the server returns `501 {fallback:'print'}` and the editor opens the browser's print dialog instead.

## Configuration (`.env`)

The server reads `.env` from the repository root (`tsx --env-file-if-exists`). Copy `.env.example` to start.

| Variable | Default | Notes |
|---|---|---|
| `PORT` | 4000 | Port for the API and WebSocket server |
| `WEB_ORIGIN` | http://localhost:5173 | Allowed origin for CSRF and WebSocket checks; also used for OAuth redirects |
| `DATA_DIR` | ./data | Holds the SQLite database (`inkwell.db`) and uploaded files (`uploads/`). Relative paths resolve from the repo root |
| `SESSION_TTL_DAYS` | 15 | Days a sign-in lasts, counted from sign-in (activity does not extend it). Then the user must sign in again; open editors disconnect within ~25 s |
| `TRUST_PROXY` | – | Addresses of reverse proxies whose `X-Forwarded-For` is trusted for the client IP (login rate limits). Empty = none. `loopback` for Caddy/nginx on the same machine, `uniquelocal` for Fly/Render/Railway. Never trust everything: clients could then pick their own IP |
| `NODE_ENV` | – | `production` enables `Secure` cookies; `test` disables logging and rate limits |
| `LOG_LEVEL` | info | Fastify/pino log level |
| `ADMIN_EMAILS` | – | Comma-separated admin emails (case-insensitive), applied at sign-up and every start. Outside production, if no admin exists, the first registered user becomes admin |
| `PDF_CHROMIUM_PATH` | – | Path to a Chromium/Chrome executable for PDF export. If unset (or the path doesn't exist) the Playwright-managed Chromium is used; if none can be launched, PDF falls back to browser print |
| `AI_BASE_URL` / `AI_API_KEY` / `AI_MODEL` | https://api.openai.com/v1 / – / gpt-4o-mini | Any OpenAI-compatible endpoint (DeepSeek, OpenRouter, Ollama at `http://localhost:11434/v1`, …). No key → built-in mock provider |
| `AI_MOCK` | – | `1` forces the mock AI provider even with a key |
| `AI_MOCK_DELAY_MS` | 15 | Delay between mock tokens |
| `AI_RATE_LIMIT_PER_MIN` | 30 | AI requests per user per minute |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_REDIRECT_URI` | – / – / `http://localhost:$PORT/api/auth/google/callback` | The Google button appears only when ID and secret are set |

Storage quotas, sign-up, link-sharing policy and allowed share domains are not env vars: admins set them at `/admin/policy` (defaults: sign-ups on, link sharing on, max link role Editor, any domain, 5 GB per user).

## Repository layout

```
apps/web          React 19 + Vite SPA (login, home, editor, collab UI, AI UI, admin console, storage)
apps/server       Fastify 5 REST API + Hocuspocus v4 WebSocket + node:sqlite
packages/shared   API contracts (zod schemas & types)
packages/schema   Canonical Tiptap document schema shared by client and server
docs/research     Competitor, architecture and OSS/licensing research; replication plan
e2e               Playwright end-to-end tests
```

## Testing

```bash
pnpm typecheck   # all workspace packages
pnpm test        # Vitest: server API, collaboration, AI, import/export (DOCX/PDF/EPUB), sharing, access, notifications, storage, admin
pnpm e2e         # Playwright: starts an isolated server on :4300 and web on :5300
```

- Server tests (`apps/server/test/*.test.ts`) each get an isolated temporary database, so they never touch `data/`.
- **Windows:** if Vitest fails with `EPERM` on the temp directory, point `TEMP`/`TMP` at a writable folder first:
  ```powershell
  New-Item -ItemType Directory -Force .tmp\tmpdir | Out-Null
  $env:TEMP = $env:TMP = "$PWD\.tmp\tmpdir"; pnpm test
  ```
- **E2E** (`pnpm e2e`) starts its own API on **:4300** (fresh data dir `.tmp/e2e-data`, mock AI) and Vite on **:5300**, so it doesn't clash with `pnpm dev` on 4000/5173. It needs Playwright's Chromium (`pnpm exec playwright install chromium`); PDF-export checks use the same browser.

## Research

- [Competitive analysis](docs/research/competitors.md)
- [Architecture research](docs/research/architecture.md)
- [Open-source dependencies and licensing](docs/research/oss-integration.md)
- [Replication plan](docs/research/replication-plan.md)