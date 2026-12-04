# Inkwell — Open-Source Dependency, Licensing & Integration Research

_Research date: 2026-12-03. Author: research-oss (subagent)._

## 0. How this was verified

| Evidence type | Source | Notes |
|---|---|---|
| Latest version, SPDX license, `engines`, `peerDependencies`, `dist-tags` | npm registry (`https://registry.npmjs.org/<pkg>/latest` and `npm view` queries against the same registry) | **Verified** for every package listed in §2/§3 |
| Weekly downloads | `https://api.npmjs.org/downloads/point/last-week/<pkg>` | Snapshot for the week ending around 2026-12-02. These are **approximate** and change weekly. |
| Bundle size (min+gzip) | `https://bundlephobia.com/api/size?package=<pkg>@<ver>` | **Approximate**. Bundlephobia measures the whole entry point without tree-shaking. Real Vite bundles for tree-shakeable libraries are much smaller (e.g. lucide-react, lowlight, zod). |
| Repo license, archive state, last push | `https://api.github.com/repos/<owner>/<repo>` | **Verified** |
| Migration and compatibility statements | Vendor docs (cited inline) | **Verified** where cited. Anything else is marked **(unverified)**. |

Toolchain on this machine: **Node v24.16.0, npm 11.13.0** (Windows).

Key primary sources:
- Tiptap v2 to v3 upgrade guide: <https://tiptap.dev/docs/guides/upgrade-tiptap-v2>
- Tiptap Pro access (private registry): <https://tiptap.dev/docs/guides/pro-extensions>
- Hocuspocus upgrade guide (v2 to v3 to v4): <https://tiptap.dev/docs/hocuspocus/getting-started/upgrade.md>
- Hocuspocus changelog: <https://raw.githubusercontent.com/ueberdosis/hocuspocus/main/CHANGELOG.md>
- Tiptap dist-tags: <https://registry.npmjs.org/-/package/@tiptap/core/dist-tags>. Values: `latest 3.35.1`, `v2-latest 2.27.3`.
- Hocuspocus dist-tags: <https://registry.npmjs.org/-/package/@hocuspocus/server/dist-tags>. Values: `latest 4.9.0`.

---

## 1. Executive findings: issues with the proposed stack

1. **Tiptap v2 is the wrong default. Use Tiptap v3 (3.35.x).**
   - v3 is `latest` (3.35.1). v2 only receives a `v2-latest` tag (2.27.3, published 2026-09-04).
   - The current Hocuspocus server-side transformer (`@hocuspocus/transformer` 3.x and 4.x) declares peer `@tiptap/core ^3.0.1`. It depends on `@tiptap/starter-kit ^3.19.0` (v4).
   - So **Tiptap v2 cannot share the current Hocuspocus transformer** and is effectively stuck on Hocuspocus 2.x. Hocuspocus 2.x is end of life; its last release was 2.15.3.
   - Sources: <https://registry.npmjs.org/@tiptap/core/latest>, plus `npm view @hocuspocus/transformer@4.9.0 peerDependencies`.
2. **Collaboration naming changed in v3.**
   - `@tiptap/extension-collaboration-cursor` (v2, `CollaborationCursor`) became `@tiptap/extension-collaboration-caret` (v3, `CollaborationCaret`). The v2 package's `latest` tag is still 2.26.2. **Do not install it with v3.**
   - In v3, `@tiptap/extension-collaboration` peers on **`@tiptap/y-tiptap ^3.0.7`**, which is Tiptap's fork of y-prosemirror, plus `yjs ^13`.
   - In v2 it peered on **`y-prosemirror ^1.2.11`**.
   - Sources: <https://registry.npmjs.org/@tiptap/extension-collaboration/latest>, <https://registry.npmjs.org/@tiptap/extension-collaboration/2.27.3>, <https://tiptap.dev/docs/guides/upgrade-tiptap-v2>.
3. **Tiptap v3 packages require exact versions.**
   - Every `@tiptap/*` v3 extension declares an **exact** peer, such as `"@tiptap/core": "3.35.1"`.
   - All `@tiptap/*` packages must therefore be pinned to the **same exact version**. Use no caret, or use pnpm `overrides`. Otherwise peer conflicts will occur.
4. **Hocuspocus is on v4, not v2 or v3.**
   - Current release: 4.9.0 (2026-11-20).
   - The **server requires Node ≥ 22**. Node 24 is fine.
   - The v3 and v4 wire protocols are compatible in both directions: "v3 providers can connect to v4 servers and vice versa" ([upgrade guide](https://tiptap.dev/docs/hocuspocus/getting-started/upgrade.md)).
   - The v2 to v3 change was mostly server-API related: `Server.configure()` became `new Server()`, and multiplexed providers need explicit `attach()`.
   - **Keep server and provider on the same major (4.x).**
5. **React Router latest (8.5.3) is incompatible with React 18.**
   - It requires peer `react >=19.2.7` and Node ≥ 22.22.
   - Pin **`react-router-dom` 7.x** (7.18.7, peer `react >=18`). Alternatively, move to React 19; see §6.
6. **KaTeX latest (0.19.1) is outside the Tiptap peer range.**
   - `@tiptap/extension-mathematics@3.35.1` peers on `katex ^0.16.4 || ^0.17.0 || ^0.18.0`.
   - **Pin `katex ~0.18.11`.**
7. **lowlight 3.3.0 depends on `highlight.js ~11.11.0`.**
   - highlight.js `latest` is 11.12.0.
   - **Pin `highlight.js ~11.11.2`** to avoid two copies in the bundle.
8. **TypeScript `latest` is 7.0.2 (the native "Go" port).**
   - This is a new major. Vite, Vitest, and typescript-eslint plugin compatibility is **unverified**.
   - **Pin `typescript ~5.9.3`.** 6.0.3 is acceptable after a spike.
9. **Vite 8 / Vitest 5 / Tailwind 4 are current.**
   - Vitest 5 requires Node `^22.12 || ^24 || >=26`, which is OK.
   - `@vitejs/plugin-react` 6.x requires Vite 8.
   - Tailwind v4 uses `@tailwindcss/vite`, not PostCSS config. Treat the Tailwind v3 tutorials the team may know as outdated.
10. **Native modules on Windows + Node 24 are all fine. No toolchain is needed:**
    - `better-sqlite3` 13.2.0 ships prebuilt binaries inside the package (`"gypfile": false`, with a `./win32-x64` export) and requires Node ≥ 22.
    - `@node-rs/argon2` 2.2.2 has the optional dependency `@node-rs/argon2-win32-x64-msvc`. It uses N-API, so it is Node-ABI independent.
    - `sharp` 0.35.6 has the optional dependency `@img/sharp-win32-x64` and requires Node ≥ 20.9.
    - Risk: package managers configured with `--no-optional` / `omit=optional` will break argon2 and sharp.
11. **Pro / paid Tiptap features must be avoided or replaced** (§2.3). These cover Comments ("Review"), Pages (pagination), Snapshot (formerly Collaboration History), AI, Conversion (DOCX import/export), Compare, and others.
12. **DOMPurify is `(MPL-2.0 OR Apache-2.0)`.** Elect Apache-2.0, so there is no MPL obligation.

---

## 2. Library-by-library evaluation

Legend: **DL/wk** = npm weekly downloads (approx). **gz** = Bundlephobia min+gzip (approx, untree-shaken). "Maint." = maintenance status from the latest publish and last GitHub push.

### 2.1 Frontend platform

| Library | Purpose | License (SPDX) | Latest | DL/wk | gz | Maint. | Compatibility notes | Verdict |
|---|---|---|---|---|---|---|---|---|
| react / react-dom | UI runtime | MIT | 19.3.1 (18.x line: **18.3.1**) | 258M | react-dom@18.3.1 ≈ 41.6 kB | Active (Meta) | Brief says React 18. Every library below supports 18 *except* react-router 8. Consider React 19 (§6). | **Adopt 18.3.1** |
| vite | Dev server / bundler | MIT | 8.4.1 | 276M | n/a (build) | Very active | Node `^20.19 \|\| >=22.12`. Use with `@vitejs/plugin-react` 6.3.1, which needs `vite ^8`. | **Adopt** |
| typescript | Types | Apache-2.0 | 7.0.2 (5.x: 5.9.3; 6.x: 6.0.3) | 424M | n/a | Active | TS 7 is the native port and a fresh major. Ecosystem readiness is **unverified**. Pin 5.9. | **Adopt 5.9** |
| react-router-dom | Routing | MIT | 7.18.7 (react-router 8.5.3 is `latest`) | 56M (rrd) / 77M (rr) | ≈ 61.1 kB (rrd 7, full) | Active | **v8 needs React ≥ 19.2.7.** v7 peer `react >=18`, Node ≥ 20. Use "declarative/data" mode, not framework mode. | **Adopt v7** |
| @tanstack/react-query | Server state | MIT | 5.108.4 | 86M | ≈ 13.1 kB | Very active | peer `react ^18 \|\| ^19` | **Adopt** |
| zustand | Client state | MIT | 5.1.0 | 90M | ≈ 0.5 kB | Active | peer `react >=18`. `immer` and `use-sync-external-store` are optional peers. | **Adopt** |
| tailwindcss | Styling | MIT | 4.3.5 | 176M | CSS only | Very active | v4 + `@tailwindcss/vite` 4.3.5 (peer `vite ^5…^8`). `@tailwindcss/oxide` ships native binaries with a win32-x64 prebuild **(unverified individually; part of the standard install)**. | **Adopt** |
| radix-ui (or `@radix-ui/react-*`) | Accessible primitives (menus, dialogs, toolbar, tooltip) | MIT | radix-ui 1.8.1; react-dialog 1.3.1 | 27M (meta) / 93M (dialog) | dialog ≈ 12.9 kB | Active (WorkOS) | Supports React 18/19. Prefer the per-primitive packages for smaller installs. | **Adopt** |
| lucide-react | Icons | **ISC** | 1.87.0 | 134M | Full barrel ≈ 218 kB. Tree-shaken per icon ≈ <1 kB. | Very active | peer `react ^16.5.1…^19`. Import named icons only. | **Adopt** |
| @tanstack/react-virtual | Virtualised lists (doc list, comments, version list) | MIT | 3.14.31 | 44M | ≈ 10.9 kB | Active | React 16.8–19 | **Adopt** |

### 2.2 Editor & collaboration core

| Library | Purpose | License | Latest | DL/wk | gz | Maint. | Compatibility notes | Verdict |
|---|---|---|---|---|---|---|---|---|
| @tiptap/core, @tiptap/pm, @tiptap/react, @tiptap/starter-kit | Headless editor on ProseMirror | MIT (all) | **3.35.1** (v2-latest 2.27.3) | core 37M, react 30M | core ≈ 37.3 kB; react ≈ 8.8 kB; starter-kit ≈ 106 kB (includes PM deps). @tiptap/pm could not be measured (422). | Very active (pushed 2026-12-03) | v3: ESM+CJS dual (`"type":"module"`, `exports` with import/require). **Exact peers** (`3.35.1`). `@tiptap/react` peer `react ^17\|\|^18\|\|^19`. Menus moved to `@tiptap/react/menus`. Tippy was replaced by `@floating-ui/dom` ^1.6 (1.8.0 latest, MIT). | **Adopt v3, pinned exactly** |
| prosemirror-* (via @tiptap/pm) | Document model | MIT | model 1.25.13, view 1.44.0 | 42M | (in pm) | Active (Marijn) | Do **not** add direct prosemirror deps at different versions. Import from `@tiptap/pm/*` to avoid duplicate schema instances. | **Adopt (transitive)** |
| @tiptap/extension-collaboration | Binds editor to Y.XmlFragment | MIT | 3.35.1 | 4.9M | small | Active | v3 peers: `yjs ^13`, `@tiptap/y-tiptap ^3.0.7`, core/pm `3.35.1`. Disable StarterKit's `undoRedo` (formerly `history`) when using it. | **Adopt** |
| @tiptap/extension-collaboration-caret | Remote cursors / selections (Awareness) | MIT | 3.35.1 | 1.8M | small | Active | **v3 name.** Replaces `extension-collaboration-cursor` (v2, 2.26.2/2.27.3, 0.5M DL). | **Adopt** |
| @tiptap/y-tiptap | Tiptap fork of y-prosemirror (ySync, yCursor, yUndo plugins) | MIT | 3.3.1 | 4.4M | ≈ 21.8 kB | Active (2026-11-20) | peers `yjs ^13.6.13`, `y-protocols ^1.0.1`, prosemirror-*. Required by Collaboration/Caret v3. | **Adopt** |
| y-prosemirror | Original Yjs↔ProseMirror binding | MIT | 1.3.7 (2025-07-03) | 3.6M | ≈ 12.7 kB | Maintained but slow (last publish Jul 2025) | **Not needed on the client with Tiptap v3.** Only needed server-side as a peer of `@hocuspocus/transformer` (`y-prosemirror ^1.2.1`). Both bindings read and write the same `Y.XmlFragment` structure, so the documents are interoperable **(unverified: assumed from the shared fork lineage. Confirm with a round-trip test.)** | **Adopt (server only, via transformer)** |
| yjs | CRDT | MIT | **13.6.33** (14.0.0-16 beta) | 17M | ≈ 27.5 kB | Active (single maintainer, Kevin Jahns) | ESM+CJS. **Must be deduplicated:** two copies break `instanceof` checks and produce the "Yjs was already imported" warning. **Avoid 14.x betas.** The GitHub repo reports `NOASSERTION`, but npm says MIT. | **Adopt ~13.6.33** |
| y-protocols | Sync/awareness protocol | MIT | 1.0.7 | (transitive) | small | Stable | Peer of Hocuspocus (`^1.0.6`) and y-tiptap. Install explicitly so the peer resolves to one copy. | **Adopt** |
| @hocuspocus/server | Yjs WebSocket backend: auth hooks, persistence, debounced store | MIT | **4.9.0** (2026-11-20) | 2.3M | n/a (server) | Very active | **Node ≥ 22.** Now uses `crossws`, so it runs on Node, Bun, and Deno. v4 breaking changes: hooks get web `Request`/`Headers` (`requestHeaders.get()`); `onStoreDocument` gets `lastContext`; transaction origins are structured (`isTransactionOrigin`); `websocketOptions` live inside the config. Peers: `yjs ^13.6.8`, `y-protocols ^1.0.6`. | **Adopt 4.x** |
| @hocuspocus/provider | Browser WebSocket provider | MIT | 4.9.0 | 3.1M | ≈ 7.4 kB | Very active | peers `yjs ^13.6.8`, `y-protocols ^1.0.6`. v4 `onClose` event now has only `code`/`reason`. Optional `@hocuspocus/provider-react` 4.9.0 (React 18/19). | **Adopt 4.x** |
| @hocuspocus/extension-database | Generic fetch/store persistence hook | MIT | 4.9.0 | 0.5M | n/a | Active | `fetch` / `store` callbacks. Implement them with better-sqlite3 (store `Y.encodeStateAsUpdate` BLOBs). Alternative: `@hocuspocus/extension-sqlite` 4.9.0 (MIT). Since v4 it uses better-sqlite3, but it owns its own schema, so prefer extension-database for control. | **Adopt** |
| @hocuspocus/transformer | Server-side Y.Doc ↔ Tiptap JSON/HTML (for export, search index, import) | MIT | 4.9.0 | — | n/a | Active | peers `@tiptap/core ^3.0.1`, `@tiptap/pm ^3.0.1`, `y-prosemirror ^1.2.1`, `yjs ^13.6.8`. **This is the reason Tiptap v2 is excluded.** Use the same extension list as the client. | **Adopt** |
| y-indexeddb | Offline persistence in the browser | MIT | 9.0.12 | 1.6M | ≈ 1.4 kB | **Stale:** last publish 2023-11 | Works with yjs 13. Feature-complete, but there is no active development. Acceptable risk: it is tiny and could be forked. | **Consider (Adopt for offline)** |

### 2.3 Tiptap: open source vs Pro/paid

All `@tiptap/*` packages on the public npm registry checked here are **MIT**. Paid features live under the `@tiptap-pro/*` scope on a private registry (`registry.tiptap.dev`). They require a Tiptap account and token, and some require an active subscription ([Pro access docs](https://tiptap.dev/docs/guides/pro-extensions)).

**MIT on npm (verified 3.35.1 each):**
- starter-kit
- `@tiptap/extension-list` (bullet, ordered, task)
- `@tiptap/extension-table` (Table, Row, Cell, Header)
- `@tiptap/extensions` (Placeholder, CharacterCount, Focus, UndoRedo, Dropcursor, Gapcursor)
- text-style (FontSize, FontFamily, Color, BackgroundColor, LineHeight via `TextStyleKit`)
- text-align, highlight, underline, subscript, superscript, link, image, typography, mention, emoji
- code-block-lowlight
- mathematics (KaTeX)
- details, table-of-contents, unique-id, file-handler, invisible-characters, drag-handle(-react)
- `@tiptap/markdown`
- `@tiptap/html` (server-side HTML; peer `happy-dom`)

Several of these (unique-id, ToC, details, emoji, file-handler, drag-handle, invisible chars, mathematics) were formerly Pro in v2 and are now MIT in v3. This is verified by the MIT license on npm. The "formerly Pro" history is **unverified** here.

**Paid / Pro (excluded).** Listed as "Paid" in the [Tiptap docs nav](https://tiptap.dev/docs/guides/upgrade-tiptap-v2):

| Pro feature | Inkwell replacement |
|---|---|
| **Comments** ("Review") | Build our own: a custom Mark with a `commentId` attribute anchored via Y.RelativePosition, plus a `comments` table in SQLite. |
| **Pages** (pagination / page layout) | CSS page-width canvas plus print CSS. True pagination is via Paged.js on export only. |
| **Snapshot** (formerly *Collaboration History*, `@tiptap-pro/extension-collaboration-history` → `@tiptap-pro/extension-snapshot`) | Version history built ourselves: periodic `Y.encodeStateAsUpdate` snapshots stored server-side, with restore through a new update. |
| **Snapshot Compare** | DIY diff: render two snapshot versions. Can use `prosemirror-changeset`, already in `@tiptap/pm` v2 (**v3 pm list does not include it; unverified whether it is still exported**). |
| **AI / AI Toolkit** | Out of scope. |
| **Conversion** (DOCX/ODT import/export service) | mammoth (import) + docx (export). |
| **Smart Citations, Composable Docs, Diagrams, Whiteboard** | Excalidraw for drawings. |
| **Tiptap Cloud** (collab hosting, webhooks) | Self-hosted Hocuspocus. |
| `TiptapCollabProvider` (`@tiptap-pro/provider`) | `HocuspocusProvider` |

**Policy:** CI should fail if any `@tiptap-pro/*` package or a `registry.tiptap.dev` entry appears in the lockfile or `.npmrc`.

### 2.4 Backend

| Library | Purpose | License | Latest | DL/wk | Maint. | Compatibility notes | Verdict |
|---|---|---|---|---|---|---|---|
| fastify | HTTP API | MIT | 5.12.8 | 23M | Very active (OpenJS) | ESM/CJS. Node 20+ **(engines not declared on npm; Fastify 5 docs say Node 20+, unverified here)** | **Adopt** |
| @fastify/multipart | Uploads (images, .docx import) | MIT | 10.1.9 | 4.5M | Active | Fastify 5 line. Set `limits.fileSize`. | **Adopt** |
| @fastify/static | Serve SPA build + uploaded assets | MIT | 11.0.0 | 8.9M | Active | Fastify 5 line | **Adopt** |
| @fastify/cookie | Session cookie (signed, httpOnly) | MIT | 11.1.5 | 5.4M | Active | — | **Adopt** |
| @fastify/rate-limit | Brute-force / abuse limits on auth + upload | MIT | 11.3.0 | 5.3M | Active | — | **Adopt** |
| @fastify/websocket (optional) | Mount Hocuspocus on the same port as Fastify | MIT | 11.3.8 | 4.2M | Active | Hocuspocus v4 `handleConnection(ws, request: Request, context)` needs a **web-standard `Request`**. You must convert Node's `IncomingMessage`, or simply run Hocuspocus's own `Server` on a second port or path behind the proxy (simpler). | **Consider** |
| zod | Validation (API + shared schemas) | MIT | 4.6.7 | 435M | Very active | v4. Full import ≈ 86.8 kB gz untree-shaken. Use `zod/mini` in the browser if size matters. Use `fastify-type-provider-zod` **(not evaluated)**. | **Adopt** |
| better-sqlite3 | SQLite driver (sync, fast) | MIT | **13.2.0** (2026-11-14) | 16M | Active | **Node ≥ 22.** Prebuilt binaries are bundled per platform (win32-x64, win32-arm64, …), `gypfile:false`, so no MSVC/node-gyp is needed on Windows. CJS (`require`). Fine from ESM via default import. Types: `@types/better-sqlite3` 9.6.0 (types may lag v13; **unverified**). Enable WAL. | **Adopt** |
| @node-rs/argon2 | Password hashing (argon2id) | MIT | 2.2.2 | 3.3M | Active (napi-rs) | N-API prebuilds incl. `win32-x64-msvc`, `win32-arm64-msvc`. No node-gyp. | **Adopt** |
| arctic | OAuth 2.0 clients (Google, GitHub, Microsoft…) | MIT | 3.7.0 | 1.5M | Active (pilcrow) | Pure TS on `@oslojs/*`. Provides OAuth only. Sessions are our own code (Lucia-style). | **Adopt** |
| sharp (optional) | Image resize / thumbnails / EXIF strip | Apache-2.0 | 0.35.6 | 160M | Very active | Node ≥ 20.9. Optional `@img/sharp-win32-x64` prebuild (libvips is LGPL-3.0, dynamically linked and shipped as a separate package; see §4). | **Consider (Adopt if image uploads)** |

### 2.5 Import / export / rendering

| Library | Purpose | License | Latest | DL/wk | gz | Notes | Verdict |
|---|---|---|---|---|---|---|---|
| mammoth | .docx → HTML import | **BSD-2-Clause** | 1.13.0 (2026-09) | 16M | ≈ 90.4 kB | Run **server-side** (or in a lazy-loaded chunk). Output is semantic HTML, so styles and fonts are lost by design. Always sanitise. | **Adopt** |
| docx | Tiptap JSON → .docx export | MIT | 9.16.2 | 11M | ≈ 82 kB | Node ≥ 16. Write a JSON→docx mapper. Run server-side or lazy-load. | **Adopt** |
| turndown | HTML → Markdown | MIT | 7.2.5 (2026-11) | 17M | ≈ 4.1 kB | Node ≥ 18. Use the `turndown-plugin-gfm` plugin for tables **(not evaluated)**. Alternative: `@tiptap/markdown` (MIT, first-party) to round-trip directly from the doc. | **Adopt** (consider @tiptap/markdown) |
| marked | Markdown → HTML import | MIT | 18.4.0 | 130M | ≈ 16.3 kB | Node ≥ 20. Major versions ship often (15→18 in ~17 months), so pin the major. Output **must** pass DOMPurify. | **Adopt** |
| dompurify | HTML sanitiser (paste, import, export) | **(MPL-2.0 OR Apache-2.0)** | 3.5.1 | 100M | ≈ 11.9 kB | Elect Apache-2.0. Server-side needs a DOM: jsdom or `isomorphic-dompurify` 4.9.0 (MIT). | **Adopt** |
| katex | Math rendering | MIT | 0.19.1 (pin **0.18.11**) | 45M | ≈ 75.2 kB + fonts/CSS | **Tiptap mathematics peer caps at ^0.18.** Lazy-load. | **Adopt ~0.18** |
| lowlight + highlight.js | Code block highlighting | MIT / **BSD-3-Clause** | 3.3.0 / 11.12.0 (pin **11.11.2**) | 22M / 56M | lowlight `all` ≈ 282 kB. Register only the needed languages (`common` or a handful) to cut this drastically. | lowlight last published 2024-12 (stable). `code-block-lowlight` peers `lowlight ^2\|\|^3`, `highlight.js ^11`. | **Adopt** |

### 2.6 Testing

| Library | Purpose | License | Latest | DL/wk | Notes | Verdict |
|---|---|---|---|---|---|---|
| vitest | Unit/integration | MIT | 5.1.2 | 182M | Node `^22.12 \|\| ^24 \|\| >=26`. Peer `vite ^6\|\|^7\|\|^8`. Use `jsdom`/`happy-dom` for editor tests. Note: native modules (better-sqlite3) need `pool: 'forks'` **(unverified recommendation)**. | **Adopt** |
| @playwright/test | E2E, including multi-browser collaboration tests (two contexts typing) | Apache-2.0 | 1.65.2 | 133M | Node ≥ 20. Browsers are downloaded separately (`npx playwright install`). | **Adopt** |

---

## 3. Alternatives evaluated (and why rejected)

| Candidate | License (verified) | Latest / DL/wk | Assessment | Verdict |
|---|---|---|---|---|
| **Lexical** (Meta) | MIT | 0.54.0 / 9.1M; ≈ 70.7 kB gz | Strong, but still 0.x. Yjs binding (`@lexical/yjs`) exists, but there is no Hocuspocus-grade ecosystem or transformer. Tables, comments, and pagination are DIY. Switching cost is high relative to Tiptap's extension catalogue. | Reject (viable fallback) |
| **Slate** | MIT | 0.147.7 / 4.5M; ≈ 31.3 kB gz | Perpetual 0.x with breaking changes. The collaboration binding is community-run (`slate-yjs`). Known IME/Android issues **(unverified)**. | Reject |
| **Quill** 2 | BSD-3-Clause | 2.0.3 / 7.8M; ≈ 56.1 kB gz | Delta model. Weak nested structures (tables). Last repo push 2025-07, so slow. | Reject |
| **CKEditor 5** | **GPL-2.0-or-later OR commercial** ([LICENSE](https://raw.githubusercontent.com/ckeditor/ckeditor5/master/packages/ckeditor5/LICENSE.md)); npm says "SEE LICENSE IN LICENSE.md" | 49.2.0 / 1.1M | GPL is copyleft and incompatible with a proprietary distribution. Real-time collaboration is a paid cloud feature. | **Reject (license)** |
| **TinyMCE** | "SEE LICENSE IN license.md". GPL-2.0-or-later or commercial since v7 **(GPL detail: unverified, license file 404 at the path tried)** | 8.11.1 / 1.4M | Copyleft or commercial. Collaboration is not OSS. | **Reject (license)** |
| **ONLYOFFICE Docs** | **AGPL-3.0** (GitHub API) | — | Full office suite. AGPL network clause would require releasing Inkwell source. Heavy C++/Docker deployment. | **Reject (license)** |
| **Etherpad** | **Apache-2.0** (GitHub API) | — | Mature, but it is a standalone app (Easysync OT, plain-text-centric) rather than an embeddable rich editor component. A poor fit for a React/Tiptap UI. Permissive license, so usable for reference. | Reject (architecture) |
| **Automerge** | MIT | @automerge/automerge 3.5.0 / 109k | Good CRDT (Rust/WASM). Rich-text ProseMirror binding (`automerge-prosemirror`) is less mature than Yjs. No Hocuspocus-equivalent server. | Reject |
| **Loro** | MIT | loro-crdt 1.19.1 / 275k | Fast, has a rich-text CRDT. Small ecosystem. A ProseMirror binding exists (`loro-prosemirror`) but is younger **(unverified maturity)**. Revisit in 12 months. | Reject (watch) |
| **ShareDB** | npm says MIT (GitHub `NOASSERTION`) | 8.0.0 / 38k | OT, needs a central server. The rich-text type (`rich-text`/Quill delta) does not map cleanly to ProseMirror. No offline. | Reject |
| **Liveblocks** | Client SDK Apache-2.0 (npm), but the **backend is a commercial SaaS** | @liveblocks/client 3.25.2 / 619k | Excellent DX, including comments and a Tiptap integration. Vendor lock-in plus per-MAU pricing; not self-hostable **(pricing/self-host: unverified)**. | Reject (commercial service) |
| **BlockNote** | `@blocknote/core` **MPL-2.0**. `@blocknote/xl-*` (e.g. xl-docx-exporter) **"GPL-3.0 OR PROPRIETARY"** (npm) | 0.57.0 / 1.1M | Notion-style block editor on ProseMirror + Yjs. Block model ≠ Google-Docs page model. Core is MPL (file-level, OK). The XL exporters (docx/pdf) are GPL unless you buy BlockNote Pro ([about page](https://www.blocknotejs.org/about)). Still 0.x. | Reject (model + XL GPL) |
| **Novel** | Apache-2.0 | 1.0.2 / 81k | Notion-style Tiptap wrapper. **Unmaintained:** last publish and repo push 2025-01. | Reject |
| **Plate** | npm `platejs` MIT (GitHub `NOASSERTION`; some "Plate Plus" templates are paid, **unverified**) | 53.5.7 / 822k | Slate-based, so it inherits Slate's churn. Very high major-version churn (v53). | Reject |
| **Lucia** | MIT | 3.2.2 / 963k; npm **deprecated** | Officially deprecated (March 2025). The site recommends copying a single-file session implementation ([lucia-auth.com](https://lucia-auth.com/)). We follow that pattern: arctic + our own session table. | **Reject (deprecated)**. Adopt the pattern only. |
| **Auth.js** (`next-auth` 4.24.15 / `@auth/core` 0.41.3) | ISC | 8.4M / 6.6M | Next.js-centric. The `@auth/core` Fastify adapter is experimental **(unverified)**. Still 0.x for core. Last repo push 2026-07. Overkill for email+password plus 2–3 OAuth providers. | Reject |
| **Prisma** | Apache-2.0 | `latest` = **8.0.0-rc.39** (prev 7.10.1) / 24M | `latest` tag points at an RC. Heavy codegen and engine. SQLite with better-sqlite3 needs a driver adapter. Poor fit for storing Yjs BLOB updates with sync transactions. | Reject |
| **Drizzle ORM** | Apache-2.0 | 0.45.4 / 47M | Lightweight, typed, supports better-sqlite3 directly. Still 0.x. | **Consider** (optional typed query layer and migrations) |
| **Raw SQL** (better-sqlite3 prepared statements) | — | — | Simplest. Synchronous transactions are ideal for doc/update writes. Pair it with hand-written SQL migrations. Kysely (MIT, 0.29.9) is the typed query-builder middle ground. | **Adopt** (raw SQL + optional Drizzle/Kysely) |
| **pdfmake** | npm MIT | 0.3.15 / 5.0M; ≈ 302 kB gz | Builds PDFs from a JSON doc definition. Needs a separate Tiptap→pdfmake mapper. Fonts must be embedded. | Consider (server-side "simple PDF") |
| **Paged.js** | MIT | 0.4.3 (last publish 2024-10) / 402k; ≈ 90.9 kB gz | W3C paged-media polyfill. Best fidelity with print CSS. Run in headless Chromium (Playwright) server-side and `page.pdf()`. Slowly maintained. | **Adopt (export pipeline)**: Playwright + print CSS (+ Paged.js for running headers and page numbers) |
| **html2pdf.js** | MIT | 0.14.0 / 1.5M; ≈ 258 kB gz | html2canvas → jsPDF raster. Text is not selectable or searchable. Low quality. | Reject |
| **Uppy** | MIT | @uppy/core 6.3.2 / 2.1M; core ≈ 17.6 kB gz | Great for resumable (tus) / large uploads with a dashboard UI. Inkwell's uploads (images, .docx) are small. `<input type=file>` plus Tiptap `file-handler` (MIT) is enough. | Consider later |
| **Excalidraw** | MIT | 0.18.1 / 1.8M; ≈ 344 kB gz | Embed as a Tiptap NodeView storing a scene JSON. **Must be lazy-loaded** (huge chunk). Peer is React 18/19 **(peer range not re-checked)**. | **Consider (Adopt for drawings, lazy-loaded)** |

---

## 4. License compatibility

Inkwell is assumed to be proprietary / closed-source, deployed as a SaaS and possibly distributed as a desktop or self-host build.

| License class | Examples in the stack | Obligation | Status |
|---|---|---|---|
| **MIT / ISC / BSD-2 / BSD-3** | React, Tiptap, Yjs, Hocuspocus, Fastify, better-sqlite3, lucide (ISC), mammoth (BSD-2), highlight.js (BSD-3), Excalidraw | Keep copyright and license notices in distributed artifacts (third-party notice file, and licence comments retained in minified JS) | ✅ Allowed |
| **Apache-2.0** | TypeScript, sharp, Playwright, Drizzle, DOMPurify (elected) | Keep NOTICE files. Patent grant and termination. State changes if we modify the code. | ✅ Allowed |
| **MPL-2.0** (file-level weak copyleft) | DOMPurify (dual; elect Apache instead), BlockNote core (rejected) | Modified MPL *files* must be published under MPL. Larger works can stay proprietary. | ⚠️ Allowed if unmodified, or elect the alternative licence. Track it. |
| **LGPL-3.0** | libvips inside `@img/sharp-libvips-*` (used via sharp) | Dynamic linking plus a separately replaceable binary package is generally considered compliant. Ship the notice. **(Legal review recommended; unverified)** | ⚠️ Allowed with notice (sharp is optional) |
| **GPL-2.0+/GPL-3.0** | CKEditor 5, TinyMCE (GPL option), BlockNote `xl-*` | Copyleft extends to the combined work when distributed | ❌ Excluded |
| **AGPL-3.0** | ONLYOFFICE | Copyleft triggered by network use (SaaS) | ❌ Excluded |
| **Commercial / proprietary registry** | `@tiptap-pro/*`, Liveblocks, CKEditor/TinyMCE premium | Paid subscription plus EULA | ❌ Excluded by policy |

**Enforcement:**
- Add `license-checker-rseidelmann` or `npx license-checker --production --onlyAllow "MIT;ISC;BSD-2-Clause;BSD-3-Clause;Apache-2.0;0BSD;BlueOak-1.0.0;CC0-1.0;Python-2.0;MPL-2.0 OR Apache-2.0;(MPL-2.0 OR Apache-2.0)"` in CI. This tool is **not evaluated**; it is a suggestion.
- Block `@tiptap-pro` and `registry.tiptap.dev`.
- Generate `THIRD_PARTY_NOTICES` at build time.

---

## 5. Integration notes

### 5.1 Collaboration topology

```
Browser                                           Node 24 server
┌─────────────────────────────────┐   WS        ┌───────────────────────────────────┐
│ Tiptap 3.35.1                   │◀──────────▶ │ @hocuspocus/server 4.9            │
│  ├ Collaboration (y-tiptap)     │ (y-protocols│  ├ onAuthenticate: verify session │
│  └ CollaborationCaret           │  sync+aware)│  │   cookie → requestHeaders.get()│
│ HocuspocusProvider 4.9          │             │  ├ extension-database fetch/store │
│ y-indexeddb (offline cache)     │             │  │   → better-sqlite3 BLOB        │
│ yjs 13.6.x (single copy!)       │             │  └ transformer (y-prosemirror)    │
└─────────────────────────────────┘             │      → HTML/JSON for export/search│
          ▲ REST (TanStack Query)               │ Fastify 5: auth, docs, uploads    │
          └────────────────────────────────────▶└───────────────────────────────────┘
```

- Run Hocuspocus as its own `Server` (port 1234 or `/collab` behind a reverse proxy), or embed it in Fastify via `@fastify/websocket` and convert the request to a web `Request`.
- Auth: send the session token as the provider `token` (or use the cookie). Validate it in `onAuthenticate`. Set `connection.readOnly` for viewers. Note that `request.socket.remoteAddress` is gone in v4; use `x-forwarded-for`.
- Persist with `Y.encodeStateAsUpdate(doc)` in `store` (debounced by Hocuspocus). Load with `fetch` returning a `Uint8Array`. v4 `onLoadDocument` also accepts a Y.Doc or an update.
- **Same extension list everywhere.** The client editor, the server transformer, and the import pipeline must use the same schema. If they differ, unknown nodes are dropped.

### 5.2 Dedupe rules (pnpm/npm `overrides`)

```jsonc
"overrides": {
  "yjs": "13.6.33",
  "y-protocols": "1.0.7",
  "@tiptap/core": "3.35.1",
  "@tiptap/pm": "3.35.1",
  "highlight.js": "11.11.2"
}
```

### 5.3 ESM/CJS

- The Tiptap v3, Yjs, Hocuspocus, y-tiptap, and arctic packages ship ESM plus CJS dual builds.
- better-sqlite3, mammoth, and turndown are CJS. They import fine from ESM.
- Recommend `"type": "module"` for both apps and `moduleResolution: "bundler"` (web) / `"nodenext"` (server).

### 5.4 Windows specifics

- No compiler toolchain is required for the chosen native packages (prebuilt binaries).
- Do **not** set `omit=optional` / `--no-optional`.
- Antivirus file locks can make `better-sqlite3` WAL files linger. Close the DB on shutdown.
- Playwright needs `npx playwright install chromium`.

---

## 6. Open decision: React 18 vs 19

All selected libraries support React 19, and React Router 8 requires it. Staying on 18.3.1 is safe. Pin `react-router-dom@7` (maintained `version-7` tag).

**Recommendation:** start on React 18.3.1 as briefed. Schedule a React 19 + React Router 8 upgrade as a single later change.

---

## 7. Approved dependency manifest

The mutually compatible set as of 2026-12-03. Exact pins (`x.y.z`) are where peers demand exactness; `~` (patch) is used elsewhere for reproducibility. Commit the lockfile.

### 7.1 Compatibility matrix (the critical trio)

| Tiptap major | Collaboration binding | Cursor extension | Compatible Hocuspocus | Yjs | Status |
|---|---|---|---|---|---|
| **3.x (3.35.1)** | `@tiptap/y-tiptap` ^3.0.7 (3.3.1) | `@tiptap/extension-collaboration-caret` | **4.x (4.9.0)** server+provider (3.x also works; the v3↔v4 wire protocol is compatible) | **13.6.x (≥13.6.13 for y-tiptap; 13.6.33)** | ✅ **Chosen** |
| 2.x (2.27.3) | `y-prosemirror` ^1.2.11 | `@tiptap/extension-collaboration-cursor` (2.26.2) | Provider/server 2.x–4.x protocol-compatible, but `@hocuspocus/transformer` ≥3 needs Tiptap 3. Hocuspocus 2.15.3 is EOL. | 13.6.x | ❌ Legacy |
| any | — | — | — | 14.0.0-beta | ❌ Pre-release |

### 7.2 Manifest

| Package | Pin | License | Scope |
|---|---|---|---|
| react, react-dom | `18.3.1` | MIT | web |
| @types/react / @types/react-dom | `~18.3.32` / `~18.3.7` | MIT | web (dev) |
| react-router-dom | `~7.18.7` | MIT | web |
| @tanstack/react-query | `~5.108.4` | MIT | web |
| zustand | `~5.1.0` | MIT | web |
| tailwindcss, @tailwindcss/vite | `~4.3.5` | MIT | web (dev) |
| radix-ui (or individual `@radix-ui/react-*`) | `~1.8.1` | MIT | web |
| lucide-react | `~1.87.0` | ISC | web |
| @tanstack/react-virtual | `~3.14.31` | MIT | web |
| @floating-ui/dom | `~1.8.0` | MIT | web (Tiptap menus) |
| **@tiptap/core, @tiptap/pm, @tiptap/react, @tiptap/starter-kit, @tiptap/extensions, @tiptap/extension-{collaboration, collaboration-caret, table, list, text-style, text-align, highlight, underline, subscript, superscript, link, image, placeholder, character-count, mention, typography, code-block-lowlight, mathematics, details, table-of-contents, unique-id, file-handler, drag-handle-react}, @tiptap/markdown, @tiptap/html** | **`3.35.1` exact (all identical)** | MIT | web + server |
| **@tiptap/y-tiptap** | `~3.3.1` | MIT | web |
| **yjs** | **`~13.6.33`** (override to a single copy) | MIT | web + server |
| y-protocols | `~1.0.7` | MIT | web + server |
| **y-prosemirror** | **`~1.3.7`** (server, peer of the transformer only) | MIT | server |
| y-indexeddb | `~9.0.12` | MIT | web |
| **@hocuspocus/provider** | **`~4.9.0`** | MIT | web |
| **@hocuspocus/server, @hocuspocus/extension-database, @hocuspocus/transformer** | **`~4.9.0`** (all identical) | MIT | server |
| fastify | `~5.12.8` | MIT | server |
| @fastify/multipart | `~10.1.9` | MIT | server |
| @fastify/static | `~11.0.0` | MIT | server |
| @fastify/cookie | `~11.1.5` | MIT | server |
| @fastify/rate-limit | `~11.3.0` | MIT | server |
| @fastify/websocket (optional) | `~11.3.8` | MIT | server |
| zod | `~4.6.7` | MIT | shared |
| better-sqlite3 | `~13.2.0` (+ `@types/better-sqlite3 ~9.6.0` dev) | MIT | server |
| @node-rs/argon2 | `~2.2.2` | MIT | server |
| arctic | `~3.7.0` | MIT | server |
| mammoth | `~1.13.0` | BSD-2-Clause | server |
| docx | `~9.16.2` | MIT | server |
| turndown | `~7.2.5` | MIT | server/web |
| marked | `~18.4.0` | MIT | server/web |
| dompurify | `~3.5.1` (elect Apache-2.0); server: `isomorphic-dompurify ~4.9.0` or jsdom | MPL-2.0 OR Apache-2.0 | web + server |
| katex | **`~0.18.11`** (not 0.19; Tiptap peer cap) | MIT | web |
| lowlight | `~3.3.0` | MIT | web |
| highlight.js | **`~11.11.2`** (matches lowlight's `~11.11.0`) | BSD-3-Clause | web |
| sharp (optional) | `~0.35.6` | Apache-2.0 (+LGPL libvips binary) | server |
| @excalidraw/excalidraw (optional, lazy) | `~0.18.1` | MIT | web |
| vite | `~8.4.1` | MIT | dev |
| @vitejs/plugin-react | `~6.3.1` | MIT | dev |
| typescript | `~5.9.3` | Apache-2.0 | dev |
| vitest | `~5.1.2` | MIT | dev |
| @playwright/test | `~1.65.2` | Apache-2.0 | dev (+ PDF export runtime if using Chromium `page.pdf()`) |

Engines: `"node": ">=22.12 <25"`. This is driven by Hocuspocus 4 (≥22), better-sqlite3 13 (≥22), and Vitest 5 (^22.12 || ^24). Development and CI use Node 24 LTS.

---

## 8. Unverified / follow-up items

1. Document-format interoperability between `@tiptap/y-tiptap` (client) and `y-prosemirror` (server transformer). Add a round-trip test in week 1.
2. Whether `prosemirror-changeset` is still reachable through `@tiptap/pm` v3. It is not in the v3 dependency list, so add it directly if needed (MIT).
3. TinyMCE's exact GPL wording. The npm field only says "SEE LICENSE IN license.md". This does not matter, because TinyMCE is rejected either way.
4. Whether `@types/better-sqlite3` 9.6 fully covers the v13 API.
5. The Fastify 5 Node engine range, and Excalidraw's React peer range. Neither was re-checked.
6. The LGPL obligations for sharp/libvips in any *distributed* (non-SaaS) build. Needs legal review.
7. Bundle sizes are Bundlephobia full-entry figures. Measure the real values with `vite build --mode production` + `rollup-plugin-visualizer`.
