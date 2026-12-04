# Inkwell — Competitive Analysis

> **Product:** Inkwell, a Google Docs–style collaborative rich-text editor for the web. It includes multimedia, real-time co-editing and AI-assisted editing.
> **Prepared:** December 2026 · **Audience:** product, design and engineering leads.

## How to read this document

- **Sources.** Claims that link to a URL were checked against that official page in December 2026. Claims marked **(K)** come from analyst knowledge of the product and were *not* re-checked this session, either because the fetch failed (Google help pages came back truncated; Dropbox, Atlassian and Coda help pages returned 404 or 403) or because no fetch was tried. Check **(K)** items before using them in external material. AI features change monthly.
- **Matrix legend.** ✓ = native and generally available · ◐ = partial, limited, plan-gated, add-on or plugin-only · ✗ = not available. "Plan-gated" (for example, AI needing a paid seat) still counts as ✓ when the feature exists, and the gating is noted.
- **Competitor abbreviations used in tables:**
  - **GD** = Google Docs (+ Gemini)
  - **WW** = Microsoft Word for the web (+ Copilot)
  - **NO** = Notion (+ Notion AI / Notion Agent)
  - **DP** = Dropbox Paper (now being folded into Dropbox as "Paper docs")
  - **ZW** = Zoho Writer (+ Zia)
  - **CO** = Coda (+ Coda AI)
  - **CF** = Confluence Cloud (+ Atlassian Intelligence / Rovo)
  - **OO** = ONLYOFFICE Docs
  - **EP** = Etherpad
  - **CR** = Craft (optional)
  - **QU** = Quip (optional; Salesforce)

### Primary sources fetched

| Source | URL | Status |
|---|---|---|
| Microsoft — Welcome to Copilot in Word | [support.microsoft.com](https://support.microsoft.com/en-us/office/welcome-to-copilot-in-word-2135e85f-a467-463b-b2f0-c51a46d625d1) | ✓ fetched |
| Notion — Notion AI for docs guide | [notion.com/help/guides/notion-ai-for-docs](https://www.notion.com/help/guides/notion-ai-for-docs) | ✓ fetched |
| Zoho Writer — features | [zoho.com/writer/features.html](https://www.zoho.com/writer/features.html) | ✓ fetched |
| ONLYOFFICE — AI assistants | [onlyoffice.com/ai-assistants.aspx](https://www.onlyoffice.com/ai-assistants.aspx) | ✓ fetched |
| Etherpad — home | [etherpad.org](https://etherpad.org/) | ✓ fetched |
| Google — Gemini in Docs / How to use Docs | [support.google.com/docs/answer/14206696](https://support.google.com/docs/answer/14206696) | ◐ truncated: title only |
| Dropbox Paper help | help.dropbox.com (several paths) | ✗ 404 |
| Atlassian Intelligence in Confluence | support.atlassian.com | ✗ 404 |
| Coda AI overview | help.coda.io | ✗ 403 (bot challenge) |

---

## 1. Executive summary — top 10 takeaways

1. **Core editing is commoditized. Polish is not.** All mainstream competitors (GD, WW, ZW, OO) cover basic rich text, tables, images, comments and version history. Inkwell will not win on the feature list. It can win on speed, a calm interface, and how well AI and collaboration fit together.
2. **The market has split in two:**
   - **Page-based word processors** (GD, WW, ZW, OO): print layout, headers and footers, footnotes, DOCX fidelity.
   - **Block-based docs or workspaces** (NO, CO, CF, CR, DP): pageless, slash commands, embeds, databases.

   Google Docs is the only major product that offers both page and pageless modes **(K)**. Inkwell should do the same from day one, because Google has shown users want it.
3. **AI has moved from "sidebar chat" to "edit the canvas with reviewable diffs."** Microsoft now opens Copilot in an *Edit mode* chat pane. For shared documents it *"shows you a preview of suggested changes in chat first. Nothing is added to the document until you review and approve it"* ([Microsoft](https://support.microsoft.com/en-us/office/welcome-to-copilot-in-word-2135e85f-a467-463b-b2f0-c51a46d625d1)). Notion's highlight → *Edit with AI* flow lets users "accept, discard, or ask it to try again" ([Notion](https://www.notion.com/help/guides/notion-ai-for-docs)). For Inkwell, AI changes that are previewed, credited to an author and visible to collaborators are table stakes.
4. **No incumbent treats AI edits as real collaboration objects.** Typical AI output skips suggestion mode, has no comment thread or author name, and cannot be undone per edit after other people have typed. Inkwell can make **"AI as a collaborator"** its signature feature: AI changes arrive as tracked suggestions credited to "Inkwell AI (on behalf of Priya)", and anyone can review them.
5. **Choosing the AI model is now a selling point.** Word added a *Model Selector* (OpenAI, Claude, Auto) ([Microsoft](https://support.microsoft.com/en-us/office/welcome-to-copilot-in-word-2135e85f-a467-463b-b2f0-c51a46d625d1)). ONLYOFFICE offers "bring your own AI or run one entirely offline" ([ONLYOFFICE](https://www.onlyoffice.com/ai-assistants.aspx)). Etherpad markets "AI on your terms — or not at all" ([Etherpad](https://etherpad.org/)). Privacy-sensitive buyers want to choose the provider, use their own key (BYOK), or switch AI off.
6. **Context grounding is the next battleground.** Copilot draws on "files, emails and meetings" ([Microsoft](https://support.microsoft.com/en-us/office/welcome-to-copilot-in-word-2135e85f-a467-463b-b2f0-c51a46d625d1)). Notion Agent searches "Notion and connected tools like Slack or Google Drive" ([Notion](https://www.notion.com/help/guides/notion-ai-for-docs)). Gemini uses Drive and Gmail **(K)**. Inkwell's MVP can ground AI on the current document plus @-mentioned documents. Workspace-wide RAG can come later.
7. **Multimedia is weak everywhere except block editors.** Word processors handle images and drawings well but treat video and audio as afterthoughts (GD has no native audio or video upload in the body **(K)**). Notion, Craft and Coda embed media well but have weak print layout. **Rich media inside a paginated document, including inline audio and video with transcripts, is an open gap.**
8. **Collaboration basics are the same everywhere, but a few things are rare:**
   - Live chat inside the document: GD (K), WW (K), OO, EP and Zoho via Cliq ([Zoho](https://www.zoho.com/writer/features.html)).
   - Authorship colouring: Etherpad's "authorship is the product" ([Etherpad](https://etherpad.org/)).
   - Named versions and history scrubbing: Etherpad timeslider, GD (K).
   - Section locking: Zoho's lock or mask feature ([Zoho](https://www.zoho.com/writer/features.html)).

   These are cheap ways to stand out.
9. **Offline and self-hosting are clear selling points for regulated buyers.** ONLYOFFICE and Etherpad win public-sector and EU deals on sovereignty ([Etherpad](https://etherpad.org/), [ONLYOFFICE](https://www.onlyoffice.com/ai-assistants.aspx)). Zoho offers offline editing in every browser plus desktop apps ([Zoho](https://www.zoho.com/writer/features.html)). Inkwell's CRDT/local-first design (if chosen) makes offline nearly free. It is worth claiming early.
10. **Dropbox Paper and Quip are retreating.** Paper is being migrated into Dropbox's file system **(K)**, and Quip is in maintenance mode inside Salesforce **(K)**. Their users want a lightweight, clean, media-friendly editor. That is the natural first market for Inkwell's "Docs-grade layout + Paper-grade calm" position.

---

## 2. Feature matrices

### 2.1 Text editing & formatting

| Feature | GD | WW | NO | DP | ZW | CO | CF | OO | EP | CR | QU |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Bold/italic/underline/strike | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Font family & size | ✓ | ✓ | ◐ (3 font styles) | ✗ | ✓ | ◐ | ◐ | ✓ | ◐ plugin | ◐ | ◐ |
| Text colour / highlight | ✓ | ✓ | ✓ | ◐ | ✓ | ✓ | ✓ | ✓ | ◐ plugin | ✓ | ✓ |
| Headings / paragraph styles | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ◐ plugin | ✓ | ✓ |
| Custom named styles | ◐ (update H1–H6) | ✓ | ✗ | ✗ | ✓ | ✗ | ✗ | ✓ | ✗ | ◐ | ✗ |
| Lists (bullet/numbered/checklist) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Multilevel list control | ✓ | ✓ | ◐ | ◐ | ✓ | ◐ | ◐ | ✓ | ◐ | ◐ | ◐ |
| Line/paragraph spacing, indents | ✓ | ✓ | ✗ | ✗ | ✓ | ✗ | ◐ | ✓ | ✗ | ✗ | ✗ |
| Markdown shortcuts while typing | ◐ (opt-in) | ◐ (autoformat) | ✓ | ✓ | ◐ | ✓ | ✓ | ◐ | ✗ | ✓ | ◐ |
| Slash (/) command menu | ◐ (@ menu) | ◐ | ✓ | ◐ | ◐ | ✓ | ✓ | ✗ | ✗ | ✓ | ◐ |
| Find & replace (regex) | ✓ (regex) | ✓ | ◐ (find only in page) | ◐ | ✓ | ◐ | ◐ | ✓ | ◐ | ◐ | ◐ |
| Spell/grammar check | ✓ | ✓ (Editor) | ◐ browser | ◐ browser | ✓ (Zia) | ◐ | ◐ | ✓ | ◐ | ◐ | ◐ |
| Word count / reading stats | ✓ | ✓ | ◐ | ◐ | ✓ | ✗ | ◐ | ✓ | ◐ plugin | ✓ | ◐ |
| Focus / dark mode | ◐ | ◐ (Focus) | ✓ dark | ◐ | ✓ focus + night ([Zoho](https://www.zoho.com/writer/features.html)) | ✓ | ✓ | ✓ dark | ✓ skins ([Etherpad](https://etherpad.org/)) | ✓ | ◐ |
| RTL / bidi text | ✓ | ✓ | ◐ | ◐ | ✓ | ◐ | ◐ | ✓ | ◐ | ◐ | ◐ |

All rows except the cited ZW/EP cells are **(K)**.

### 2.2 Layout

| Feature | GD | WW | NO | DP | ZW | CO | CF | OO | EP | CR | QU |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Paged (print) layout | ✓ | ✓ | ✗ | ✗ | ✓ | ✗ | ✗ | ✓ | ✗ | ◐ (export) | ✗ |
| Pageless / continuous | ✓ | ◐ (web layout view) | ✓ | ✓ | ◐ | ✓ | ✓ | ✗ | ✓ | ✓ | ✓ |
| Page size / margins / orientation | ✓ | ✓ | ✗ | ✗ | ✓ | ✗ | ✗ | ✓ | ✗ | ◐ | ✗ |
| Headers & footers | ✓ | ✓ | ✗ | ✗ | ✓ | ✗ | ✗ | ✓ | ✗ | ✗ | ✗ |
| Page numbers | ✓ | ✓ | ✗ | ✗ | ✓ | ✗ | ✗ | ✓ | ✗ | ✗ | ✗ |
| Section/page breaks | ✓ | ✓ | ✗ | ✗ | ✓ | ✗ | ✗ | ✓ | ✗ | ◐ | ✗ |
| Multi-column text | ✓ | ✓ | ◐ (block columns) | ✗ | ✓ | ◐ (layouts) | ◐ (layouts) | ✓ | ✗ | ◐ | ✗ |
| Table of contents | ✓ | ✓ | ✓ (block) | ✓ (auto outline) | ✓ | ✓ | ✓ (macro) | ✓ | ◐ plugin | ✓ | ◐ |
| Document outline sidebar | ✓ | ✓ (nav pane) | ◐ | ✓ | ✓ | ✓ | ◐ | ✓ | ✗ | ✓ | ◐ |
| Footnotes / endnotes | ✓ (footnotes) | ✓ | ✗ | ✗ | ✓ | ✗ | ✗ | ✓ | ✗ | ✗ | ✗ |
| Citations / bibliography | ◐ (citations tool) | ✓ | ✗ | ✗ | ✓ MLA/APA/Chicago ([Zoho](https://www.zoho.com/writer/features.html)) | ✗ | ✗ | ✓ (Zotero/Mendeley plugins) | ✗ | ✗ | ✗ |
| Watermarks | ✓ | ◐ | ✗ | ✗ | ✓ | ✗ | ✗ | ✓ | ✗ | ✗ | ✗ |
| Cover / full-width hero image | ✗ | ◐ | ✓ | ✓ | ◐ | ✓ | ✓ | ✗ | ✗ | ✓ | ✗ |

All uncited cells are **(K)**.

### 2.3 Multimedia & rich content

| Feature | GD | WW | NO | DP | ZW | CO | CF | OO | EP | CR | QU |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Images (upload, resize, wrap) | ✓ | ✓ | ✓ (no wrap) | ✓ | ✓ | ✓ | ✓ | ✓ | ◐ plugin | ✓ | ✓ |
| Image crop / alt text | ✓ | ✓ | ◐ | ◐ | ✓ | ◐ | ✓ | ✓ | ◐ | ✓ | ◐ |
| Inline video upload | ✗ | ◐ (online video) | ✓ | ✓ (embed) | ◐ | ◐ embed | ✓ | ◐ (plugin) | ◐ plugin | ✓ | ◐ |
| Audio upload/playback | ✗ | ✗ | ✓ | ◐ | ✗ | ◐ | ◐ | ◐ | ✗ | ✓ | ✗ |
| Rich embeds (YouTube, Figma, Loom…) | ◐ (smart chips) | ◐ (Loop components) | ✓ | ✓ | ◐ | ✓ (Packs) | ✓ (smart links) | ◐ | ◐ | ✓ | ✓ (live apps) |
| Drawings / diagrams | ✓ (Drawings) | ✓ (Draw tab, Visio) | ◐ (Mermaid) | ✗ | ◐ | ◐ | ✓ (draw.io/Whiteboards) | ✓ (shapes) | ◐ plugin | ◐ | ✗ |
| Tables | ✓ | ✓ | ✓ (simple + DB) | ✓ | ✓ | ✓ (relational) | ✓ | ✓ | ◐ plugin | ✓ | ✓ |
| Table formulas | ✗ | ◐ (field formulas) | ✓ (DB) | ✗ | ◐ | ✓ | ✗ | ✓ | ✗ | ✗ | ✓ (live spreadsheet) |
| Charts | ✓ (from Sheets) | ✓ | ◐ (DB charts) | ✗ | ✓ | ✓ | ◐ (macros) | ✓ | ✗ | ✗ | ✓ |
| Equations (LaTeX/math) | ✓ (equation editor) | ✓ (LaTeX/UnicodeMath) | ✓ (KaTeX) | ✗ | ✓ | ✓ | ◐ (app) | ✓ | ◐ plugin | ✓ | ✗ |
| Code blocks w/ syntax highlight | ◐ (building block) | ✗ | ✓ | ✓ | ◐ | ✓ | ✓ | ◐ (plugin) | ◐ plugin | ✓ | ✓ |
| Callouts / toggles | ✗ | ✗ | ✓ | ◐ | ✗ | ✓ | ✓ (panels, expand) | ✗ | ✗ | ✓ | ◐ |
| Smart chips (people, dates, files) | ✓ | ◐ | ✓ (@-mentions) | ✓ | ◐ | ✓ | ✓ | ✗ | ✗ | ◐ | ✓ |
| Fillable form fields | ◐ (dropdown chips) | ✓ (legacy controls) | ✗ | ✗ | ✓ (fillable forms) | ✓ | ✗ | ✓ (forms) | ✗ | ✗ | ✗ |

All uncited cells are **(K)**. Etherpad's "comments, images, tables, drawing, video chat, math, code highlighting" are all plugins ([Etherpad](https://etherpad.org/)).

### 2.4 Collaboration

| Feature | GD | WW | NO | DP | ZW | CO | CF | OO | EP | CR | QU |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Real-time co-editing | ✓ | ✓ | ✓ | ✓ | ✓ ([Zoho](https://www.zoho.com/writer/features.html)) | ✓ | ✓ | ✓ (fast/strict modes) | ✓ | ✓ | ✓ |
| Live cursors w/ names | ✓ | ✓ | ◐ (block highlight + avatar) | ✓ | ✓ | ◐ | ✓ | ✓ | ◐ (author colours) | ✓ | ✓ |
| Presence avatars | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ (user list) | ✓ | ✓ |
| Follow a collaborator / jump to cursor | ◐ (click avatar) | ◐ | ✗ | ✗ | ◐ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |
| Authorship colouring | ✗ | ✗ | ✗ | ◐ (attribution on hover) | ✗ | ✗ | ✗ | ◐ | ✓ ([Etherpad](https://etherpad.org/)) | ✗ | ✗ |
| Comments (threaded, resolve) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ (inline + page) | ✓ | ◐ plugin | ✓ | ✓ |
| Emoji reactions | ✓ | ✓ | ✓ | ✓ | ◐ | ✓ | ✓ | ✗ | ✗ | ◐ | ✓ |
| @-mentions w/ notifications | ✓ (assign tasks) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | ◐ | ✓ |
| Suggestion / track-changes mode | ✓ | ✓ | ✗ ✱ | ✗ | ✓ ([Zoho](https://www.zoho.com/writer/features.html)) | ✗ | ✗ | ✓ | ✗ | ✗ | ✗ |
| Version history | ✓ | ✓ | ✓ (plan-limited) | ✓ | ✓ | ✓ | ✓ (page history) | ✓ | ✓ timeslider | ✓ | ✓ |
| Named versions | ✓ | ◐ | ✗ | ✗ | ✓ | ◐ | ◐ | ◐ | ◐ (saved revisions) | ✗ | ✗ |
| Compare documents / versions | ✓ | ✓ | ✗ | ✗ | ✓ | ✗ | ✓ (diff) | ✓ | ◐ | ✗ | ◐ |
| Lock sections / mark final | ✗ | ◐ (restrict editing) | ◐ (lock page) | ✗ | ✓ lock, mask, final ([Zoho](https://www.zoho.com/writer/features.html)) | ✓ (lock) | ◐ | ✓ (content controls) | ✗ | ✗ | ✗ |
| Offline editing | ✓ (Chrome/Edge ext.) | ◐ (desktop app) | ✓ (2025 offline pages) | ✗ | ✓ any browser ([Zoho](https://www.zoho.com/writer/features.html)) | ✗ | ✗ | ✓ desktop | ✗ | ✓ native | ◐ |
| In-doc chat | ✓ | ◐ (Teams) | ✗ | ✗ | ✓ via Cliq ([Zoho](https://www.zoho.com/writer/features.html)) | ✗ | ✗ | ✓ | ✓ | ✗ | ✓ (doc chat) |
| Activity dashboard / viewers | ✓ | ✓ | ✓ (page analytics) | ✓ | ✓ | ✓ | ✓ (analytics) | ✗ | ✗ | ◐ | ✓ |

✱ Notion has no tracked-changes mode as of last check **(K)**. Uncited cells are **(K)**.

### 2.5 Sharing & permissions

| Feature | GD | WW | NO | DP | ZW | CO | CF | OO | EP | CR | QU |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Roles (owner/editor/commenter/viewer) | ✓ | ✓ | ✓ (+ "can edit content") | ✓ | ✓ | ✓ | ✓ (space + page restrictions) | ✓ (+ reviewer, form filler) | ◐ (read-only link) | ✓ | ✓ |
| Share by link | ✓ | ✓ | ✓ (publish to web) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ (URL = access) | ✓ | ✓ |
| Domain / org restriction | ✓ | ✓ | ✓ (Enterprise) | ✓ | ✓ | ✓ | ✓ | ✓ | ◐ (auth plugins) | ◐ | ✓ |
| Link expiry | ✓ (Workspace) | ✓ | ◐ (guest expiry) | ✗ | ✓ | ✗ | ✗ | ✓ (DocSpace) | ✗ | ✗ | ✗ |
| Password-protected link | ✗ | ✓ | ✗ | ✗ | ✓ | ✗ | ✗ | ✓ | ✗ | ◐ | ✗ |
| Disable download/copy/print | ✓ | ✓ | ✗ | ✗ | ✓ | ✗ | ◐ | ✓ | ✗ | ✗ | ✗ |
| Request access flow | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ◐ | ✗ | ✗ | ✓ |
| Publish to web | ✓ | ✓ | ✓ (Sites) | ◐ | ✓ (+ WordPress ([Zoho](https://www.zoho.com/writer/features.html))) | ✓ | ✓ (public links) | ◐ | ✓ | ✓ | ✗ |

Uncited cells are **(K)**.

### 2.6 File management

| Feature | GD | WW | NO | DP | ZW | CO | CF | OO | EP | CR | QU |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Folders | ✓ (Drive) | ✓ (OneDrive) | ◐ (nested pages) | ✓ | ✓ | ◐ (folders/workspaces) | ✓ (spaces + page tree) | ✓ | ✗ | ✓ | ✓ |
| Starring / favourites | ✓ | ✓ (pin) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | ✓ | ✓ (pins) |
| Recent | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ◐ (browser) | ✓ | ✓ |
| Shared with me | ✓ | ✓ | ◐ | ✓ | ✓ | ✓ | ◐ | ✓ | ✗ | ✓ | ✓ |
| Trash / restore | ✓ (30 days) | ✓ (recycle bin) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ◐ (admin delete) | ✓ | ✓ |
| Full-text search | ✓ | ✓ | ✓ (+ AI search) | ✓ | ✓ | ✓ | ✓ (+ Rovo search) | ✓ | ✗ | ✓ | ✓ |
| Templates gallery | ✓ | ✓ | ✓ (marketplace) | ✓ | ✓ ([Zoho](https://www.zoho.com/writer/features.html)) | ✓ (gallery) | ✓ | ✓ ([templates.onlyoffice.com](https://templates.onlyoffice.com)) | ✗ | ✓ | ✓ |
| Custom org templates | ✓ (Workspace) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | ✓ | ✓ |
| Labels / tags / properties | ✓ (Drive labels) | ◐ | ✓ (properties) | ✗ | ◐ | ✓ | ✓ (labels) | ◐ (tags) | ✗ | ◐ | ✗ |

Uncited cells are **(K)**.

### 2.7 AI capabilities

| Feature | GD (Gemini) | WW (Copilot) | NO (Notion AI) | DP | ZW (Zia) | CO (Coda AI) | CF (Atl. Intelligence / Rovo) | OO (AI plugin) | EP | CR | QU |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Rewrite selection | ✓ (K) | ✓ ([MS](https://support.microsoft.com/en-us/office/welcome-to-copilot-in-word-2135e85f-a467-463b-b2f0-c51a46d625d1)) | ✓ ([Notion](https://www.notion.com/help/guides/notion-ai-for-docs)) | ✗ | ✓ (K) | ✓ (K) | ✓ (K) | ✓ ([OO](https://www.onlyoffice.com/ai-assistants.aspx)) | ◐ plugin ([EP](https://etherpad.org/)) | ✓ (K) | ◐ (K) |
| Summarize doc | ✓ (K) | ✓ (+ auto summary on open) ([MS](https://support.microsoft.com/en-us/office/welcome-to-copilot-in-word-2135e85f-a467-463b-b2f0-c51a46d625d1)) | ✓ ([Notion](https://www.notion.com/help/guides/notion-ai-for-docs)) | ✗ | ✓ (K) | ✓ (K) | ✓ (K) | ✓ ([OO](https://www.onlyoffice.com/ai-assistants.aspx)) | ◐ plugin | ✓ (K) | ◐ (K) |
| Generate / draft from prompt | ✓ ("Help me write") (K) | ✓ ([MS](https://support.microsoft.com/en-us/office/welcome-to-copilot-in-word-2135e85f-a467-463b-b2f0-c51a46d625d1)) | ✓ ([Notion](https://www.notion.com/help/guides/notion-ai-for-docs)) | ✗ | ✓ (ChatGPT ext.) ([Zoho](https://www.zoho.com/writer/features.html)) | ✓ (K) | ✓ (K) | ✓ ([OO](https://www.onlyoffice.com/ai-assistants.aspx)) | ◐ plugin | ✓ (K) | ◐ (K) |
| Change tone / length | ✓ (K) | ✓ ([MS](https://support.microsoft.com/en-us/office/welcome-to-copilot-in-word-2135e85f-a467-463b-b2f0-c51a46d625d1)) | ✓ ([Notion](https://www.notion.com/help/guides/notion-ai-for-docs)) | ✗ | ✓ (K) | ✓ (K) | ✓ (K) | ✓ ([OO](https://www.onlyoffice.com/ai-assistants.aspx)) | ◐ plugin | ✓ (K) | ✗ |
| Translate | ✓ (K) | ✓ (Translator) (K) | ✓ (K) | ✗ | ✓ 40+ languages ([Zoho](https://www.zoho.com/writer/features.html)) | ✓ (K) | ✓ (K) | ✓ ([OO](https://www.onlyoffice.com/ai-assistants.aspx)) | ◐ plugin | ✓ (K) | ✗ |
| Grammar / style proofing | ✓ (K) | ✓ (Editor) (K) | ◐ (K) | ✗ | ✓ real-time ([Zoho](https://www.zoho.com/writer/features.html)) | ◐ (K) | ◐ (K) | ✓ ([OO](https://www.onlyoffice.com/ai-assistants.aspx)) | ✗ | ◐ (K) | ✗ |
| Chat with doc (Q&A) | ✓ side panel (K) | ✓ "Chat only" ([MS](https://support.microsoft.com/en-us/office/welcome-to-copilot-in-word-2135e85f-a467-463b-b2f0-c51a46d625d1)) | ✓ ([Notion](https://www.notion.com/help/guides/notion-ai-for-docs)) | ✗ | ◐ (K) | ✓ (K) | ✓ (K) | ✓ w/ jump-to references ([OO](https://www.onlyoffice.com/ai-assistants.aspx)) | ◐ plugin | ✓ (K) | ✗ |
| Cross-workspace grounding | ✓ Drive/Gmail (K) | ✓ files/email/meetings ([MS](https://support.microsoft.com/en-us/office/welcome-to-copilot-in-word-2135e85f-a467-463b-b2f0-c51a46d625d1)) | ✓ + Slack/Drive ([Notion](https://www.notion.com/help/guides/notion-ai-for-docs)) | ✗ | ◐ (K) | ✓ (K) | ✓ Rovo (K) | ✓ knowledge bases, MCP ([OO](https://www.onlyoffice.com/ai-assistants.aspx)) | ✗ | ◐ (K) | ✗ |
| Image generation | ✓ Imagen (K) | ✓ Designer (K) | ✗ (K) | ✗ | ◐ (K) | ✗ (K) | ✗ (K) | ◐ via provider (K) | ✗ | ✗ | ✗ |
| Inline autocomplete | ◐ (Smart Compose) (K) | ◐ (text predictions) (K) | ✗ (K) | ✗ | ◐ (K) | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |
| Diff-preview before apply | ◐ insert/replace preview (K) | ✓ preview in chat for shared docs ([MS](https://support.microsoft.com/en-us/office/welcome-to-copilot-in-word-2135e85f-a467-463b-b2f0-c51a46d625d1)) | ✓ accept/discard/retry ([Notion](https://www.notion.com/help/guides/notion-ai-for-docs)) | — | ◐ (K) | ◐ (K) | ◐ (K) | ◐ (K) | — | ◐ (K) | — |
| AI agent / multi-step tasks | ◐ (K) | ◐ (K) | ✓ Notion Agent ([Notion](https://www.notion.com/help/guides/notion-ai-for-docs)) | ✗ | ✗ | ◐ (K) | ✓ Rovo agents (K) | ✓ AI Agents ([OO](https://www.onlyoffice.com/ai-assistants.aspx)) | ✗ | ✗ | ✗ |
| Model choice / BYOK / local | ✗ (K) | ◐ model selector ([MS](https://support.microsoft.com/en-us/office/welcome-to-copilot-in-word-2135e85f-a467-463b-b2f0-c51a46d625d1)) | ◐ (K) | — | ◐ ChatGPT key (K) | ✗ (K) | ✗ (K) | ✓ any provider + local ([OO](https://www.onlyoffice.com/ai-assistants.aspx)) | ✓ via plugin ([EP](https://etherpad.org/)) | ✗ | — |
| Plagiarism check | ✗ | ✗ | ✗ | ✗ | ✓ ([Zoho](https://www.zoho.com/writer/features.html)) | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |

Dropbox has "Dash" AI in its broader product, but Paper documents have little or no in-editor AI **(K)**.

### 2.8 Import / export formats

| Format | GD | WW | NO | DP | ZW | CO | CF | OO | EP | CR | QU |
|---|---|---|---|---|---|---|---|---|---|---|---|
| DOCX import | ✓ | ✓ native | ✓ | ✓ | ✓ ([Zoho](https://www.zoho.com/writer/features.html)) | ✓ | ✓ | ✓ native OOXML | ◐ (via LibreOffice) | ✓ | ✓ |
| DOCX export | ✓ | ✓ | ◐ (via PDF/MD) | ✓ | ✓ ([Zoho](https://www.zoho.com/writer/features.html)) | ✓ | ✓ (Word) | ✓ | ◐ | ✓ | ✓ |
| PDF export | ✓ | ✓ | ✓ | ✓ | ✓ ([Zoho](https://www.zoho.com/writer/features.html)) | ✓ | ✓ | ✓ | ◐ | ✓ | ✓ |
| ODT | ✓ | ✓ | ✗ | ✗ | ✓ | ✗ | ✗ | ✓ | ✓ | ✗ | ✗ |
| Markdown import/export | ✓ (2024+) | ✗ | ✓ | ✓ | ◐ | ✓ | ◐ | ✗ | ◐ | ✓ | ◐ |
| HTML | ✓ | ✓ | ✓ | ◐ | ✓ | ◐ | ◐ | ✓ | ✓ | ✓ | ◐ |
| EPUB | ✓ | ✗ | ✗ | ✗ | ✓ | ✗ | ✗ | ✓ ([eBook creation](https://www.onlyoffice.com/ai-assistants.aspx)) | ✗ | ✗ | ✗ |
| RTF / TXT | ✓ | ✓ | ◐ | ◐ | ✓ | ◐ | ◐ | ✓ | ✓ | ✓ | ◐ |

Uncited cells are **(K)**.

### 2.9 Platform

| Feature | GD | WW | NO | DP | ZW | CO | CF | OO | EP | CR | QU |
|---|---|---|---|---|---|---|---|---|---|---|---|
| iOS / Android apps | ✓ | ✓ | ✓ | ✓ (via Dropbox) | ✓ ([Zoho](https://www.zoho.com/writer/features.html)) | ✓ | ✓ | ✓ | ✓ ([EP](https://etherpad.org/)) | ✓ (iOS-first) | ✓ |
| Desktop app | ◐ (PWA) | ✓ Word desktop | ✓ | ◐ | ✓ Win/Mac/Linux ([Zoho](https://www.zoho.com/writer/features.html)) | ◐ | ✓ | ✓ ([OO](https://www.onlyoffice.com/ai-assistants.aspx)) | ✓ ([EP](https://etherpad.org/)) | ✓ native | ✓ |
| Screen-reader support | ✓ strong | ✓ strong | ◐ | ◐ | ✓ | ◐ | ✓ | ◐ | ◐ | ◐ | ◐ |
| Keyboard shortcut reference | ✓ (Ctrl+/) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ◐ | ✓ | ✓ |
| Self-hosting | ✗ | ◐ (Office Online Server) | ✗ | ✗ | ◐ (on-prem) | ✗ | ◐ (Data Center) | ✓ | ✓ ([EP](https://etherpad.org/)) | ✗ | ✗ |
| Localization | 100+ | 100+ | ~15 | ~20 | 30+ | ~10 | ~25 | 40+ | 105 ([EP](https://etherpad.org/)) | ~10 | ~10 |

Uncited cells are **(K)**. Language counts are approximate.

### 2.10 Integrations & API

| Feature | GD | WW | NO | DP | ZW | CO | CF | OO | EP | CR | QU |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Public REST API | ✓ Docs API | ✓ Graph | ✓ | ◐ (legacy) | ✓ ([Zoho](https://www.zoho.com/writer/features.html)) | ✓ | ✓ | ✓ ([api.onlyoffice.com](https://api.onlyoffice.com/)) | ✓ HTTP API | ◐ | ✓ |
| Add-on / plugin framework | ✓ Workspace add-ons | ✓ Office add-ins | ◐ (connections) | ✗ | ◐ | ✓ Packs | ✓ Forge/Connect | ✓ plugins | ✓ 200+ plugins ([EP](https://etherpad.org/)) | ◐ | ✓ Live Apps |
| Embeddable editor (SDK) | ✗ | ◐ (WOPI) | ✗ | ✗ | ✓ (Office Integrator) | ✗ | ✗ | ✓ (Docs Developer) | ✓ | ✗ | ✗ |
| Webhooks | ◐ (Drive push) | ✓ | ✓ | ◐ | ✓ | ✓ | ✓ | ✓ (callbacks) | ◐ | ✗ | ◐ |
| MCP / agent connectors | ◐ (K) | ◐ (K) | ✓ (K) | ✗ | ✗ | ◐ (K) | ✓ Rovo (K) | ✓ ([OO](https://www.onlyoffice.com/ai-assistants.aspx)) | ✓ Printing Press MCP ([EP](https://etherpad.org/)) | ✗ | ✗ |
| E-signature / mail merge | ◐ (eSignature) | ✓ mail merge | ✗ | ✗ | ✓ both ([Zoho](https://www.zoho.com/writer/features.html)) | ◐ | ✗ | ◐ | ✗ | ✗ | ✗ |
| Chat tools (Slack/Teams) | ✓ | ✓ | ✓ | ✓ | ✓ (Cliq) | ✓ | ✓ | ◐ | ✗ | ◐ | ✓ (Slack) |

Uncited cells are **(K)**.

---

## 3. Per-competitor UX notes

UX descriptions are **(K)** unless a citation is given.

### 3.1 Google Docs (+ Gemini)

- **Login / onboarding:** Sign in with a Google account, then go to docs.google.com. There is no onboarding wizard. A "Start a new document" strip of templates sits above the file list. Sign-up friction is near zero for anyone with Gmail.
- **Home / file picker:**
  - Top bar: search, app grid and avatar.
  - Template carousel, collapsible.
  - "Recent documents" list or grid with owner filters ("Owned by anyone/me/not me"), sort, and a folder picker that opens Drive.
  - The Gemini side panel is also available from Drive.
- **Editor chrome:**
  - Row 1: document title, star, "move", cloud status, then a classic menu bar (File, Edit, View, Insert, Format, Tools, Extensions, Help).
  - Right of that: version-history clock, comments, Meet, a large "Share" button, and the Gemini ✦ button.
  - Row 2: a single dense toolbar (undo, print, zoom, styles, font, size, B/I/U, colour, link, comment, image, align, lists, indent, clear) with an **Editing / Suggesting / Viewing** mode switcher at the far right.
  - Left: document outline and tabs, collapsible.
  - Right: comment margin. Gemini opens as a right-side panel.
- **AI patterns:**
  - "Help me write" ✦ appears in the margin on an empty line and when text is selected.
  - The user types a prompt, sees a floating preview card with Insert / Replace / Refine (shorten, formalize, elaborate) / Retry, and the text goes in as a normal edit, not a suggestion.
  - The Gemini side panel offers summary chips and answers drawn from Drive or Gmail with source citations, plus an "Insert" button.
  - Image generation sits in the same side panel.
  - Google's 2025 pageless "document tabs" and Gemini "audio overview" features are noted but not verified.

### 3.2 Microsoft Word for the web (+ Copilot)

- **Login / onboarding:** Microsoft account or Entra ID, then the Microsoft 365 home, then Word. Signing in with a work account brings company SSO and policy prompts. Copilot needs an eligible M365 subscription or Copilot licence, and an admin may have turned it off ([Microsoft](https://support.microsoft.com/en-us/office/welcome-to-copilot-in-word-2135e85f-a467-463b-b2f0-c51a46d625d1)).
- **Home:** Left app rail. Main area has "Create" templates, then tabs for "Recent / Favourites / Shared with me", a list view showing location (OneDrive or SharePoint path), and an upload button.
- **Editor chrome:**
  - Collapsible **ribbon** with tabs (Home, Insert, Layout, References, Review, View, Help), simplified to one line by default.
  - Title bar: file name, autosave state, search box, co-author avatars, Comments, Catch-up, and a prominent Share button.
  - Right task panes for Comments, Copilot, Styles and Editor.
- **AI patterns** ([Microsoft](https://support.microsoft.com/en-us/office/welcome-to-copilot-in-word-2135e85f-a467-463b-b2f0-c51a46d625d1)):
  - A floating **Copilot Dynamic Action Button** in the corner of the document opens the chat pane with **Edit mode** on.
  - Selecting text shows presets such as **Rewrite**. A toggle switches to **Chat only** answers that leave the document unchanged.
  - In shared documents, proposed changes are **previewed in chat first and must be approved**.
  - Typing `/` in chat references a file, email or meeting.
  - A **Model Selector** offers reasoning levels, Auto, or provider choice (OpenAI, Claude).
  - Depending on settings, an auto summary may appear at the top when a document opens.
  - Results are kept or discarded, with thumbs up or down for feedback.

### 3.3 Notion (+ Notion AI / Notion Agent)

- **Login / onboarding:** Email magic-link, Google or Apple sign-in. A survey asks about use case (personal, team, school) and team size, then seeds a workspace with templates. This onboarding works well because it personalizes the starting content.
- **Home / file picker:**
  - No file list. A **left sidebar tree** holds Home, Search, Notion AI, Inbox, Favourites, Teamspaces, Private pages and Trash.
  - "Home" shows recently visited cards, upcoming events and suggested templates.
  - Pages nest inside pages, so the hierarchy is the folder system.
- **Editor chrome:**
  - Very little chrome. Breadcrumb at top left. Share, comments, updates, star and a "…" menu at top right.
  - Optional cover image and icon.
  - No toolbar. Formatting comes from a **floating selection toolbar** plus the **/ slash menu** and **⋮⋮ block handles** for dragging, turning blocks into other types, and colour.
  - Comments live on the right margin or at the top of the page.
- **AI patterns** ([Notion](https://www.notion.com/help/guides/notion-ai-for-docs)):
  1. Open the **Notion Agent** from the sidebar or the bottom corner for questions or multi-step tasks across the workspace and connected apps (Slack, Google Drive).
  2. Highlight text, choose **Edit with AI**, and give a prompt such as "make it shorter" or "change the tone". Then **accept, discard, or try again**.
  3. Ask the agent to draft. It **writes directly on the page**, and @-mentioning pages, people or dates adds context.

  Pressing Space on an empty line opens an inline AI prompt **(K)**.

### 3.4 Dropbox Paper

- **Status:** New Paper documents are created as `.paper` files inside Dropbox. The standalone Paper home was retired during the 2023–24 migration **(K)**. Help URLs tried this session returned 404, which fits a product being wound down.
- **Login:** Dropbox account. Paper documents open from the Dropbox file browser ("Create → Dropbox Paper").
- **Home:** The Dropbox file list. Paper no longer has its own home. It used to have a "Docs / Folders / Recents" view.
- **Editor chrome:**
  - Admired for its **near-zero chrome**: a large title, then body text.
  - A floating format bar appears on selection. A "+" on empty lines inserts images, tables, timelines and to-dos.
  - Edits are credited per author (avatar in the margin).
  - Comments appear as margin bubbles. Header buttons are limited to Share and "…".
- **AI patterns:** None in the editor. Dropbox's AI investment goes into Dash (universal search) **(K)**.
- **Lesson for Inkwell:** Paper showed that a *beautiful default typographic style* and a calm interface can win loyalty even without many features.

### 3.5 Zoho Writer (+ Zia)

- **Login / onboarding:** Zoho account (email, Google, Microsoft, Apple). The marketing page promises "completely free … no ads" ([Zoho](https://www.zoho.com/writer/features.html)). After first login there is a short template prompt.
- **Home:** Left nav (My Documents, Shared, Favourites, Templates, Trash, Folders, Team folders). Grid or list of documents and a "New Document" button.
- **Editor chrome:**
  - Zoho calls its menus "gracefully minimal … doesn't have to look like a cockpit" ([Zoho](https://www.zoho.com/writer/features.html)).
  - **Left collapsible pane** with tabs: Insert, Format, Review, Layout. This is unusual because the formatting UI sits in a sidebar instead of a ribbon.
  - Top bar: title, collaboration avatars, comments and Share.
  - **Focus mode**, which highlights the current paragraph, and **Night mode** ([Zoho](https://www.zoho.com/writer/features.html)).
  - Collaboration can be turned off to "hide your changes from others … and reveal them once you're ready" ([Zoho](https://www.zoho.com/writer/features.html)). This private-draft-in-a-shared-document mode is rare.
- **AI patterns:**
  - Zia gives **real-time proofing** with underlines for grammar, punctuation, spelling and style ([Zoho](https://www.zoho.com/writer/features.html)), plus readability scores **(K)**.
  - Generative features use a **ChatGPT extension with prebuilt prompts** that one click turns into "generate keywords, summarize, shorten, punctuate" ([Zoho](https://www.zoho.com/writer/features.html)).
  - Also offers a plagiarism checker and translation into 40+ languages ([Zoho](https://www.zoho.com/writer/features.html)).
  - Suggestions appear in a side panel and are applied per item **(K)**.

### 3.6 Coda (+ Coda AI)

- **Login:** Google, Microsoft or email sign-in. Onboarding pushes the template gallery and shows sample "doc as app" examples. Coda was acquired by Grammarly in late 2024 **(K)**.
- **Home:** "My docs" grid of cards with cover icons, workspace or folder switcher, and gallery.
- **Editor chrome:**
  - Left **page list** (a Coda doc is many pages).
  - Header with Share, Explore panel ("Insert" for tables, formulas, Packs, buttons) and Automations.
  - Slash menu and floating format bar. Formula bar for tables.
- **AI patterns (K):**
  - "/AI" blocks and an AI column type in tables that fills each row from a prompt.
  - A right-hand **AI chat** grounded in the doc.
  - The AI block shows output in a framed preview with "Insert / Replace / Try again".
  - The "Coda Brain" enterprise search spans Packs.

### 3.7 Confluence Cloud (+ Atlassian Intelligence / Rovo)

- **Login:** Atlassian ID (Google, Microsoft, Apple, SSO). Site selection, then the Confluence home.
- **Home:** "For you" feed (recent, starred, popular, announcements). Left sidebar lists **Spaces** and each space's **page tree**. Search uses Rovo.
- **Editor chrome:**
  - Separate **edit and view modes** in the classic flow; live pages remove the split.
  - Fixed top toolbar in edit mode (text style, B/I, lists, colour, link, image, mention, emoji, table, layouts, "+ Insert" macro menu) and a "/" quick insert.
  - Publish button, with drafts kept until publish. Inline comments live on the right; page comments sit at the bottom.
- **AI patterns (K):**
  - ✦ "Atlassian Intelligence" in the editor toolbar and on selection.
  - Commands: "Improve writing", "Change tone", "Summarize", "Brainstorm" and "Define" (hover definitions of company terms).
  - Output appears in a popover preview with **Insert / Replace / Retry / Discard**.
  - Page-level "Summarize" button in the header.
  - Rovo chat in the right sidebar with agents.

### 3.8 ONLYOFFICE Docs

- **Login:** Cloud (DocSpace or Workspace) sign-up, or self-hosted inside Nextcloud, Seafile, Moodle and others. Users often never see ONLYOFFICE's own login because it is embedded in a host app.
- **Home:** In DocSpace, **rooms** such as collaboration, public and form-filling rooms. Users usually reach documents from the host app's file list.
- **Editor chrome:**
  - An **MS-Office-style ribbon clone** (File, Home, Insert, Layout, References, Collaboration, Protection, View, Plugins, AI tabs) built for OOXML fidelity.
  - Left vertical rail: search, comments, chat, navigation, plugins.
  - Status bar with page count, language and zoom.
  - **Fast vs Strict** co-editing modes. Strict mode locks the paragraph being edited **(K)**.
- **AI patterns** ([ONLYOFFICE](https://www.onlyoffice.com/ai-assistants.aspx)):
  - An AI plugin and tab with write, rewrite, summarize, translate and format clean-up.
  - **Q&A with clickable references to the exact location** in the document.
  - **AI Agents** run multi-step workflows across apps, with **MCP** connectors and web search.
  - **Bring your own model, or run fully local/offline.** Users can switch the provider per task.

### 3.9 Etherpad

- **Login:** Usually none. Go to the URL, name a pad (or get a random one), and start typing. The pad URL is the access control unless auth plugins are installed ([Etherpad](https://etherpad.org/)).
- **Home:** A minimal "New Pad / enter pad name" screen. There is no file list.
- **Editor chrome:**
  - One thin toolbar (B/I/U/S, lists, indent, undo, clear authorship colours) on the left.
  - Import/export, **timeslider**, settings, share/embed and users on the right.
  - Optional **chat box** in the bottom corner.
  - Each author's text is shaded in their colour.
  - Skins include dark and light ([Etherpad](https://etherpad.org/)).
- **AI patterns:** None by default. AI is "a plugin you install — pointed at the model you choose … You can turn it off" ([Etherpad](https://etherpad.org/)). An MCP server ("Printing Press") lets agents drive pads.
- **Lesson:** Visible authorship and a history scrubber are strong trust features, especially in journalism, law and the public sector.

### 3.10 Craft (optional)

- **(K)** A native-first app (macOS and iOS) with a web editor.
- **Home:** Left sidebar with Spaces, folders and daily notes. Document cards.
- **Editor:** Card or page blocks, a lovely typographic default, block-level "Craft Assistant" AI (summarize, translate, continue, change tone) shown inline, with an insert or replace preview.
- **Output:** Strong publish-to-web and an export suite (PDF, DOCX, Markdown, TextBundle).
- **Lesson:** Polish and motion design count as features.

### 3.11 Quip (optional)

- **(K)** Salesforce-owned. Documents combine chat with live spreadsheet and "Live Apps" embedded in the document, plus a per-document conversation pane on the right.
- **Status:** Development has largely stalled, with retirement signals for some editions. Users looking for a "docs + chat" product are underserved.

---

## 4. Gaps & differentiation opportunities for Inkwell

### 4.1 Structural gaps in the market

| # | Gap | Who's weak | Opportunity for Inkwell |
|---|---|---|---|
| G1 | **AI edits are not collaboration objects.** Output is applied as plain edits with no author, no threaded discussion, and no per-change rollback after others edit. | All. WW comes closest with its approve-before-apply preview ([Microsoft](https://support.microsoft.com/en-us/office/welcome-to-copilot-in-word-2135e85f-a467-463b-b2f0-c51a46d625d1)). | **AI-as-collaborator:** every AI change arrives as a *tracked suggestion* credited to "Inkwell AI · requested by X". It shows an inline diff and can be accepted or rejected per change or all at once. It is discussable in comments and kept in version history with the prompt. |
| G2 | **You can't have paged layout *and* modern blocks together.** | Word processors (GD/WW/ZW/OO) lack blocks and media. Block tools (NO/CO/CF/CR) lack pages, footnotes and headers. | A single document model with a **Page ↔ Pageless toggle**. Blocks (callouts, toggles, embeds, code) render in pages, and pages keep headers, footers, numbers and footnotes. |
| G3 | **Audio/video are second-class in documents.** | GD and WW have no native AV upload (K). | **First-class media blocks:** upload or record audio and video inline, with auto-transcription. Users can *cite a timestamp* in the text, AI can summarize recordings into the document, and print/PDF export swaps in a poster frame plus a QR or link. |
| G4 | **AI model choice and privacy are poorly served.** | GD and CF have no model choice. Notion offers limited choice. | **Per-workspace model routing:** a hosted default, BYOK, and an "AI off" switch for each workspace or document. Show a clear "what was sent" panel for each AI action. |
| G5 | **Provenance and authorship are hidden.** | All except EP ([Etherpad](https://etherpad.org/)). | Optional **authorship lens**, a toggle that colours text by author and marks AI-written spans. A **history scrubber** like Etherpad's timeslider, combined with named versions. Valuable for education, journalism, legal and AI-disclosure policies. |
| G6 | **Private drafting inside shared documents.** | Only ZW, which can hide changes until ready ([Zoho](https://www.zoho.com/writer/features.html)). | **"Draft privately" mode:** your edits stay local or private until you publish them as a batch suggestion. This pairs naturally with the AI suggestion pipeline. |
| G7 | **Chat-with-doc answers rarely point to an exact location.** | Most. OO is the exception ([ONLYOFFICE](https://www.onlyoffice.com/ai-assistants.aspx)). | Every AI answer includes **clickable anchors** to paragraphs. Clicking scrolls to the passage and highlights it. Answers can be saved as comments on those anchors. |
| G8 | **Onboarding is generic.** | GD and WW have none. NO's survey is good. | Personalized first document: "What are you writing?" → template + a sample AI suggestion to try → invite collaborators. Aim for the user's first suggestion to be accepted within 60 seconds. |
| G9 | **Paper and Quip users are left without a home.** | DP, QU (K) | **Import from Dropbox Paper (.paper/MD/DOCX) and Quip**, with a "calm" default theme that matches the Paper look. |
| G10 | **Accessibility of AI and collaboration UIs.** | Block editors (NO/CO/CR) are weaker with screen readers (K). | Build to WCAG 2.2 AA from the start: announce remote edits and AI suggestions through ARIA live regions, and make cursors and comments fully keyboard-reachable. Accessibility then becomes a selling point. |

### 4.2 Positioning statement (draft)

> *Inkwell is the document editor where people and AI write together in the open. It gives you Docs-grade pages, media-rich blocks, and every AI change previewed, credited and reversible.*

### 4.3 Where Inkwell should NOT compete (yet)

- **Databases and relational tables** (Coda, Notion). These pull the product toward app-building.
- **Full OOXML fidelity and ribbon depth** (Word, ONLYOFFICE). Inkwell should aim for good DOCX round-trips, not a pixel-perfect clone.
- **Enterprise wiki and knowledge-base hierarchy** (Confluence). Keep a simple folder model.
- **Spreadsheets and slides suites.** Embed charts from CSV instead.

### 4.4 Threats

- **Bundling:** Gemini and Copilot come with suites that organizations already pay for. Inkwell must win on experience and openness, not price alone.
- **Pace of AI change:** Incumbents ship AI features monthly. Inkwell's advantage has to be the *interaction model* (G1, G5, G6, G7), which is harder to copy than single features.
- **CRDT complexity:** Real-time editing plus suggestion mode plus offline is technically hard. Picking a proven stack (for example Yjs or Automerge with ProseMirror or Tiptap) reduces the risk **(K)**.

---

## 5. Prioritized feature list (MoSCoW) — MVP vs later

**Legend:** **M** = Must (MVP blocker) · **S** = Should (MVP if capacity allows, otherwise v1.1) · **C** = Could (later) · **W** = Won't (this year). "Parity" means needed to match competitors. "Diff" means it sets Inkwell apart.

### 5.1 MVP (v1.0)

| # | Area | Feature | Priority | Parity / Diff | Notes |
|---|---|---|---|---|---|
| 1 | Auth | Email + Google/Microsoft OAuth sign-in, magic link | M | Parity | Matches GD/NO friction |
| 2 | Home | File home: Recent, Starred, Shared with me, Trash, Folders; grid/list; search | M | Parity | GD/ZW layout pattern |
| 3 | Home | Template gallery (10–15 starters) + blank doc | M | Parity | |
| 4 | Editor | Rich text: headings H1–H4, B/I/U/S, colour/highlight, links, lists + checklists, align, indent, quotes, dividers | M | Parity | |
| 5 | Editor | Menu bar + single-row toolbar + `/` slash menu + floating selection toolbar | M | Diff (hybrid) | GD familiarity + NO speed |
| 6 | Editor | Markdown shortcuts, undo/redo, find & replace, word count | M | Parity | |
| 7 | Layout | **Page ↔ Pageless toggle**; page size/margins; page breaks | M | Diff | G2 |
| 8 | Layout | Headers/footers + page numbers (page mode) | S | Parity | |
| 9 | Layout | Auto table of contents + outline sidebar | M | Parity | |
| 10 | Media | Images (upload, paste, drag, resize, alt text, caption) | M | Parity | |
| 11 | Media | Tables (merge cells, header row, resize columns) | M | Parity | |
| 12 | Media | Embeds via URL (YouTube, Vimeo, Figma, Loom, generic oEmbed) | M | Parity | |
| 13 | Media | Code blocks with syntax highlighting; callouts | S | Parity w/ NO | |
| 14 | Media | Video & audio upload blocks with player | S | Diff | G3, first half |
| 15 | Collab | Real-time co-editing (CRDT), live cursors with names, presence avatars | M | Parity | |
| 16 | Collab | Threaded comments, resolve, @-mentions with email notification, reactions | M | Parity | |
| 17 | Collab | **Suggestion mode** (track changes) with accept/reject | M | Parity w/ GD/WW; Diff vs NO | Foundation for AI-as-collaborator |
| 18 | Collab | Version history with auto snapshots + **named versions** + restore | M | Parity | |
| 19 | Sharing | Roles: owner/editor/commenter/viewer; link sharing (restricted/anyone with link); invite by email | M | Parity | |
| 20 | Sharing | Domain-restricted sharing | S | Parity | |
| 21 | AI | Selection actions: rewrite, shorten/expand, fix grammar, change tone, translate | M | Parity | |
| 22 | AI | Generate/draft from prompt at cursor; summarize document | M | Parity | |
| 23 | AI | **Every AI edit previewed as an inline diff → applied as a tracked suggestion credited to "Inkwell AI (for user)"**; accept/reject/retry/refine | M | **Diff** | G1, the signature feature |
| 24 | AI | Chat-with-doc side panel with **clickable paragraph anchors** | S | Diff | G7 |
| 25 | AI | Workspace/doc-level "AI off" switch + data-use disclosure | M | Diff | G4, first half |
| 26 | I/O | Import DOCX, Markdown, HTML; export PDF, DOCX, Markdown | M | Parity | |
| 27 | Platform | Responsive web (mobile browser edit + read), keyboard shortcuts sheet (Ctrl+/) | M | Parity | |
| 28 | Platform | WCAG 2.2 AA baseline; screen-reader announcements for remote/AI edits | M | Diff | G10 |
| 29 | Onboarding | Use-case question → seeded first doc with a sample AI suggestion to accept | S | Diff | G8 |

### 5.2 Post-MVP (v1.x — next 2–3 releases)

| # | Area | Feature | Priority | Notes |
|---|---|---|---|---|
| 30 | Collab | **Authorship lens** (colour text by author; mark AI-written spans) + history scrubber | S | G5, inspired by EP |
| 31 | Collab | **Draft privately** mode (batch-publish edits as suggestions) | S | G6, inspired by ZW |
| 32 | Collab | Offline editing with sync (PWA + CRDT) | S | Parity w/ GD/ZW/NO |
| 33 | Collab | Follow-a-collaborator / jump to cursor | C | Small but appreciated |
| 34 | Collab | In-doc chat panel | C | GD/EP/OO have it |
| 35 | Layout | Footnotes, multi-column sections, section breaks | S | Academic/legal |
| 36 | Layout | Citations/bibliography (APA/MLA/Chicago) | C | ZW parity |
| 37 | Media | Audio/video **auto-transcription**, timestamp citations, AI "summarize recording into doc" | S | G3 (diff) |
| 38 | Media | Drawings/diagram block (Excalidraw-style or Mermaid) | S | |
| 39 | Media | Equations (KaTeX inline + block) | S | |
| 40 | Media | Charts from inline table/CSV | C | |
| 41 | AI | Model routing: choose provider, BYOK, per-workspace policy | S | G4 (diff) |
| 42 | AI | Ground AI on @-mentioned Inkwell docs; later workspace-wide RAG with citations | S | Parity w/ NO/MS |
| 43 | AI | Inline ghost-text autocomplete (opt-in) | C | Few competitors do it well |
| 44 | AI | Image generation into image block (with provenance label) | C | GD/WW parity |
| 45 | AI | Doc-level "review my draft" agent → leaves *comments*, not edits | S | Extends G1 |
| 46 | Sharing | Link expiry, password-protected links, disable download/copy | S | Enterprise asks |
| 47 | Sharing | Publish to web (read-only page with custom slug) | C | |
| 48 | Files | Tags/labels, advanced search filters (owner, type, date) | C | |
| 49 | I/O | Import from Dropbox Paper / Quip / Notion export; ODT, EPUB export | S | G9 migration wedge |
| 50 | Platform | iOS/Android native shells; desktop (Electron/Tauri) | C | |
| 51 | Integrations | Public REST API + webhooks; Slack/Teams notifications | S | |
| 52 | Integrations | MCP server so external agents can read/write Inkwell docs | C | Follows OO/EP lead |
| 53 | Enterprise | SSO (SAML/OIDC), audit log, admin console, data residency | C | Needed for larger customers |
| 54 | Enterprise | Self-hosted / on-prem edition | W | Revisit after product-market fit |
| 55 | Scope | Databases/relational tables, spreadsheets, slides | W | See §4.3 |

### 5.3 Suggested MVP success metrics

- Time-to-first-document under **30 s** from sign-up. Time-to-first-accepted AI suggestion under **60 s**.
- At least **40%** of weekly active documents have 2 or more collaborators within 30 days.
- AI suggestion acceptance rate above **35%** (accepted ÷ shown). Undo of accepted AI changes below **10%**.
- DOCX round-trip with no visible loss on an internal corpus of 50 real documents: **90% or more**.
- p95 remote-edit latency under **150 ms** with 10 concurrent editors. Zero data loss in reconnect tests.

---

*End of document. Re-check all **(K)** items before using this analysis for external communication or pricing decisions.*
