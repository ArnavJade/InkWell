# Inkwell M2: Session 2 Handoff Document

> **SUPERSEDED:** start from `docs/HANDOFF-M2-SESSION5.md` (end of session 5). This file is kept for history only.

> **Read this first.** This is the complete brief for the next session. It covers the conversation summary, decisions made, current code state, work completed, remaining work split across agents, and exact implementation steps.

**Written:** 2026-12-04, end of session 2. **Updated:** 2026-12-04, end of session 3: see §7 (fixes done) and §8 (ordered plan for session 4).
**Repository:** `C:\Users\arnav.jade\Documents\Trial Repos\Codex trial`
**Branch:** `main` (no commits yet; all files untracked)

---

## 0. Main Goal (Verbatim Intent)

The user is building **Inkwell**, a self-hostable **one-to-one competitor to Google Docs and Word Online**. M2 must deliver four things:

1. **A full rich-text editor.** Today `/d/:id` renders an empty `TODO` page. The editor must be able to **export the document** to PDF, DOCX, EPUB, Markdown, HTML, and TXT.
2. **A backend that stores users' data and files.** Users can retrieve their files at any time. Saved files must hold **all multimedia the editor allows** (images, video, audio, PDFs, equations, etc.), not only text. "It should work like a Word file."
3. **An admin dashboard** to control user access.
4. **Per-document user access**, modelled on Google Docs and Word Online:
   - A document shared by link opens for other users **under their own Inkwell account**.
   - Those users can only edit if the owner gives **them** edit permission.

**If something is unclear, ask the user with AskUserQuestion. Don't guess on product choices.**

---

## 1. Conversation Summary

1. **The request.** User listed four features above. Asked for competitor research (largely in `docs/research/*`), a task list ordered newest-first, then implementation.
2. **Audit.** Lead read repo, docs, and code, ran typecheck and tests.
3. **Choices.** Lead asked four questions; user picked recommended option each time (see §2).
4. **Plan.** Plan approved (§4–§7 of HANDOFF-M2.md restate it fully).
5. **Phase 0 (Session 1).** Lead finished: research doc, shared contracts, migration 2, typecheck fix, core permission and admin plumbing, new dependencies, placeholder modules. Typecheck and all 72 tests green.
6. **Handoff 1 (Session 1 end).** Lead was about to start 6 parallel builder agents when user stopped to save tokens and asked for HANDOFF-M2.md.
7. **Session 2.** Lead resumed, created 6 builder agents (A–F) in parallel + lead as integrator. Agents A–F completed their server-side work. Lead then continued building web components directly when agents failed due to sandbox limitations.
8. **Session 3.** Found why the editor was dead for new docs (route param, Rules-of-Hooks, missing CSS, wrong API prefix, broken menu triggers, live upgrade lock), fixed them all, verified them in a real browser, rewrote the e2e spec, updated the docs. User stopped the session before e2e ran green. See §7/§8.

**Key agents from HANDOFF-M2.md §6:**
- **Agent A:** Editor shell (N1, N6 UI, L7) — Ports 4301/5301
- **Agent B:** Collab panels (L2, L3, L4, L6) — Ports 4302/5302
- **Agent C:** AI UI (L5) — Ports 4303/5303
- **Agent D:** Storage & export, server plus storage UI (N2, N3, N6 output) — Ports 4304/5304
- **Agent E:** Per-document access, sharing UI and notifications (N4) — Ports 4305/5305
- **Agent F:** Admin (N5) — Ports 4306/5306

---

## 2. Decisions Confirmed by User (Binding)

| # | Question | Decision |
|---|----------|----------|
| D1 | Link-sharing model | **Google model plus request access.** General access: Restricted or Anyone with the link. Link role: Viewer, Commenter, Editor (defaults to Viewer). Admin can cap max link role or disable links. Link visitors must be signed in. Viewers/commenters/no-access can Request access or Request edit access. Owner approves per user, or editor can if "editors can share" is on. Edit rights come from per-user grant or owner deliberately setting link to Editor. |
| D2 | "Work like a Word file" | **DOCX with all media embedded.** Images = native Word images. Video/audio/PDF attachments = packaged inside .docx with hyperlinked placeholder (poster/caption). Private `inkwell/` part (`inkwell/document.json` + `inkwell/media/*`) makes Inkwell DOCX re-import **losslessly**. No separate `.inkwell` bundle format. |
| D3 | PDF export | **Server-side headless Chromium through `playwright-core`**. Real `.pdf` download using page size, orientation, margins, header, footer, page numbers. If Chromium unavailable → 501 `{fallback:'print'}` and client falls back to `window.print()`. |
| D4 | Admin model | **Admins:** users in `ADMIN_EMAILS` env var (comma-separated) **or the first registered user** when no admin exists. **Metadata only:** admins manage users (suspend, role, quota, sessions, transfer, delete), policy, audit log. They see document metadata but **cannot open document content** unless shared with them. Matches Google Workspace. |

---

## 3. Project Facts (Stack & Conventions)

- **Monorepo:** pnpm workspace. Package manager `pnpm@11.9.0`, Node **v24.16.0**. **No Docker, no native modules.**
- **`apps/server`:**
  - Fastify 5, Hocuspocus v4.9 (WebSocket on `/collab`, same port), built-in `node:sqlite`.
  - Runs with `tsx`; no build step. ESM with **explicit `.ts` import extensions**.
  - Each feature module exports `register: RegisterFn` (`src/lib/context.ts`) and is mounted in `src/app.ts` under `/api` prefix.
  - Use `HttpError` and helpers `badRequest`, `notFound`, `forbidden`, `unauthorized`, `parse(zod, value)`.
  - Auth: `requireUser(db, req)`. **New:** `requireAdmin(db, req)` in `src/auth/session.ts`.
  - Document permissions: `requireDocRole(db, docId, userId, minRole)`. **New:** `requireCanShare`, `canDownload`, `getDocAccess` (§5).
  - Yjs and HTML helpers in `src/lib/ydoc.ts`: `stateToJSON`, `ydocFromState`, `htmlToJSON`, `textPreview`, `schema`.
  - Live docs: `ctx.live.getState`, `transact`, `setTitle`, `refreshAccess(docId)`, **new** `refreshUser(userId)`, `stats()`.
  - Media: `POST /api/media?docId=` (multipart field `file`, magic-byte sniffing, 50 MB limit) and `GET /api/media/:id` (Range, ETag). Files in `data/uploads/YYYY/MM/<id>.<ext>`.
- **`apps/web`:**
  - React 19, Vite 8, Tailwind v4 (dark mode via `.dark` class; CSS variables in `src/styles.css`), TanStack Query 5, Zustand 5, Radix UI, lucide-react, React Router 7.
  - Import alias: `@/` → `apps/web/src`.
  - API calls through `src/lib/api.ts` (`api.get/post/patch/put/del/upload`, `ApiError`). Auth hooks: `useMe`, `useAuthConfig` in `src/lib/auth.tsx`. Toasts from `src/components/ui/toast.tsx`.
  - UI kit in `@/components/ui`: Button, IconButton, Input/TextField, Dialog, DropdownMenu (and `DropdownMenuPrimitive`), Tooltip, Avatar, Spinner, Kbd, Select, Tabs, Popover, ContextMenu, EmptyState, ThemeToggle, `cn`.
- **Editor:**
  - **Tiptap v3.35** (ProseMirror) and Yjs 13.6 via `@tiptap/y-tiptap`.
  - Cursor extension: `@tiptap/extension-collaboration-caret`. `TextStyle`, `Color`, `FontFamily`, `FontSize`, `LineHeight`, `BackgroundColor` from `@tiptap/extension-text-style`. StarterKit history option: `undoRedo`. Use `useEditor({ shouldRerenderOnTransaction:false })` with `useEditorState`. Import `BubbleMenu` and `FloatingMenu` from `@tiptap/react/menus`.
  - Shared schema in `packages/schema` (`getSchemaExtensions({collaboration:true, lowlightCodeBlock:true})`). Custom nodes: `video`, `audio`, `fileAttachment`, `pageBreak`, `footnote`, `inlineMath`, `blockMath`, `mention`. Marks: `comment`, `suggestionInsert`, `suggestionDelete`. Also `Indent` extension.
- **Contracts:** `packages/shared/src/index.ts` (zod v4) is **lead-owned and additive only**: never rename or remove anything. `docs/API.md` holds REST and web-module contracts. `docs/CONTRIBUTING-AGENTS.md` holds team rules. **Every agent must read all three.**
- **Y.Doc layout:**
  - `XmlFragment('default')` holds the document.
  - `Map('meta')` holds `title`, `commentsRev`, `versionRev`, `pageSetup`.
  - After comment mutation server bumps `meta.commentsRev`, clients refetch.
- **Commands:**
  - `pnpm typecheck`
  - `pnpm test`: Vitest, root `vitest.config.ts`. Server tests in `apps/server/test/*.test.ts` using `setup()` from `test/helpers.ts` (isolated temp DB + `register(name)` for user + cookie).
  - `pnpm e2e`: Playwright. Server on :4300, web on :5300 with mock AI. **No e2e spec files yet.**
  - Web build check: `pnpm --filter @inkwell/web exec vite build --outDir ../../.tmp/<name>-dist`. **Never build into default `dist`.**
  - Dev: `pnpm dev` (web :5173, API :4000).
- **Agent rules** (from CONTRIBUTING-AGENTS.md):
  - Do **not** run `pnpm install` or `pnpm add`; ask the lead.
  - Do **not** use ports 4000 or 5173. Agent N uses ports **430N / 530N**.
  - Edit only inside your write scope, and use Edit tool on shared files.
  - Production quality: strict TypeScript, accessible UI, lazy-load heavy libraries.
- **Chromium for PDF** already installed at `%LOCALAPPDATA%\ms-playwright\` (`chromium-1223`, `chromium-1255`, `chromium_headless_shell-1223/1255`). `playwright-core@1.65.2` expects revision 1255.
- **Production:** `NODE_ENV=production pnpm start` serves `apps/web/dist`, API and `/collab` on :4000.
- `data/inkwell.db` is the developer's live database (1 user, 3 docs). Migration 2 applies in place on next server start. It is additive.

---

## 4. Work Completed in Session 1 (Phase 0)

| File | Change |
|------|--------|
| `docs/research/m2-remaining-features.md` | **New.** Code audit; competitor research (Microsoft sharing page fetched; Google items marked (K) because help pages truncate); integration map; prioritized task list (N1–N6, L1–L7). |
| `docs/research/replication-plan.md` | Added "§2a M2 additions" table. |
| `packages/shared/src/index.ts` | Additive changes (§5.1). |
| `apps/server/src/db/migrations.ts` | **Migration 2** (§5.2). |
| `apps/server/src/lib/platform.ts` | **New.** `getSettings`, `saveSettings`, `domainAllowed`, `audit()`, `notify()` (email seam), `adminEmails`, `shouldBeAdmin`, `reconcileAdmins`. |
| `apps/server/src/lib/permissions.ts` | **Rewritten** (§5.3). |
| `apps/server/src/auth/session.ts` | `UserRow` has new columns. `toUser` adds `isAdmin`. `userFromToken` returns null for suspended users. Adds `requireAdmin()`. |
| `apps/server/src/auth/routes.ts` | Register blocked when `signupAllowed=false` (403). First or env-listed user becomes admin (`shouldBeAdmin`). Login returns 403 for suspended accounts, records `last_login_at`. Google OAuth respects suspension and signup policy. `/users/search` excludes suspended users. `/auth/config` returns `signupAllowed` and `pdf:true`. Registration audited. |
| `apps/server/src/routes/docs.ts` | `roleFor` became `accessFor(db,row,userId)`, mirroring `getDocAccess`: ignores expired grants, applies policy-capped link role, returns `via`. `toMeta(db,row,role,via)` adds `canShare`, `restrictDownload`, `editorsCanShare`, `via`, `pendingRequests` (only when caller can share). "Shared with me" filter now includes link docs user has opened. |
| `apps/server/src/lib/context.ts` | `LiveDocs` gains `refreshUser(userId)` and `stats()`. |
| `apps/server/src/collab/server.ts` | Implements `refreshUser` and `stats`. `refreshAccess` also drops connections of suspended/deleted users. |
| `apps/server/src/app.ts` | Calls `reconcileAdmins(db)` at startup. Registers **placeholder** modules `routes/access.ts`, `routes/notifications.ts`, `routes/storage.ts`, `admin/routes.ts`. Each currently exports empty `register`. |
| `apps/server/test/io.test.ts` | Invalid-format assertion now uses `rtf` because `pdf` is valid now. |
| `apps/server/package.json` | Added `playwright-core@1.65.2`, `katex@^0.16.22`, `jszip@^3.10.1`; lockfile updated. |
| `apps/web/src/collab/commentFocus.ts` | **Rewritten** to fix TS errors. Typed commands `focusComment(threadId,from,to)` and `clearCommentFocus()`; range maps through edits. |
| `apps/web/src/collab/index.tsx` | `export type { CollabSession, CollabStatus, PresenceUser }`, fixes isolatedModules. Stubs remain. |
| `apps/web/src/sharing/index.tsx` | **New placeholder** with fixed contracts: `ShareDialog`, `AccessGate`, `RequestEditAccessButton`, `NotificationsBell` (§6, agent E). |
| `apps/web/src/storage/index.tsx`, `storage/StoragePage.tsx` | **New placeholders**: `StorageMeter`, default-export page. |
| `apps/web/src/pages/admin/AdminPage.tsx` | **New placeholder.** |
| `apps/web/src/main.tsx` | Adds lazy routes `/admin/*` and `/storage`. |

**Verify first in next session:** run `pnpm typecheck` and `pnpm test`. Server typecheck was not re-run after final `app.ts` placeholder wiring, though those changes are trivial.

---

## 5. Contracts in Place (Use Them; Don't Break Them)

### 5.1 `packages/shared` additions

- `User.isAdmin?`
- `AuthConfig`: `signupAllowed?`, `pdf?`
- `DocMeta`: `canShare?`, `restrictDownload?`, `editorsCanShare?`, `via?: 'owner'|'direct'|'link'`, `pendingRequests?`
- `Collaborator.expiresAt?`
- `ShareRole` = `'editor'|'commenter'|'viewer'`
- `AccessRequest` `{id, docId, userId, name, email, avatarUrl, role, message, status, createdAt}`
- `SharingInfo` adds: `owner?`, `editorsCanShare?`, `restrictDownload?`, `requests?`, `canShare?`, `policy?{linkSharingAllowed, maxLinkRole, allowedShareDomains}`
- Schemas: `shareSchema` adds `expiresAt?`, `notify?`, `message?`. New: `updateGrantSchema {role?, expiresAt?}`, `docSettingsSchema {editorsCanShare?, restrictDownload?}`, `requestAccessSchema {role default viewer, message}`, `resolveRequestSchema {approve, role?}`, `transferOwnershipSchema {userId}`
- `DocAccessResponse` = `{access:'granted', doc}` | `{access:'none', requestable, pendingRequest|null}`
- Notifications: `NOTIFICATION_KINDS` (`share`, `access-request`, `access-resolved`, `mention`, `comment-reply`, `ownership`), `AppNotification`, `markNotificationsSchema {ids?, all?}`
- `StorageUsage` `{usedBytes, quotaBytes(0=unlimited), fileCount, byKind, largest[]}`
- Admin: `AdminSettings`, `DEFAULT_ADMIN_SETTINGS` (signup on, links on, maxLinkRole editor, any domain, 5 GB default quota), `AdminUser`, `AdminDoc`, `AdminStats`, `AuditEntry`, `Page<T>`
- Admin schemas: `adminSettingsSchema`, `adminUpdateUserSchema {isAdmin?, suspended?, quotaBytes?, name?}`, `adminTransferSchema {toUserId}`, `adminDeleteUserSchema {transferTo|null}`, `adminDocUpdateSchema {linkRole:null?, trashed?, ownerId?}`
- `EXPORT_FORMATS` now includes `'pdf'` and `'epub'`
- `PageSetup` adds: `orientation?`, `header?`/`footer?` (tokens `{page}`, `{pages}`, `{title}`, `{date}`), `pageNumbers?`, `differentFirstPage?`
- `PAGE_SIZES_IN`: inch dimensions for letter and a4

### 5.2 Migration 2 (DB)

- `users`: `is_admin`, `suspended_at`, `quota_bytes` (NULL = default), `last_login_at`
- `documents`: `editors_can_share` (default 1), `restrict_download` (default 0)
- `doc_permissions`: `expires_at`, `granted_by`
- `doc_media(doc_id, media_id, created_at, PK)`: backfilled from `media.doc_id`. Index `media_owner`.
- `access_requests(id, doc_id, user_id, role, message, status pending|approved|denied, created_at, resolved_by, resolved_at)`
- `notifications(id, user_id, kind, doc_id, actor_id, data JSON, read_at, created_at)`
- `audit_log(id, actor_id, action, target_type, target_id, target_label, data JSON, created_at)`
- `settings(key, value)`: admin policy stored as JSON under key `admin`

### 5.3 `lib/permissions.ts`

- `getDocAccess(db, docId, userId)` returns `{id, ownerId, title, trashedAt, role, via, canShare, editorsCanShare, restrictDownload}` or `null`. Rules:
  - Owner gets `'owner'`.
  - Otherwise role = max of **unexpired** direct grant and `effectiveLinkRole`. Link role capped by `settings.maxLinkRole`, null when `linkSharingAllowed=false`.
  - Trashed docs: owner-only.
  - **Admins get no implicit access.**
- `requireDocRole`: 404 when no access, 403 when role too low.
- `requireCanShare`
- `canDownload(a)`: editor+ always; others only when `!restrictDownload`.
- `isExpired`, `effectiveLinkRole`

---

## 6. Work Completed in Session 2

### Server-Side (All Complete, Typecheck Passes)

| Agent | Files Created/Modified | Status |
|-------|------------------------|--------|
| **Agent F (Admin)** | `apps/server/src/admin/routes.ts` (602 lines, 10 routes + audit), `apps/server/test/admin.test.ts` (14 tests) | ✅ Complete |
| **Agent E (Access/Sharing/Notifications)** | `apps/server/src/routes/sharing.ts`, `apps/server/src/routes/access.ts`, `apps/server/src/routes/notifications.ts`, tests (27 tests) | ✅ Complete |
| **Agent D (Storage/Export)** | `apps/server/src/routes/storage.ts`, `apps/server/src/routes/media.ts`, `apps/server/src/lib/mediaRefs.ts`, `apps/server/src/io/routes.ts` (import/export), `apps/server/src/io/docx.ts` (full rewrite), `apps/server/src/io/pdf.ts` (new), `apps/server/src/io/epub.ts` (new), `apps/server/src/collab/comments.ts` (with mention notifications) | ✅ Complete |
| **Agent B (Collab Server)** | `apps/server/src/collab/comments.ts` (mention parsing, notify) | ✅ Complete |

**Server typecheck: ✅ Passes. Tests: 108/108 passing.**

### Web-Side (Major Components Built)

| Component | Location | Status |
|-----------|----------|--------|
| **EditorPage.tsx** (full shell) | `apps/web/src/pages/editor/EditorPage.tsx` | ✅ Complete |
| **Collab Panels** | `apps/web/src/collab/CommentsPanel.tsx`, `VersionHistoryPanel.tsx`, `PresenceAvatars.tsx`, `SuggestionsPanel.tsx` | ✅ Complete |
| **Collab Index** | `apps/web/src/collab/index.tsx` (exports real components) | ✅ Complete |
| **AI Panels** | `apps/web/src/ai/AiBubbleItems.tsx`, `AiInlinePreview.tsx`, `AiCommandPalette.tsx`, `AiChatPanel.tsx` | ✅ Complete |
| **AI Index** | `apps/web/src/ai/index.tsx` (exports real components) | ✅ Complete |
| **Storage UI** | `apps/web/src/storage/StorageMeter.tsx`, `StoragePage.tsx`, `index.tsx` | ✅ Complete |
| **Sidebar Integration** | `apps/web/src/pages/home/Sidebar.tsx` (added `StorageMeter`) | ✅ Complete |
| **Header Integration** | `apps/web/src/pages/home/Header.tsx` (already has `NotificationsBell` + admin link) | ✅ Complete |

---

## 7. Session 3 Report (2026-12-04): Fixes Done

> Session 3 began with `pnpm typecheck` **already clean**: the old §7 TypeScript errors had been fixed by the end of session 2. Even so, **the editor did not work for a newly created document.** This section lists every cause found and fixed. All verification ran against isolated dev servers (API :4310, web :5310, data dir `.tmp/dev-s3-data`) with real Chromium via Playwright scripts in `.tmp/smoke/`.

### 7.1 Root causes of "new document has no working editor" (all FIXED)

| # | Problem | Fix | Files |
|---|---------|-----|-------|
| S3-0 | **Route param mismatch.** Router is `/d/:docId` (`main.tsx`), but EditorPage read `useParams().id`, which was always `undefined`. Every doc opened as "not found" or loaded forever. | EditorPage reads `docId`. | `pages/editor/EditorPage.tsx` |
| S3-1 | **Rules-of-Hooks violations.** `useEditor()` was called inside a `import('lowlight').then()` callback, so the editor was never created. `useEffect`/`useMetaValue`/`useCallback`/`useEditorUi` ran after early `return`s, which crashes React. Two competing loaders (a react-query hook and a manual `useEffect`) also fetched the same data. | **EditorPage fully rewritten** (~560 lines) as 3 layers. `EditorPage` resolves access through `fetchAccess` with react-query key `accessKey(docId)` and renders spinner / NotFound / `AccessGate` / shell. `EditorShell` resets `editorUi`, keeps `['doc-meta', docId]` (seeded from the access response) and calls `useCollab`. `EditorView` creates `useEditor` with `buildExtensions(...)` and a module-level `createLowlight(common)`, then renders the whole UI. | `pages/editor/EditorPage.tsx` |
| S3-2 | **Shell incomplete.** There was no MenuBar, FindBar, selection bubble, AI palette or inline preview, suggesting-mode wiring or live title; it used `prompt()`/`confirm()`, and it called APIs without the `/api` prefix. | The new EditorView renders: header (logo, title input bound to Y `meta.title` and `PATCH /api/docs/:id`, star, save status driven by provider `unsyncedChanges` and status, MenuBar, PresenceAvatars with follow-user, Version history, Comments toggle, RequestEditAccessButton, Share button with `canShare`, NotificationsBell, account menu with theme/admin/sign-out). Below the header: Toolbar, Outline, canvas with FindBar, and a page sized by CSS vars from `normalizePageSetup(meta.pageSetup)` (size, orientation, margins, header/footer tokens, page numbers, pageless, zoom). Then FootnotesSection, a lazy side panel (Comments / Suggestions / AI chat), StatusBar, BubbleMenu (comment + `AiBubbleItems`), `AiInlinePreview` + `AiCommandPalette` (only when AI is enabled and the doc is editable), EditorDialogs, lazy VersionHistoryPanel and a Radix trash-confirm Dialog. Behaviour: copy/cut/print are blocked when restricted, Mod+S / Mod+P / Mod+Alt+Shift+H work globally, `?share=1` opens Share, an open comment composer opens the comments panel, mode ↔ `applySuggestionMode`, and re-auth refetches meta/access. Page count is measured with a ResizeObserver. | `pages/editor/EditorPage.tsx` |
| S3-3 | **No editor stylesheet.** `styles.css` points to `src/editor/editor.css`, which didn't exist, so every `ink-*` class was unstyled. | A subagent wrote **`apps/web/src/editor/editor.css`** (~2950 lines). It covers every `ink-*` class in editor/collab/ai, the layout classes (`ink-editor-page`, `__header`, `__title`, `__save-status`, `__body`, `__canvas`, `__page` using `--page-w/--page-h/--m-*`, `__page--pageless`, `__page-header/footer`, `__sidepanel`, `__bubble`, `--restricted`), full ProseMirror typography, lowlight tokens, tables, task lists, carets, find/AI/suggestion/comment decorations, print, dark mode and reduced motion. It also wrote **`apps/web/src/storage/storage.css`**, imported from `StorageMeter.tsx` and `StoragePage.tsx`. EditorPage imports `@/editor/editor.css`. Measured layout: Letter page 816×1056 px, 96 px (1 in) padding, 340 px side panel, no body scroll. | `editor/editor.css`, `storage/storage.css`, 2 storage TSX imports |
| S3-4 | **Missing `/api` prefix.** `CommentsPanel` and `VersionHistoryPanel` called `/docs/...` (the `api` helper adds no prefix), so they got 404s. | Both now call `/api/docs/...`. A grep finds no non-`/api/` calls left in `apps/web/src`. | `collab/CommentsPanel.tsx`, `collab/VersionHistoryPanel.tsx` |
| S3-6 | **Menus and toolbar dropdowns never opened.** `MenuTrigger` (MenuBar) and `DropTrigger` (Toolbar) were Radix `asChild` triggers but didn't forward the ref or the injected props/handlers. | Both are now `forwardRef` components that spread `...rest`. Verified: File menu (11 items), Download submenu (6 formats), Paragraph style, Font and Zoom all open. | `editor/MenuBar.tsx`, `editor/Toolbar.tsx` |
| S3-9 | **Live viewer→editor upgrade left the editor locked.** The server closed the socket (code 4000), the client reconnected and the role came back as `editor`, but EditorView had forced `mode='viewing'` and never switched back. | A `prevCanEdit` ref: when `canEdit` goes false→true, set mode to `editing` and show the toast "You can now edit this document". | `pages/editor/EditorPage.tsx` |

### 7.2 Verified working (browser, real Chromium, zero console errors, zero 4xx/5xx)

Scripts are in `.tmp/smoke/`: `smoke.mjs`, `layout.mjs`, `menu.mjs`, `features.mjs`, `live.mjs`, `slash.mjs`, `esc.mjs`. They expect API on :4310 and web on :5310 (see §12 for how to start them).

- Register → create doc → editor mounts with `contenteditable=true` → type → toolbar Bold → Mod+Alt+1 heading → "Saved to Inkwell" → reload → content persists → server TXT export contains the text.
- Slash menu (`/table`, `/heading`; the query does not allow spaces), table insert, image upload through Insert → Image → Upload (src becomes `/api/media/<id>`), comment thread via Mod+Alt+M.
- Downloads from the File menu: **PDF** (`%PDF-`, real server Chromium), **DOCX** (`PK`), **EPUB** (`PK`), **MD**, **HTML**, **TXT**, all with content.
- `PUT /api/docs/:id/link {role:'viewer'}` → a second user opens the link under their own account and gets read-only → owner grants editor → the second user's open tab becomes editable **without reload** → their edits appear in the owner's tab in real time.
- Comments panel, version history (named version shown), Share dialog (needs **two** Escapes: the first one closes the tooltip on the auto-focused button; this is expected Radix behaviour).
- `pnpm typecheck` clean (4 projects). `pnpm test` **108/108** (see 7.3 for the TEMP workaround).

### 7.3 Environment notes discovered

- **Vitest EPERM on Windows temp.** In the sandbox, `%TEMP%` can't be written (`mkdir ...\Temp\...\ssr`). Before running tests: `$env:TEMP=(Resolve-Path .tmp/tmpdir).Path; $env:TMP=$env:TEMP` (create `.tmp/tmpdir` first). This is documented in README.
- **Vite 8 allows one dev server per project** (`vite:command-lock`). `pnpm e2e` fails with "Found another Vite dev process" if any other `vite` from this repo is running, such as :5173 or the :5310 smoke server. Stop them first, or pass `--bypass-lock`.
- `localhost` resolves to `::1` first. Vite listens on `::1`, the API on `0.0.0.0`; both work through `http://localhost:<port>`.
- The model used in session 3 could not view images, so the screenshots in `.tmp/smoke/*.png` were never inspected visually. **Next session: open them, or visit the editor in a browser, for a visual QA pass** (see §8 V1).

### 7.4 Docs updated (S3-12, DONE by subagent)

- `docs/API.md`: rewritten with a conventions section (cookie, error shape, 404 vs 403, rate limits) and every M2 route with role, schema, response and status codes. Also covers export details, quotas, audit actions, realtime (close code 4000) and the Y.Doc layout.
- `README.md`: "What's new in M2", production steps, Chromium for PDF, full env table (`ADMIN_EMAILS`, `PDF_CHROMIUM_PATH`, `AI_MOCK`, …), the Windows TEMP workaround, e2e instructions.
- `.env.example`: all used env vars, commented.

### 7.5 E2E spec rewritten (S3-11, WRITTEN, NOT YET RUN GREEN)

`e2e/editor.spec.ts` was replaced with 4 self-contained tests that seed data through the API and drive the real UI:
1. **editor**: register through `/register` → "New document" → type → bold → H1 → `/table` → image upload → "Saved" → reload → all persists.
2. **export**: DOCX/EPUB magic bytes; MD/HTML/TXT contain the text; PDF is `%PDF-` or 501 `{fallback:'print'}`.
3. **sharing**: link viewer → visitor read-only → "Request edit access" popover (`getByLabel('Message to the owner')`, "Send request") → owner approves via `PATCH /api/docs/:id/access-requests/:rid {approve:true, role:'editor'}` → visitor becomes editable live → realtime edit reaches owner → owner removes link and grant → visitor goes back to read-only live.
4. **admin**: admin account `e2e-admin@e2e.test` (`playwright.config.ts` now sets `ADMIN_EMAILS: 'e2e-admin@e2e.test'`) → `GET /api/docs/<private>` returns 404 for the admin → `/admin` heading visible → `PATCH /api/admin/users/:id {suspended:true}` → suspended user redirected to `/login` → audit has `user.suspend`.

**Status:** the first `pnpm e2e` run failed only because of the Vite lock (the :5310 dev server was still running). The second run was interrupted by the user. **It has not been seen green yet.**

---

## 7b. Session 5 status (2026-12-05) — in progress

- Verified at start: typecheck clean, `pnpm test` 118/118. Confirmed N1 (storage `/api` + `DELETE /api/media/:id`), N2 (VersionHistoryPanel rewrite) and N3 (no static re-exports of lazy panels) had landed in S4.
- User decision: **no git commits** (C5 closed as "no").
- Session 5 model also has **no image input**; visual QA stays DOM/ARIA-based (`.tmp/smoke/layout-audit.mjs`, `.tmp/smoke/narrow.mjs`). V1 pixel review still needs a human or image-capable model; screenshots in `.tmp/visual5/`.
- Delegated in parallel (S5): *export-quality* (PDF/EPUB on `render.ts` + `MediaFiles` access checks, DOCX Word headers/footers PAGE/NUMPAGES, A5/A6 tests), *access-verify* (A2, A4, V5, plus CommentsPanel XSS + real @-mention picker — see N7), *admin-ai-verify* (A3 admin UI, V6 AI UI).
- Dev pair for lead: API :4310 (`DATA_DIR=.tmp/dev-s5-data`, `ADMIN_EMAILS=admin@dev.test`), web :5310. Agents use 4321/5321 and 4322/5322.

## 8. Remaining Work — Ordered Plan for Session 4+

> Goal: a **complete product** with all M2 functionality. Work top to bottom, tick items in this file as you go, and add new findings under §8.9.

### 8.1 Run and fix E2E (first)
- [x] **E1** Make sure nothing listens on 4300/5300/5310/5173 and no repo `vite` process is running. Then: `$env:TEMP=(Resolve-Path .tmp/tmpdir).Path; $env:TMP=$env:TEMP; pnpm e2e`. *(S4: ran; 3/4 failed initially.)*
- [x] **E2** Fix failures. **S4 result: `pnpm e2e` 4/4 green (45 s).** Fixes: (1) `getByLabel('Password')` also matched the "Show password" button → `{ exact: true }`; (2) `RequestEditAccessButton` had a fixed `aria-label="Request edit access"` that overrode the visible "Edit access requested" text (a11y bug: label ≠ visible text, WCAG 2.5.3) → removed the aria-label; (3) admin console h1 is "Overview" → test asserts it and navigates to Users and sees the target's email; (4) after full revocation the visitor's tab correctly drops to the AccessGate ("You need access"), like Docs → assertion changed. Original notes:
  - Test 1: the home "New document" button name (`HomePage.tsx:669/694` show the text "New document"; confirm it's a `button`, not a link). After register, the URL assertion is `/\/$/`.
  - Test 3: the approve PATCH body must match `resolveRequestSchema {approve, role?}`. Check whether `RequestEditAccessButton` returns null for link visitors (it renders only for viewer/commenter roles, which is correct here).
  - Test 3 end: after removing the link and grant the visitor has **no access at all**, so the server drops the socket and the client may show an error toast instead of read-only. If so, assert on `session.error` text or AccessGate instead of `contenteditable=false`.
  - Test 4: the `/admin` heading text, and whether the suspended user's `/api/auth/me` returns `user:null` (`userFromToken` returns null for suspended users, so `RequireAuth` should redirect).
- [x] **E3** *(S4: done as a server test in `io-import.test.ts`, see §8.2.)* Add the export round-trip check from acceptance criteria: upload the DOCX exported by Inkwell through `POST /api/import` and assert that image, video, math and page setup survive (server tests may already cover this; check `apps/server/test/io*.test.ts`).

### 8.2 Server bugs found by the docs subagent in `apps/server/src/io/routes.ts` (MUST FIX — data loss)
> **S4: B1–B4 and E3 DONE** (subagent *import-bugs*). New `lib/mediaStore.ts` (shared sniff/stage/write-all-or-nothing/insert+link), two-phase import (parse without side effects → quota check (413 `details:{usedBytes,quotaBytes}`) → one transaction for doc+media+doc_media, file cleanup on failure), single Y encode, exact id replacement, 200 MB unpacked cap (zip-bomb guard). E3 found and fixed **DOCX export bugs**: page setup was hard-coded Letter portrait; landscape was double-swapped; video/audio/PDF were mislabelled as png; WebP/AVIF were missing; there was no media read check. New `apps/server/test/io-import.test.ts` (4 tests). `pnpm test` 118/118. Follow-ups (PDF pageSetup normalisation + A6 test, PDF/EPUB media read check, real Word headers/footers with PAGE/NUMPAGES fields, proper media file extensions, EMF/WMF placeholders instead of silent drop) were sent back to the same subagent.
- [x] **B1 Imported media is garbage-collected.** On Inkwell DOCX re-import (and for images that mammoth extracts from foreign DOCX), media rows are created but **never linked in `doc_media`** to the new doc. The orphan sweep deletes unlinked media after 24 h, so imported images disappear unless the doc is opened and saved within that window. **Fix:** after creating the doc, insert `doc_media(doc_id, media_id, created_at)` for every imported media id (or call the existing helper in `lib/mediaRefs.ts` that syncs refs from the Y state). Add a server test: import, run the orphan sweep with "now + 25 h", check media still exist.
- [x] **B2 Wrong MIME type and storage path on import.** The stored MIME is the bare extension (`png`, not `image/png`), and files go to the uploads root instead of `data/uploads/YYYY/MM/`. **Fix:** reuse the same storage helper as `routes/media.ts` (magic-byte sniffing, `YYYY/MM` path, proper MIME). Test: `GET /api/media/:id` on imported media returns `content-type: image/png`.
- [x] **B3 No quota check on import.** Imported media bypasses the per-user quota (413). **Fix:** sum the incoming media sizes and run the same quota check as upload before writing; return 413 `{usedBytes, quotaBytes}`. Add a test.
- [x] **B4 (minor) Double Y.Doc encode** when restoring `pageSetup` on import. Set meta in the same doc before encoding once.

### 8.3 Visual / UX QA of the editor (not yet done; the model had no image input)
- [ ] **V1** Open `http://localhost:5310/d/<id>` (or the e2e dev server) and check light and dark mode: header, menubar, toolbar pill, page shadow, outline, side panels, bubble menu, slash menu, find bar, status bar, dialogs (page setup, link, equation, media URL, word count, shortcuts, import), version history overlay, AI palette/chat (AI mock), comments composer and threads, presence avatars, storage page and sidebar meter, admin console.
- [x] **V2** *(S4 done: comment-focus decoration from the thread's marks + caret-in-comment activates thread + click on thread card highlights anchor; Title style removed (was unreachable, H1 in disguise; real Title/Subtitle needs a schema attr → §8.9 N4); FindBar in sticky `.ink-find-dock`. suggestion-focus skipped: no focus concept.)* Things the CSS subagent flagged as guesses or unused hooks:
  - `commentFocus.ts` keeps state but **adds no decoration**, so clicking a thread doesn't highlight its anchor. **Fix:** add a ProseMirror decoration (`Decoration.inline(from, to, {class:'comment-focus'})`) in `commentFocus.ts`; the CSS already styles `.comment-focus` and `.comment-anchor.is-active`.
  - `suggestionMode.ts` adds no focus decoration; add `.suggestion-focus` the same way (optional).
  - The "Title" block style is really H1; `p.title` CSS is speculative. Decide whether to add a real Title style or remove it.
  - `.ink-find` is absolutely positioned; the canvas is `position: relative`, but **it scrolls**, so the find bar scrolls away. Consider `position: sticky; top: 0` on a wrapper.
- [x] **V3** *(S4 done: `collab/useCommentCount.ts`, badge + `aria-label="Comments (N open)"`.)* The comments header button has no open-thread count badge. `integrations.ts useCommentCount` falls back to null. Implement `useCommentCount(docId, meta)` in collab: query `/api/docs/:id/comments`, count unresolved threads, refetch on `meta.commentsRev` change. Then show the count in EditorPage.
- [x] **V4** *(S4 done: dashed guide every page height; off in pageless/print.)* Page view is a **single tall page**. Header/footer bands show page 1 only, and the page count is estimated (`scrollHeight / page height`). True pagination is out of scope (§9), but add visible page-break guide lines every page-height (CSS `repeating-linear-gradient` on `.ink-editor__page`) so users see page boundaries the way Docs shows them.
- [ ] **V5** `RequestEditAccessButton` remembers "requested" in a module-level `Set` and never learns about approval or denial. Since the editor now upgrades live, this is fine for approval. Verify that a denial shows the notification (NotificationsBell `access-resolved`).
- [ ] **V6** Check the AI bubble actions with `AI_MOCK=1`: `AiBubbleItems` → `runAi` → inline preview accept/discard; Mod+J palette; AI chat panel insert. The AI UI was built in session 2 but has **never been run in a browser**.
- [x] **V7** *(S5 done: fit-to-width page scale — `store.fitScale` + `useEffectiveZoom()` = min(user zoom, canvas width / page width), measured by ResizeObserver on the canvas; status bar shows the fitted %; image resize uses effective zoom. Header: ≤900px moves presence + history into a "More actions" overflow menu and hides save status; ≤600px the menubar scrolls horizontally and Share collapses to its icon (still `aria-label="Share"`). Layout audit: no page cut-off at 768/390.)* Mobile/narrow widths: the header has many buttons, so check at 1024/768 px and hide the presence avatars, history and comments buttons behind an overflow if they wrap.

### 8.4 Acceptance-criteria verification still outstanding (from §8.5 of old plan)
- [x] **A1** *(S5 PASS: `.tmp/a1/a1.mjs` — image in doc → duplicate → trash + permanent delete original → `GET /api/media/:id` 200 image/png; `/api/storage` usage; /storage lists file; sidebar meter present. `.tmp/a1/quota.mjs` — admin sets quota 10 B → editor Insert→Image→Upload shows toast "Couldn't upload big.png: Storage full — you've used 0 B of 10 B". Orphan GC is on a timer in routes/storage.ts.)* **Storage:** duplicate doc → delete original → media still served (doc_media of the copy). Quota 413 visible as a toast in the editor upload flow. Storage page lists files; sidebar meter shows usage. Orphan collection runs.
- [ ] **A2 Access:** commenter link role; "editors can share" OFF prevents an editor from opening Share (the button should be disabled — `canShare` from DocMeta); "restrict download" hides Download/Print/Copy for viewers and the server returns 403 on export; grant expiry downgrades live; ownership transfer via Share dialog; link-opened docs appear in Home → "Shared with me".
- [ ] **A3 Admin UI end-to-end in the browser:** users table (suspend, role, quota, revoke sessions, transfer, delete with transfer), docs table (metadata only, disable link, trash, change owner), policy panel (signup off blocks register with 403, link sharing off, max link role, domain allowlist), audit log paging. Last admin is protected (409).
- [ ] **A4 Notifications:** share, access-request, access-resolved, mention (`@` in a comment), comment-reply, ownership. All appear in the bell with correct deep links to `/d/:id`.
- [ ] **A5 DOCX:** open the exported `.docx` in Word/LibreOffice (manual) and confirm images are native and video/audio/PDF attachments are embedded with placeholders. Re-import is lossless (math, video, audio, attachments, page setup, footnotes).
- [ ] **A6 PDF:** page size A4/Letter, landscape, margins, header/footer tokens and page numbers render in the PDF. Check with `pdf-parse`, or by hand.
- [x] **A7** *(S5: no matches.)* `grep -r "stub(" apps/web/src` → no results (true as of session 3; re-check).

### 8.5 Production build and smoke (S3-13)
- [x] **P1** *(S5: builds in ~3 s, no chunk-size or INEFFECTIVE_DYNAMIC_IMPORT warnings; largest chunks editor 410 kB, collab 337 kB, EditorPage 306 kB, react 304 kB, katex 259 kB — all < 900 kB.)* `pnpm --filter @inkwell/web exec vite build --outDir ../../.tmp/web-dist`: must succeed (editor.css is now in the editor chunk; check the bundle size warnings, limit 900 kB).
- [ ] **P2** Real build `pnpm --filter @inkwell/web build` (writes `apps/web/dist`; allowed for the production smoke). Then `$env:PORT='4400'; $env:NODE_ENV='production'; $env:DATA_DIR='./.tmp/prod-data'; pnpm start` and run `.tmp/smoke/smoke.mjs` with `BASE=http://localhost:4400` (the WebSocket `/collab` is on the same port in production).
- [ ] **P3** Don't touch `data/inkwell.db` (the developer's live DB) during tests; always set `DATA_DIR` under `.tmp`.

### 8.6 Cleanups
- [x] **C1** *(S4 done)* `apps/web/src/editor/integrations.ts` adapters are now unused by EditorPage except `applySuggestionMode`. Keep the file but delete dead `pick` exports once nothing imports them (grep first).
- [x] **C2** *(S4 done)* `apps/web/src/collab/useCollab.ts` has a dead `_unused()` function, so remove it. `StatusBar.tsx` and others contain literal `·`, which is correct UTF-8 (the console shows mojibake only).
- [x] **C3** *(S4 done)* `vite.config.ts` uses `__dirname`; switch to `import.meta.dirname` to silence the Vite 8 warning.
- [ ] **C4** Move the useful `.tmp/smoke/*.mjs` checks into the e2e suite or delete them once e2e covers them.
- [x] **C5** *(S5: user chose no commits.)* Git: the repo has **no commits** and everything is untracked. Ask the user whether to make an initial commit before more large edits (recommended).

### 8.7 Final gate (= §15 Success Definition)
`pnpm typecheck` clean · `pnpm test` ≥108 green (+ new B1–B3 tests) · `pnpm e2e` 4/4 green · production smoke passes · all §8.4 items ticked. Then mark the persisted goal complete.

### 8.9 New findings (append here)
- **N1 (S4, FIXED)** Storage page crashed (`/storage` → "Cannot convert undefined or null to object") and the sidebar StorageMeter never rendered: both called `api.get('/storage')` without `/api`. The §7 grep only looked for `/docs`. Delegated to subagent *storage-ui* together with: page chrome, accessible preview dialog, and a real **Delete** (new `DELETE /api/media/:id`, owner only, 409 if still linked to a doc).
- **N2 (S4)** Version history panel was broken: expected {html} but the server returns {json}; used non-existent fields (isAuto, size); offered Delete with no server route; prompt()/confirm(); a useEffect depending on a mutation object (re-fires each render); no Escape/focus trap. Delegated to subagent *versions-ui* for a rewrite.
- **N3 (S4)** Build warns `[INEFFECTIVE_DYNAMIC_IMPORT]`: side panels are `lazy()` in EditorPage but also statically re-exported from `collab/index.tsx` / `ai/index.tsx`, so they're in the main editor chunk. Fix: import lazily from the concrete files and drop the static re-exports that EditorPage doesn't need.
- **N4 (S4, deferred)** Real Title / Subtitle paragraph styles (Docs has them) need a paragraph attribute in packages/schema + DOCX/HTML mapping.
- **N5 (S4)** Layout audit (`.tmp/smoke/layout-audit.mjs`, DOM-based since the model can't see images): at ≤768 px the 816 px page is cut off horizontally (no fit-to-width zoom); at 390 px the header's menubar overlaps the right-hand buttons. Low-contrast: avatar initials "A" (3.56:1 light) and the "Group documents into folders." hint (3.12:1). ? V7.
- **N7 (S5, delegated to access-verify)** `CommentsPanel.tsx` rendered comment bodies with `dangerouslySetInnerHTML` (stored XSS by any commenter) and its "Mention" button inserted a literal `@{user-id}`, so @mentions were impossible from the UI. Fix: text rendering + real @ people picker.
- **N8 (S5, delegated to export-quality)** `pdf.ts`/`epub.ts` read media with **no access check** (exporter could inline media from docs they can't read), used `require.resolve` in ESM (KaTeX CSS silently missing), EPUB nav ids didn't match headings, math not rendered in EPUB, PDF page setup built by hand in routes.ts.
- **N6 (S4)** a11y: `RequestEditAccessButton` had an `aria-label` different from its visible text (WCAG 2.5.3). Fixed.

## 9. Out of Scope (Deferred to M3)

- SMTP email: only `notify()` seam exists.
- SSO/SAML.
- Password-protected links and per-link expiry. Per-user grant expiry **is** in M2.
- ODT and RTF export.
- True pagination inside editor: editor approximates; PDF, DOCX, print are exact.
- Postgres and S3 adapters.
- Separate `.inkwell` bundle format.

---

## 10. Competitor Implementation Notes (For Reference)

### Google Docs (Link Sharing + Access Requests)
- **Link sharing:** Three roles (Viewer, Commenter, Editor). Default: Viewer. Owner can set "Anyone with the link" to any role. Admin can disable link sharing or cap max role via Workspace admin console.
- **Access requests:** "Request access" button for viewers/commenters. Owner gets email + in-app notification. Can approve with role selection. Once approved, user's open tab gets write access **without reload** (WebSocket message).
- **Editors can share:** Toggle in Share dialog (gear icon). When off, editors cannot add people or change link settings.
- **Restrict download/print/copy:** Checkbox in gear menu. When on, viewers/commenters see no Download/Print/Copy in File menu, and Ctrl+P, Ctrl+C, Ctrl+X are blocked.

### Word Online / OneDrive
- Similar link sharing model but with "Anyone with the link" + expiry date + password (M3).
- Real-time co-authoring with presence (colored cursors, names).
- Version history with named versions and restore.
- Comments with @mentions, resolve/reopen.

### Notion
- Page-level sharing with granular roles.
- Link sharing with role + expiry.
- Comments are block-anchored, not text-anchored.

### Our Implementation Matches Google Docs (D1) + Adds:
- Per-user grant expiry (M2)
- Admin metadata-only model (D4)
- Live role upgrade/downgrade via WebSocket close code 4000
- Access requests with in-app notifications (no email yet)
- Restrict download enforced on export endpoints (403)

---

## 11. Token & Cost Guidance for Next Session

- **Read only this file.** §7 is what's done, §8 is the ordered to-do list. Don't re-read research docs or `HANDOFF-M2.md`.
- Good delegation splits for subagents:
  - (a) §8.2 server import bugs B1–B4, with tests;
  - (b) §8.3 V2/V3 (comment-focus decoration and comment count);
  - (c) §8.4 A3 admin UI browser checks.
  - Keep e2e (§8.1) and the production smoke (§8.5) with the lead, because both need exclusive ports and the Vite lock.
- Use Playwright scripts (pattern in `.tmp/smoke/*.mjs`, which `import { chromium } from '@playwright/test'`) for fast browser checks without the full e2e harness.

---

## 12. Quick Start for Next Session

```powershell
cd "C:\Users\arnav.jade\Documents\Trial Repos\Codex trial"
New-Item -ItemType Directory -Force .tmp/tmpdir | Out-Null
$env:TEMP=(Resolve-Path .tmp/tmpdir).Path; $env:TMP=$env:TEMP   # Vitest/Playwright EPERM workaround

pnpm typecheck          # expect clean (it was at the end of session 3)
pnpm test               # expect 108/108

# E2E (§8.1). Nothing may listen on 4300/5300 and no other repo vite may run (Vite 8 lock):
Get-NetTCPConnection -State Listen | ? { $_.LocalPort -in 4300,5300,4310,5310,5173 }
pnpm e2e

# Manual dev pair for browser checks (run each as a background job):
#   API: $env:PORT='4310'; $env:WEB_ORIGIN='http://localhost:5310'; $env:DATA_DIR='./.tmp/dev-s3-data'; $env:AI_API_KEY=''; $env:AI_MOCK='1'; $env:LOG_LEVEL='warn'; node e2e/start-server.mjs
#   Web: $env:INKWELL_API='http://localhost:4310'; pnpm --filter @inkwell/web exec vite --port 5310 --strictPort
#   Then: node .tmp/smoke/smoke.mjs ; node .tmp/smoke/features.mjs ; node .tmp/smoke/menu.mjs
#   (stop both before pnpm e2e)

# Production (§8.5)
pnpm --filter @inkwell/web build
$env:PORT='4400'; $env:NODE_ENV='production'; $env:DATA_DIR='./.tmp/prod-data'; pnpm start
```

---

## 13. File Pointers for Key Components

| Component | Path |
|-----------|------|
| Editor page (rewritten in S3) | `apps/web/src/pages/editor/EditorPage.tsx` (EditorPage → EditorShell → EditorView) |
| Editor styles (new in S3) | `apps/web/src/editor/editor.css`; storage: `apps/web/src/storage/storage.css` |
| Editor chrome | `apps/web/src/editor/MenuBar.tsx`, `Toolbar.tsx`, `FindBar.tsx`, `StatusBar.tsx`, `Outline.tsx`, `dialogs/*`, `ui/primitives.tsx` |
| Extensions | `apps/web/src/editor/extensions/index.ts` (`buildExtensions`), `slashCommand.tsx`, `mention.tsx`, `shortcuts.ts`, `findReplace.ts` |
| UI state | `apps/web/src/editor/store.ts` (`useEditorUi`, `editorUi()`) |
| Collab | `apps/web/src/collab/useCollab.ts`, `CommentsPanel.tsx`, `VersionHistoryPanel.tsx`, `PresenceAvatars.tsx`, `SuggestionsPanel.tsx`, `suggestionMode.ts`, `commentFocus.ts` |
| AI | `apps/web/src/ai/*` (`AiExtension`, `controller.ts`, panels) |
| Sharing UI | `apps/web/src/sharing/ShareDialog.tsx`, `AccessGate.tsx`, `RequestEditAccess.tsx`, `NotificationsBell.tsx`, `common.ts` |
| Storage UI | `apps/web/src/storage/StorageMeter.tsx`, `StoragePage.tsx` |
| Admin UI | `apps/web/src/pages/admin/AdminPage.tsx` + panels |
| Server export/import | `apps/server/src/io/routes.ts` (**bugs B1–B4**), `docx.ts`, `pdf.ts`, `epub.ts` |
| Server access/sharing | `apps/server/src/routes/access.ts`, `sharing.ts`, `notifications.ts`, `lib/permissions.ts` |
| Server realtime | `apps/server/src/collab/server.ts` (`refreshAccess` → close 4000) |
| Server admin | `apps/server/src/admin/routes.ts` |
| Contracts | `packages/shared/src/index.ts` |
| E2E | `e2e/editor.spec.ts` (rewritten S3), `playwright.config.ts` (ADMIN_EMAILS added), `e2e/start-server.mjs` |
| Smoke scripts | `.tmp/smoke/*.mjs` |
| API docs | `docs/API.md` (rewritten S3) |

---

## 14. Known Issues to Watch

The old items 1–6 (EditorPage TypeScript errors) were **all resolved** by the session-3 rewrite. Current watch list:

1. **Radix `asChild` triggers must `forwardRef` and spread props.** A custom component passed as `trigger=` to `EdMenu`/`Menu`/`Popover` that doesn't will silently never open (this was the cause of S3-6).
2. **All `api.*` calls need the `/api` prefix**; the helper doesn't add it.
3. **The router param is `docId`** (`/d/:docId`).
4. **Imported media can be lost** after 24 h (B1). Fix before any real import use.
5. **Vite single-instance lock**: one repo `vite` at a time.
6. **Windows TEMP EPERM**: set TEMP/TMP to `.tmp/tmpdir`.
7. **Never** run tests against `data/inkwell.db`; always set `DATA_DIR` under `.tmp`.
8. The Share dialog auto-focuses a button with a tooltip, so the first Escape closes the tooltip and the second closes the dialog. Keep this in mind in tests.
9. Slash-command queries don't allow spaces (`allowSpaces:false`): type `/heading`, not `/heading 2`.

---
## 15. Success Definition

**Session is successful when:**
- `pnpm typecheck` → all 4 projects clean
- `pnpm test` → 108+ tests pass (including new ones for PDF/EPUB/DOCX round-trip, admin, access)
- `pnpm e2e` → all 4 flows pass
- `grep -r "stub(" apps/web/src` → no results
- Production build succeeds and serves on :4000
- All §8 acceptance criteria verified manually or via E2E

**Then mark the persisted goal complete.**

---

*End of Handoff Document. Good luck!*
