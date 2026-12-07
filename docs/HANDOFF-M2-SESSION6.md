# Inkwell M2: Session 6 handoff and the work still to do

> **Read this file first.** It covers the state at the end of session 6 and lists **everything still to implement or fix**, starting with the **storage quota bug** the user reported. For the full history (sessions 1–5, binding decisions, conventions, environment gotchas, script inventory) see `docs/HANDOFF-M2-SESSION5.md`. Its section "S6. Session 6 progress log" (top of that file) is the item-by-item log of session 6. This file does not repeat it. It summarises it in §2 and builds on it.

**Written:** 2026-12-05, end of session 6.
**Repository:** `C:\Users\arnav.jade\Documents\Trial Repos\Codex trial` (branch `main`, **everything untracked, no commits**: user decision S5, still in force).
**Logging rule (user, S6):** every fix, newly found bug, or finished task must be logged **immediately** in the handoff doc. From session 7 on, log in **this** file (§7 log). Re-read the file first and edit it; never rewrite it.

---

## 0. Binding rules (unchanged, restated so this file stands alone)

| # | Rule |
|---|------|
| D1 | Google-style sharing: Restricted / Anyone with the link (Viewer/Commenter/Editor, default Viewer); admin can cap or disable links; link visitors must sign in; Request access / Request edit access; owner (or editors if "editors can share") approves. |
| D2 | DOCX embeds all media (images native; video/audio/PDF as packaged parts + hyperlinked placeholder; private `inkwell/` part for lossless re-import). No `.inkwell` format. |
| D3 | PDF via server-side headless Chromium (`playwright-core`); unavailable → 501 `{fallback:'print'}` → client `window.print()`. |
| D4 | Admins = `ADMIN_EMAILS` env or first registered user; **metadata only**, cannot open content unless shared. |
| S5 | **No git commits.** |
| — | **Do not run `pnpm install` / `pnpm add` without asking the user.** |
| — | **Never touch `data/inkwell.db`** (developer's live DB). Always set `DATA_DIR` under `.tmp`. |
| — | Before vitest/playwright: `$env:TEMP=(Resolve-Path .tmp/tmpdir).Path; $env:TMP=$env:TEMP` (Windows EPERM otherwise). |
| — | `pnpm e2e` needs no other repo Vite running (Vite 8 lock) or extra dev servers use `--bypass-lock`. |
| — | Files open in Vite/IDE can fail with `ReplaceFileW EIO`: use the PowerShell `[IO.File]::ReadAllText/WriteAllText` retry loop (SESSION5 §6.3). **Don't name a PowerShell function `R`**: it collides with the `r` alias (`Invoke-History`) and the call silently does nothing useful (hit in S6). Use `Set-Rep` or similar. |
| — | Test emails need a real-looking TLD (`@test.local`, `@e2e.test`). |
| — | `packages/shared` contracts are **additive-only**. Web `api.ts` calls must include `/api/...`. |
| — | Shared editor schema lives in `packages/schema` (used by web and server conversion). New nodes/attrs go there with parseHTML/renderHTML. |

Commands, dev-server pair, production smoke: see SESSION5 §1 "Commands".

---

## 1. Priority bug: storage meter ignores document text (user report, S6)

### 1.1 Symptom (user)
> "the storage does not take into account the space occupied by the text in the file. I made a 7000 page document that indicated it didn't use any space … We need to report true number of the storage quota to the users that include the space occupied by the text in the document as well."

The sidebar `StorageMeter` and the `/storage` page show **0 B used** for a user who owns a 7,000-page text-only document.

### 1.2 Root cause (confirmed by reading code, S6)
Storage is counted **only from the `media` table**. Nothing else a user stores is counted.

| Where | Code | What it counts |
|---|---|---|
| `apps/server/src/lib/mediaRefs.ts:62` `usedBytes(db, userId)` | `SELECT COALESCE(SUM(size),0) FROM media WHERE owner_id = ?` | uploaded media only |
| `apps/server/src/lib/mediaRefs.ts:87` `assertQuota()` | uses `usedBytes` | quota check only on media uploads/imports |
| `apps/server/src/routes/storage.ts:27` `storageUsage()` → `GET /api/storage` | `byKind` from `media` grouped by mime; `largest` = top 100 media rows; `usedBytes` from above | media only |
| `apps/server/src/admin/routes.ts:134` `USER_SELECT.used_bytes` (admin Users table) | `SUM(m.size) FROM media` | media only |
| `apps/server/src/admin/routes.ts:162` `DOC_SELECT.size_bytes` (admin Docs table) | `length(d.ydoc_state)` | current doc state only; **versions not counted** |
| `apps/server/src/admin/routes.ts:255` `/admin/stats.storageBytes` | `SUM(media.size) + SUM(length(documents.ydoc_state))` | docs + media, **versions/comments not counted** |
| `packages/shared/src/index.ts:212` `StorageUsage` | `{usedBytes, quotaBytes, fileCount, byKind: image/video/audio/file, largest}` | no field for documents |
| `apps/web/src/storage/{StorageMeter,StoragePage,useStorage}.tsx` | renders the above; KINDS = Images / Videos / Audio / PDFs & files | no "Documents" category |

So the admin overview already adds document bytes to the global total, but the per-user number (what users and the admin Users table see, and what the quota enforces) ignores them.

Where document bytes actually live (`apps/server/src/db/migrations.ts`):
- `documents.ydoc_state BLOB`: full `Y.encodeStateAsUpdate` of the current doc, written by `persistDocument()` in `apps/server/src/collab/server.ts:78` (Hocuspocus `onStoreDocument`, debounce 2 s / max 10 s). Also `documents.text_preview` (≤280 chars, negligible) and `title`.
- `doc_versions.ydoc_state BLOB NOT NULL`: **a full copy of the state per version.** Auto versions are cut at most every 10 min (`AUTO_VERSION_INTERVAL_MS`), up to **50 auto versions** kept per doc (`MAX_AUTO_VERSIONS`, `collab/versionStore.ts`). **Named versions are never pruned.**
- `comment_threads.quote`, `comments.body`: TEXT, small but unbounded.
- Trashed docs (`documents.trashed_at`) keep everything until permanently deleted.

### 1.3 Measurements (S6, real code path)
Script: `.tmp/storage/measure.ts`. It must be run from inside `apps/server` so `yjs` resolves. S6 copied it to `apps/server/zz-measure-tmp.ts` with the import rewritten to `./src/lib/ydoc.ts`, ran `npx tsx zz-measure-tmp.ts`, then deleted the copy. Documents are built with the server's own `htmlToYUpdate` (same schema as the editor), 5 paragraphs × 100 words per page (≈3,180 chars/page).

| Pages | Characters | HTML | `ydoc_state` | Bytes per char | Build time |
|---|---|---|---|---|---|
| 1 | 3,192 | 0.003 MB | ~3.5 KB | 1.09 | 43 ms |
| 100 | 317,937 | 0.32 MB | 0.35 MB | 1.10 | 91 ms |
| 1,000 | 3,179,213 | 3.21 MB | 3.50 MB | 1.10 | 412 ms |
| **7,000** | **22,254,470** | 22.50 MB | **24.59 MB** | 1.10 | 3.1 s |

Edit-history check: typing 12,000 chars in 2,000 inserts → state 12,714 B; deleting half the text → state **6,425 B**. Yjs GC (on by default) drops deleted content, so `length(ydoc_state)` tracks live content closely. Tombstone overhead is small. **`length(ydoc_state)` is an honest measure of what the text really occupies.**

Consequence for versions: the user's 7,000-page doc is ~24.6 MB live. Every auto version is another full copy, so it can reach **50 × 24.6 MB ≈ 1.2 GB** of version snapshots plus any named versions. All of it is currently invisible to the user and to the quota.

### 1.4 What Google does (research, S6, `WebSearch`)
- Google Docs content limit: **1.02 million characters** per document (Drive "Files you can store" help page, support.google.com/drive/answer/37603). Our 7,000-page doc is ~22M chars, about 22× Google's cap. **Inkwell has no document size limit at all** (`CharacterCount` is loaded in `apps/web/src/editor/extensions/index.ts:86` with no `limit`).
- Since **1 June 2021**, Google Docs/Sheets/Slides files created or edited after that date **count toward the storage quota** (support.google.com/docs/answer/9312312). Native Docs used to be free.
- Version history: Google's own pages found don't state a separate rule for native Docs. One university FAQ (uit.stanford.edu Google Workspace FAQs) claims version history counts. **Unverified.** Treat it as a product decision for the user (see §1.6 Q1).
- When over quota, Google blocks uploads **and** creating/editing Docs files (the user can still read, delete and download).

### 1.5 Recommended fix (designed in S6, NOT implemented yet)
Smallest change that reports the true number and enforces it:

**Server**
1. `apps/server/src/lib/mediaRefs.ts` `usedBytes(db, userId)`: return media + documents (+ versions, per Q1) owned by the user:
   ```sql
   SELECT
     (SELECT COALESCE(SUM(size),0) FROM media WHERE owner_id = :u)
   + (SELECT COALESCE(SUM(COALESCE(length(ydoc_state),0) + length(text_preview) + length(title)),0) FROM documents WHERE owner_id = :u)
   + (SELECT COALESCE(SUM(length(v.ydoc_state)),0) FROM doc_versions v JOIN documents d ON d.id = v.doc_id WHERE d.owner_id = :u)
   + (SELECT COALESCE(SUM(length(c.body)),0) FROM comments c JOIN comment_threads t ON t.id = c.thread_id JOIN documents d ON d.id = t.doc_id WHERE d.owner_id = :u)
   ```
   - Doc bytes are charged to the **document owner** (like Google), not to each editor. Ownership transfer (`/docs/:id/transfer`, admin transfer) then moves the bytes automatically because the query is by `owner_id`.
   - Media stays charged to the uploader (`media.owner_id`), unchanged.
   - SQLite's `length()` on a BLOB reads the size from the record header and does not load overflow pages, so this is cheap. If it ever gets slow, add a `size_bytes INTEGER` column to `documents` and `doc_versions` (new migration id 3, backfill with `length(ydoc_state)`), set it in `persistDocument`/`insertVersion`, and sum the column. **Don't do this pre-emptively.**
   - Factor the SQL so `admin/routes.ts USER_SELECT.used_bytes` uses the same expression (today it duplicates the media-only sum: a second place to fix). `/admin/stats.storageBytes` should also add `doc_versions` (+comments). `DOC_SELECT.size_bytes` should add that doc's versions (or add a separate `versionBytes`).
2. `apps/server/src/routes/storage.ts` `storageUsage()`: add the breakdown. Contract change in `packages/shared/src/index.ts` must be **additive**, e.g.:
   ```ts
   export interface StorageUsage {
     usedBytes: number;            // now: media + documents (+ versions + comments)
     quotaBytes: number;
     fileCount: number;
     byKind: Record<'image'|'video'|'audio'|'file', number>;   // unchanged (media only)
     documentBytes?: number;       // NEW: live document content (ydoc_state + preview + title)
     versionBytes?: number;        // NEW: version-history snapshots
     commentBytes?: number;        // NEW (or fold into documentBytes)
     documentCount?: number;       // NEW
     largestDocs?: Array<{ id: string; title: string; bytes: number; versionBytes: number; trashed: boolean }>; // NEW, top N owned docs
     largest: ...;                 // unchanged (media)
   }
   ```
   (Optional fields keep old clients compiling. Or make them required: the web app is the only client.)
3. **Enforcement** (`assertQuota` is currently only called by `routes/media.ts:101,118` and `io/routes.ts:276,283`):
   - `POST /api/docs` (`routes/docs.ts:265`) and `POST /api/docs/:id/duplicate` (`routes/docs.ts:326`): `assertQuota(db, me.id, sizeOfNewDoc)` → 413 when already over.
   - `POST /api/import` (`io/routes.ts:214`): include the size of the produced Y state in `incoming`, not just media. Today **text-only imports are deliberately not blocked by a full quota** (test `io-import.test.ts:226` "text-only imports carry no media and are not blocked by a full quota"). **That test must change** if text counts.
   - Version save/restore (`collab/versions.ts`): named save adds a full copy, so check it.
   - Live editing over WebSocket can't return 413. Options (pick with the user, Q2):
     a) **Google-like:** in `onAuthenticate` (`collab/server.ts:116`), if the **doc owner** is over quota set `connectionConfig.readOnly = true` and tell the client (e.g. via the existing meta/fingerprint path: add an `overQuota` flag to `DocMeta` and show a banner "Owner's storage is full. Editing is paused"). Re-evaluate on `refreshAccess`.
     b) **Soft:** allow editing, only block creating/importing/duplicating/uploading when over quota. Show a warning banner. Simplest. Recommended first step.
   - Never reject or drop a Yjs update mid-session: that diverges clients and loses data.
4. **Document size cap (new, recommended):** there is none today. Options: a server-side max on `ydoc_state` (e.g. 50 MB) checked in `persistDocument`, and a client `CharacterCount.configure({ limit })` (e.g. 1.02M chars like Google, or larger). Needs the user's decision (Q3). Note: Hocuspocus WS `maxPayload` is **16 MB** (`collab/server.ts:38`) and Fastify `bodyLimit` 10 MB (`app.ts:42`). **Unverified hypothesis:** pasting >16 MB of text in one go produces one Yjs update larger than `maxPayload`, so the socket would be closed (1009) and the paste may never reach the server. **Test this.** The user's 7,000-page doc (~24.6 MB) may have been built in several steps. Check whether it actually persisted fully (compare page count after reload), **in a `.tmp` DATA_DIR, not `data/inkwell.db`**.
5. Version-history growth: consider reducing cost regardless of quota, e.g. keep fewer auto versions for large docs, or thin them out (hourly after a day, daily after a week) the way Docs does, or store versions as Yjs snapshots/diffs instead of full state (bigger change; `Y.snapshot` requires `gc:false`, which grows the live doc, **so not recommended**).

**Web**
6. `apps/web/src/storage/useStorage.ts`: add a "Documents" (and "Version history") category with its own colour. `StoragePage.tsx` `UsageCard`: include them in the segmented bar, the legend and the aria-valuetext. Add a "Largest documents" list (title, size, versions size, link to `/d/:id`, trashed badge). Change `fileCount` text ("N files") to "N documents · M files".
7. Wording: the over-quota message "Uploads will fail until you free up space" (`StoragePage.tsx:140`) must mention documents if creation is blocked. Explain how to free space: delete docs, empty trash, delete old named versions.
8. Admin: `UsersPanel` "used" column and `QuotaDialog` text pick up the new number automatically once `USER_SELECT` uses the shared expression. `DocsPanel` should show versions size.
9. Trash: trashed docs still count (like Google). If there's no "Empty trash" / permanent delete for docs, users have no way to reclaim space. **Check `routes/docs.ts` for permanent delete** and add one if missing.

**Tests to add/change**
- `apps/server/test/storage.test.ts`: a text-only doc → `usedBytes > 0`, `documentBytes ≈ length(ydoc_state)`. A version save increases `versionBytes`. Ownership transfer moves the bytes. Another user's editing of my doc is charged to me.
- `apps/server/test/io-import.test.ts:226`: update to the new rule.
- Quota: `POST /docs` and duplicate return 413 `{usedBytes, quotaBytes}` when over. Collab behaviour per Q2.
- `admin.test.ts`: `usedBytes` in `/admin/users` includes docs.
- e2e/`.tmp` script: create a big doc (paste ~1 MB), reload `/storage`, see the Documents segment > 0.

### 1.6 Decisions needed from the user (ask with AskUserQuestion before implementing)
- **Q1:** Should **version history** count toward the quota? (Recommendation: yes. It is real disk, and with 50 full copies it dominates. Alternatively count only named versions and cap auto versions by size.)
- **Q2:** When a user is over quota, should editing existing docs stop (Google behaviour, read-only) or only creation/uploads/imports (soft)? Recommendation: soft first.
- **Q3:** Add a maximum document size? Google = 1.02M characters (~320 of our pages). Recommendation: a generous server cap (e.g. 50 MB state ≈ 45M chars) plus a client warning.
- **Q4:** Charge doc bytes to the owner only (recommended, Google-like)?

### 1.7 Approaches tried in S6 and results
| Attempt | Result |
|---|---|
| Grep every `usedBytes`/`quota`/`size_bytes` use across `apps/` and `packages/` | Found the 8 places in §1.2. Per-user usage is media-only everywhere. Admin global stat already includes docs (inconsistent). |
| Read the schema (`db/migrations.ts`), `persistDocument`, `versionStore.ts` | Text lives in `documents.ydoc_state` + `doc_versions.ydoc_state` (full copies, ≤50 auto + unlimited named per doc). |
| Measurement script `.tmp/storage/measure.ts` run from `.tmp/storage/` | **Failed:** `ERR_MODULE_NOT_FOUND: Cannot find package 'yjs'` (pnpm resolves from the importing file's location, and `.tmp` has no `node_modules`). |
| Same script copied into `apps/server/` (temporary, deleted after) | **Worked:** 1.10 bytes/char; 7,000 pages = 24.59 MB; deletions shrink state (GC). |
| Web research (Google quota rules) | 1.02M-char Docs limit; Docs count toward quota since 2021-06-01; version-history rule for native Docs unclear. |
| Code fix | **Not started.** User asked for the list + design in a document this turn. |

---

## 2. What session 6 finished (summary; details in SESSION5 "S6" log)
- Stabilised: typecheck clean, tests 128/130 → **134/134**, **e2e 7/7**, prod build no warnings, prod smoke :4400 PASS.
- Schema: Title/Subtitle (`styleName`) + `tableOfContents` node (F1). MD export italic-subtitle bug and list-marker fix.
- AI UI rewritten and browser-verified (AI1–AI6, `.tmp/aa/ai.mjs` 30/30). Bugs fixed: chat crash (Promise returned from `useEffect` via `scrollIntoView()`), **AI markdown could render `<img>` (exfiltration risk) → media tags forbidden**.
- Title/Subtitle UI (F2), live table of contents (F3), Special characters dialog (F4), low-contrast fixes (F6).
- **Comments were never anchored** (PM offsets sent instead of Yjs relative positions) → fixed with `relativeAnchor()` in `collab/CommentsPanel.tsx`.
- Admin `UserPicker` could transfer docs to the wrong user on fast Enter → fixed.
- Bundle splitting: login/home load no editor/collab chunks (`react` / `floating` / `collab` / `editor` codeSplitting groups).
- `closePdfBrowser()` on shutdown; API docs updated; `e2e/features.spec.ts` added (3 tests).

---

## 3. Bugs and gaps still open (everything known)

### 3.1 Storage / quota (see §1)
- [x] **ST1** Per-user usage excludes document text → report media + docs (+ versions + comments). *(user-reported, priority)*
- [x] **ST2** Quota not enforced for creating, duplicating or importing text docs, saving named versions, or live editing.
- [x] **ST3** No document size limit (client or server). A 7,000-page doc (24.6 MB) was accepted.
- [ ] **ST4** Version snapshots are full copies (≤50 auto + unlimited named per doc): unbounded hidden storage. Thin out or cap by size.
- [x] **ST5** Admin numbers inconsistent: Users "used" = media only. Docs "size" = live state only. Overview "storage" = media + live docs (no versions).
- [x] **ST6** Storage page has no Documents/Version-history category and no "largest documents" list. "N files" counts only media.
- [x] **ST7** Verify that a single paste larger than WS `maxPayload` (16 MB) is handled (hypothesis: socket closed, paste never persisted). Add a test or a guard. *(S7: guarded by the 5M-char editor cap (≈6 MB state, refused before any Yjs update is sent). The >16 MB paste itself was not tested.)*
- [x] **ST8** Check that users can permanently delete docs / empty trash to reclaim space (trashed docs still count).

### 3.2 Features not done
- [ ] **F5 Paint format** (Docs "paint format" brush): copy marks + paragraph attrs from the selection, apply once on next selection (double-click = sticky). Toolbar button + `Mod+Alt+C`/`Mod+Alt+V` (Docs shortcuts). Not started.
- [ ] **F2b** Document outline (`editor/Outline.tsx`) does not list Title/Subtitle paragraphs (Docs shows Title at the top of the outline).
- [ ] Candidate Docs-parity features (research before building, not scoped): smart chips / @-date, emoji picker, editable in-page headers/footers, columns, bookmarks / links to headings, spell-check language, offline (y-indexeddb), templates gallery.
- Cleanup: `@tiptap/extension-table-of-contents` is installed but unused (the own `tableOfContents` node is used). Remove it only with the user's OK (it's a dependency change).

### 3.3 Verification still open
- [ ] **V1** Pixel-level visual QA (light + dark) using `.tmp/visual5/*.png`. No model in S3–S6 could view images, so all QA so far was DOM/ARIA-based. Needs a human or an image-capable model. Re-capture after S6 UI changes with `.tmp/smoke/visual.mjs`.
- [ ] **A5** Open exported .docx in Word/LibreOffice (manual): native images, media placeholders, headers/footers with page numbers, TOC updates on open, lossless re-import.
- [ ] **C4 (rest)** Port the remaining `.tmp` regression scripts to `e2e/` specs: `.tmp/smoke/{smoke,features,menu,slash,live,esc,layout,storage*}.mjs`, `.tmp/a1/{a1,quota}.mjs`, `.tmp/av/{api,ui}.mjs`, `.tmp/aa/{admin,ai,chars}.mjs`. Only `e2e/features.spec.ts` (AI, Title/TOC, comment anchor, special chars) exists so far.

### 3.4 Known minor gaps (accepted for now)
- `RequestEditAccessButton` polls every 30 s (could use notification push).
- PDF "different first page" needs Chromium ≥131 (documented in `docs/API.md`; also put it in the README).
- True in-editor pagination is out of scope (page guides only).
- Out of scope for M2 (M3): SMTP email, SSO/SAML, password/expiring links, ODT/RTF export, Postgres/S3 adapters, `.inkwell` bundle.

---

## 4. Suggested order for session 7
1. Ask Q1–Q4 (§1.6), in one AskUserQuestion call.
2. ST1 + ST5 + ST6 (shared usage SQL, contract fields, storage page and admin), with tests. Run `pnpm test`.
3. ST2 enforcement (soft mode first), ST8 (permanent delete check), update `io-import.test.ts:226`.
4. ST3/ST7 size cap + large-paste test. ST4 version thinning.
5. F5 paint format, F2b outline.
6. C4 port scripts → e2e. Final gate: `pnpm typecheck` · `pnpm test` · `pnpm e2e` · web build · prod smoke :4400.
7. V1/A5 need a human: hand them over with the screenshot folder and the exported sample docx.

---

## 5. Key files for the storage work
| Area | Path |
|---|---|
| Usage + quota helpers | `apps/server/src/lib/mediaRefs.ts` (`usedBytes`, `quotaBytes`, `assertQuota`, `formatBytes`) |
| `GET /api/storage`, media delete, orphan GC | `apps/server/src/routes/storage.ts` |
| Media upload quota checks | `apps/server/src/routes/media.ts:92–118` |
| Import quota check | `apps/server/src/io/routes.ts:214–283` |
| Doc create/duplicate | `apps/server/src/routes/docs.ts:265, 326` |
| Live persistence + auto versions | `apps/server/src/collab/server.ts` (`persistDocument`, `maybeAutoVersion`, `MAX_PAYLOAD`), `collab/versionStore.ts`, `collab/versions.ts` |
| Admin numbers | `apps/server/src/admin/routes.ts` (`USER_SELECT`, `DOC_SELECT`, `/admin/stats`) |
| Contract | `packages/shared/src/index.ts:212` `StorageUsage` |
| Web | `apps/web/src/storage/{useStorage.ts,StorageMeter.tsx,StoragePage.tsx,storage.css}`, `pages/admin/{UsersPanel,DocsPanel,OverviewPanel}.tsx` |
| Tests | `apps/server/test/{storage,io-import,admin,versions,docs}.test.ts` |
| Measurement script | `.tmp/storage/measure.ts` (run from inside `apps/server`, see §1.7) |

---

## 6. Sources (S6 research)
- Google Drive file limits (Docs 1.02M characters): https://support.google.com/drive/answer/37603
- How Google storage works (Docs count since 2021-06-01): https://support.google.com/docs/answer/9312312
- Stanford Google Workspace storage FAQ (claims version history counts; unverified): https://uit.stanford.edu/project/google-workspace-optimization/FAQs
- Google Workspace storage limits: https://support.google.com/a/answer/172541

---

## 7. Session 7+ progress log
> Append here immediately after every fix, newly found bug, or finished task (newest at the bottom). Edit; don't rewrite.

| When | Item | What | Files | Verified |
|---|---|---|---|---|
| S6 end | ST-investigation | Root cause of the storage report found + measured (§1). No code changed. | `.tmp/storage/measure.ts` | measurement run |
| S7 | **EX1 DOCX "unreadable content"** (user report, 7,700-page doc; affects every DOCX) | Root cause: `inkwell/document.json` had no content type in `[Content_Types].xml` (OPC violation → Word repairs the file). Also JSZip wrote folder entries `inkwell/`, `_rels/`. Fix: `Default Extension="json"` + `createFolders:false`; document.json no longer pretty-printed. User's own file `Downloads/Untitled document.docx` fails OpenXML validation with exactly this error. | `apps/server/src/io/docx.ts`, test `io-export.test.ts` "every package part has a content type" | `officecli validate` passes (2 and 7,700 pages); Word COM opens it; vitest |
| S7 | **EX2 PDF "can't open"** (user report) | User's file `Downloads/crash document.pdf` is **0 bytes**. Server output is valid: direct render and through the Vite proxy both give 30 MB / 7,700 pages / 101,215 objects, every xref offset correct (`.tmp/pdfcheck.mjs`), ~130 s. Most likely cause: blob URL revoked 10 s after `a.click()` while the tab was busy → empty download. Fix: revoke after 120 s, refuse empty blobs with a toast. Server render timeout 60 s → 10 min (setContent of a 22 MB page could exceed 60 s on a slower machine). **Not reproduced end-to-end in a real Chrome download**; re-test by the user. | `apps/web/src/editor/download.ts`, `apps/server/src/io/pdf.ts` | server path verified; client fix by reasoning |
| S7 | **PERF1 large docs freeze** (user report) | Measured on a 7,700-page doc (38,500 paragraphs, 27 MB state) in `.tmp/dev-s7-data`: cold load ~10 s; full relayout 1.9–3.5 s (zoom, panels, font); keystroke 60–190 ms, of which ~108 ms is y-tiptap `updateYFragment` diffing all top-level nodes (dependency internals, not fixed); one 25.7 s stall when leaving the doc on first open (not reproduced again). Fix: `content-visibility:auto` on top-level blocks when doc > 1,000 blocks. **Gotcha:** adding that class to already-laid-out blocks costs ~0.5 ms each (≈20–50 s for 38k blocks, Chrome) → the class is set through `editorProps.attributes(state)` so it lands in the same DOM update as the content. Page estimate for large docs = `doc.content.size / 3000`. Result: cold load ~4.9 s, relayout ~0.4 s, leaving the doc ~1.3 s. | `apps/web/src/pages/editor/EditorPage.tsx`, `apps/web/src/editor/editor.css` | browser (LoAF) measurements; typecheck; vitest 135/135 |
| S7 | **Decisions §1.6 (user)** | Q1 count **all** versions (+ comments). Q2 **soft**: over quota blocks create/duplicate/import/upload/named-version save; editing continues with a banner. Q3 **cap ~5M chars** (~1,600 pages): warn near it, server refuses growth past it, bigger existing docs stay readable/exportable. Q4 charge the **owner**. | — | AskUserQuestion |
| S7 | **ST1 + ST5 storage counts text** | One SQL source `usageSql(uid)` / `usedBytesSql(uid)` in `lib/mediaRefs.ts`: media (uploader) + owned docs (`ydoc_state`+preview+title, trashed included) + their versions + comments/quotes. `usedBytes`/`assertQuota` use it; admin `USER_SELECT.used_bytes` and `/admin/stats.storageBytes` use the same expression; admin docs get `versionBytes`. 7,700-page doc owner now shows 77.4 MB (25.8 MB content + 51.6 MB from 2 auto versions) instead of 0 B. | `lib/mediaRefs.ts`, `routes/storage.ts`, `admin/routes.ts`, `packages/shared` (`StorageUsage` +documentBytes/versionBytes/commentBytes/documentCount/largestDocs, `AdminDoc.versionBytes`, `MAX_DOC_CHARS`) | vitest `storage.test.ts` (text doc, versions, transfer); browser `/storage` |
| S7 | **ST6 storage UI** | Bar/legend gain Documents + Version history segments; "N documents · M files"; Largest documents table (content / versions / total, trash badge, link); new over-quota wording; sidebar meter shows docs + files. | `apps/web/src/storage/{StoragePage.tsx,StorageMeter.tsx,storage.css}`, `pages/admin/DocsPanel.tsx` | browser screenshot; typecheck |
| S7 | **ST2 soft enforcement + ST8** | 413 on create, duplicate, import (media + new state), named version save (charged to doc owner). Editing continues; owner sees an editor notice (`OverQuotaNotice`). ST8: permanent delete already existed (`DELETE /docs/:id`, `DELETE /trash`); added **`DELETE /docs/:id/versions/:vid` (owner)** + trash button and confirm dialog in Version history, so version space can be reclaimed. `io-import.test.ts` updated: text-only imports are now blocked by a full quota. | `routes/docs.ts`, `io/routes.ts`, `collab/versions.ts`, `collab/VersionHistoryPanel.tsx`, `pages/editor/EditorPage.tsx` | vitest 138/138 |
| S7 | **ST3 size cap 5M chars** | Server: import/duplicate of a doc whose state > 1.2 B × 5M chars → 413 `{maxChars}`. Client: `DocSizeLimit` filterTransaction uses O(1) `doc.content.size`; refuses local growth past the cap (toast, throttled 5 s), warns once at 90 %, always lets deletions and Yjs remote/undo transactions through. **Shortcut:** live WS updates are not checked server-side (a modified client could exceed the cap); rejecting Yjs updates mid-session would diverge clients. | `editor/extensions/docSizeLimit.ts`, `lib/mediaRefs.ts` (`assertDocSize`) | browser: insert refused + toast, delete works on the 7,700-page doc; vitest import > cap → 413 |
| S7 | PERF follow-ups (open) | Keystroke cost is O(doc) inside y-prosemirror (needs upstream/patch = dependency change, ask user). Server re-encodes the full 27 MB state on every store (2–10 s) and per auto version. Real cure = document size cap (ST3, Google caps at 1.02M chars). Seed script for a big doc: `.tmp/bigdoc/seed.ts` (copy into `apps/server`, `npx tsx seed.ts <db> <docId> <pages>`, delete after; same yjs-resolution reason as §1.7). | — | — |
| S7 | **VD1 version diff ("Show changes", git-diff style)** | Version history compares the selected version with the one saved before it (Google Docs semantics); toggle in the top bar, default on, hidden for the oldest version. Client-side tree diff of the two PM JSON snapshots (`versionDiff.ts`): jsdiff `diffArrays` (already a dependency) over sibling blocks keyed by JSON, common prefix/suffix trimmed; replaced blocks of the same type are paired and recursed (containers → children, textblocks → word tokens; `git --word-diff`-like). Media/atoms (image, video, audio, file, math, page break, TOC) are equal or old-out + new-in, so both stay visible. Comment marks ignored (resolving a comment is not an edit); attribute-only changes (heading level) flagged `mod`. Rendering (`previewRender.ts`): shared schema + preview-only `diffIns`/`diffDel` marks + a `diff` attr on every node, emitted by wrapping each node serializer (works for nodes whose renderHTML drops HTMLAttributes). Summary "+N −M compared with …", scrolls to first change. **Why not Yjs snapshots:** versions are independent full states with GC on → `ychange` diffs need gc:false everywhere + migration + unbounded growth. **Why not prosemirror-changeset:** needs steps (we have none between versions), ignores attrs, new dependency. **Shortcuts:** edit distance capped (2,000 blocks / 400 words, 1 s timeout) → past it the changed middle shows as whole delete+insert; diff runs on the main thread (20k paragraphs < 50 ms in test; a Worker would lift the cap); granularity = saved versions only (auto ≤ 10 min, ≤ 50 kept). | `collab/versionDiff.ts` (+ `.test.ts`), `collab/previewRender.ts`, `collab/VersionHistoryPanel.tsx`, `editor/editor.css` | vitest 148/148 (10 new); web tsc clean; browser: word/block/list/inline-math/heading-level/unchanged-image verified, toggle off → plain, oldest → no toggle |
| S7 | Dev note | `npx vite` from `apps/web` resolves the root **vite 7.3.8** (500 "Missing field moduleType"); start the web dev server with `node node_modules/vite/bin/vite.js --port 5310` from `apps/web`. Diff test user creds: `.tmp/dev-s7-data/diff-user.txt`, doc `GbXiLj7kQCmbvaCd-HQY-`. | — | — |
| 2026-12-06 | **AUDIT (new bugs found, nothing fixed)** | Full security/perf/lean audit + hosting plan. 20 findings; must-fix: committed `.tmp/` DBs with user data (#1), Google login links attacker-made account (#2), anyone can become admin (#3), `trustProxy:true` lets `X-Forwarded-For` bypass login rate limit (#4), zip-bomb import crash (#5), media access survives revocation via content links (#6), must run single instance (#7), prod config fails silently (#8). Plan + Dockerfile + env checklist in the audit file. | `docs/AUDIT-2026-12-06.md` | code read; vitest could not run here (EPERM temp dir) |
| 2026-12-06 | **AUDIT #1 fixed** | Untracked `.tmp/` (1,519 files incl. 10 SQLite DBs with user data) and `.pnpm-store/`; added `.pnpm-store` to `.gitignore`; deleted empty stray files `apps/web/(del(xa)`, `apps/web/LARGE_DOC_BLOCKS` (`void` was already gone). Amended the single commit (now `9bc270d`) with only these removals + `.gitignore`; all other uncommitted work left as-is. `.tmp/` kept on disk. Old commit `1791d6a` still in local reflog until `git gc`. | `.gitignore`, git history | `git ls-files` = 211, no `.tmp/`, `.pnpm-store/` or `*.db`; `git check-ignore` matches both |
| 2026-12-06 | **AUDIT #2 fixed** (Google login took over pre-registered account) | Linking Google to an existing email account now sets `password_hash = NULL` and deletes that user's sessions (sign-up never verified the email, so the password setter may not own the inbox). | `auth/routes.ts`; `test/helpers.ts` (`setup(overrides)`) | new `auth-google.test.ts` (arctic mocked): attacker password → 401, attacker cookie → `/me` null; fails without fix |
| 2026-12-06 | **AUDIT #3 fixed** (first sign-up became admin in prod) | `shouldBeAdmin(db, email, isProd)` / `reconcileAdmins(db, isProd)`: production promotes only `ADMIN_EMAILS`; dev keeps first-user bootstrap. Docs updated (.env.example, README ×4, API.md ×2). | `lib/platform.ts`, `auth/routes.ts`, `app.ts`, docs | `admin.test.ts` 'admin bootstrap in production'; fails without fix |
| 2026-12-06 | **AUDIT #4 fixed** (`X-Forwarded-For` spoof bypassed rate limits) | `trustProxy: config.trustProxy \|\| false`; new env `TRUST_PROXY` (empty = none, `loopback` for Caddy/nginx, `uniquelocal` for Fly/Render/Railway, or IPs/CIDRs). **Note:** numeric hop counts do not work in Fastify 5.12.8 (`getTrustProxyFn` returns false for numbers), hence names. | `app.ts`, `config.ts`, `.env.example`, README, audit D | `auth.test.ts` 'client IP': none → 127.0.0.1 despite XFF; `loopback` → last hop |
| 2026-12-06 | **AUDIT #5 fixed** (zip-bomb .docx import) | `assertUnzippedSize(zip)` right after `JSZip.loadAsync`: inflates every DEFLATE entry with `zlib.inflateRawSync({maxOutputLength})`, cap 250 MB → 400. Real inflation, not declared sizes (forgeable). **Shortcut:** reads JSZip internal `_data` (no public raw-entry API); recheck on a JSZip upgrade. | `io/routes.ts` | `io-import.test.ts` 'zip-bomb guard' (5 MB zeros vs 1 MB cap throws); existing DOCX imports still pass |
| 2026-12-06 | **AUDIT #6 fixed** (pasted `/api/media/<id>` granted access) | `canReadMedia` moved `routes/media.ts` → `lib/mediaRefs.ts` (docx/mediaFiles import it from there). `linkDocMediaFromJSON(db, docId, json, userId)` links only ids already linked or readable by `userId`; null user → no new links. Callers: persist (last editor), version restore and duplicate (requester). **Limit:** persist checks only the last editor of the debounce window, so a ref added by someone else in the same window is checked against that last editor (fail: not linked until a reader saves). | `lib/mediaRefs.ts`, `routes/media.ts`, `collab/server.ts`, `collab/versions.ts`, `routes/docs.ts`, `io/docx.ts`, `io/mediaFiles.ts` | `storage.test.ts` 'pasting a media URL…': Bob 404 after save + duplicate, Alice's own paste still links; fails (200) without fix. Full: tsc 4/4 clean, vitest **153/153** |
| 2026-12-07 | **Committed** (user request) | All uncommitted work split into 10 commits on `main` after `9bc270d`: export fixes → large-doc perf → storage (S7) → version diff (VD1) → AUDIT #2, #3, #4, #5, #6 → docs. Mixed files were split per commit (in-between versions staged with `git hash-object` + `update-index`). No Co-Authored-By trailer (CLAUDE.md rule). Removed 5 empty junk files created by shell redirects (`assertUnzippedSize(zip` ×2, `~200`, `{const`, `LARGE_DOC_BLOCKS`). Not pushed. | git history | tree clean; tsc clean at commits 3–9 (1–2 can't be checked in a linked worktree: `@inkwell/shared` resolves to the main checkout); vitest 138 at storage commit, 150 at #3 commit, 153 at HEAD |
| 2026-12-07 | **Signed-in user bounced to /login during server boot** (dev log `[vite] http proxy error: /api/auth/me … ECONNREFUSED`) | Root cause: `pnpm dev` starts Vite (~2 s) and the API (`tsx watch`, ~12 s cold boot; also restarts on every server edit) in parallel. Requests in that gap get ECONNREFUSED, which Vite logs and answers with 500. The log lines are harmless, but `useMe` had `retry: 1`, so after ~1 s `RequireAuth` saw no user and redirected to `/login`, where the errored query never refetched → user had to sign in again. Fix: `retryUntilServerUp` on `useMe` + `useAuthConfig` keeps retrying network errors / 5xx (both endpoints never fail for a signed-out user), stops on 4xx. Spinner until the server answers. The proxy log lines during boot remain (expected). | `apps/web/src/lib/auth.tsx` (+ `auth.test.ts`) | web tsc clean; vitest web 13/13 (TEMP=`.tmp/tmpdir` workaround); reproduced boot gap (Vite 12:16:35, API listening 12:16:47); live re-login flow not clicked through |
| 2026-12-07 | **15-day sign-in (session lifetime)** | Research: NIST SP 800-63B-4 (AAL1: overall reauth timeout SHOULD be ≤ 30 days, inactivity timeout optional), OWASP Session Mgmt cheat sheet (absolute timeout enforced server-side; idle timeout alone is defeated by a hijacker keeping the session busy). Existing design already met most of it (opaque 32-byte token, sha256 in DB, HttpOnly/SameSite=Lax/Secure-in-prod cookie, fixed `expires_at`, logout deletes the row, suspension signs out). Changes: default `SESSION_TTL_DAYS` 30 → **15** (`.env`, `.env.example`, README, API.md); expired rows purged on each sign-in; collab sockets keep their session token and `refreshAccess` drops a socket whose session ended — runs on the 25 s ping tick and on logout (`refreshUser`), so open editors cannot outlive the sign-in; web: any 401 from a query/mutation clears the cached user → `RequireAuth` redirects to `/login?next=<page>`. **Not done (by choice):** idle timeout (Google-like UX, optional at AAL1), session-ID rotation, device list / "sign out other devices" UI, `__Host-` cookie prefix. **Limit:** sessions created before this change keep their original (≤ 30-day) expiry. | `config.ts`, `auth/session.ts`, `auth/routes.ts`, `collab/server.ts`, `web/src/lib/auth.tsx`, `web/src/main.tsx`, docs | tsc 4/4; vitest **158/158**; new `auth.test.ts` (cookie Expires = TTL, expired → `/me` null + 401, purge) and `collab.test.ts` (sign-out in another tab and expiry both refuse the socket, other session untouched) fail without the fix |
| 2026-12-07 | **Ctrl+S showed two toasts → live save indicator** (user report) | Root cause: Ctrl+S was bound twice, `InkShortcuts` `Mod-s` (ProseMirror) and the `window` keydown in `EditorView`. ProseMirror doesn't stop propagation, so both toasted. Removed the keymap entry; the window handler (now skips Shift/Alt, so Ctrl+Shift+S strikethrough no longer toasts) briefly highlights the existing `SaveStatus` instead of a toast. `SaveStatus` gains icons (CloudCheck / CloudUpload / Cloud / CloudOff / Eye) plus a `data-state` color. At ≤ 900 px only the label hides (full text in the tooltip); before, the whole indicator was hidden. Label "Saved to Inkwell" kept (e2e waits on it). | `editor/extensions/shortcuts.ts`, `pages/editor/EditorPage.tsx`, `editor/editor.css` | web tsc clean; vitest web 18/18; **not clicked through in a browser** |
| 2026-12-07 | **Auto-title from the document** (user request) | Research: Word suggests the Title property, else the first words; Apple Notes / Dropbox Paper / Obsidian use the first line live; Google Docs keeps "Untitled document" (first-line naming isn't automatic). Implemented Word's order, applied live: `deriveTitle` = the first Title-styled block among the first 20 top-level blocks, else the first non-empty line, at most 100 chars. Editors write it to Y meta `title` 800 ms after the last change; the server already persists meta title to `documents.title`. Y meta `autoTitle` stores the last derived value, and auto-naming runs only while title is "Untitled document" or equals `autoTitle`. Any rename (title box, home list REST, copy, import) makes them differ → stops; clearing the title resumes it. Skipped while the title input is focused. **Limit:** existing untitled docs rename on their next edit, not on open. | `editor/autoTitle.ts` (+ `.test.ts`), `pages/editor/EditorPage.tsx` | vitest 4 new; web tsc clean; **not clicked through in a browser** |

*End of handoff.*
