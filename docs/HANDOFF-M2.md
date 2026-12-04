# Inkwell M2: session handoff

> **Read this first.** It is the complete brief for the next session. It covers the conversation, decisions, the current code state, the work already done, and the exact plan for the remaining work, split across agents.
> **Written:** 2026-12-04, at the end of session 1, before any builder agent was started.
> **Repository:** `C:\Users\arnav.jade\Documents\Trial Repos\Codex trial`. Git is on branch `main` with **no commits yet**; every file is untracked.

---

## 0. Main goal (verbatim intent)

The user is building **Inkwell**, a self-hostable **one-to-one competitor to Google Docs and Word Online**. M2 must deliver four things:

1. **A full rich-text editor.** Today `/d/:id` renders an empty `TODO` page. The editor must be able to **export the document** to PDF, DOCX and other formats.
2. **A backend that stores users' data and files.** Users can retrieve their files at any time. Saved files must hold **all multimedia the editor allows** (images, video, audio, PDFs, equations and so on), not only text. "It should work like a Word file."
3. **An admin dashboard** to control user access.
4. **Per-document user access**, modelled on Google Docs and Word Online:
   - A document shared by link opens for other users **under their own Inkwell account**.
   - Those users can only edit if the owner gives **them** edit permission.

The user asked for research first (largely done; see `docs/research/m2-remaining-features.md`), then a remaining-task list, then implementation. **If something is unclear, ask the user with AskUserQuestion. Don't guess on product choices.**

The persisted goal is "Implement Inkwell M2 per approved plan … all typecheck/tests green". It may be paused; resume it with `UpdateGoal action=resume` when the user says continue.

---

## 1. Conversation summary

1. **The request.** The user listed the four features above. They asked for competitor research (mostly already in `docs/research/*`), a task list ordered newest-first, then implementation.
2. **Audit.** The lead read the repo, docs and code, then ran the typecheck and tests. Findings are in §3.
3. **Choices.** The lead asked four questions and the user picked the recommended option each time (§2).
4. **Plan.** The plan was approved (§4–§7 restate it in full).
5. **Phase 0.** The lead finished Phase 0: the research doc, the shared contracts, migration 2, the typecheck fix, the core permission and admin plumbing, new dependencies, and placeholder modules. Typecheck and all 72 tests are green.
6. **Handoff.** The lead was about to start 6 parallel builder agents when the user stopped the session to save tokens and asked for this handoff.

---

## 2. Decisions confirmed by the user (binding)

| # | Question | Decision |
|---|---|---|
| D1 | Link-sharing model | **The Google model plus request access.** <br>• General access is **Restricted** or **Anyone with the link**. The link role is Viewer, Commenter or Editor, and **defaults to Viewer**. The admin can cap the max link role or disable links. <br>• Link visitors must be **signed in with their own account**. <br>• Viewers and commenters, and users with no access, can **Request access** or **Request edit access**. The owner approves per user, or an editor can if "editors can share" is on. <br>• Edit rights come from a per-user grant, or from the owner deliberately setting the link to Editor. |
| D2 | "Work like a Word file" | **DOCX with all media embedded.** <br>• Images are native Word images. <br>• Video, audio and PDF attachments are **packaged inside the .docx** with a hyperlinked placeholder (poster or caption). Word cannot play inline video. <br>• A private `inkwell/` part (`inkwell/document.json` plus `inkwell/media/*`) makes an Inkwell DOCX re-import into Inkwell **losslessly**. <br>• The user did NOT ask for a separate `.inkwell` bundle format. |
| D3 | PDF export | **Server-side headless Chromium through `playwright-core`**. It is a real `.pdf` download using page size, orientation, margins, header, footer and page numbers. If Chromium is unavailable the server returns **501 `{fallback:'print'}`** and the client falls back to `window.print()`. |
| D4 | Admin model | **Admins:** users in the `ADMIN_EMAILS` env var (comma-separated), **or the first registered user** when no admin exists. <br>**Metadata only:** admins manage users (suspend, role, quota, sessions, transfer, delete), policy and the audit log. They see document metadata but **cannot open document content** unless it is shared with them. This matches Google Workspace. |

---

## 3. Project facts (stack and conventions)

- **Monorepo:** pnpm workspace. The package manager is `pnpm@11.9.0` and Node is **v24.16.0**. **No Docker and no native modules.**
- **`apps/server`:**
  - Framework: Fastify 5, Hocuspocus v4.9 (WebSocket on `/collab`, same port), and the built-in **`node:sqlite`**.
  - Runs with `tsx`; there is no build step. ESM with **explicit `.ts` import extensions**.
  - Each feature module exports `register: RegisterFn` (`src/lib/context.ts`) and is mounted in `src/app.ts` under the `/api` prefix.
  - Use `HttpError` and the helpers `badRequest`, `notFound`, `forbidden`, `unauthorized`, and `parse(zod, value)`.
  - Auth: `requireUser(db, req)`. **New:** `requireAdmin(db, req)` in `src/auth/session.ts`.
  - Document permissions: `requireDocRole(db, docId, userId, minRole)`. **New:** `requireCanShare`, `canDownload`, `getDocAccess` (§5).
  - Yjs and HTML helpers live in `src/lib/ydoc.ts`. Examples: `stateToJSON`, `ydocFromState`, `htmlToJSON`, `textPreview`, `schema`.
  - Whenever a document may be open, go through `ctx.live`: `getState`, `transact`, `setTitle`, `refreshAccess(docId)`, plus the **new** `refreshUser(userId)` and `stats()`.
  - Media: `POST /api/media?docId=` (multipart field `file`, magic-byte sniffing, 50 MB limit) and `GET /api/media/:id` (Range, ETag). Files go in `data/uploads/YYYY/MM/<id>.<ext>`.
- **`apps/web`:**
  - React 19, Vite 8, Tailwind v4 (dark mode via the `.dark` class; CSS variables in `src/styles.css`), TanStack Query 5, Zustand 5, Radix UI, lucide-react, React Router 7.
  - Import alias: `@/` → `apps/web/src`.
  - API calls go through `src/lib/api.ts` (`api.get/post/patch/put/del/upload`, `ApiError`). Auth hooks are `useMe` and `useAuthConfig` in `src/lib/auth.tsx`. Toasts come from `src/components/ui/toast.tsx`.
  - UI kit in `@/components/ui`: Button, IconButton, Input/TextField, Dialog, DropdownMenu (and `DropdownMenuPrimitive`), Tooltip, Avatar, Spinner, Kbd, Select, Tabs, Popover, ContextMenu, EmptyState, ThemeToggle, cn.
- **Editor:**
  - **Tiptap v3.35** (ProseMirror) and Yjs 13.6 via `@tiptap/y-tiptap`.
  - In Tiptap v3 the cursor extension is `@tiptap/extension-collaboration-caret`. `TextStyle`, `Color`, `FontFamily`, `FontSize`, `LineHeight` and `BackgroundColor` come from `@tiptap/extension-text-style`. The StarterKit history option is `undoRedo`. Use `useEditor({ shouldRerenderOnTransaction:false })` together with `useEditorState`. Import `BubbleMenu` and `FloatingMenu` from `@tiptap/react/menus`.
  - The shared schema lives in `packages/schema` (`getSchemaExtensions({collaboration:true, lowlightCodeBlock:true})`). Custom nodes: `video`, `audio`, `fileAttachment`, `pageBreak`, `footnote`, `inlineMath`, `blockMath`, `mention`. Marks: `comment`, `suggestionInsert`, `suggestionDelete`. There is also the `Indent` extension.
- **Contracts:** `packages/shared/src/index.ts` (zod v4) is **lead-owned and additive only**: never rename or remove anything. `docs/API.md` holds the REST and web-module contracts. `docs/CONTRIBUTING-AGENTS.md` holds the team rules. **Every agent must read all three.**
- **Y.Doc layout:**
  - `XmlFragment('default')` holds the document.
  - `Map('meta')` holds `title`, `commentsRev`, `versionRev` and `pageSetup`.
  - After a comment mutation the server bumps `meta.commentsRev`, and clients refetch.
- **Commands:**
  - `pnpm typecheck`
  - `pnpm test`: Vitest, root `vitest.config.ts`. Server tests are in `apps/server/test/*.test.ts` and use `setup()` from `test/helpers.ts`, which gives an isolated temp DB plus `register(name)` for user and cookie.
  - `pnpm e2e`: Playwright. The server runs on :4300 and the web app on :5300 with mock AI. **There are no e2e spec files yet.**
  - Web build check: `pnpm --filter @inkwell/web exec vite build --outDir ../../.tmp/<name>-dist`. **Never build into the default `dist`.**
  - Dev: `pnpm dev` (web :5173, API :4000).
- **Agent rules** (from CONTRIBUTING-AGENTS.md):
  - Do **not** run `pnpm install` or `pnpm add`; ask the lead.
  - Do **not** use ports 4000 or 5173. Agent N uses ports **430N / 530N**.
  - Edit only inside your write scope, and use the Edit tool on shared files.
  - Production quality: strict TypeScript, accessible UI, lazy-load heavy libraries.
- **Chromium for PDF** is already installed at `%LOCALAPPDATA%\ms-playwright\` (`chromium-1223`, `chromium-1255`, `chromium_headless_shell-1223/1255`). `playwright-core@1.65.2` expects revision 1255.
- **Production:** `NODE_ENV=production pnpm start` serves `apps/web/dist`, the API and `/collab` on :4000.
- `data/inkwell.db` is the developer's live database (1 user, 3 docs). Migration 2 applies to it in place when the server next starts. It is additive.

---

## 4. Work completed in session 1 (Phase 0)

All of the following is done, and both `pnpm typecheck` and `pnpm test` (72/72) were green after these changes.

| File | Change |
|---|---|
| `docs/research/m2-remaining-features.md` | **New.** Code audit; competitor research (Microsoft sharing page fetched; Google items marked (K) because its help pages truncate); integration map; prioritized task list (N1–N6, L1–L7). |
| `docs/research/replication-plan.md` | Added the "§2a M2 additions" table. |
| `packages/shared/src/index.ts` | Additive changes (§5.1). |
| `apps/server/src/db/migrations.ts` | **Migration 2** (§5.2). |
| `apps/server/src/lib/platform.ts` | **New.** `getSettings`, `saveSettings`, `domainAllowed`, `audit()`, `notify()` (with an email seam), `adminEmails`, `shouldBeAdmin`, `reconcileAdmins`. |
| `apps/server/src/lib/permissions.ts` | **Rewritten** (§5.3). |
| `apps/server/src/auth/session.ts` | `UserRow` has the new columns. `toUser` adds `isAdmin`. `userFromToken` returns null for suspended users. Adds `requireAdmin()`. |
| `apps/server/src/auth/routes.ts` | Register is blocked when `signupAllowed=false` (403). The first or env-listed user becomes admin (`shouldBeAdmin`). Login returns 403 for suspended accounts and records `last_login_at`. Google OAuth respects suspension and signup policy. `/users/search` excludes suspended users. `/auth/config` returns `signupAllowed` and `pdf:true`. Registration is audited. |
| `apps/server/src/routes/docs.ts` | `roleFor` became `accessFor(db,row,userId)`, mirroring `getDocAccess`: ignores expired grants, applies the policy-capped link role, and returns `via`. `toMeta(db,row,role,via)` adds `canShare`, `restrictDownload`, `editorsCanShare`, `via` and `pendingRequests` (only when the caller can share). The **"Shared with me"** filter now also includes link docs the user has opened (`d.link_role IS NOT NULL AND s.last_opened_at IS NOT NULL`). |
| `apps/server/src/lib/context.ts` | `LiveDocs` gains `refreshUser(userId)` and `stats()`. |
| `apps/server/src/collab/server.ts` | Implements `refreshUser` and `stats`. `refreshAccess` also drops connections of suspended or deleted users. |
| `apps/server/src/app.ts` | Calls `reconcileAdmins(db)` at startup. Registers the **placeholder** modules `routes/access.ts`, `routes/notifications.ts`, `routes/storage.ts` and `admin/routes.ts`. Each currently exports an empty `register`. |
| `apps/server/test/io.test.ts` | The invalid-format assertion now uses `rtf`, because `pdf` is valid now. |
| `apps/server/package.json` | Added `playwright-core@1.65.2`, `katex@^0.16.22` and `jszip@^3.10.1`; the lockfile is updated. |
| `apps/web/src/collab/commentFocus.ts` | **Rewritten** to fix the TS errors. Typed commands `focusComment(threadId,from,to)` and `clearCommentFocus()`; the range maps through edits. |
| `apps/web/src/collab/index.tsx` | `export type { CollabSession, CollabStatus, PresenceUser }`, which fixes isolatedModules. The stubs remain. |
| `apps/web/src/sharing/index.tsx` | **New placeholder** with fixed contracts: `ShareDialog`, `AccessGate`, `RequestEditAccessButton`, `NotificationsBell` (§6, agent E). |
| `apps/web/src/storage/index.tsx`, `storage/StoragePage.tsx` | **New placeholders**: `StorageMeter`, and a default-export page. |
| `apps/web/src/pages/admin/AdminPage.tsx` | **New placeholder.** |
| `apps/web/src/main.tsx` | Adds the lazy routes `/admin/*` and `/storage`. |

**Verify first in the next session:** run `pnpm typecheck` and `pnpm test`. The server typecheck was not re-run after the final `app.ts` placeholder wiring, though those changes are trivial.

---

## 5. Contracts in place (use them; don't break them)

### 5.1 `packages/shared` additions
- **`User.isAdmin?`**
- **`AuthConfig`:** `signupAllowed?`, `pdf?`.
- **`DocMeta`:** `canShare?`, `restrictDownload?`, `editorsCanShare?`, `via?: 'owner'|'direct'|'link'`, `pendingRequests?`.
- **`Collaborator.expiresAt?`**
- **`ShareRole`** = `'editor'|'commenter'|'viewer'`.
- **`AccessRequest`** `{id, docId, userId, name, email, avatarUrl, role, message, status, createdAt}`.
- **`SharingInfo`** adds:
  - `owner?`
  - `editorsCanShare?`
  - `restrictDownload?`
  - `requests?`
  - `canShare?`
  - `policy?{linkSharingAllowed, maxLinkRole, allowedShareDomains}`
- **Schemas:**
  - `shareSchema` adds `expiresAt?`, `notify?`, `message?`.
  - New: `updateGrantSchema {role?, expiresAt?}`, `docSettingsSchema {editorsCanShare?, restrictDownload?}`, `requestAccessSchema {role default viewer, message}`, `resolveRequestSchema {approve, role?}`, `transferOwnershipSchema {userId}`.
- **`DocAccessResponse`** is either `{access:'granted', doc}` or `{access:'none', requestable, pendingRequest|null}`.
- **Notifications:** `NOTIFICATION_KINDS` (`share`, `access-request`, `access-resolved`, `mention`, `comment-reply`, `ownership`), `AppNotification`, `markNotificationsSchema {ids?, all?}`.
- **`StorageUsage`** `{usedBytes, quotaBytes(0=unlimited), fileCount, byKind, largest[]}`.
- **Admin:**
  - Types: `AdminSettings`, `DEFAULT_ADMIN_SETTINGS` (signup on, links on, maxLinkRole editor, any domain, 5 GB default quota), `AdminUser`, `AdminDoc`, `AdminStats`, `AuditEntry`, `Page<T>`.
  - Schemas: `adminSettingsSchema`, `adminUpdateUserSchema {isAdmin?, suspended?, quotaBytes?, name?}`, `adminTransferSchema {toUserId}`, `adminDeleteUserSchema {transferTo|null}`, `adminDocUpdateSchema {linkRole:null?, trashed?, ownerId?}`.
- **`EXPORT_FORMATS`** now includes `'pdf'` and `'epub'`.
- **`PageSetup`** adds:
  - `orientation?`
  - `header?` and `footer?`: text with the tokens `{page}`, `{pages}`, `{title}`, `{date}`
  - `pageNumbers?`
  - `differentFirstPage?`
- **`PAGE_SIZES_IN`**: inch dimensions for letter and a4.

### 5.2 Migration 2 (DB)
- **`users`:** `is_admin`, `suspended_at`, `quota_bytes` (NULL means the default), `last_login_at`.
- **`documents`:** `editors_can_share` (default 1, the Google default), `restrict_download` (default 0).
- **`doc_permissions`:** `expires_at`, `granted_by`.
- **`doc_media(doc_id, media_id, created_at, PK)`**: backfilled from `media.doc_id`. Index `media_owner`.
- **`access_requests(id, doc_id, user_id, role, message, status pending|approved|denied, created_at, resolved_by, resolved_at)`**
- **`notifications(id, user_id, kind, doc_id, actor_id, data JSON, read_at, created_at)`**
- **`audit_log(id, actor_id, action, target_type, target_id, target_label, data JSON, created_at)`**
- **`settings(key, value)`**: the admin policy is stored as JSON under key `admin`.

### 5.3 `lib/permissions.ts`
- **`getDocAccess(db, docId, userId)`** returns `{id, ownerId, title, trashedAt, role, via, canShare, editorsCanShare, restrictDownload}` or `null`. Rules:
  - The owner gets `'owner'`.
  - Otherwise the role is the max of an **unexpired** direct grant and `effectiveLinkRole`. The link role is capped by `settings.maxLinkRole`, and is null when `linkSharingAllowed=false`.
  - Trashed docs are owner-only.
  - **Admins get no implicit access.**
- **`requireDocRole`**: 404 when there is no access, 403 when the role is too low.
- **`requireCanShare`**
- **`canDownload(a)`**: editor and above always; others only when `!restrictDownload`.
- **`isExpired`**
- **`effectiveLinkRole`**

---

## 6. Remaining work: agents, scopes and exact steps

Use **6 builder agents in parallel** (A–F), started together with the `Subagent` tool, plus **the lead as integrator**.

**Each agent prompt must include:**
- the agent's section from this file
- a pointer to read `docs/HANDOFF-M2.md`, `docs/API.md`, `docs/CONTRIBUTING-AGENTS.md` and `packages/shared/src/index.ts`
- its write scope
- its ports

**Rules for agents:**
- If a shared contract is missing, message `lead` (SendMessage) instead of editing `packages/shared`.
- Before finishing, run your own tests, `pnpm typecheck`, and a web build into `.tmp/<agent>-dist`.
- Report the files changed and any follow-ups.

### Agent A: editor shell (N1, N6 UI, L7). Ports 4301/5301
**Write scope:**
- `apps/web/src/pages/editor/**`
- `apps/web/src/editor/**`
- Exception: `editor/extensions/index.ts` is shared with agent B. Use Edit there only to add B's exports if asked.

**Existing pieces to compose** (read them first):
- `MenuBar` props: `editor, doc, canEdit, canComment, isOwner, pageless, onTogglePageless, onRename, onTrash, aiEnabled`
- `Toolbar({editor, canEdit, canComment})`
- `ModeSelect`
- `useEditorUi` store: dialogs are `share|pageSetup|wordCount|shortcuts|imageUrl|videoUrl|audioUrl|youtube|link|equation|import`; rightPanel is `comments|ai|suggestions`; plus `historyOpen`, `outlineOpen`, `zoom`, `findOpen`, `composerOpen`, `mode`
- `buildExtensions({docId, ydoc, provider, user, lowlight})`
- the `findKey` plugin
- `SHORTCUT_GROUPS`
- `FootnotesSection({editor})`
- `uploadAndInsert` and `pickFiles` from `editor/media.ts`
- `useCollab(docId, user, role)` and `useMetaValue(meta, key)` from `@/collab`

**Steps:**
1. **Access gate.** `EditorPage` reads `docId` from the route.
   - Query `GET /api/docs/:id/access`, which agent E implements. Until it exists, fall back to `GET /api/docs/:id`.
   - On `access:'none'`, render `<AccessGate docId onGranted={refetch}/>` from `@/sharing`.
   - On 404, show a "Document not found" page with a link home.
   - `GET /api/docs/:id` also records last-opened, so call it once access is granted.
2. **Session.**
   - Call `useCollab`.
   - Create lowlight with `createLowlight(common)` from `lowlight`, loaded lazily.
   - `useEditor({extensions: buildExtensions(...), editable: !readOnly && mode!=='viewing', shouldRerenderOnTransaction:false})`, created only after `session` exists.
   - Re-create the editor when the docId changes.
   - Show a skeleton until `synced`.
   - **Role changes live:**
     - When the provider re-authenticates (the server closes the socket with code 4000 on access change), refetch the doc meta query and update `editable`.
     - Listen to the provider's `authenticated` event and the `session.readOnly` changes.
     - On `session.error`, show a banner that offers "Request access".
3. **Header row.**
   - Logo linking home.
   - Inline title input, bound to `meta.title` and `PATCH /api/docs/:id {title}`, debounced.
   - Star toggle (`PATCH {starred}`).
   - Save or connection status ("Saved to Inkwell", "Offline – changes saved on this device", "Connecting…").
   - `<PresenceAvatars session onFollow/>`.
   - Version history button.
   - Comments button with a count.
   - `<RequestEditAccessButton docId role/>` when the role is below editor.
   - **Share** button, enabled when `doc.canShare` and otherwise showing a tooltip. Use `doc.canShare` instead of `isOwner` for MenuBar's Share item; pass it in via a new optional prop.
   - User menu with theme toggle, "Admin console" (shown if `me.isAdmin`) and Sign out.
   - `?share=1` opens the Share dialog on load.
4. **Chrome.**
   - MenuBar, then Toolbar, with the `ModeSelect` inside the toolbar.
   - Hook **mode → suggestion mode**: `'suggesting'` calls `editor.commands.setSuggestionMode(true)`. Commenters are forced into viewing or commenting.
5. **Canvas.**
   - Left: the outline sidebar, built from heading nodes or `@tiptap/extension-table-of-contents` storage. Clicking an entry scrolls to it.
   - Centre: the page.
     - **Page view:** width comes from `PAGE_SIZES_IN[size]`, swapped for landscape. Padding comes from the margins. Zoom is applied through a CSS `zoom` or `transform`.
     - Show approximate page separators every page-height: a repeating background gradient or ProseMirror decorations.
     - Header and footer bands come from `pageSetup.header`/`footer`, with tokens rendered.
     - **Pageless:** a fluid max-width of about 900px.
   - `FootnotesSection` sits under the content.
   - Right: the panel switcher — `<CommentsPanel>`, `<AiChatPanel>`, `<SuggestionsPanel>`.
   - `<VersionHistoryPanel>` is a full-screen overlay when `historyOpen`.
6. **Bubble menus.**
   - **Text selection** (`@tiptap/react/menus` BubbleMenu): bold, italic, underline, strike, link, text colour, comment (opens the composer), and `<AiBubbleItems editor docId/>`.
   - **Link bubble:** open, edit, unlink.
   - **Table bubble:** row and column operations, reusing `TableMenuItems`.
   - **Image:** the existing `ImageView` already has its controls.
7. **Find bar.** Uses the `FindReplace` extension commands and `findKey` state. Provides match count, next/prev (Enter / Shift+Enter), case toggle, replace and replace-all, and Esc to close.
8. **Status bar:** word count and character count (CharacterCount storage, shown when `showWordCount`), zoom control, page count estimate.
9. **Dialogs** (each in `editor/dialogs/*.tsx`):
   - **Share:** render `<ShareDialog>` from `@/sharing`.
   - **Page setup:** size, orientation, margins, pageless, header, footer, page-numbers, different-first-page. Writes `meta.set('pageSetup', …)`; editors only.
   - **Link:** text and URL. Validate that the protocol is http, https or mailto.
   - **Image, video and audio by URL**, and **YouTube**.
   - **Word count:** words, characters, characters excluding spaces, pages estimate, for the selection or the whole document.
   - **Shortcuts:** from `SHORTCUT_GROUPS`.
   - **Import:** file input to `POST /api/import`, then navigate to the new doc.
   - **Equation:** see `MathViews`.
10. **File → Download** in `MenuBar.tsx` `EXPORTS`:
    - Formats: PDF (`/export?format=pdf`), DOCX, EPUB, Markdown, HTML, TXT.
    - **PDF:** `fetch` it. On a **501** JSON `{fallback:'print'}`, call `printDocument()`. Otherwise download the blob.
    - Disable Download, Print, Copy and Make a copy when `doc.restrictDownload && role < editor`. Also block the `copy` and `cut` events, and Ctrl+P, in that case.
11. **`editor/editor.css`** (import it in EditorPage):
    - Page, paper shadow, and print CSS. `@page` uses the size and margins; hide chrome with `.no-print`.
    - Styles for suggestion marks (`suggestionInsert`: green underline; `suggestionDelete`: red strike), comment highlights and the focused comment, collaboration carets (`.collaboration-carets__caret` / `__label`), tables, task lists, code (lowlight theme), details, footnotes, page-break, math, images and media.
    - Dark-mode variants.
12. **Shortcuts:** Ctrl+S shows a toast ("All changes are saved automatically"). Ctrl+P prints. The existing InkShortcuts covers the rest.
13. **Self-test:** open a doc in the dev server on 5301/4301, type, format, insert an image, a table and an equation, switch to page view, download every format.

### Agent B: collab panels (L2, L3, L4, L6). Ports 4302/5302
**Write scope:**
- `apps/web/src/collab/**`
- `apps/server/src/collab/comments.ts` (only to add notifications)
- `apps/server/test/comments.test.ts`

Replace the stubs in `collab/index.tsx`, following the contracts in docs/API.md:
1. **`CommentsPanel({editor, docId, role, user, open, onClose})`**
   - Uses `GET /api/docs/:id/comments`, refetched on `meta.commentsRev`.
   - Threads are ordered by document position.
   - Supports reply, edit and delete of your own comments, and resolve/reopen (commenter and above). A "Show resolved" toggle.
   - Clicking a thread calls `editor.commands.focusComment(id, from, to)`: find the mark range by scanning for the `comment` mark with that `threadId`.
   - Includes the **new-comment composer**, driven by `useEditorUi.composerOpen`.
   - @mentions in comment bodies use `/api/users/search`.
2. **`useAddComment(editor, docId, role)`**
   - Creates a nanoid thread id.
   - **Editors** set the `comment` mark locally, then call `POST /comments`.
   - **Commenters** send `anchor:{from,to}` built with `Y.relativePositionToJSON(absolutePositionToRelativePosition(...))` from `@tiptap/y-tiptap`, using the `ySyncPluginKey` binding mapping.
3. **`VersionHistoryPanel({docId, ydoc, role, onClose})`**
   - Full-screen overlay. The list comes from `GET /versions` and shows auto and named versions, grouped by day.
   - Preview loads `GET /versions/:vid/content` and renders it read-only in a separate Tiptap editor built with `getSchemaExtensions()`, with no collaboration.
   - Rename and "Name current version" (`POST /versions`).
   - Restore is editor-and-above, with a confirm step.
4. **`PresenceAvatars({session, onFollow})`**
   - Stacked avatars with colour rings and an `aiWriting` sparkle.
   - Clicking an avatar follows that user: read the awareness `cursor` from `session.provider.awareness` and map the relative position to an absolute one, then scroll into view. Stop following on the user's own scroll or typing.
5. **`SuggestionMode`:**
   - Implement **tracked deletions**: in suggesting mode, deletions become a `suggestionDelete` mark instead of removing text, and Backspace and Delete over text you inserted yourself really delete it.
   - Export `SuggestionsPanel({editor, onClose})`: a list of suggestions with author, colour, AI badge, accept/reject each, and accept-all/reject-all.
   - Add `setSuggestionMode` to the typed `Commands` declaration if it is missing.
6. **Server (`comments.ts`):** after creating a thread or reply, call `notify()` from `lib/platform.ts`:
   - `mention` for every `@[name](userId)` mention, or whatever mention syntax the web composer uses (agree on one with A and B: use `@{userId}` tokens).
   - `comment-reply` for earlier participants in the thread.
   - Add tests for both.

### Agent C: AI UI (L5). Ports 4303/5303
**Write scope:** `apps/web/src/ai/**`.

Replace the stubs in `ai/index.tsx`. Use the existing `controller.ts` (`runAi`, `acceptAi`, `insertBelowAi`, `suggestAi`, `discardAi`, `stopAi`, `retryAi`), `store.ts` (`useAiStore` sessions and chat) and `lib/*`.
1. **`AiBubbleItems({editor, docId})`:** a dropdown with Improve, Fix grammar, Shorten, Expand, Simplify, Tone ▸ (`AI_TONES`), Translate ▸ (common languages), Summarize, and Custom prompt…
2. **`AiInlinePreview({editor})`** (no props, or `{editor}`):
   - A floating card anchored at the AI range (`getAiRange`).
   - Streams the text and shows a word diff against the original (`diff` package, lazily imported).
   - Buttons: **Accept** (replace), **Insert below**, **Suggest** (tracked suggestion with `ai:true`), **Retry**, **Discard**, **Stop**.
   - Errors appear inline.
3. **`AiCommandPalette({editor, docId})`:** opened with Ctrl/Cmd+J (`AiExtension`'s `openAi`). A prompt input plus quick actions; Continue writing works with an empty selection.
4. **`AiChatPanel({editor, docId, open, onClose})`:**
   - Chat about the document (`action:'chat'`, with `messages`), rendered as markdown (lazily loaded `marked` and DOMPurify).
   - Actions: "Insert at cursor" and "Copy".
5. Disable everything when `useAuthConfig().ai.enabled` is false or the role is below editor (chat is allowed for viewers).

### Agent D: storage and export, server plus storage UI (N2, N3, N6 output). Ports 4304/5304
**Write scope:**
- `apps/server/src/io/**`
- `apps/server/src/routes/media.ts`
- `apps/server/src/routes/storage.ts`
- the duplicate handler in `apps/server/src/routes/docs.ts` (Edit tool)
- a one-line hook in `apps/server/src/collab/server.ts` `persistDocument`
- `apps/server/src/collab/versions.ts` (restore relinking only)
- new `apps/server/src/lib/mediaRefs.ts`
- tests `apps/server/test/{io,media,storage,pdf}.test.ts`
- `apps/web/src/storage/**`
- `apps/web/src/pages/home/Sidebar.tsx` (to mount `<StorageMeter/>`)

**Storage:**
1. **`lib/mediaRefs.ts`**
   - `mediaIdsInJSON(json)`: collects ids from every `src` or `href` that matches `/api/media/<id>`.
   - `linkDocMedia(db, docId, ids)`: `INSERT OR IGNORE INTO doc_media`. Only link media that exists.
   - **Never unlink on edit.** Links are removed only when the document is deleted (cascade), so version restore keeps working.
2. **Call sites** for `linkDocMedia`:
   - upload (`media.ts`)
   - import
   - `persistDocument` (debounced: only when the state changed, using `stateToJSON`)
   - duplicate (copy every `doc_media` row from the source document)
   - version restore
3. **Media GET access rule:** the media owner, OR anyone with `getDocAccess` on **any** document linked through `doc_media`. Keep the `media.doc_id` fallback.
4. **Quota on upload:**
   - `used = SUM(size) FROM media WHERE owner_id=?`.
   - `quota = users.quota_bytes ?? settings.defaultQuotaBytes`, where 0 means unlimited.
   - If `used + size > quota`, return 413: "Storage full — you've used X of Y". Check after the stream, delete the temp file, and also pre-check the `content-length`.
5. **`GET /api/storage`** returns `StorageUsage`: usage, `byKind`, and the 20 largest files with the documents that link them.
6. **Orphan GC** runs every 6 h and at startup. It deletes media rows and files with **no `doc_media` row** and `created_at` older than 24 h. Use `unref` timers and clear them on close.
7. **Web:**
   - `StorageMeter`: a bar showing "X of Y used", linking to `/storage`.
   - `StoragePage`: totals, `byKind`, the largest files with document links and a preview of each file. Mount it in the home `Sidebar.tsx`.

**Export** (`io/routes.ts` switch): add the `pdf` and `epub` cases, and block with **403** "Downloading is disabled for this document" when `!canDownload(access)`.

**PDF** (new `io/pdf.ts`):
1. Build print HTML from the JSON with `exportHtml` extended to:
   - render `inlineMath` and `blockMath` with `katex.renderToString` (server-side) and inline the KaTeX CSS. Fonts: read `katex/dist/fonts/*.woff2` and replace the `url(fonts/…)` references with data URIs.
   - inline images from disk as data URIs by `media` id (Chromium has no cookie)
   - turn video and YouTube into a poster or title card with a link (`${webOrigin}/d/:id`, or the media URL)
   - turn audio and files into a labelled link card
   - render code highlighting as plain monospace
   - render tables, task lists and footnotes, the latter as endnotes at the end
2. Read `pageSetup` from the Y meta map:
   - CSS `@page { size: <w>in <h>in; margin: … }`
   - `page.pdf({ width, height, margin, printBackground:true, displayHeaderFooter: !!(header||footer||pageNumbers), headerTemplate, footerTemplate })`
   - Map the tokens: `{page}` → `<span class="pageNumber">`, `{pages}` → `<span class="totalPages">`, `{title}`, `{date}`.
   - For `differentFirstPage`, use the CSS `@page :first` margin trick or accept that it is unsupported in PDF headers; document whichever you choose.
3. **Browser:**
   - A lazy singleton `chromium.launch({ headless:true })` from `playwright-core`.
   - Add an env override `PDF_CHROMIUM_PATH` → `executablePath`.
   - 30 s timeout and a 2-way concurrency semaphore. Close it on app `onClose`.
   - If the launch fails, return **501 `{error, fallback:'print'}`** and set the `AuthConfig.pdf` value accordingly; agent D may make `pdf` dynamic.
4. Content-Type is `application/pdf`; use `contentDisposition(title,'pdf')`.
5. **Test:** export returns a buffer starting with `%PDF-`. Skip the test when Chromium is missing.

**DOCX** (`io/docx.ts`):
1. Images: native `ImageRun`, as now.
2. **Video, audio and fileAttachment:**
   - A placeholder paragraph: poster image (for video, if a `poster` attr exists) or an icon/label text. Hyperlink it to the absolute URL `${webOrigin}/api/media/<id>`.
   - Caption: "▶ Video: name (embedded in this file)".
   - Equations: keep the current Cambria Math text.
3. **Headers and footers:** the docx `Header`/`Footer` with `PageNumber.CURRENT` / `TOTAL_PAGES` for the tokens. The section's page size and orientation come from `pageSetup`, converted to twips, and so do the margins. `differentFirstPage` maps to `titlePage`.
4. **Post-process with jszip:**
   - Add `inkwell/document.json` (`{version:1, title, pageSetup, json}`) and `inkwell/media/<id>.<ext>` for **every** referenced media file.
   - Add `[Content_Types].xml` `<Default Extension>` entries for every new extension: json → `application/json`, mp4 → `video/mp4`, and so on.
   - Add a package relationship in `_rels/.rels` with `Type="https://inkwell.app/rels/document"` and `Target="inkwell/document.json"`.
   - **Validate** that the file opens cleanly. Load the `office-docx` skill and use its validator. Also re-open the file with mammoth in a test.
5. **Import (`.docx`):** if `inkwell/document.json` exists:
   - copy each `inkwell/media/*` to uploads under a **new** id, insert the `media` rows (owner = importer)
   - remap the `src` values in the JSON, `sanitizeJSON`, create the document, restore `pageSetup`, link `doc_media`
   - otherwise use the existing mammoth path

   Test: export a document with an image, a video, audio, math and a table, re-import it, and expect deep-equal content apart from the remapped ids.

**EPUB** (`io/epub.ts`): EPUB3 built with jszip.
- `mimetype` first and STORED.
- `META-INF/container.xml`, `OEBPS/content.opf`, `nav.xhtml` built from the headings, `chapter.xhtml` as XHTML from `exportHtml`, images under `OEBPS/images`. Video and audio become links.
- Test that the zip structure is correct and the mimetype is first.

### Agent E: per-document access, sharing UI and notifications (N4). Ports 4305/5305
**Write scope:**
- `apps/server/src/routes/sharing.ts`
- `apps/server/src/routes/access.ts`
- `apps/server/src/routes/notifications.ts`
- tests `apps/server/test/{sharing,access,notifications}.test.ts`
- `apps/web/src/sharing/**`
- `apps/web/src/pages/home/Header.tsx`, to mount `<NotificationsBell/>` and the "Admin console" menu item for `me.isAdmin`, linking to `/admin`

**Server steps:**
1. **`sharing.ts`:**
   - `GET /docs/:id/sharing` (viewer and above) returns the extended `SharingInfo`:
     - `owner`
     - collaborators with `expiresAt`; hide expired grants or flag them
     - `editorsCanShare`, `restrictDownload`
     - `requests`: pending only, and only when the caller can share
     - `canShare`
     - `policy` from `getSettings`
   - All mutations use `requireCanShare`.
   - `POST /docs/:id/sharing`:
     - Use the new `shareSchema`.
     - Enforce `domainAllowed`; otherwise 403 "Sharing with that domain is not allowed by your administrator".
     - An editor who can share may not grant above editor (owner is impossible anyway).
     - Set `granted_by` and `expires_at`.
     - If a pending request from that user exists, mark it approved.
     - Call `notify(kind:'share', data:{role, message})`, write the audit entry `share.add`, then `refreshAccess`.
   - `PATCH /docs/:id/sharing/:userId`: use `updateGrantSchema` (role and/or `expiresAt`). Keep accepting the old `{role:null}` body so it removes the grant; existing tests rely on it.
   - `PUT /docs/:id/link`:
     - 403 when `!linkSharingAllowed`.
     - 400 when the role is above `maxLinkRole`.
     - Only the owner may set Editor, or editors when `canShare`; follow Google: anyone who can share may change general access.
     - Audit it.
2. **`access.ts`:**
   - **`GET /docs/:id/access`** (signed in): returns `DocAccessResponse`. Return **404** when the document doesn't exist or is trashed and the caller isn't the owner. `requestable` = the document exists and isn't trashed. **Do not return the title** to users without access, so the title doesn't leak.
   - **`PUT /docs/:id/settings`** (owner only): `docSettingsSchema`, then `refreshAccess`, then audit.
   - **`POST /docs/:id/access-requests`**:
     - Uses `requestAccessSchema`.
     - Allowed if the caller has no access, or has a role below the requested role.
     - Idempotent upsert of the pending request (update the role and message).
     - Rate-limit it.
     - Notify the owner, and every editor if `editorsCanShare` (kind `access-request`).
   - **`GET /docs/:id/access-requests`** (canShare).
   - **`PATCH /docs/:id/access-requests/:rid`** (canShare):
     - Approve: upsert the grant with the role (capped for editors), mark it approved, `notify(requester, 'access-resolved', {approved:true, role})`, then `refreshAccess`.
     - Deny: mark it denied and notify.
     - Audit both.
   - **`POST /docs/:id/transfer`** (owner only):
     - The target must be an existing non-suspended collaborator; otherwise 400.
     - In one transaction: `documents.owner_id = target`, remove the target's grant, insert the old owner as editor, set `folder_id = NULL`.
     - Notify `ownership`, audit, then `refreshAccess`.
   - **Expiry sweep** every 5 min plus at startup: delete expired `doc_permissions` and call `refreshAccess` for the affected documents.
   - Make sure the link-visit is recorded so the document lands in "Shared with me": `GET /docs/:id` already writes `doc_user_state`. Verify it.
3. **`notifications.ts`:**
   - `GET /notifications?unread=1&limit=50` returns `AppNotification[]`, joining the document title and the actor.
   - `GET /notifications/count` returns `{unread}`.
   - `POST /notifications/read` uses `markNotificationsSchema`.
4. **Tests** (`access.test.ts`) cover:
   - **Link visitors:** a stranger with link=viewer gets viewer, never more, and cannot write over the WebSocket.
   - **Request flow:** a request appears to the owner. Approval makes the requester an editor, and a WebSocket connection that was open becomes writable after reconnect. Use the existing collab test helpers in `collab.test.ts`.
   - **Grant changes:** an expired grant gives no access. "Editors can share" off means an editor cannot share (403).
   - **Restrict download:** a viewer gets 403 on export.
   - **Ownership:** transfer works.
   - **Policy:** blocked domains return 403, and `linkSharingAllowed=false` cancels link access.
   - **Notifications:** they are created and can be marked read.

**Web steps** (replace the placeholders in `sharing/index.tsx`, keeping the prop contracts):
1. **`ShareDialog`** (Google layout; Dialog size md):
   - **"Add people":** an email or name autocomplete (`/api/users/search`), multiple chips, a role select, a "Notify people" checkbox plus message, and an optional expiry date.
   - **"People with access":** owner first, then each collaborator with a role dropdown (Viewer, Commenter, Editor, Add/Remove expiration, Transfer ownership (owner only), Remove access).
   - **"Pending requests":** approve with a role, or deny.
   - **"General access":** Restricted or Anyone with the link, plus a role select. Options are disabled according to `policy`, with a helper text line.
   - **Gear view:** "Editors can change permissions and share" and "Viewers and commenters can see the option to download, print, and copy". Owner only.
   - **"Copy link":** the `${location.origin}/d/:id` link.
   - Read-only view for users who cannot share: they see the list and a "Request edit access" link.
2. **`AccessGate`:** a full page — "You need access", the signed-in account with a "Switch account" link (logout, then login with `next`), a message box, a role select, and **Request access**.
   - Once requested, it shows the pending state ("Request sent").
   - It polls `/access` every 15 s and calls `onGranted` when access is granted.
3. **`RequestEditAccessButton`:** a header button for viewers and commenters. It opens a small popover with a message and sends `POST access-requests {role:'editor'}`.
4. **`NotificationsBell`:**
   - Unread badge, polled every 30 s with `/notifications/count`.
   - Popover list showing actor avatar, text and time.
   - Clicking an item marks it read and navigates (to `/d/:id`, and for access requests to `/d/:id?share=1`).
   - A "Mark all read" button.
5. Home `Header.tsx`: mount the bell, and add the Admin console link for admins.

### Agent F: admin (N5). Ports 4306/5306
**Write scope:**
- `apps/server/src/admin/**`
- `apps/server/test/admin.test.ts`
- `apps/web/src/pages/admin/**`

Every route uses `requireAdmin`. Wrap mutations in `tx` and write `audit()` for each.

**Server (`admin/routes.ts`):**
1. `GET /admin/stats` returns `AdminStats`. Live numbers come from `ctx.live?.stats()`. `storageBytes` is `SUM(media.size)` plus `SUM(length(ydoc_state))`.
2. `GET /admin/users?q&status=all|active|suspended|admins&page&pageSize` returns `Page<AdminUser>`, with `docCount`, `usedBytes` and `activeSessions` (unexpired sessions).
3. `PATCH /admin/users/:id` (`adminUpdateUserSchema`):
   - **Suspend:** set `suspended_at`, `DELETE FROM sessions WHERE user_id`, then `ctx.live.refreshUser(id)`. Unsuspend clears `suspended_at`.
   - You cannot suspend or demote yourself, and cannot remove **the last admin** (409).
   - Quota and name changes.
4. `POST /admin/users/:id/revoke-sessions`: delete the user's sessions, then `refreshUser`.
5. `POST /admin/users/:id/transfer-docs {toUserId}`: move every owned document. The old owner becomes editor on each. Call `refreshAccess` per document.
6. `DELETE /admin/users/:id {transferTo|null}`: transfer the documents, or let them cascade-delete; media owned by the user cascades too. Cannot delete yourself or the last admin. Call `refreshUser` first.
7. `GET /admin/docs?q&owner&page`: `Page<AdminDoc>`, **metadata only, never content**.
8. `PATCH /admin/docs/:id` (`adminDocUpdateSchema`): disable the link (`link_role=NULL`), trash or restore, transfer `ownerId`. Call `refreshAccess`.
9. `GET /admin/settings` and `PUT /admin/settings` (`adminSettingsSchema` → `saveSettings`). After a policy change, call `refreshAccess` for every loaded document (iterate `ctx.hocuspocus.documents`).
10. `GET /admin/audit?page&action&actor`: `Page<AuditEntry>`, joining the actor name.
11. **Tests:**
    - the first user is admin and a second user is not (403 on `/admin/*`)
    - a suspended user's cookie stops working and login returns 403
    - the last admin is protected
    - an admin cannot `GET /docs/:id` of someone else's document (404)
    - `signupAllowed=false` blocks register
    - `maxLinkRole` caps link roles
    - the audit log is written

**Web (`pages/admin/AdminPage.tsx` plus sub-files):**
- Gate: a user without `me.isAdmin` sees a 403 page.
- Layout: left nav plus content, with nested routes under `/admin/*`:
  - **Overview:** stat cards.
  - **Users:** a table with search and status filter, pagination, and row actions — Suspend/Restore, Make/Remove admin, Set quota (dialog in GB, or default), Sign out everywhere, Transfer documents (user picker), Delete (with a transfer choice). Use confirm dialogs.
  - **Documents:** a metadata table with "Disable link", "Trash/Restore" and "Transfer".
  - **Sharing & policy:** a form for `AdminSettings`, with the domain list as chips.
  - **Audit log:** a table with filters.
- Use TanStack Query and the existing UI kit. Accessible tables.

---

## 7. Lead integration (after A–F finish)

1. Review every agent's diff. Watch for conflicts in `MenuBar.tsx` (A), `extensions/index.ts` (A and B), and `Header.tsx` / `Sidebar.tsx` (E and D).
2. Run `pnpm typecheck` and `pnpm test`, and fix anything red.
3. **Write e2e specs** in `e2e/*.spec.ts`. None exist yet; Playwright is configured with server :4300 and web :5300, and `E2E_FRESH=1` wipes `.tmp/e2e-data`. The flows:
   - Register (first user, therefore admin), create a doc, type and use bold/heading, upload an image (a fixture PNG), and check the text persists after reload.
   - Export: DOCX download is non-empty, and PDF starts with `%PDF` (or falls back to print).
   - Owner sets link=viewer. A second user in a new browser context opens the link, sees read-only, and requests edit. The owner approves in the Share dialog. The second user can now type without reloading.
   - The admin suspends the second user, whose next request goes to `/login`. The admin cannot open the second user's private doc.
4. Run `pnpm e2e`.
5. Update the docs:
   - `README.md`: features, `ADMIN_EMAILS`, `PDF_CHROMIUM_PATH`, storage quota, admin console.
   - `docs/API.md`: every new route listed in §6.
   - `.env.example`: `ADMIN_EMAILS=`, `PDF_CHROMIUM_PATH=`.
6. Production build: `pnpm --filter @inkwell/web build`, then smoke-test with `NODE_ENV=production pnpm start` on a spare port.
7. Mark the goal complete only when the acceptance criteria in §8 all hold.

## 8. Acceptance criteria

- `/d/:id` is a full editor. **No stub components remain** (`grep -r "stub(" apps/web/src` returns nothing). Every menu, toolbar and dialog item works.
- **Export:**
  - **PDF** downloads as a real file with correct page size and margins, and with header, footer and page numbers when they are set.
  - **DOCX** opens in Word or LibreOffice with images, and contains the embedded media.
  - An Inkwell DOCX **re-imports losslessly**: video, audio, math, attachments and page setup all survive.
  - **EPUB**, MD, HTML and TXT all download.
- **Storage:**
  - Media survives a duplicate followed by deleting the original.
  - The quota is enforced (413) and usage is visible on the Storage page and the sidebar meter.
  - Orphans are collected.
- **Access:**
  - A link visitor on their own account gets the link role and never more.
  - A request reaches the owner, through the notification and the Share dialog.
  - Approval upgrades the open session **live**. Revocation and expiry downgrade it live.
  - "Editors can share" and "restrict download" are enforced on the server.
  - Ownership transfer works.
  - Link-opened docs appear in "Shared with me".
- **Admin:**
  - The first user or `ADMIN_EMAILS` are admins.
  - Suspension kills sessions and sockets immediately.
  - The last admin is protected.
  - Admins cannot read documents that aren't shared with them.
  - Policy (signup, link sharing, max link role, domains, default quota) is enforced.
  - Every action is in the audit log.
- `pnpm typecheck`, `pnpm test` and `pnpm e2e` are green. New server tests exist for access, notifications, storage, pdf/epub/docx round-trip and admin.

## 9. Out of scope (deferred to M3; tell the user if they ask)

- SMTP email: only the `notify()` seam exists.
- SSO/SAML.
- Password-protected links and per-link expiry. Per-user grant expiry **is** in M2.
- ODT and RTF export.
- True pagination inside the editor: the editor approximates it, while PDF, DOCX and print are exact.
- Postgres and S3 adapters.
- A separate `.inkwell` bundle format.

## 10. Token and cost guidance for the next session

- The lead should **not** re-read the large research docs. This file is the brief. Read only the files needed to review diffs.
- Give each builder agent only its own section plus §3, §5 and the file pointers, not this entire file inline. Tell it to `Read docs/HANDOFF-M2.md` sections as needed.
- If the budget is tight, run fewer agents in sequence, in this priority: **A (editor), then E (access), then D (export/storage), then F (admin), then B (collab panels), then C (AI UI)**. A depends on placeholder contracts only, so it can start first in any case.
