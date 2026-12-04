# Inkwell M2: research and remaining-work plan

> **Prepared:** December 2026.
> **Inputs:** [competitors.md](competitors.md), [architecture.md](architecture.md), [replication-plan.md](replication-plan.md), the current code, and fresh fetches.
> **Source labels:**
> - Claims with a URL were fetched this session.
> - **(K)** means analyst knowledge. Google's help pages again returned only their titles, so Google UX details are (K).

## 1. Where the product stands (code audit)

| Area | State |
|---|---|
| Server: auth, docs, folders, sharing, media, versions, comments, import/export, AI, collab WebSocket | Implemented; 72 Vitest tests pass |
| Web: home, login, UI kit | Implemented |
| Web: editor building blocks (MenuBar, Toolbar, extensions, node views, media upload, store) | Implemented but **never composed**. `/d/:id` renders `TODO` |
| Web: comments panel, version history, presence avatars, `useAddComment` | Stubs |
| Web: AI bubble, inline preview, Ctrl+J palette, chat panel | Stubs |
| Web: share dialog, page setup, link, media-URL, word-count, shortcuts and import dialogs; outline; find bar; status bar | Missing |
| Web typecheck | Fails (`collab/commentFocus.ts`, type re-exports) |
| PDF | `window.print()` only |
| DOCX export | Video, audio and attachments become text links; the media is not inside the file |
| Media ↔ document link | One `media.doc_id`. Copies of a document point at the original's media; there is no quota and no orphan GC |
| Sharing | Roles plus anyone-with-link role. No request access, expiry, "editors can share", download restriction or ownership transfer. Documents opened by link never show in "Shared with me" |
| Admin | None. The user has no role or status |

## 2. How the competitors do it

### 2.1 Editor (Google Docs, Word for the web)

- **Google Docs (K):**
  - Title row: name, star, move and cloud status, plus a menu bar (File, Edit, View, Insert, Format, Tools, Extensions, Help).
  - One dense toolbar. The Editing / Suggesting / Viewing switch sits at the far right.
  - Outline (tabs) on the left, comments in the right margin.
  - Pageless or paged view, page setup (size, orientation, margins, colour), headers and footers, page numbers.
  - A link bubble on selection, and "@" smart chips.
- **Word for the web** ([competitors.md §3.2](competitors.md)):
  - Simplified ribbon; panes for Comments, Copilot and Styles.
  - Header, footer and page-number tools under Insert.
- **Export:**
  - *File → Download* in GD offers DOCX, ODT, RTF, PDF, TXT, HTML (zipped), EPUB and Markdown (K).
  - Word offers "Download a copy" (DOCX), "Download as PDF" and ODT.
  - In both, PDF is rendered **server-side**, so page size, margins, headers, footers and page numbers are exact.
- **Media in the file:**
  - Word files are self-contained packages (OOXML zip). Images are embedded parts. Online video is an "online video" placeholder plus a link.
  - Google Docs cannot hold audio or video at all.
  - Inkwell exceeds both: **all** media (image, video, audio, PDF) is embedded in the .docx package.
    - Images are native Word images.
    - Each other type gets a poster or caption hyperlink.
    - A private `inkwell/` part lets an Inkwell DOCX re-import losslessly.

### 2.2 Storage

- **Google Drive (K):**
  - Every file counts against a per-user quota (15 GB free; pooled on Workspace).
  - Storage page lists the largest files. Trash keeps files for 30 days, then purges them.
  - Admins can set per-user or per-group storage limits.
- **OneDrive (K):**
  - Per-user quota; the recycle bin keeps items for 93 days.
  - Version history keeps old copies and counts against storage.
- **Inkwell design:**
  - **Server side:**
    - Media rows are linked to documents through `doc_media`, so one file can belong to many documents (duplicate, import, version restore).
    - Quota is `SUM(media.size)` per owner. The default comes from admin settings and can be overridden per user.
    - Orphaned media is purged after 30 days.
  - **Home page:**
    - A "Storage" meter.
    - A largest-files list.

### 2.3 Per-document access

**Microsoft (fetched: [Share SharePoint files or folders](https://support.microsoft.com/en-us/sharepoint/sharepoint-sharing-and-permissions/share-sharepoint-files-or-folders))**
- **Add people:**
  - A role per person: *Can edit*, *Can view*, *Can't download* or *Can review* (comment and suggest).
  - An optional email notification and message.
- **Hero link:**
  - One link per file.
  - Audience is one of *Only people added*, *People in your organization* or *Anyone*.
  - *Can view* is the default when link access is first allowed.
  - Changing the audience applies to everyone who already has the link.
- **Extra links:** links with an expiration date or password.
- **Highest permission wins:** "A person keeps the highest permission they have through any source." This matches our `getDocAccess` (`max(direct, link)`).
- **Owner controls:**
  - "Limit what editors can share": editors can edit, but must ask an owner to share.
  - **Remove access**: makes the file private again without changing its URL.
  - Invalidating the link sends people following the old URL to "Access denied" or a "**Request access**" page.

**Google Docs/Drive (K; consistent with the 2024–25 share dialog)**
- **Share dialog:**
  - **Add people and groups.** Role: Viewer, Commenter or Editor. A *Notify people* checkbox and a message.
  - **People with access.** Each person has a role dropdown, *Remove access*, *Transfer ownership*, and on Workspace *Add expiration*.
  - **General access.** *Restricted* (only people added) or *Anyone with the link* (or a domain), with a role of Viewer, Commenter or Editor.
  - **Settings (gear):**
    - "Editors can change permissions and share"
    - "Viewers and commenters can see the option to download, print, and copy"
- **Link visitors:**
  - Anyone opening a link while signed into *their own* account gets the link role.
  - If they have no access, they see "**You need access**" with a **Request access** button and a message box.
  - The owner gets a request notification and approves with a chosen role, or denies.
  - Viewers and commenters inside a document can also "Request edit access".
- **Shared with me:** a document shared directly or opened by link appears there (K).
- **Transfer ownership:**
  - The owner picks an existing editor, and the target accepts.
  - The old owner becomes an editor.

**Inkwell decision** (confirmed with the user): use Google's model plus request access.
- Link access can be Viewer, Commenter or Editor, defaulting to Viewer. The admin can cap the maximum link role or disable links.
- **Visitors must sign in with their own account.** Edit rights come only from (a) a per-user grant, including approved requests, or (b) an owner deliberately setting the link to Editor.
- Per-user grants can expire.
- "Editors can share" and "Restrict download, print and copy" are owner settings, enforced on the server. Export is blocked for viewers and commenters, and the client hides print and copy.
- Every change calls `ctx.live.refreshAccess`, so open WebSocket sessions are upgraded or downgraded **live**.
- Transfer ownership is immediate for an existing collaborator. Being a collaborator already implies consent, so no accept step is needed in v1.

### 2.4 Admin dashboard

- **Google Admin console (K):**
  - Users list: suspend or restore, reset password, sign out of all sessions, make admin, delete with data transfer to another user.
  - Drive sharing policy: sharing outside the domain on or off, allowlisted domains, default link-sharing setting, warnings.
  - Storage limits.
  - Audit and investigation log of shares, downloads and permission changes.
  - Admins **do not read document content** by default.
- **Microsoft 365 admin center / SharePoint admin (K):**
  - Active users, block sign-in, licences, OneDrive storage limit.
  - Sharing slider: Anyone, New and existing guests, Existing guests, Only people in your organization. Default link type and permission; link expiry for "Anyone" links.
  - Audit log.
- **Inkwell v1 admin** (confirmed: metadata only):
  - **Admins:** users in `ADMIN_EMAILS` plus the first registered user.
  - **Overview:** counts, storage, live connections.
  - **Users:** search; suspend or restore (kills sessions and sockets); make or remove admin (the last admin is protected); quota; sign out everywhere; transfer documents; delete.
  - **Documents:** metadata only; disable link sharing; transfer; trash.
  - **Policy:** signup allowed, link sharing allowed, maximum link role, allowed share domains, default quota.
  - **Audit log** of every admin and sharing action.

## 3. Integration map (how new pieces touch existing ones)

| Hub | Consumers |
|---|---|
| `lib/permissions.ts getDocAccess` (expiry, suspended users, `via`, `canShare`) | Every REST route, the Hocuspocus `onAuthenticate`, `/media/:id`, export, AI, comments |
| `ctx.live.refreshAccess(docId)` | Share/link/settings changes, request approval, expiry sweep, suspension (every open document of that user), transfer, trash |
| `doc_media` | Upload, import (docx/bundle), duplicate, version restore, `persistDocument` reference scan, quota, orphan GC, DOCX/EPUB/PDF embedding |
| `meta.pageSetup` (size, orientation, margins, header, footer, page numbers) | Editor page view, the page-setup dialog, PDF (`page.pdf` header/footer templates), DOCX sections, print CSS |
| `settings` (admin policy) | Share dialog (allowed roles), sharing routes (domain/link checks), register (signup), upload (default quota) |
| `notifications` | Share granted, access request created/resolved, @mention, comment reply. Shown by the home bell and the editor header |
| `audit_log` | Sharing, access requests, transfers, admin actions. Read by the admin Audit tab |
| `DocMeta.restrictDownload` / `canShare` | MenuBar (Download/Print/Share), toolbar, copy handler, Share dialog |

## 4. Remaining tasks (newest first)

### New (requested in M2)

1. **N1 Editor page.** Compose the editor:
   - header: title rename, star, status, presence, Share, mode
   - MenuBar and Toolbar
   - bubble menus (text, table, link)
   - outline, page or pageless canvas, zoom, find bar, status bar, footnotes
   - every dialog
   - File → Download (PDF, DOCX, EPUB, Markdown, HTML, TXT)
   - access-gate screen
2. **N2 Export and import:**
   - server PDF (Chromium via playwright-core, with print fallback)
   - DOCX with all media embedded plus a lossless `inkwell/` part
   - EPUB
   - re-import of Inkwell DOCX
3. **N3 Storage backend:** `doc_media`, quota enforcement, `/storage` usage, orphan GC, media kept on duplicate and restore, sidebar meter.
4. **N4 Per-document access:**
   - request access (gate and in-document), approve or deny
   - expiry, "editors can share", restrict download/print/copy, transfer ownership
   - link visitors appear in "Shared with me"
   - in-app notifications
   - audit trail
5. **N5 Admin dashboard:** the server module and the `/admin` SPA described in §2.4.
6. **N6 Headers, footers and page numbers:** in the page view, PDF, DOCX and print.

### Left over from M1

7. **L1** Fix the web typecheck errors.
8. **L2** Comments panel and `useAddComment`.
9. **L3** Version history overlay: list, preview, rename, restore.
10. **L4** Presence avatars and follow mode.
11. **L5** AI bubble items, inline diff preview, Ctrl+J palette, chat panel.
12. **L6** Tracked deletions (`suggestionDelete`) and a Suggestions review panel.
13. **L7** Find bar UI, outline sidebar, status bar, remaining editor dialogs.

### Deferred (M3+)

- Email delivery (SMTP).
- SSO/SAML.
- Password-protected and expiring *links*. Expiring *grants* are in M2.
- ODT and RTF export.
- True editor pagination.
- Postgres and S3 adapters.
