# Inkwell M2 — Session 5 Handoff (complete, self-contained)

> **Read this file first and only.** It supersedes `docs/HANDOFF-M2-SESSION2.md` (which remains as history; its §2 binding decisions and §3 conventions are restated here). Everything known at the end of session 5 is in this document: what was done, by whom, what is unverified, every root cause found, every approach tried (including failed ones), and the ordered task list for session 6.

**Written:** 2026-12-05 01:11 IST, end of session 5 (user asked to stop all agents and write a full handoff).
**Repository:** `C:\Users\arnav.jade\Documents\Trial Repos\Codex trial`
**Git:** branch `main`, **no commits, everything untracked**. User decision in S5: **do NOT make commits** (C5 closed as "no"). This means there is no rollback point — be careful with bulk rewrites.
**Approval mode at end of S5:** "never ask the user for approval"; the user explicitly asked to *"research thoroughly the best practices and best options before implementing"* and that *"mistakes are costly"*, and later *"give me the feature-rich app as soon as possible"*.

---

## S6. Session 6 progress log (2026-12-05) — READ THIS FIRST, then §5 for what's left

> Rule from the user (S6): **every fix, new bug found, or finished task is logged here immediately**, so nothing is lost if the session is archived. Newest entries at the bottom of each list.

### S6.1 Done & verified
| Item | What | Files | Verified |
|---|---|---|---|
| S1 | `pnpm typecheck` was already clean at S6 start (S5 risk list didn't materialise). | — | 4/4 projects clean |
| S2 | `pnpm test` had 2 failures (128/130), both from missing schema. Fixed → **131/131**. | see F1, below | full suite green |
| S2a | **Bug:** `expandForTextExport` (`io/convert.ts`) walked `n.content` instead of `out.content`, discarding the italic mark it had just added to Subtitle → Markdown subtitle not italic. Fixed. | `apps/server/src/io/convert.ts` | io-export test |
| S2b | Markdown export lists used turndown's default `-   item` (3 spaces). Added a `listItem` rule → CommonMark `- item` / `N. item` (skips `taskItem`). | `apps/server/src/io/convert.ts` | io-export test + io.test |
| S2c | io-export test guess fixed: docx emits the TOC field as `TOC \h \o &quot;1-2&quot;` (XML-escaped quotes); regex now accepts `"` or `&quot;`. Export code was correct. | `apps/server/test/io-export.test.ts` | — |
| F1 | **Schema:** `ParagraphStyle` global attr `styleName` (`'title'|'subtitle'|null`, `keepOnSplit:false`, renders `data-style` + `class="ink-title|ink-subtitle"`, parses `data-style` or classes `ink-*`/`doc-*`/`Title`/`Subtitle`) and atom block node `tableOfContents` (`style: links|plain`, `maxLevel` 1–6 default 3, `<nav data-type="table-of-contents" class="toc" data-style data-max-level>`). Added to `getSchemaExtensions` + `SCHEMA_NODE_NAMES`. New test "schema: styleName and tableOfContents survive HTML round trips". | `packages/schema/src/index.ts`, `apps/server/test/io-export.test.ts` | 131/131 |
| S3 | `closePdfBrowser()` awaited in `app.ts` `onClose` (before `db.close()`). | `apps/server/src/app.ts` | tests green |
| S4 | Deleted `.tmp/probe/`, `.tmp/aa/debug.mjs`, `.tmp/av/dbg.mjs`. | — | — |
| N9 | **Root cause confirmed:** Rolldown groups capture dependencies recursively (`includeDependenciesRecursively` default true), so the `editor` group swallowed React via `@tiptap/react`. **Fix:** replaced `rollupOptions.output.manualChunks` with `build.rolldownOptions.output.codeSplitting.groups` — `react` priority 30, `collab` 20, `editor` 10, regexes anchored on `node_modules[\\/]`. Result: entry imports only `react` + `rolldown-runtime`; `index.html` no longer modulepreloads editor/collab; Login/Home/Admin/Storage page chunks import neither. Sources: rolldown.rs/reference/OutputOptions.codeSplitting, rolldown.rs/in-depth/manual-code-splitting. | `apps/web/vite.config.ts` | `.tmp/web-dist` build, chunk import scan |

### S6.2 AI UI (AI1–AI6) — done & browser-verified (`.tmp/aa/ai.mjs` 30/30, e2e `features.spec.ts`)
| Item | What | Files |
|---|---|---|
| AI1 | Bubble + palette now use `./actions.ts` catalogue (typed `AiAction` → `fix-grammar`, not `fix`). | `apps/web/src/ai/AiBubbleItems.tsx`, `AiCommandPalette.tsx` |
| AI2/AI3 | `AiChatPanel` rewritten: per-doc history in `useAiStore.chats`, calls `streamAi({action:'chat', context: documentText, selection, messages: history≤40})` directly (not the inline-preview controller), streams into the assistant message, Stop aborts, Clear chat, clickable suggestions. Assistant markdown rendered via `loadMarkdown().toHtml` (marked + DOMPurify); user text plain. Insert uses the same sanitized HTML, only when `editor.isEditable`. Now a `<section>` side panel (was a fake modal dialog). | `apps/web/src/ai/AiChatPanel.tsx` |
| AI4 | No `window.prompt` anywhere in AI UI. Palette open state only in store (`paletteOpen`; Mod+J via `AiExtension` → `openPalette`, Mod+J/Esc in input closes); window keydown listener removed. Input is an ARIA combobox (`aria-activedescendant`, listbox/options, Tab trapped); free text → "Ask AI: …" custom action; "Translate…" switches to a language list (+ typed language). Hint "Esc to close". Bubble "Custom prompt…" opens the palette. Tone/Translate are submenus in the bubble. | `AiCommandPalette.tsx`, `AiBubbleItems.tsx` |
| AI5 | `AiInlinePreview` renders whenever a session exists (so insert-mode "Continue writing" shows), LCS line diff of `original` vs `markdownToPlain(text)`, labelled close ("Discard AI result"), error state with Try again, Stop while streaming, Esc discards, repositions on scroll/resize. Suggest uses the real user: `EditorPage` passes `user={{ id: user.id, name: user.name }}`. Removed the bogus "Generate" (`editor.storage.inkContext`). | `apps/web/src/ai/AiInlinePreview.tsx`, `apps/web/src/pages/editor/EditorPage.tsx` (1 line) |

| AI6 | `.tmp/aa/ai.mjs` **30/30**: fix-grammar Replace, tone submenu Insert below, Custom prompt → palette (no dialogs), Esc discards, Mod+J toggle, Tab trap, Continue writing insert preview, Translate custom language, Suggest author = signed-in user, chat reply + history + Insert, viewer sees no AI, zero console errors. | `.tmp/aa/ai.mjs` |
| AI-bug | **Bug found:** chat panel crashed (`destroy is not a function`). Root cause: Chromium `scrollIntoView()` now returns a Promise; `useEffect(() => el.scrollIntoView())` returned it as cleanup. Fix: braces. Other one-line effects checked. | `apps/web/src/ai/AiChatPanel.tsx` |
| AI-sec | **Security:** AI markdown allowed `<img src=…>` → prompt injection could exfiltrate doc text via remote image URL. `loadMarkdown` now forbids `img`, `video`, `audio`, `source`, `picture`, `svg`, `math`. | `apps/web/src/ai/lib/markdown.ts` |

### S6.3 Done & verified (after AI)
| Item | What | Files | Verified |
|---|---|---|---|
| F2 | Title/Subtitle: `BlockStyle` + `'title'|'subtitle'` (`applyBlockStyle` → `setParagraph().updateAttributes('paragraph',{styleName})`, `currentBlockStyle` reads it); toolbar dropdown, Format → Paragraph styles, slash `/title` `/subtitle`; CSS `p.ink-title` 26pt / `p.ink-subtitle` 15pt `--muted` (both themes). Outline does NOT list them yet. | `editor/actions.ts`, `Toolbar.tsx`, `MenuBar.tsx`, `extensions/slashCommand.tsx`, `editor.css` | ai.mjs + e2e |
| F3 | Live TOC NodeView (`nodeviews/TocView.tsx`): entries recomputed from headings on every update (collab-safe, `h-N` order = exporters), click scrolls + moves caret, Links/Plain toggle + levels select (editable only). Insert → Table of contents (blue links / plain), slash `/toc`. | `TocView.tsx`, `extensions/index.ts`, `actions.ts` (`insertTableOfContents`), `MenuBar.tsx`, `editor.css` | ai.mjs + e2e (md export has `[Goals](#goals)`) |
| T1 | Server tests (access.test.ts, +3): duplicate 403 for commenter when restricted / 201 editor / 404 stranger; `GET /access-requests/mine` → `{request}` null→pending→denied(+resolvedAt), 401 anon; restrictDownload re-auths viewer socket only, editorsCanShare re-auths editor socket. | `apps/server/test/access.test.ts` | 16/16 |
| T4 | `docs/API.md`: `access-requests/mine`, duplicate 403 rule, PDF (MediaFiles, margin boxes ≥131, JS/network blocked), DOCX (headers/footers fields, Title/Subtitle styles, TOC field, image placeholders), EPUB details, MD/TXT title/TOC. | `docs/API.md` | — |
| BUG-C | **Major bug found: comments were never anchored** (no `comment` mark for anyone → no highlight, deep links couldn't focus). Root cause: client sent ProseMirror offsets as `anchor`; server `applyCommentAnchor` expects `Y.relativePositionToJSON` and silently returned false. Fix: `relativeAnchor(editor, from, to)` via `@tiptap/y-tiptap` `absolutePositionToRelativePosition` + `ySyncPluginKey` binding, used by all 3 thread-creation paths. | `apps/web/src/collab/CommentsPanel.tsx` | ui.mjs mention deep-link ✅, e2e |
| T2 | `.tmp/av/ui.mjs` **40/40** (fixed script: wait for PUT /settings response; unique Dora name — old Doras in the dev DB made the picker choose the wrong user). Remaining console 404 = expected `GET /api/docs/:id` after grant expiry (AccessGate). | `.tmp/av/ui.mjs` | 40/40 |
| T3 | `.tmp/aa/admin.mjs` **22/22** (own server: API 4322 `ADMIN_EMAILS=admin@aa.test`, web 5322 `--bypass-lock`). Script now clicks the picker option. | `.tmp/aa/admin.mjs` | 22/22 |
| BUG-P | **Bug found:** admin `UserPicker` Enter during debounce/fetch picked from the previous query's list → documents could be transferred to the wrong user. Enter ignored while `dq !== q` or fetching. | `apps/web/src/pages/admin/UserPicker.tsx` | typecheck |
| F4 | Special characters dialog: ~250 curated chars (punctuation, symbols, arrows, math, currency, Greek, Latin accents), search by name / char / `U+XXXX`, category radios, ARIA grid with roving tabindex (arrows, Home/End, Enter/Space insert, dialog stays open like Docs). Insert menu + slash. | `editor/dialogs/SpecialCharsDialog.tsx`, `EditorDialogs.tsx`, `store.ts`, `MenuBar.tsx`, `slashCommand.tsx` | `.tmp/aa/chars.mjs` + e2e |
| F6 | Sidebar "Group documents into folders." `--muted` → `--text-2`. Avatar 3.56:1 item was already fixed (`avatarTextColor` picks dark ink for `#ea580c`, 5.49:1; whole palette ≥4.5:1 computed). | `pages/home/Sidebar.tsx` | computed ratios |
| N9b | **N9 follow-up bug:** prod `/login` still fetched `editor`+`collab` at runtime: shared `ui` chunk imported `editor` because `@floating-ui/*` (Radix popovers + `@tiptap/react`) was captured into `editor`. Added `floating` group (priority 25). Prod measure: login 0 editor/collab chunks, home 0. | `apps/web/vite.config.ts` | `.tmp/smoke/login-chunks.mjs` on :4400 |
| C4 | New `e2e/features.spec.ts` (3 tests: AI, Title/Subtitle/TOC + md export, comment anchor + special chars). | `e2e/features.spec.ts` | e2e 7/7 |
| GATE | typecheck clean · test **134/134** · e2e **7/7** · prod build no warnings · prod smoke :4400 PASS (SPA fallback no-cache, /api 404). All servers stopped. | — | ✅ |

### S6.4 Still open
- **F5** paint format (not started). Outline doesn't list Title/Subtitle. **V1** pixel QA. **A5** manual Word/LibreOffice open. Port remaining `.tmp` scripts to e2e (C4 rest). `@tiptap/extension-table-of-contents` is installed but unused (own TOC node used instead).
- **ST (user-reported, S6 end):** storage meter shows 0 B for a 7,000-page text doc. Root cause: per-user usage/quota counts only `media`; doc text (`documents.ydoc_state`, measured 24.6 MB for 7,000 pages) and version snapshots (full copies, ≤50 auto + named per doc) are ignored. Not fixed yet. **Full analysis, measurements, design, and the complete open-items list moved to `docs/HANDOFF-M2-SESSION6.md`: read that file first from session 7 on.**
---

## 0. Product goal (unchanged)

**Inkwell** = self-hostable one-to-one competitor to **Google Docs / Word Online**, built on an open-source stack. M2 must deliver:

1. A full rich-text editor at `/d/:docId` that exports PDF, DOCX, EPUB, Markdown, HTML, TXT.
2. A backend storing users' documents and all multimedia (images, video, audio, PDFs, equations…) — "work like a Word file".
3. An admin dashboard to control user access.
4. Per-document access like Google Docs (link sharing under the visitor's own account; edit only if granted).

If something is a *product* choice and unclear, ask the user with AskUserQuestion; don't guess.

### Binding decisions (from earlier sessions — do not change)

| # | Decision |
|---|----------|
| D1 | **Google sharing model + request access.** General access Restricted / Anyone with the link; link role Viewer/Commenter/Editor (default Viewer); admin can cap max link role or disable links; link visitors must be signed in; Request access / Request edit access; owner approves (or editors if "editors can share"). |
| D2 | **DOCX with all media embedded.** Images native; video/audio/PDF packaged in the .docx with hyperlinked placeholder; private `inkwell/` part (`inkwell/document.json` + `inkwell/media/*`) for lossless re-import. No separate `.inkwell` format. |
| D3 | **PDF via server-side headless Chromium (`playwright-core`)**; if Chromium unavailable → 501 `{fallback:'print'}` and client uses `window.print()`. |
| D4 | **Admins** = `ADMIN_EMAILS` env or first registered user. **Metadata only** — admins cannot open document content unless shared. |
| S5 | **No git commits** (user, session 5). |

---

## 1. Stack & conventions (must-know)

- pnpm workspace (`pnpm@11.9.0`), Node **v24.16.0**, Windows + PowerShell. No Docker, no native modules. **Do not run `pnpm install/add`** without asking the user.
- `apps/server`: Fastify 5 + Hocuspocus v4.9 (WebSocket `/collab` on the same port) + `node:sqlite`; runs via `tsx` (no build). ESM with **explicit `.ts` import extensions**. Feature modules export `register` and are mounted under `/api` in `src/app.ts`. Errors: `HttpError`, `badRequest/notFound/forbidden/unauthorized`, `parse(zod, value)`. Auth `requireUser`, `requireAdmin`. Permissions `requireDocRole`, `requireCanShare`, `canDownload`, `getDocAccess` (`src/lib/permissions.ts`). Live docs `ctx.live.getState/transact/setTitle/refreshAccess/refreshUser/stats`.
- `apps/web`: React 19, **Vite 8 (Rolldown)**, Tailwind v4 (dark via `.dark`), TanStack Query 5, Zustand 5, Radix UI, lucide-react, React Router 7. Alias `@/` → `apps/web/src`. API helper `src/lib/api.ts` — **does NOT add `/api`; every call must include `/api/...`**.
- Editor: Tiptap **v3.35** + Yjs 13.6 (`@tiptap/y-tiptap`). Shared schema `packages/schema` (`getSchemaExtensions`) is used by **both** the web editor and server conversion — new nodes/attrs must be added there with parseHTML/renderHTML.
- Contracts: `packages/shared/src/index.ts` (zod v4) is **additive-only**. REST docs `docs/API.md`.
- Y.Doc: `XmlFragment('default')` content; `Map('meta')` with `title`, `commentsRev`, `versionRev`, `pageSetup`.
- Router param is **`docId`** (`/d/:docId`).
- Radix `asChild` triggers must `forwardRef` + spread props (else menus silently never open).

### Commands

```powershell
cd "C:\Users\arnav.jade\Documents\Trial Repos\Codex trial"
New-Item -ItemType Directory -Force .tmp/tmpdir | Out-Null
$env:TEMP=(Resolve-Path .tmp/tmpdir).Path; $env:TMP=$env:TEMP     # REQUIRED: vitest/playwright EPERM on Windows temp
pnpm typecheck                     # 4 projects
pnpm test                          # vitest (root vitest.config.ts)
pnpm e2e                           # Playwright, server :4300 web :5300 (needs no other repo vite running — Vite 8 lock)
pnpm --filter @inkwell/web exec vite build --outDir ../../.tmp/web-dist --emptyOutDir   # build check; never default dist except prod smoke
```

Dev pair for browser checks (run each as a **background job**):
```powershell
# API
$env:PORT='4310'; $env:WEB_ORIGIN='http://localhost:5310'; $env:DATA_DIR='./.tmp/dev-s5-data'; $env:AI_API_KEY=''; $env:AI_MOCK='1'; $env:LOG_LEVEL='warn'; $env:ADMIN_EMAILS='admin@dev.test'; node e2e/start-server.mjs
# Web
$env:INKWELL_API='http://localhost:4310'; pnpm --filter @inkwell/web exec vite --port 5310 --strictPort
```
A second/third concurrent vite needs `--bypass-lock` (agents used it on 5321/5322 successfully).

Production smoke:
```powershell
pnpm --filter @inkwell/web build          # writes apps/web/dist
$env:PORT='4400'; $env:NODE_ENV='production'; $env:DATA_DIR='./.tmp/prod-data'; $env:WEB_ORIGIN='http://localhost:4400'; $env:LOG_LEVEL='warn'; $env:AI_MOCK='1'; pnpm start
$env:BASE='http://localhost:4400'; $env:OUT='.tmp/prod-smoke'; node .tmp/smoke/smoke.mjs
```

### Environment gotchas (all hit in practice)

1. **Windows TEMP EPERM** — always set TEMP/TMP to `.tmp/tmpdir` before vitest/playwright.
2. **Vite 8 single dev-server lock** per project — `pnpm e2e` fails if any repo vite runs (stop 5310 etc. first) or use `--bypass-lock` for extra dev servers.
3. **`ReplaceFileW EIO (Win32 32)`** when the Edit tool writes files that Vite/IDE watchers have open (seen repeatedly on `EditorPage.tsx` and `LoginPage.tsx`). Workaround that worked: retry loop with `[IO.File]::ReadAllText` / `WriteAllText` in PowerShell (see §6.3). Re-read the file before editing because another agent may have changed it in between.
4. **Never touch `data/inkwell.db`** (developer's live DB: 1 user, 3 docs). Always `DATA_DIR` under `.tmp`.
5. `localhost` resolves to `::1` first; vite listens on `::1`, API on `0.0.0.0`; both fine via `http://localhost:<port>`.
6. Test emails must have a valid TLD — `x@t.l` is rejected by the register schema (cost a debugging round in S5); use `@test.local`.
7. **The session-5 model (and session-3/4) could not read images** (`ReadImage` → "model does not declare image input"; `ListSubagentModels` showed only `omnirouter/cc/claude-opus-5-5-high`). All visual QA was DOM/ARIA-based. Screenshots exist in `.tmp/visual5/` (light+dark, 18 screens each) for a human or image-capable model.
8. Console output of `—` shows as `â€”` mojibake; the file bytes are correct UTF-8 (verified `E2-80-94`). Not a bug.
9. Share dialog: first Escape closes the tooltip on the autofocused button, second closes the dialog.
10. Slash-command queries don't allow spaces (`/heading`, not `/heading 2`).

---

## 2. State at the end of session 5 — READ CAREFULLY

### 2.1 Verification status

| Check | Status |
|---|---|
| `pnpm typecheck` | Clean **at session start** (and web-only clean after lead's V7 edits). **NOT re-run after the agents' final edits.** Risky files: `apps/web/src/pages/auth/LoginPage.tsx` (written via PowerShell after EIO), `apps/web/src/components/ui/Dialog.tsx` (new prop), `apps/web/src/collab/CommentsPanel.tsx` + new `collab/mentions.tsx`, `apps/server/test/io-export.test.ts` (never typechecked). |
| `pnpm test` | **118/118 at session start. NOT run after any S5 agent change.** New file `apps/server/test/io-export.test.ts` (12 tests) never run; contains known guesses (§4.1). |
| `pnpm e2e` | 4/4 green at end of S4. **Not run in S5.** S5 changed `RequestEditAccess.tsx` and `CommentsPanel.tsx`, which e2e test 3 touches — expect possible selector breakage (e.g. "Request edit access" button text/flow). |
| Web build (`.tmp/web-dist`) | Succeeded mid-session (~3 s, no warnings). Not re-run after final agent edits. |
| Production smoke on :4400 | **PASS** mid-session (register → doc → type → bold → heading → saved → reload persist → server content → comments → version history; SPA fallback `/d/abc` and `/admin/users` → 200 html `no-cache`; `/api/nope` → 404; assets `max-age=31536000, immutable`). Built **before** most agent edits → must re-run at final gate. |
| All servers/jobs | Stopped. No listeners on 4300/5300/4310/5310/4321/5321/4322/5322/4323/5323/4400 at the end. |

### 2.2 FIRST THING TO DO IN SESSION 6

```powershell
$env:TEMP=(Resolve-Path .tmp/tmpdir).Path; $env:TMP=$env:TEMP
pnpm typecheck
pnpm test
```
Fix every failure before anything else. Most likely failures are listed in §4.1 (io-export.test.ts guesses) and §4.2.

---

## 3. Work done in session 5 (by owner), with root causes

### 3.1 Lead

| Item | Change | Files |
|---|---|---|
| Baseline | Confirmed S4 items N1 (storage `/api` prefix + `DELETE /api/media/:id`), N2 (VersionHistoryPanel rewrite, Radix dialog, JSON→`generateHTML` preview, rename/restore, no delete), N3 (lazy panels not statically re-exported from `collab/index.tsx`/`ai/index.tsx`) had all landed. | — |
| **V7 / N5 responsive (DONE)** | **Root cause:** page fixed at 816 px with CSS `zoom` = user zoom only → cut off at ≤768 px; header right-hand actions (presence, history, comments, share, bell, account) + menubar didn't fit at 390 px → overlaps. **Fix:** new store state `fitScale` + `setFitScale` and helpers `effectiveZoom()` / `useEffectiveZoom()` = `min(userZoom, fitScale)`; EditorView measures canvas inner width with a ResizeObserver (`canvasRef` on `<main class="ink-editor__canvas">`) and sets `fitScale = avail / (pageWidthIn*96)` (1 in pageless). Page style uses effective zoom. StatusBar shows the effective % with "fitted to window" in label/title. ImageView drag-resize divides by `effectiveZoom()`. Header: right group gets class `ink-editor__actions`; presence + history get `ink-header-wide`; new "More actions" overflow menu (`MoreVertical`, class `ink-header-narrow`) containing Version history and "Go to <collaborator>" items; Comments IconButton gets `relative` (badge positioning). CSS: `≤900px` hide `.ink-header-wide` + save status, show `.ink-header-narrow`; `≤600px` menubar horizontally scrollable (hidden scrollbar), Share label visually hidden (`.ink-editor__share-label`, Button keeps `aria-label="Share"`), title max 40vw/16px. **Verified:** layout audit — page 736×953 at 768 px, 358×464 at 390 px, no cut-off; at 390 px menubar right=188, actions left=194 (no real collision; the audit script's "overlap" lines at 390 px are false positives from menubar items scrolled out of the clipped menubar). | `apps/web/src/editor/store.ts`, `apps/web/src/pages/editor/EditorPage.tsx`, `apps/web/src/editor/StatusBar.tsx`, `apps/web/src/editor/nodeviews/ImageView.tsx`, `apps/web/src/editor/editor.css` (new block after the `@media (max-width:720px)` mode-label rule) |
| **A1 Storage (DONE, PASS)** | `.tmp/a1/a1.mjs`: upload PNG → insert via editor → duplicate → trash + permanent DELETE original (204) → `GET /api/media/:id` 200 `image/png`; `/api/storage` usage 69 B / 1 file; `/storage` lists file; sidebar meter present; 0 page errors. `.tmp/a1/quota.mjs`: admin `PATCH /api/admin/users/:id {quotaBytes:10}` → editor Insert→Image→Upload → toast "Couldn't upload big.png: Storage full — you've used 0 B of 10 B". Orphan GC confirmed scheduled (`routes/storage.ts` setInterval). | scripts only |
| **A7 (DONE)** | `grep "stub("` in apps/web/src → none. | — |
| **P1 (DONE mid-session)** | Build OK, no chunk warnings. Chunks: editor 410 kB, collab 337 kB, EditorPage 306 kB, react 304 kB, katex 259 kB. | — |
| P2 (PASS mid-session, re-run needed) | see §2.1 | — |
| **N9 bundle finding (NOT FIXED)** | See §4.4 — entry chunk statically imports the `editor` and `collab` vendor chunks, so login/home download ~230 kB gzip of editor code. Attempted fix reverted. | `apps/web/vite.config.ts` (reverted to original) |
| Docs | Updated `HANDOFF-M2-SESSION2.md` with §7b, V7/A1/A7/P1/C5 ticks, N7/N8 findings. | — |

### 3.2 Agent *export-quality* (N8 + A5/A6 + Title/TOC export) — code complete, tests NOT run

**Root causes found (all fixed in code):**
1. **Security:** `pdf.ts`/`epub.ts` read media files with **no access check** → an exporter could inline media from docs they can't read (any media id in the JSON). Now all media goes through `MediaFiles` (`io/mediaFiles.ts`) bound to the exporting `userId` and `canReadMedia`.
2. `pdf.ts` used `require.resolve` in an ESM module → threw, was swallowed → **PDFs never had KaTeX CSS/fonts** (math rendered unstyled).
3. PDF header used CSS `position: running()` which **Chromium ignores** → headers never appeared.
4. EPUB nav ids were slugs that **didn't match** rendered heading ids → broken TOC links.
5. EPUB image extension came from MIME subtype (`svg+xml`, `jpeg`) — same bug in DOCX `inkwell/media` part names.
6. EPUB `dc:modified` had milliseconds (EPUB3 requires `YYYY-MM-DDThh:mm:ssZ`).
7. Old PDF 501 fallback only triggered on certain error message substrings; other launch failures became 500.
8. `io/routes.ts` built PDF page setup by hand (ignoring partial/invalid setups) instead of `normalizePageSetup`.
9. DOCX silently dropped unsupported images (EMF/WMF/WebP).

**Files:**
- `apps/server/src/io/pdf.ts` — **rewritten.** `renderDocument` (KaTeX HTML) + `DOC_CSS` + `katexInlineCss()`; images only via `MediaFiles.dataUri` for `userId`; page size `pageSizeIn`; header/footer from `tokenize()`/`effectiveFooter()` with escaped literals and explicit 9pt. **On Chromium ≥131 (installed build is 159) uses CSS `@page` margin boxes with `counter(page)`/`counter(pages)` and `@page :first` for different-first-page; older Chromium falls back to `headerTemplate`/`footerTemplate`.** Pageless → page size but no header/footer. JS disabled and **all network requests blocked** in the PDF page (no SSRF). Browser reuse, semaphore (2), idle close 60 s; any launch failure → logged + 501 fallback, not retried for 30 s. New exports `closePdfBrowser()`, `buildPrintHtml`, `templateHtml`, `marginBoxContent`. `userId` now **required**.
- `apps/server/src/io/epub.ts` — **rewritten.** `renderDocument` with MathML; images in `OEBPS/images/<id>.<ext>` via `extForMime`, de-duplicated, only EPUB core media types (EMF/TIFF/AVIF excluded); nested nav from `RenderResult.headings` (ids match); mimetype first + STORED; `dc:modified` w/o ms; `properties="mathml"` when math; escaped titles; language; landmarks nav; stable identifier `urn:inkwell:<docId>`; media through `MediaFiles` + `userId`.
- `apps/server/src/io/routes.ts` — PDF uses `pageSetupFromDoc`, passes `userId` and `req.log`; EPUB gets `userId` + docId; **mammoth import maps Word Title/Subtitle styles** → `<p data-style="title|subtitle">` via new `docxStyleClassesToSchema`.
- `apps/server/src/io/docx.ts` — real Word headers/footers: `{page}`→`PageNumber.CURRENT`, `{pages}`→`PageNumber.TOTAL_PAGES` (PAGE/NUMPAGES fields); default footer from `effectiveFooter`; different-first-page → `titlePage` with blank first header/footer; pageless → none; header/footer distance from margins; page setup via `normalizePageSetup`. Unsupported/unreadable images (EMF, WMF, WebP, missing) → visible `[Image (EXT): name]` placeholder (linked when possible). `inkwell/media` names use `extForMime` with matching content types. **Title/Subtitle → Word built-in "Title"/"Subtitle" styles; `tableOfContents` → real Word TOC field** (hyperlinks, heading range 1..maxLevel, `features.updateFields: true`).
- `apps/server/src/io/render.ts` — title/subtitle paragraphs → `<p class="doc-title|doc-subtitle">` (+CSS); `tableOfContents` node → list of links (or plain) to heading ids `h-1, h-2…` (document order); pre-pass `collectHeadings` so a TOC before its headings works; headings inside a TOC skipped; helpers `tocOptions`, `paragraphStyleName`.
- `apps/server/src/io/convert.ts` — `expandForTextExport`: Markdown title `# `, subtitle italic, TOC bullet list of links; TXT "•" list.
- `apps/server/test/io-export.test.ts` — **new, 12 tests, never typechecked or run.** Covers EPUB structure (mimetype first/stored, OPF, nav ids ∈ chapter, image ext, MathML, well-formed XML); media access for EPUB/DOCX/PDF HTML; PDF A4 landscape page size + header/page-number text (skips without Chromium); PDF different-first-page & pageless; DOCX PAGE/NUMPAGES, `titlePg`, landscape; EMF/WebP placeholders; title/subtitle/TOC across render/DOCX/mammoth/MD/TXT.
- `.tmp/probe/*.mjs` + two probe PDFs — scratch; delete.

Manual probe: installed Chromium 159 produced A4 landscape 841.92 × 594.96 pt with working margin-box page counters.

### 3.3 Agent *access-verify* (A2, A4, V5, N7) — 34/36 browser checks pass, tests NOT run

**Root causes found (all fixed in code; server tests NOT yet written):**
1. **Restrict-download bypass:** `POST /api/docs/:id/duplicate` ("Make a copy") never called `canDownload` → viewers could copy restricted docs. Now 403 for viewers/commenters when restricted.
2. **Settings changes didn't reach open tabs:** `refreshAccess` in `collab/server.ts` only compared the *role*; toggling "editors can share"/"restrict download" didn't drop/re-auth sockets. Now compares an `accessFingerprint` (role, canShare, canDownload).
3. **Stored XSS in comments (N7):** `CommentsPanel.tsx` rendered bodies with `dangerouslySetInnerHTML`.
4. **@mentions impossible from UI (N7):** the "Mention" button appended literal `@{user-id}`.
5. Notification deep link `?comment=<threadId>` was never read anywhere.
6. `RequestEditAccessButton` remembered requests in an in-memory Set → never learned about denial (V5).
7. Ctrl/Cmd+Alt+M did nothing for commenters (editor ignores keys in read-only mode).
8. Share-dialog settings checkboxes didn't update until the server replied.

**Files:**
- `apps/server/src/routes/docs.ts` — duplicate route `canDownload` check (403).
- `apps/server/src/collab/server.ts` — `accessFingerprint`; `refreshAccess` drops connections when role/canShare/canDownload change.
- `apps/server/src/routes/access.ts` — **new `GET /api/docs/:id/access-requests/mine`** → caller's latest request `{role,status,createdAt,resolvedAt}` or null. (Grant-expiry sweep timer already existed here: `EXPIRY_SWEEP_INTERVAL_MS`.) **Not yet in `docs/API.md`.**
- `apps/web/src/sharing/RequestEditAccess.tsx` — rewritten on the new endpoint; pending state "Edit access requested" (polls 30 s); after denial "Your last request was declined … You can ask again".
- `apps/web/src/sharing/common.ts` — `myRequestKey`, `MyAccessRequest` type.
- `apps/web/src/sharing/NotificationsBell.tsx` — when unread count rises, invalidates notifications, my-request, doc access, docs list.
- `apps/web/src/sharing/ShareDialog.tsx` — optimistic settings toggles with rollback.
- `apps/web/src/collab/mentions.tsx` — **new**: `CommentBody` (plain text, `@{id}` → "@Name" chips, only http(s) links clickable); `MentionTextarea` (ARIA combobox/listbox; `@` opens picker: doc collaborators first, then `/api/users/search`; ↑/↓, Enter/Tab, Esc); helpers converting "@Name"↔`@{id}`; warning when a mentioned person lacks access + "Give comment access" for sharers.
- `apps/web/src/collab/CommentsPanel.tsx` — XSS removed; MentionTextarea; edit converts names→tokens; handles `?comment=` (strip param, focus thread, retry up to 8 s while doc syncs).
- `apps/web/src/pages/editor/EditorPage.tsx` — 2 surgical edits: `?comment=` opens comments panel; page-level Ctrl/Cmd+Alt+M when user can comment.
- Scripts: `.tmp/av/api.mjs` (31/31 pass), `.tmp/av/ui.mjs` (34/36), `.tmp/av/dbg.mjs`.

**Results:** A2 (a) commenter link ✅, (b) editors-can-share OFF: API ✅ (canShare false; 403 on share/link/role), **UI live-disable of Share button UNTESTED** (script raced the optimistic toggle; fix: `await expect(cb).not.toBeChecked()`), (c) restrict download ✅ (menu items disabled, Ctrl+P/C blocked, export 403, editors unaffected, lift applies live), (d) grant expiry → tab drops to "You need access" in ~4 s ✅, (e) ownership transfer via Share dialog ✅, (f) Shared with me ✅. A4 share / access-request (deep link opens Share) / access-resolved approve+deny / comment-reply / ownership / badge / mark read / mark all / persists after reload ✅. **Mention:** picker, insert, chip, notification text, no-access warning + Give comment access ✅; **mention deep-link focusing the thread UNTESTED** (script used `getByRole('option',{name:/Dora/})` which matched 2 elements → use `.first()`; a probable fix for a too-early effect cleanup is in but unverified). V5 ✅.

### 3.4 Agent *admin-ai-verify* (A3 done, V6 not started)

**A3 Admin console — ALL PASS** (`.tmp/aa/admin.mjs`, zero console errors, no unexpected 4xx/5xx): admin gets 404 on private doc + versions/comments/sharing/export and the browser shows "You need access"; users table search, suspend (cancel works; suspended user signed out; login 403), restore, make/remove admin, quota edit via Enter, sign out everywhere, transfer, delete-with-transfer (disabled until email typed); last admin → 409 shown as "This is the last administrator. Make someone else an administrator first." (**verified by mocking the 409** — real 409 only reachable via race because UI disables removing your own admin); docs table metadata-only, disable link, trash/restore, change owner; policy max link role viewer → editor link 400, domain allowlist 403/OK, link sharing off 403, signup off → register 403 with explanatory page; audit log has all 13 admin actions, paging (`page=2`); keyboard: row menu Enter, Esc restores focus, dialog focus trap + return; non-admin → 403 page/API.

**Bugs fixed:**
1. Policy Save and quota dialog **silently did nothing** — root cause: `<input type=number step={0.5} min={0.01}>` → native constraint validation rejected values like 2 or 5 GB and blocked submit with no message. Fix: `noValidate` on form, `step="any"`.
2. Register page showed the form when signups were off; 403 gave a generic error. Fix: "New sign-ups are turned off" + Sign in button; login hides "Create an account".
3. Focus fell to `<body>` after dialogs opened from row menus closed (menu item unmounted; WCAG 2.4.3). Fix: `returnFocusToRow()` + `ConfirmState.returnFocusTo` + Dialog `onCloseAutoFocus`.
4. Audit log showed raw codes for other modules' actions (`share.*`, `access.*`, `doc.settings`, `media.delete`). Fix: labels + "Sharing changes"/"Access requests" filters.

**Files:** `apps/web/src/pages/admin/{PolicyPanel,UsersPanel,DocsPanel,AuditPanel,ui}.tsx`; `apps/web/src/components/ui/Dialog.tsx` (additive optional `onCloseAutoFocus` prop); `apps/web/src/pages/auth/LoginPage.tsx` (two edits written via PowerShell after EIO — **check JSX**); `.tmp/aa/admin.mjs`, `.tmp/aa/debug.mjs`.

**V6 AI UI — NOT tested in a browser.** Code reading found these **unfixed bugs**:
5. Bubble/palette send action ids `fix` and `simplify`, but shared `AI_ACTIONS` contract accepts `fix-grammar` (and `simplify`) → "Fix grammar & spelling" would 400. *(verify exact ids in `packages/shared` `AI_ACTIONS` and server `ai/routes.ts`)*
6. `AiChatPanel` calls `runAi(... action 'chat')` which drives the **inline preview**, not the chat; replies never appear in the chat list; `messages` history never sent; panel keeps its own state instead of the store's `chats`.
7. `AiChatPanel` renders AI output with `dangerouslySetInnerHTML` (**XSS**); "Insert" inserts raw markdown instead of formatted content (should go through `loadMarkdown`/marked → sanitize → `insertContent` HTML, or markdown→PM JSON).
8. `window.prompt()` used for custom prompt (bubble) and translate/custom (palette) — replace with inline inputs.
9. Palette listens for Mod+J on `window` while the editor extension's Mod+J sets a store flag the palette never reads; "⌘J to close" hint wrong; no focus trap.
10. `AiInlinePreview`: Close button lacks a label; "Suggest" sends hard-coded `{id:'current-user'}`; "Generate" reads `editor.storage.inkContext` (probably nonexistent); error state never shown; renders nothing in insert mode (empty selection) so "Continue writing" has no preview.
11. Unused imports / `any` types (`useEditor`, `useMemo`, `selectionText`, …).

### 3.5 Agent *docs-features* — **nothing implemented** (stopped during reading)

Planned design (adopt it; exporters already match these names):
- Schema (`packages/schema/src/index.ts`): `ParagraphStyle` global-attribute extension on `paragraph`: attr **`styleName`** (`'title'|'subtitle'|null`), renderHTML `data-style` + `class="ink-title|ink-subtitle"`, parseHTML from `data-style` or classes `Title`/`Subtitle`/`doc-title`/`doc-subtitle`; **`keepOnSplit:false`** (Enter after Title → Normal, like Docs). Atom block node **`tableOfContents`** attrs `style: 'links'|'plain'`, `maxLevel` (default 3) → `<nav data-type="table-of-contents" data-style data-max-level>`. Add to `getSchemaExtensions` and `SCHEMA_NODE_NAMES` (if present).
- Web: extend `BlockStyle` with `'title'|'subtitle'` in `editor/actions.ts` (`applyBlockStyle` must clear `styleName` when applying Heading/Normal since setNode copies attrs); Toolbar `STYLE_LABELS`/`STYLE_ORDER`; MenuBar Format → Paragraph styles; slash items; `useToolbarState`; CSS `.ink-title`/`.ink-subtitle` both themes (replace the speculative comment near `editor.css:1058`). Outline: include Title/Subtitle (unverified Docs behaviour — Google help pages fetched truncated).
- TOC NodeView computes headings **by index** from `editor.state.doc` (no per-heading ids → collab-safe; matches exporter `h-N` numbering); click scrolls to heading; Insert → Table of contents (links / plain variants) + slash item; wire via `clientOverrides` in `editor/extensions/index.ts`.
- Special characters: `editor/specialChars.ts` data module + `SpecialCharsDialog` (searchable ARIA grid, arrow-key nav, Enter inserts); add `'specialChars'` to `EditorDialog` union in `store.ts` and to `EditorDialogs`; Insert menu item.
- Paint format: ProseMirror plugin (armed state is local UI, all applications are normal transactions → syncs); toolbar `TbButton` with `aria-pressed`; single click = apply once, double-click = sticky until Escape; cursor class while armed. Copies marks + paragraph attrs (textAlign, lineHeight, indent, styleName, heading level).
- Tests in `packages/schema/test/*.test.ts` (included by root vitest config). `@tiptap/html` is only installed under `apps/server` → import from there or use `getSchema` + DOMParser; **do not add deps**.
- **Interaction risk:** export-quality's tests and DOCX code emit/expect `styleName` and `tableOfContents`; until the schema has them, `buildDocState`/`htmlToJSON` may **drop or reject** those nodes/attrs → some io-export tests may fail and DOCX re-import of Title/Subtitle will lose the style. Implementing the schema part first fixes this.

---

## 4. Open problems / root causes not yet fixed

### 4.1 `apps/server/test/io-export.test.ts` guesses (expect failures)
- exact mammoth HTML for Title/Subtitle and TOC field instruction text (`TOC \h … \o "1-2"`);
- TOC/title JSON before the schema supports them (`buildDocState` may drop unknown node/attr);
- `titlePg` regex; `[Image (WEBP): pic.webp]` label text;
- happy-dom `DOMParser` XML error reporting (`parsererror` element?);
- hand-made WebP bytes may fail upload magic-byte sniffing.

### 4.2 Things that may break typecheck/tests/e2e
- `LoginPage.tsx` JSX (PowerShell write), `Dialog.tsx` new prop, `CommentsPanel.tsx`/`mentions.tsx` (only web typecheck run, result not seen), `io-export.test.ts`.
- `pdf.ts` now **requires** `userId` — any other caller (tests in `io.test.ts`?) must pass it.
- e2e test 3 (`e2e/editor.spec.ts`) — RequestEditAccess UI changed (button text/states, popover). Re-run and adjust selectors.
- `closePdfBrowser()` is **not hooked into shutdown** — add to `app.addHook('onClose')` in `apps/server/src/app.ts` (otherwise Chromium may linger on server close and in tests).

### 4.3 V1 visual QA (pixel-level) still not done
No model in S3–S5 could view images. `.tmp/visual5/{1440-light,1440-dark}-*.png` capture home, slash, editor, bubble, comment composer, comments, find, File/Insert/Format menus, page setup, share, history, AI palette, storage, admin, admin users, admin policy. Script: `.tmp/smoke/visual.mjs` (env `OUT`, `THEMES`, `W`, `H`). Low-contrast items flagged in S4 (N5): avatar initials "A" 3.56:1 (light), "Group documents into folders." hint 3.12:1 — **not fixed**.

### 4.4 N9 — entry bundle eagerly loads editor + collab vendors (NOT fixed)
**Finding:** `apps/web/dist/index.html` modulepreloads `collab-*.js` (337 kB) and `editor-*.js` (410 kB) and the entry chunk `import`s `editor-*.js` (`import{it as t,nt as n}from"./editor-…js"`). Source map of the editor chunk shows it contains **react, react-dom, react/jsx-runtime, use-sync-external-store, fast-equals, @floating-ui/***, i.e. React itself was placed in the `editor` chunk, so every page (login, home, admin) downloads the editor vendor chunk. The entry's `it`/`nt` exports are a highlight.js helper and **`react/jsx-runtime`**.
**Hypothesis 1 (tried, FAILED):** `manualChunks` regex for `@tiptap` matched pnpm/bun paths like `.bun/@tiptap+react@…/node_modules/react/…`. Rewrote `manualChunks` to classify by the package after the **last** `node_modules/` → **build output hashes were byte-identical**, so the function form had no effect on this. Reverted.
**Research:** Vite 8 migration guide: *"The function form `output.manualChunks` is deprecated. Rolldown has the more flexible `codeSplitting` option"* (https://vite.dev/guide/migration). Rolldown docs: https://rolldown.rs/in-depth/manual-code-splitting and https://rolldown.rs/reference/OutputOptions.codeSplitting (groups with `test`, `name`, `priority`; forces a `runtime.js` chunk). Note: paths in this repo are under `node_modules/.bun/...` (the store layout is bun-style despite pnpm), so tests must match the final `/node_modules/<pkg>/` segment.
**Next approach:** move to `build.rolldownOptions.output.codeSplitting.groups` with explicit priorities: `react` group (`/node_modules[\\/](react|react-dom|scheduler|react-router(-dom)?|use-sync-external-store)[\\/]/`, highest priority), `collab`, `editor` (tiptap/prosemirror/floating-ui/highlight.js/lowlight), and keep KaTeX separate. Then verify: entry chunk must not import `editor-*`/`collab-*`; `index.html` must not modulepreload them; measure login page transfer with Playwright (`page.on('response')` sum). Also check what in `main.tsx`/`lib/auth.tsx`/`toast.tsx` imports highlight.js (`ue` = highlight.js internal) — could be an eager import of something that pulls lowlight.

### 4.5 Other known gaps
- `docs/API.md` lacks `GET /api/docs/:id/access-requests/mine` and the duplicate-403 rule.
- PDF "different first page" needs Chromium ≥131 (document in README).
- `RequestEditAccessButton` polls every 30 s (acceptable; could use the notification push instead).
- True in-editor pagination is out of scope (page guides only).

---

## 5. Remaining tasks — ordered plan for session 6

> Tick in this file as you go. Run independent items in parallel with subagents (ports: lead 4310/5310; agents 4321/5321, 4322/5322, 4323/5323 with `--bypass-lock`). Each subagent must get the rules from §1 (TEMP, ports, no installs, write scope, EIO retry).

### 5.0 Stabilise (lead, first)
- [x] **S1** `pnpm typecheck` → fix all errors (see §4.2).
- [x] **S2** `pnpm test` → fix failures; adjust io-export guesses (§4.1). Keep ≥118 + new tests green.
- [x] **S3** Hook `closePdfBrowser()` into `app.ts` `onClose`.
- [x] **S4** Delete `.tmp/probe/`, `.tmp/aa/debug.mjs`, `.tmp/av/dbg.mjs`.

### 5.1 Finish verification of S5 agent work
- [x] **T1** Server tests for access-verify fixes: duplicate 403 for viewer when restricted / 201 for editor; `GET /access-requests/mine` null→pending→denied; `refreshAccess` closes viewer socket on `restrictDownload` toggle and editor socket on `editorsCanShare` toggle.
- [x] **T2** Re-run `.tmp/av/ui.mjs` after fixing the script (`.first()` on Dora option; wait `not.toBeChecked()`), confirm A2(b) live Share-disable and mention deep-link focus.
- [x] **T3** Re-run `.tmp/aa/admin.mjs` (A3 regression).
- [x] **T4** `docs/API.md`: add `access-requests/mine`, duplicate restriction, export notes (PDF margin boxes, EPUB media types, DOCX placeholders/TOC/Title).

### 5.2 AI UI (V6) — fix bugs §3.4 #5–#11, then browser-verify
- [x] **AI1** Align action ids with `AI_ACTIONS` (single source: import the shared constant in UI).
- [x] **AI2** Rewrite chat flow: store-backed `chats`, send history, stream into chat list (not inline preview).
- [x] **AI3** Sanitised markdown rendering in chat (marked + DOMPurify — `purify.es` is already in the bundle, check which package provides it) and Insert as formatted content.
- [x] **AI4** Replace `window.prompt()` with inline inputs; fix Mod+J ownership (one source of truth in store), focus trap, correct hint.
- [x] **AI5** Inline preview: labelled Close, real user in Suggest, real context, error state, insert-mode preview for "Continue writing".
- [x] **AI6** `.tmp/aa/ai.mjs`: select → bubble action → accept/discard/insert below; Mod+J custom prompt; chat send/stream/insert; viewer sees no AI; zero console errors (AI_MOCK=1).

### 5.3 Docs-parity features (docs-features plan §3.5) — user asked for "feature-rich ASAP"
- [x] **F1** Schema: `styleName` (Title/Subtitle) + `tableOfContents` node; schema round-trip tests. **Do first** — export code already depends on it.
- [x] **F2** Title/Subtitle UI (toolbar dropdown, Format menu, slash, CSS both themes, outline).
- [x] **F3** Table of contents (Insert menu 2 variants + slash; live NodeView; click-to-scroll).
- [x] **F4** Special characters dialog (ARIA grid).
- [ ] **F5** Paint format.
- [x] **F6** Low-contrast fixes from N5.
- Candidate next features (research before building; not yet scoped): word-count already exists; consider Docs "Smart chips"/@-date, emoji picker, headers/footers editable in-page, columns, bookmarks/links to headings, spell-check language, offline (y-indexeddb), templates gallery, document outline already exists.

### 5.4 Performance
- [x] **N9** Fix entry bundle per §4.4 using Rolldown `codeSplitting.groups`; verify login/home don't load editor/collab.

### 5.5 Acceptance items still open (from old §8.4)
- [ ] **A5** Open exported .docx in Word/LibreOffice (manual, human) — native images, embedded media placeholders, headers/footers with page numbers, TOC updates on open; re-import lossless.
- [x] **A6** PDF: tick once io-export PDF tests pass (A4/Letter, landscape, margins, header/footer tokens, page numbers).
- [ ] **V1** Pixel visual QA (human or image-capable model) using `.tmp/visual5/`.
- [ ] **C4** Move useful `.tmp/smoke/*.mjs`, `.tmp/a1/*.mjs`, `.tmp/av/*.mjs`, `.tmp/aa/*.mjs` checks into `e2e/` specs (they're the best regression coverage we have) or delete.

### 5.6 Final gate
`pnpm typecheck` clean · `pnpm test` all green · `pnpm e2e` 4/4 (+ any new specs) · web build OK, no warnings · production build + smoke on :4400 passes · all §5 items ticked. Then mark the goal complete. (There is a persisted session goal "Complete remaining Inkwell M2 work…" — after resume, re-arm it with `UpdateGoal action=resume` only if the user asks to continue.)

---

## 6. Reference

### 6.1 Script inventory (`.tmp/`)
| Script | Purpose | Last result |
|---|---|---|
| `.tmp/smoke/smoke.mjs` | core flow (BASE env) | PASS on prod :4400 |
| `.tmp/smoke/visual.mjs` | screenshots light/dark | ran, 0 errors (`.tmp/visual5/`) |
| `.tmp/smoke/layout-audit.mjs` | DOM layout at widths 1440…390 | page fits; 390 overlaps are false positives |
| `.tmp/smoke/narrow.mjs` | 390 px header geometry | menubar r=188 < actions l=194 |
| `.tmp/smoke/{features,menu,slash,live,esc,layout,storage*}.mjs` | S3/S4 checks | not re-run in S5 |
| `.tmp/a1/a1.mjs`, `.tmp/a1/quota.mjs` | A1 storage + quota toast | PASS |
| `.tmp/av/api.mjs`, `.tmp/av/ui.mjs` | A2/A4/V5 | 31/31, 34/36 (script issues) |
| `.tmp/aa/admin.mjs` | A3 | PASS |

### 6.2 Key files
| Area | Path |
|---|---|
| Editor page | `apps/web/src/pages/editor/EditorPage.tsx` (EditorPage → EditorShell → EditorView) |
| Editor UI store | `apps/web/src/editor/store.ts` (`fitScale`, `useEffectiveZoom`, `effectiveZoom`) |
| Editor CSS | `apps/web/src/editor/editor.css` (responsive header block after the 720 px mode-label media query) |
| Chrome | `apps/web/src/editor/{MenuBar,Toolbar,StatusBar,FindBar,Outline}.tsx`, `dialogs/*`, `actions.ts`, `extensions/*` |
| Comments/mentions | `apps/web/src/collab/CommentsPanel.tsx`, `collab/mentions.tsx` (new) |
| Sharing UI | `apps/web/src/sharing/{ShareDialog,AccessGate,RequestEditAccess,NotificationsBell,common}.tsx/ts` |
| Admin UI | `apps/web/src/pages/admin/*` |
| AI UI | `apps/web/src/ai/*` (bugs §3.4) |
| Server export | `apps/server/src/io/{routes,pdf,epub,docx,render,convert,pageSetup,mediaFiles}.ts` |
| Media/storage | `apps/server/src/lib/{mediaStore,mediaRefs}.ts`, `routes/{media,storage}.ts` |
| Access | `apps/server/src/routes/{access,sharing,docs,notifications}.ts`, `lib/permissions.ts`, `collab/server.ts` |
| Admin server | `apps/server/src/admin/routes.ts` |
| Contracts | `packages/shared/src/index.ts`; schema `packages/schema/src/index.ts` |
| Build config | `apps/web/vite.config.ts` (original `manualChunks`; see §4.4) |

### 6.3 EIO-safe file write (PowerShell)
```powershell
$f=(Resolve-Path 'apps/web/src/pages/editor/EditorPage.tsx').Path
for($i=0;$i -lt 10;$i++){ try { $c=[IO.File]::ReadAllText($f); $c=$c.Replace('OLD','NEW'); [IO.File]::WriteAllText($f,$c); 'ok'; break } catch { Start-Sleep -Milliseconds 300 } }
```
Always confirm the `OLD` text exists (`$c.Contains('OLD')`) and re-read after writing.

### 6.4 Out of scope (M3)
SMTP email (only `notify()` seam), SSO/SAML, password-protected/expiring links (per-user grant expiry IS in M2), ODT/RTF export, true in-editor pagination, Postgres/S3 adapters, `.inkwell` bundle.

---
*End of handoff.*
