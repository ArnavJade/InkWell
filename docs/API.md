# Inkwell: internal contracts

Every builder must follow these contracts. Types and zod schemas are in `packages/shared/src/index.ts`; the route handlers live in `apps/server/src/**` (file noted in the *Owner* column).

## Conventions

- **Base path:** every REST route is mounted under `/api` (e.g. `GET /api/docs`). `GET /api/health` → `{ok:true}`.
- **Auth:** cookie session `iw_session` (httpOnly, SameSite=Lax, `Secure` when `NODE_ENV=production`; lifetime `SESSION_TTL_DAYS`, default 15, fixed from sign-in and never extended by activity; expired or signed-out sessions also close open `/collab` sockets). Unless noted, every route needs a signed-in, non-suspended user → otherwise **401**.
- **Errors:** JSON `{ error: string, details?: unknown }` with the HTTP status. Validation failures → 400 (zod issues in `details`).
- **CSRF:** non-GET `/api/*` requests whose `Origin` header is not `WEB_ORIGIN` or the server's own host → **403** `Cross-origin request blocked`.
- **404 vs 403 (documents):** `requireDocRole` returns **404** when the caller has *no* access to the doc (existence is never leaked) and **403** when they have access but their role is too low. Trashed docs are owner-only (404 for everyone else). **Admins get no implicit document access.**
- **Rate limits** (per client, 1-minute window; effectively disabled when `NODE_ENV=test`): auth credential routes 20/min; `POST /docs/:id/access-requests` 10/min; `POST /ai/stream` `AI_RATE_LIMIT_PER_MIN` (default 30) per user → 429 with `Retry-After`.
- **Body limit:** 10 MB JSON; uploads use multipart (see Media / Import).

## REST: auth, documents, folders

| Method & path | Body / query | Response | Owner |
|---|---|---|---|
| GET `/auth/config` | – (public) | `AuthConfig` (`google`, `ai`, `signupAllowed`, `pdf:true`) | `auth/routes.ts` |
| GET `/auth/me` | – (public) | `MeResponse` (`{user:null}` when signed out; never 401). `user.isAdmin` set for admins | `auth/routes.ts` |
| POST `/auth/register` | `registerSchema` | `{user}` (201) + Set-Cookie. 409 email exists; **403 when sign-ups are disabled by admin policy**. `ADMIN_EMAILS` (and, outside production, the first user) become admin. Rate-limited | `auth/routes.ts` |
| POST `/auth/login` | `loginSchema` | `{user}` + Set-Cookie. 401 bad credentials; **403 suspended account**. Rate-limited | `auth/routes.ts` |
| POST `/auth/logout` | – | 204 | `auth/routes.ts` |
| GET `/auth/google?next=/path` | – | 302 to Google (404 if not configured). Rate-limited | `auth/routes.ts` |
| GET `/auth/google/callback` | – | 302 to `WEB_ORIGIN + next`; failures redirect to `/login?error=oauth_state\|oauth_denied\|oauth_failed\|oauth_email\|account_unavailable` (suspended, or sign-ups disabled) | `auth/routes.ts` |
| GET `/users/search?q=` | – | `User[]` (max 8, excludes self and suspended users; for sharing and @mentions) | `auth/routes.ts` |
| GET `/docs` | `listDocsQuery` (`filter=all\|owned\|shared\|starred\|recent\|trash`, `sort`, `q`, `folderId`) | `DocMeta[]`. "shared" includes direct grants **and link docs the user has opened** | `routes/docs.ts` |
| POST `/docs` | `createDocSchema` | `DocMeta` (201) | `routes/docs.ts` |
| GET `/docs/:id` | – | `DocMeta` (viewer+); records last_opened. `DocMeta` includes `role`, `via`, `canShare`, `restrictDownload`, `editorsCanShare`, `pendingRequests` (only when caller can share) | `routes/docs.ts` |
| PATCH `/docs/:id` | `updateDocSchema` | `DocMeta`. `title` needs editor; `folderId`/`trashed` need owner; `starred` any role | `routes/docs.ts` |
| DELETE `/docs/:id` | – | 204, permanent delete (owner only) | `routes/docs.ts` |
| POST `/docs/:id/duplicate` | – | `DocMeta` (201, viewer+). Media links are copied so the copy keeps its files. **403** when `restrictDownload` is on and the caller is below editor (a copy is a download) | `routes/docs.ts` |
| DELETE `/trash` | – | 204, empties the caller's trash (trash also auto-purges after 30 days) | `routes/docs.ts` |
| GET/POST `/folders`, PATCH/DELETE `/folders/:id` | `createFolderSchema` / `updateFolderSchema` | `Folder[]` / `Folder` (201 on create) / 204. Private to owner; deleting moves docs to root | `routes/folders.ts` |

### Sharing & per-document access (M2)

Google model (decision D1): general access is *Restricted* or *Anyone with the link* (link visitors must be signed in and get the link role under their own account). "Can share" = owner, or an editor when `editorsCanShare` is on. A sharer can never grant a role above their own (owners grant at most `editor`). Every change re-checks live sockets (`ctx.live.refreshAccess`).

| Method & path | Body / query | Response | Owner |
|---|---|---|---|
| GET `/docs/:id/sharing` | – (viewer+) | `SharingInfo` (`collaborators` incl. `expiresAt`, `linkRole`, `owner`, `editorsCanShare`, `restrictDownload`, `requests` (only if `canShare`), `canShare`, `policy{linkSharingAllowed,maxLinkRole,allowedShareDomains}`). Expired grants are hidden | `routes/sharing.ts` |
| POST `/docs/:id/sharing` | `shareSchema` `{email, role:'editor'\|'commenter'\|'viewer', expiresAt?, notify?, message?}` | `SharingInfo`. Needs can-share (403). 404 no Inkwell user with that email; 400 owner/suspended target or `expiresAt` not in the future; 403 domain not in `allowedShareDomains` or role above caller's. Approves any pending request from that user; sends a `share` notification unless `notify:false` | `routes/sharing.ts` |
| PATCH `/docs/:id/sharing/:userId` | `updateGrantSchema` `{role?, expiresAt?}`; `{role:null}` removes the grant | `SharingInfo`. 400 when empty; 404 collaborator not found/expired | `routes/sharing.ts` |
| PUT `/docs/:id/link` | `linkShareSchema` `{role: 'editor'\|'commenter'\|'viewer'\|null}` (`null` = Restricted) | `SharingInfo`. Needs can-share. 403 link sharing disabled by admin; 400 role above admin `maxLinkRole`. The effective link role is also capped at read time by policy | `routes/sharing.ts` |
| GET `/docs/:id/access` | – | `DocAccessResponse`: `{access:'granted', doc}` or `{access:'none', requestable:true, pendingRequest:{role,createdAt}\|null}`. Never 403 and never leaks the title; 404 if the doc doesn't exist (or is trashed and caller isn't owner) | `routes/access.ts` |
| PUT `/docs/:id/settings` | `docSettingsSchema` `{editorsCanShare?, restrictDownload?}` | `DocMeta` (owner only) | `routes/access.ts` |
| POST `/docs/:id/access-requests` | `requestAccessSchema` `{role='viewer', message=''}` | `{pendingRequest:{role,createdAt}}` — 201 new, 200 when updating the caller's pending request (idempotent upsert). 400 if caller already has that role; 404 missing/trashed doc. Notifies the owner (and editors when editors can share). **Rate-limited 10/min** | `routes/access.ts` |
| GET `/docs/:id/access-requests/mine` | – | `{request: {role, status:'pending'|'approved'|'denied', createdAt, resolvedAt} | null}` — the caller's latest request for this doc (drives *Request edit access* / *declined* states) | `routes/access.ts` |
| GET `/docs/:id/access-requests` | – | `AccessRequest[]` (pending, oldest first; can-share only) | `routes/access.ts` |
| PATCH `/docs/:id/access-requests/:rid` | `resolveRequestSchema` `{approve, role?}` (role defaults to requested) | `AccessRequest[]` (remaining pending). 404 unknown request; **409 already resolved**; 400 requester suspended. Approval never downgrades a higher existing grant; sends `access-resolved` | `routes/access.ts` |
| POST `/docs/:id/transfer` | `transferOwnershipSchema` `{userId}` | `DocMeta` (owner only). Target must be an active, unexpired direct collaborator (400 otherwise). Previous owner keeps `editor`; sends `ownership` notification | `routes/access.ts` |

Expired per-user grants are swept every 5 minutes (and precisely at the next expiry), downgrading live sessions.

### Notifications (M2)

| Method & path | Body / query | Response | Owner |
|---|---|---|---|
| GET `/notifications?unread=1&limit=50` | `unread` ∈ `0\|1\|true\|false`, `limit` 1–200 (default 50) | `AppNotification[]` (newest first, with `docTitle`, `actorName`, `actorAvatar`, `data`) | `routes/notifications.ts` |
| GET `/notifications/count` | – | `{unread: number}` | `routes/notifications.ts` |
| POST `/notifications/read` | `markNotificationsSchema` (`{ids}` (max 500) or `{all:true}`) | `{unread: number}`; 400 if neither | `routes/notifications.ts` |

Kinds (`NOTIFICATION_KINDS`): `share`, `access-request`, `access-resolved`, `mention`, `comment-reply`, `ownership`. In-app only (email is an M3 seam in `lib/platform.ts notify()`).

### Media & Storage (M2)

| Method & path | Body / query | Response | Owner |
|---|---|---|---|
| POST `/media?docId=` | multipart, field `file` (max `MAX_UPLOAD_BYTES` = 50 MB). Editor+ on `docId` | `MediaInfo` (201, `url: /api/media/:id`). 400 missing docId/file or empty; **413 file too large or storage quota exceeded** (quota error `details: {usedBytes, quotaBytes}`); **415** SVG, unrecognised type, or contents don't match declared MIME (magic-byte sniffing: png/jpeg/gif/webp/avif, mp4/mov/webm/mkv, mp3/wav/ogg/flac/m4a, pdf) | `routes/media.ts` |
| GET `/media/:id` | – | file bytes; `Range` (206/416), `ETag` (304), `Cache-Control: private, immutable`, `nosniff`. Readable by the uploader or anyone with access to **any** doc linking the file; otherwise 404 | `routes/media.ts` |
| GET `/storage` | – | `StorageUsage` `{usedBytes (media + owned documents + their versions + comments), quotaBytes (0 = unlimited), fileCount, byKind{image,video,audio,file} (media), largest[100] (media, with docs the caller can open), documentBytes, versionBytes, commentBytes, documentCount, largestDocs[100]}`. Document bytes are charged to the **owner** (trashed docs count) | `routes/storage.ts` |

Quota = `users.quota_bytes`, else admin `defaultQuotaBytes` (default 5 GB). Usage counts media the user uploaded. Media↔doc links (`doc_media`) are added on upload, import, save, duplicate and restore, and removed only when the doc is deleted; unlinked media older than 24 h is garbage-collected (at startup and every 6 h). Files live in `DATA_DIR/uploads/YYYY/MM/<id>.<ext>`.

### Import / Export (M2)

| Method & path | Body / query | Response | Owner |
|---|---|---|---|
| POST `/import` | multipart `file` (`.docx .md .markdown .html .htm .txt`, max 20 MB) + optional `folderId` field | `DocMeta` (201). 400 unsupported type, too large, unknown folder, or unparsable file | `io/routes.ts` |
| GET `/docs/:id/export?format=docx\|md\|html\|txt\|pdf\|epub` | – (viewer+) | attachment download (`Content-Disposition` from the title, `no-store`). **403 `Downloading is disabled for this document`** when `restrictDownload` is on and role < editor. **PDF: 501 `{fallback:'print'}`** when Chromium is unavailable | `io/routes.ts` |

*Formats* (`EXPORT_FORMATS`): `docx`, `md`, `html`, `txt`, `pdf`, `epub`. Exports use the live Y.Doc state when the doc is loaded.
- **PDF** (`io/pdf.ts`): server-side headless Chromium via `playwright-core` (decision D3). Honours `pageSetup` (size, orientation, margins, header/footer tokens `{page}` `{pages}` `{title}` `{date}`, page numbers, different first page); images inlined only through `MediaFiles` for the exporting user (media from docs they can't read is never embedded); KaTeX CSS/fonts inlined. Header/footer use CSS `@page` margin boxes on Chromium ≥ 131 (needed for *different first page*), `headerTemplate`/`footerTemplate` otherwise; pageless → page size but no header/footer. The PDF page runs with JavaScript disabled and **all network requests blocked**. Max 2 concurrent renders; the browser closes after 60 s idle. Binary: `PDF_CHROMIUM_PATH` if set and exists, else the Playwright-managed Chromium. If launch fails → 501 `{fallback:'print'}` and the client falls back to `window.print()`.
- **DOCX** (`io/docx.ts`, decision D2): native Word images; video/audio/file attachments packaged inside the .docx with hyperlinked placeholders (poster/label); equations as Cambria Math text. Real Word headers/footers (`{page}`/`{pages}` → PAGE/NUMPAGES fields, *different first page* → `titlePg`). Title/Subtitle paragraphs use Word's built-in **Title/Subtitle** styles; a table of contents becomes a real Word TOC field (`updateFields` so Word refreshes it on open). Images Word can't embed (EMF/WMF/WebP, missing) become a visible `[Image (EXT): name]` placeholder. Contains a private `inkwell/document.json` + `inkwell/media/*` part for lossless re-import.
- **EPUB** (`io/epub.ts`): EPUB3 with `mimetype` first (STORED), `nav.xhtml` from headings, images under `OEBPS/images/<id>.<ext>` (EPUB core media types only), MathML (`properties="mathml"`), `dcterms:modified` without milliseconds, nav ids matching the rendered heading ids.
- **HTML** is served with a restrictive CSP; **MD** / **TXT** are plain text (Title → `# `, Subtitle → italic, TOC → bullet list of heading links / `•` lines).
- **Lossless re-import**: an imported `.docx` containing `inkwell/document.json` restores the PM JSON, title and `pageSetup`, and copies `inkwell/media/*` to new media ids (URLs remapped). Other `.docx` files go through mammoth (embedded images extracted).

### Collaboration (REST)

| Method & path | Body / query | Response | Owner |
|---|---|---|---|
| GET `/docs/:id/versions` | – (viewer+) | `VersionMeta[]` (newest first) | `collab/versions.ts` |
| POST `/docs/:id/versions` | `createVersionSchema` (editor+) | `VersionMeta` (201) | `collab/versions.ts` |
| PATCH `/docs/:id/versions/:vid` | `renameVersionSchema` (editor+) | `VersionMeta` (naming removes it from auto-prune) | `collab/versions.ts` |
| DELETE `/docs/:id/versions/:vid` | – (**owner** only: versions count toward the owner's storage) | 204; 404 unknown version or not owner | `collab/versions.ts` |
| GET `/docs/:id/versions/:vid/content` | – (viewer+) | `{ json: PMJson }` | `collab/versions.ts` |
| POST `/docs/:id/versions/:vid/restore` | – (editor+) | `VersionMeta` of the "Before restore" snapshot; restore is a CRDT edit and bumps `meta.versionRev` | `collab/versions.ts` |
| GET `/docs/:id/comments` | – (viewer+) | `CommentThread[]` | `collab/comments.ts` |
| POST `/docs/:id/comments` | `createThreadSchema` (commenter+) | `CommentThread` (201); 409 duplicate thread id | `collab/comments.ts` |
| POST `/docs/:id/comments/:threadId/replies` | `replySchema` (commenter+) | `CommentThread` (201) | `collab/comments.ts` |
| PATCH `/docs/:id/comments/:threadId` | `updateThreadSchema` (commenter+; resolve needs editor or thread author) | `CommentThread` | `collab/comments.ts` |
| PATCH `/docs/:id/comments/:threadId/:commentId` | `editCommentSchema` (own comments only) | `CommentThread` | `collab/comments.ts` |
| DELETE `/docs/:id/comments/:threadId` (or `/:threadId/:commentId`) | – (thread: owner or thread author; comment: author or owner) | 204 | `collab/comments.ts` |

### AI

| Method & path | Body / query | Response | Owner |
|---|---|---|---|
| POST `/ai/stream` | `AiRequest` (editing actions need editor, others viewer) | `text/event-stream` of `AiStreamEvent` (`delta`/`done`/`error`, `: ping` every 15 s). 429 + `Retry-After` over `AI_RATE_LIMIT_PER_MIN` | `ai/routes.ts` |

### Admin console (M2, metadata-only)

Decision D4. All routes call `requireAdmin` → 401 signed out, **403 `Administrator access required`** for non-admins. Admins are users listed in `ADMIN_EMAILS` (applied at sign-up and every startup) or, outside production, the first registered user when no admin exists. Admins see document **metadata only** and cannot open content unless it is shared with them. Every mutation runs in a transaction and writes an audit entry. Paging: `page` (default 1), `pageSize` 1–100 (default 25).

| Method & path | Body / query | Response | Owner |
|---|---|---|---|
| GET `/admin/stats` | – | `AdminStats` (users, admins, suspended, documents, trashed, sharedByLink, storageBytes, mediaFiles, activeSessions, liveDocuments/liveConnections from `ctx.live.stats()`, signupsLast7d) | `admin/routes.ts` |
| GET `/admin/users?q&status=all\|active\|suspended\|admins&page&pageSize` | – | `Page<AdminUser>` (docCount, usedBytes, quotaBytes (`null` = default), activeSessions) | `admin/routes.ts` |
| GET `/admin/users/:id` | – | `AdminUser` (404 unknown) | `admin/routes.ts` |
| PATCH `/admin/users/:id` | `adminUpdateUserSchema` `{isAdmin?, suspended?, quotaBytes? (null = default), name?}` | `AdminUser`. **409 last active admin** (can't suspend/demote); 400 suspend/demote yourself. Suspension deletes sessions and closes the user's sockets immediately | `admin/routes.ts` |
| POST `/admin/users/:id/revoke-sessions` | – | `AdminUser` ("sign out everywhere"; also drops live sockets) | `admin/routes.ts` |
| POST `/admin/users/:id/transfer-docs` | `adminTransferSchema` `{toUserId}` | `{moved}`. 400 same user or suspended target; previous owner keeps editor | `admin/routes.ts` |
| DELETE `/admin/users/:id?transferTo=` | `adminDeleteUserSchema` (query or body) | 204. 409 last admin; 400 deleting yourself. Without `transferTo` owned docs cascade; media still used by surviving docs moves to their owners | `admin/routes.ts` |
| GET `/admin/docs?q&owner&status=all\|active\|trashed\|link&page&pageSize` | – | `Page<AdminDoc>` (title, owner, linkRole, collaboratorCount, sizeBytes, mediaBytes — never content) | `admin/routes.ts` |
| PATCH `/admin/docs/:id` | `adminDocUpdateSchema` `{linkRole: null?, trashed?, ownerId?}` | `AdminDoc` (disable link, trash/restore, transfer) | `admin/routes.ts` |
| GET `/admin/settings` | – | `AdminSettings` (defaults `DEFAULT_ADMIN_SETTINGS`: signup on, links on, maxLinkRole editor, any domain, 5 GB quota) | `admin/routes.ts` |
| PUT `/admin/settings` | `adminSettingsSchema` (partial: signupAllowed, linkSharingAllowed, maxLinkRole, allowedShareDomains, defaultQuotaBytes (0 = unlimited)) | `AdminSettings`. Domains normalised (400 invalid). Re-checks every loaded doc's sockets | `admin/routes.ts` |
| GET `/admin/audit?page&pageSize&action&actor&targetType=user\|doc\|settings\|system&targetId` | – | `Page<AuditEntry>` (newest first, with actor name). `action=user` matches `user.*` | `admin/routes.ts` |

### Audit log actions

- `user.register`, `user.suspend`, `user.restore`, `user.admin.grant`, `user.admin.revoke`, `user.quota`, `user.rename`, `user.sessions.revoke`, `user.transfer`, `user.delete`
- `doc.settings`, `doc.link.disable`, `doc.trash`, `doc.restore`, `doc.transfer`
- `settings.update`
- `share.add`, `share.update`, `share.remove`, `share.link`
- `access.approve`, `access.deny`

---

## Role rules (M2)

Viewers can read; commenters can also comment; editors can also edit, upload, create/restore versions and use editing AI actions; owners can also trash, move, delete, change doc settings and transfer ownership. Sharing needs *can share* (owner, or editor while `editorsCanShare` is on). Anyone with access may duplicate and export, unless `restrictDownload` is on — then only editors and owners can export (viewers/commenters get 403, and the UI hides Download/Print/Copy).

Effective role = owner, else max(unexpired direct grant, link role capped by admin policy). Link role is ignored when admin disables link sharing.

## WebSocket collaboration

- URL: `ws(s)://<host>/collab` (Hocuspocus on the same port as the API). In dev, Vite proxies `/collab` to `:4000`. Hocuspocus document name = doc id.
- Auth: the session cookie is sent with the upgrade request. The provider also sends `token: 'cookie'`, because Hocuspocus requires a token for `onAuthenticate` to run.
  - The server rejects connections with no access (`unauthorized` / `forbidden`), including link visitors who aren't signed in.
  - Viewers and commenters get `connectionConfig.readOnly = true`. Commenters still apply comment marks — the client creates those through the REST call and the server adds the mark via `ctx.live.transact`.
  - Role changes (grant/revoke/expiry/approval/link change/transfer/policy change) close affected sockets with **close code `4000`** (`access-changed` / `access-revoked`); the client reconnects and gets its new scope (e.g. a viewer approved for edit unlocks without reload).
  - Suspended/deleted users' and signed-out-everywhere users' sockets are closed immediately.
- Persistence: debounced 2 s (max 10 s) to SQLite; each save updates title/preview, links referenced media and cuts an automatic version when due.
- Y.Doc layout:
  - `XmlFragment('default')` holds the ProseMirror content.
  - `Map('meta')` holds `title`, `commentsRev`, `versionRev`, `pageSetup {size:'a4'|'letter', margins, pageless:boolean, orientation, header, footer, pageNumbers, differentFirstPage}`.

## Comments flow

1. The client generates a `threadId` with nanoid.
2. Editors apply the `comment` mark locally, then POST `/comments`.
3. Commenters, who are read-only, POST `/comments` with `{ id, quote, body, anchor: { from: RelPos, to: RelPos } }`. The server applies the mark through `ctx.live.transact`, resolving the anchor with y-tiptap `relativePositionToAbsolutePosition`. The anchor field is optional; when it is present it is JSON from `Y.relativePositionToJSON`.
4. On any comment mutation, the server bumps `meta.set('commentsRev', Date.now())` via `ctx.live.transact`. Clients observe this value and refetch comments.
5. Mentions in comment bodies are `@{userId}` tokens. The server notifies `mention` for each mentioned user and `comment-reply` for prior thread participants (excl. author). The UI renders tokens as `@Name`.

## Web module contracts (cross-builder React APIs)

### `apps/web/src/collab/useCollab.ts` (owner: collab)

```ts
export interface CollabSession {
  ydoc: Y.Doc;
  provider: HocuspocusProvider;
  status: 'connecting' | 'connected' | 'disconnected';
  synced: boolean;          // initial server sync done (or loaded from IndexedDB)
  readOnly: boolean;        // server said read-only or role < editor
  users: AwarenessUser & { clientId: number }[];   // others present
  meta: Y.Map<unknown>;
  error: string | null;
}
export function useCollab(docId: string, user: User, role: Role): CollabSession | null;
```

### `apps/web/src/collab/index.ts` exports (owner: collab)

- `CommentsPanel({ editor, docId, role, user, open, onClose })`: thread list, reply, resolve, delete, and focus on the anchor.
- `useAddComment(editor, docId, role)` returns `(body: string) => Promise<void>`. Applies the mark to the current selection and creates the thread.
- `VersionHistoryPanel({ docId, ydoc, role, onClose })`: full-screen overlay listing snapshots, with preview, restore and name.
- `PresenceAvatars({ session, onFollow })`: stacked avatars with colour rings and AI sparkle; click to follow cursor.
- `SuggestionMode` (Tiptap extension): `editor.commands.setSuggestionMode(bool)`, `acceptSuggestion(id)`, `rejectSuggestion(id)`, `acceptAllSuggestions()`, `rejectAllSuggestions()`. While on, typed input becomes a `suggestionInsert` mark and deletions become a `suggestionDelete` mark.
- `SuggestionsPanel({ editor, onClose })`: list of suggestions with accept/reject each and accept-all/reject-all.

### `apps/web/src/ai/index.ts` (owner: ai)

- `AiBubbleItems({ editor, docId })`: AI buttons for the selection bubble menu, opening a dropdown of actions.
- `AiCommandPalette({ editor, docId })`: opened with Ctrl/Cmd+J or `editor.commands.openAi()`. Takes a prompt and offers quick actions.
- `AiInlinePreview`: a floating card showing the streamed result, with Accept (replace), Insert below, Retry, Discard, and "Suggest" (insert as a tracked suggestion with `ai: true`).
- `AiChatPanel({ editor, docId, open, onClose })`: chat about the document, with insert-at-cursor.
- `AiExtension` (Tiptap): adds the `openAi` command and the Ctrl+J shortcut.
- While AI is streaming, set awareness `user.aiWriting = true`.

### `apps/web/src/sharing/index.ts` (owner: sharing)

- `ShareDialog({ docId, docTitle, open, onOpenChange })`: Google-layout sharing dialog.
- `AccessGate({ docId, onGranted })`: full "You need access" page with Switch account, role/message, Request sent state, 15s poll.
- `RequestEditAccessButton({ docId, role })`: header popover for viewers/commenters to request edit access.
- `NotificationsBell`: unread badge (30s poll), popover list with mark-read and navigation.

### `apps/web/src/pages/admin/AdminPage.tsx` (owner: admin)

- `/admin` — Overview stat cards
- `/admin/users` — Searchable, filterable, paginated table with row actions (Suspend, Admin, Quota, Sign out everywhere, Transfer docs, Delete)
- `/admin/documents` — Metadata table with Disable link, Trash/Restore, Transfer
- `/admin/policy` — Settings form with domain chips, max link role, default quota
- `/admin/audit` — Filterable audit table

### Editor (owner: editor)

Composes everything in `apps/web/src/pages/editor/EditorPage.tsx`. Pieces in `apps/web/src/editor/**`:
- the extensions list, which reuses `@inkwell/schema` `getSchemaExtensions({collaboration:true, lowlightCodeBlock:true})` and adds NodeViews and client plugins;
- `MenuBar`, `Toolbar`, `BubbleMenu`, `SlashMenu`, `FindReplace`, `Outline`, the page/pageless view, `ShareDialog` (calls the sharing API), `ExportMenu`, media upload, `editor.css`, the status bar and the shortcuts dialog.

### UI shell (owner: ui-shell)

`apps/web/src/pages/auth/**`, `apps/web/src/pages/home/**` and `apps/web/src/components/ui/**`.
- `components/ui` provides reusable `Button`, `IconButton`, `Input`, `Dialog`, `DropdownMenu`, `Tooltip`, `Avatar`, `Spinner`, `Kbd` and `ThemeToggle`. ui-shell builds these first, within about the first 20 minutes, because the editor builder uses them.
- `apps/web/src/components/ui/index.ts` re-exports them.
- The editor and other builders may import from `@/components/ui`. Until the components exist, they should use plain elements.

### Storage (owner: storage)

- `StorageMeter()`: compact bar for the home sidebar, links to `/storage`
- `StoragePage`: full page at `/storage` with quota bar, by-kind breakdown, largest files with document links and preview

### Storage quota and document size (S7)
- Over quota is **soft**: `POST /docs`, `POST /docs/:id/duplicate`, `POST /import`, `POST /docs/:id/versions` (charged to the doc owner) and media uploads return **413** `{details: {usedBytes, quotaBytes}}`; editing existing documents keeps working.
- Document size cap `MAX_DOC_CHARS` (5,000,000, `@inkwell/shared`): import and duplicate of a larger document return **413** `{details: {maxChars}}` (checked as Yjs state > 1.2 bytes/char). Live edits are capped in the editor (`DocSizeLimit`: local growth past the cap is refused, deletions and remote changes always pass).
