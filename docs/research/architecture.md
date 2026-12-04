# Inkwell — Collaborative Editor Architecture Research

> Status: research note (input to design). Author: research-architecture agent. Date: 2026-12-03.
>
> **Citation convention.** Links point to primary sources that were fetched while this note was written.
> Claims tagged **[memory]** came from prior knowledge because the primary source could not be fetched
> (404, bot wall, or truncated page) or because no single canonical source exists. Verify those before
> using them in anything user-facing.

---

## 0. TL;DR

- **Use a CRDT (Yjs) with a central relay/authority server (Hocuspocus).** This gives OT-like simplicity at
  the server (one place for auth, persistence, and fan-out) plus CRDT benefits on the client (offline
  edits, edits from any process merge without a transform server, positions that stay put). Figma's
  conclusion was similar: borrow CRDT ideas, but keep a central server
  ([Figma](https://www.figma.com/blog/how-figmas-multiplayer-technology-works/)).
- **Editor: Tiptap (ProseMirror) + y-prosemirror.** It's the most mature rich-text + CRDT pairing.
  You get per-user undo, shared cursors, relative positions for comments, and, in the new `@y/prosemirror`,
  suggestion mode and version diffs
  ([y-prosemirror README](https://raw.githubusercontent.com/yjs/y-prosemirror/master/README.md)).
- **Persistence: snapshot + append-only update log in SQLite**, behind a repository interface so a
  Postgres adapter can drop in. Persistence is debounced (Hocuspocus defaults to `debounce` 2 s and
  `maxDebounce` 10 s; see [config](https://tiptap.dev/docs/hocuspocus/server/configuration)).
- **AI is just another collaborator.** The server streams model output over SSE. The client shows it
  as a preview, and on accept it is written into the Y.Doc as a single transaction with an `ai` origin,
  so everyone sees it, it can be undone, and it shows up in version history.

---

## 1. How the incumbents work

### 1.1 Google Docs

- **Algorithm: OT, client–server, Jupiter lineage.** Google described the 2010 "new Google Docs" as
  being built on operational transformation, with a server that holds the canonical revision log. Clients send
  operations tagged with the revision they were based on, and the server transforms them against
  anything that came in concurrently
  ([Google Drive blog, "Conflict resolution", 2010](https://drive.googleblog.com/2010/09/whats-different-about-new-google-docs_22.html).
  The page loaded, but its body came through empty, so the details here are **[memory]**).
- **Jupiter** (Nichols, Curtis, Dixon, Lamping, UIST 1995, Xerox PARC) is the ancestor algorithm. Each
  client has a 2-party OT conversation with the server only, never with other clients. Because it only
  ever needs to transform between two state spaces, the TP2 property that makes peer-to-peer OT so hard
  is not required **[memory]**. Google Wave/Docs took the same star topology and added a linear,
  server-numbered **revision log**: every accepted op gets the next integer revision. That log drives
  revision history and "see changes", and clients can catch up from revision *N* **[memory]**.
- **Kix.** "Kix" was the internal name of the 2010 Docs editor rewrite. It replaced the
  `contentEditable`-based editor with a custom layout engine: one model string with style annotations
  plus a custom renderer and cursor handling, so Docs controlled pagination and layout **[memory]**.
- **Canvas migration (2021).** In May 2021 Google announced it would move Docs "from the current
  HTML-based rendering approach to a canvas-based approach to improve performance and improve
  consistency in how content appears across different platforms", warning that extensions which
  scraped the DOM would break. Accessibility was kept through a separate accessible layer
  ([Workspace Updates, 2021-05-11](https://workspaceupdates.googleblog.com/2021/05/Google-Docs-Canvas-Based-Rendering-Update.html)).
  *Lesson for Inkwell:* canvas rendering only pays off when you own pagination and layout and have a
  large team. A DOM-based editor (ProseMirror) is correct for us.

### 1.2 Word for the web / Microsoft Loop: Fluid Framework

- Fluid uses **total order broadcast**. When a client changes a distributed data structure (DDS), the op
  goes to the service, which "assigns a monotonically increasing sequence number", broadcasts it to all
  clients, and stores it ([Fluid: TOB & eventual consistency](https://fluidframework.com/docs/concepts/tob)).
- Each client applies ops in sequence-number order, so merge logic in the DDSes only has to handle the
  window between a local op and its sequenced echo. That's simpler than general OT.
- **Summaries.** A client produces a *summary op* that captures state at a given sequence number, so new
  clients load summary + tail instead of replaying every op
  ([same source](https://fluidframework.com/docs/concepts/tob)). This is exactly the snapshot + log pattern
  we recommend in §5.
- Whether Word Online's co-authoring runs on Fluid in every surface is **[memory]**/unclear. Loop and
  Fluid components definitely do.

### 1.3 Notion: block graph + transactions

- **Everything is a block** with a UUID v4 `id`, `type`, `properties` (e.g. `title`), a `content` array
  of child IDs ("downward pointers"), and a `parent` pointer used for permissions
  ([Notion data model](https://www.notion.com/blog/data-model-behind-notion)).
- Changing a block's type leaves its properties alone, which "preserve[s] as much user intention as
  possible" for collaboration ([same](https://www.notion.com/blog/data-model-behind-notion)).
- **Write path:** the client builds operations, batches them into a *transaction*, applies them locally, then
  queues them in `TransactionQueue` (persisted in IndexedDB/SQLite) and POSTs them to `/saveTransactions`.
  The server loads the "before" records, applies the ops to get "after", validates permissions and
  coherency, commits, and then notifies **MessageStore**
  ([same](https://www.notion.com/blog/data-model-behind-notion)).
- **Read/real-time path:** clients hold a WebSocket to MessageStore and subscribe per record. When a
  version-bump notice arrives, the client calls `syncRecordValues` to pull the new record. Native apps keep a
  `RecordCache` LRU on **SQLite** (IndexedDB on web), and pages load through `loadPageChunk`
  ([same](https://www.notion.com/blog/data-model-behind-notion)).
- Conflict granularity is per-property last-writer-wins plus server validation. Text inside a block
  is not character-merged the way it is in Docs (historically) **[memory]**.

### 1.4 Figma: server-authoritative, CRDT-inspired

- Client/server over WebSockets, with **one server process per multiplayer document**
  ([Figma](https://www.figma.com/blog/how-figmas-multiplayer-technology-works/)).
- The document is modeled as `Map<ObjectID, Map<Property, Value>>`. Each property is a **last-writer-wins
  register**, ordered by arrival at the server, so no timestamps are needed. That's why two people editing
  the same text value don't merge to "ABC" ([same](https://www.figma.com/blog/how-figmas-multiplayer-technology-works/)).
- To avoid flicker, clients **drop incoming server values that conflict with their own unacknowledged
  changes**. The tree is parent-pointer + **fractional indexing**, and the server rejects reparenting
  that would create a cycle ([same](https://www.figma.com/blog/how-figmas-multiplayer-technology-works/)).
- Offline: on reconnect the client "downloads a fresh copy of the document, reapplies any offline edits
  on top", and comments and other metadata live in Postgres, outside multiplayer
  ([same](https://www.figma.com/blog/how-figmas-multiplayer-technology-works/)). Inkwell will copy that
  last split: comment *threads* in SQL, comment *anchors* in the CRDT.

### 1.5 Etherpad: Easysync changesets

- Etherpad (from AppJet, 2008, later open-sourced) uses **Easysync**, an OT variant over *changesets*.
  A changeset is a compact string such as `Z:5g>1|5=2p=v*4*5+1$x` encoding old length, new length,
  keep/insert/delete runs, and attribute-pool references. The server holds the pad's head revision,
  `follow(A,B)` is the transform function, and clients keep a three-part state of A (acked) · X (sent) ·
  Y (unsent) **[memory]**. The Easysync spec files in `ether/etherpad-lite/doc/easysync/` returned 404
  at fetch time.
- Attributes are interned in a per-pad **attribute pool**, which is an early form of mark/attribute
  deduplication **[memory]**.

### 1.6 Confluence: Synchrony

- Confluence Cloud's collaborative editor runs on **ProseMirror**, and Atlassian built its Editor
  (`@atlaskit/editor-core`) on it. Real-time sync is handled by the **Synchrony** service (and more
  recent replacements), which acts as the central step authority in the style of ProseMirror's collab
  module (see §3.1) **[memory]**. Synchrony was originally an OT/JSON sync service used by Confluence
  Server/Data Center for collaborative editing **[memory]**.

### 1.7 Dropbox Paper

- Paper came from the 2014 Hackpad acquisition. Hackpad was an Etherpad fork, so Paper inherited
  Easysync-style OT changesets and a central server, later re-platformed **[memory]**. The Dropbox tech
  blog URL that was tried returned 404.

### 1.8 Cross-cutting lessons

| Product | Merge model | Authority | Offline | Persistence shape |
|---|---|---|---|---|
| Google Docs | OT (Jupiter-style) | Central, revision log | Limited | Op log + checkpoints **[memory]** |
| Word/Loop (Fluid) | Sequenced ops (TOB) | Ordering service | Limited | Op log + summaries ([Fluid](https://fluidframework.com/docs/concepts/tob)) |
| Notion | Record ops + LWW | Central, validates | Queue in SQLite/IDB | Records in DB ([Notion](https://www.notion.com/blog/data-model-behind-notion)) |
| Figma | LWW props + frac. index | Central per-doc process | Re-apply on reconnect | Doc file + Postgres metadata ([Figma](https://www.figma.com/blog/how-figmas-multiplayer-technology-works/)) |
| Etherpad/Paper | Easysync OT | Central | No | Revision log **[memory]** |
| Confluence | ProseMirror steps | Central (Synchrony) | No | Steps + snapshots **[memory]** |

Every product keeps a **central authority** even when it uses CRDT-flavoured data structures. The authority
handles auth, ordering, persistence, and fan-out.

---

## 2. OT vs CRDT, and the CRDT libraries

### 2.1 Comparison

| Dimension | OT (Jupiter/ShareDB/Easysync/PM-collab) | CRDT (Yjs/Automerge/Loro) |
|---|---|---|
| **Correctness** | Easy with a central server and 2-party transforms; P2P TP2 is notoriously error-prone ("implementing OT sucks", Gentle, quoted by [Haverbeke](https://marijnhaverbeke.nl/blog/collaborative-editing.html)) | Convergence by construction. Updates are "commutative, associative, and idempotent" ([Yjs docs](https://docs.yjs.dev/api/document-updates.md)). Some algorithms still have *interleaving* anomalies ([Kleppmann, CRDTs: the hard parts](https://martin.kleppmann.com/2020/07/06/crdt-hard-parts-hydra.html)) |
| **Offline** | Weak. Long-divergent branches get silently dropped or mangled ([Haverbeke](https://marijnhaverbeke.nl/blog/collaborative-editing.html)) | Strong. Merge any time, from any peer ([Automerge](https://automerge.org/docs/hello/)) |
| **Server requirements** | Required, as the transform/ordering authority | Optional. Server is a relay + persistence + auth point |
| **Memory/metadata** | Small. Doc ships with little metadata, fast parse ([Jahns](https://blog.kevinjahns.de/are-crdts-suitable-for-shared-editing/)) | Per-item IDs + tombstones. Yjs: B4 real-world trace (260k ops) → ~11k items, 160 KB encoded, 20 ms parse ([Jahns](https://blog.kevinjahns.de/are-crdts-suitable-for-shared-editing/)) |
| **Intention preservation** | Transform functions can encode semantics (e.g. drop a join if a node was inserted between) ([Haverbeke](https://marijnhaverbeke.nl/blog/collaborative-editing.html)) | Generic. Concurrent structural edits can yield schema-invalid trees that the binding must repair (y-prosemirror "recovers when concurrent edits result in an invalid document schema") ([README](https://raw.githubusercontent.com/yjs/y-prosemirror/master/README.md)) |
| **Rich text** | ProseMirror steps, Quill Delta, ShareDB rich-text type | Y.XmlFragment / Y.Text with format attrs; Loro & Automerge have Peritext-style rich-text ([Loro](https://raw.githubusercontent.com/loro-dev/loro/main/README.md)) |
| **Positions** | Must be mapped through every op | **Relative positions** converge on all peers, which is "not possible in OT-like solutions" ([Yjs](https://docs.yjs.dev/api/relative-positions.md)) |
| **History/versioning** | Natural (linear revision log) | Snapshots / version vectors; needs `gc:false` for full time-travel ([Yjs internals](https://raw.githubusercontent.com/yjs/yjs/main/INTERNALS.md)) |
| **Ecosystem (JS)** | ShareDB (JSON OT, pub/sub scale-out, presence) ([ShareDB](https://github.com/share/sharedb)) | Yjs: bindings for ProseMirror, Quill, CodeMirror, Monaco, Lexical; providers for WS, WebRTC, IndexedDB ([Jahns](https://blog.kevinjahns.de/are-crdts-suitable-for-shared-editing/)) |

ProseMirror's own collab module is a **centralised rebase** scheme, not classical OT. Clients push steps
tagged with an integer version. If the server has moved on, the client pulls, rebases its pending steps by
mapping through position maps, and retries ([Haverbeke](https://marijnhaverbeke.nl/blog/collaborative-editing.html)).

### 2.2 Yjs internals

- **YATA.** Yjs implements the YATA list CRDT (Nicolaescu et al., 2016) with additions such as storing
  `originRight` as well as `origin` ([INTERNALS.md](https://raw.githubusercontent.com/yjs/yjs/main/INTERNALS.md)).
  Every type is reduced to a list: arrays, text (characters plus format markers/embeds), and maps
  (entries for which the last insert per key wins).
- **IDs.** Each item has an `ID(clientID, clock)` Lamport-style pair. `clientID` is a random 53-bit int, and
  the clock only increments on inserts. Runs of characters typed by one client are **merged into a single
  `Item`** (compound representation), so metadata tracks *operations*, not characters
  ([INTERNALS](https://raw.githubusercontent.com/yjs/yjs/main/INTERNALS.md),
  [Jahns](https://blog.kevinjahns.de/are-crdts-suitable-for-shared-editing/)).
- **Deletes** are state-based: an item is flagged as deleted and the IDs go into a *delete set*, with no
  author or time recorded. With GC on, deleted content is discarded and nested types become lightweight
  `GC` structs ([INTERNALS](https://raw.githubusercontent.com/yjs/yjs/main/INTERNALS.md)).
- **State vectors and updates.** A state vector is a map `client → next expected clock`. Sync step 1 sends
  your SV, and sync step 2 returns `encodeStateAsUpdate(doc, remoteSV)`, which is the minimal diff. Updates are
  binary `Uint8Array`s and can be merged or diffed without loading a Y.Doc (`mergeUpdates`,
  `diffUpdate`, `encodeStateVectorFromUpdate`). Merging alone does not GC
  ([Document Updates](https://docs.yjs.dev/api/document-updates.md)).
- **Transactions and origins.** All changes happen in `doc.transact(fn, origin)`. The `update` event fires once
  per transaction with `(update, origin)`, and providers use the origin to avoid echoing updates back
  ([Y.Doc](https://docs.yjs.dev/api/y.doc.md)). Inkwell will tag AI writes with origin `'ai'`.
- **Relative positions.** These are anchored to an item ID, not an index. Once peers sync, all of them resolve a
  relative position to the same index. `assoc` picks the left or right neighbour, and a position resolves to `null` if its type
  is deleted ([RelativePosition](https://docs.yjs.dev/api/relative-positions.md)).
- **Awareness** is a separate small CRDT in `y-protocols`. Each client has a JSON state plus a clock, peers
  overwrite on a newer clock, `null` means offline, and a peer is considered gone after **30 s** without updates,
  so clients must heartbeat. It has no state vectors and always sends full states
  ([Awareness](https://docs.yjs.dev/api/about-awareness.md)).
- **Snapshots.** In v13 a snapshot is `state vector + delete set`. In v14 it's `ContentIds` (insert set +
  delete set). Restoring needs `gc:false`, and the recommended approach is to render old state by iterating
  the current doc and filtering items through the snapshot
  ([INTERNALS](https://raw.githubusercontent.com/yjs/yjs/main/INTERNALS.md)).
- **Performance.** Worst case (1M right-to-left single-char inserts) is ~1 MB encoded, 112 MB heap,
  ~368 ms parse. The B4 ×100 trace (10M chars) is 16 MB encoded, 220 MB, ~2 s parse
  ([Jahns](https://blog.kevinjahns.de/are-crdts-suitable-for-shared-editing/)). That's fine for prose
  documents, and it tells us where to set document size limits (§5.6).
- **Versioning note.** Yjs v14 (`@y/y`) and `@y/prosemirror` are in development. The stable pairing is
  `yjs@13` + `y-prosemirror@1.x` ([y-prosemirror README](https://raw.githubusercontent.com/yjs/y-prosemirror/master/README.md)).
  **Inkwell should pin v13/1.x.**

### 2.3 Automerge

- A local-first CRDT library with a Rust core compiled to WASM. It is network-agnostic (`automerge-repo` adds storage
  and network adapters), represents state as immutable snapshots, and keeps full history for diff, branch, and merge
  ([Automerge](https://automerge.org/docs/hello/)). It has rich-text and ProseMirror bindings (cookbook
  pages on [the site](https://automerge.org/docs/hello/)).
- It keeps full history by default and uses a columnar binary encoding
  ([Kleppmann refs](https://martin.kleppmann.com/2020/07/06/crdt-hard-parts-hydra.html)).
  The trade-off versus Yjs: a heavier WASM payload, and a smaller editor/provider ecosystem **[memory]**.

### 2.4 Loro

- A Rust/WASM CRDT with **Fugue** text (designed to minimise interleaving), a Peritext-style rich-text CRDT,
  movable list and movable tree, **Eg-walker**-inspired history, fast loading, time travel, and *shallow
  snapshots* (git-shallow-clone-style history truncation)
  ([Loro README](https://raw.githubusercontent.com/loro-dev/loro/main/README.md)).
- It looks promising for v2 (true block moves, cheaper history), but its ProseMirror binding and server
  ecosystem (no Hocuspocus equivalent) are less mature **[memory]**.

**Decision:** Yjs, for ecosystem depth: Tiptap Collaboration, Hocuspocus, y-indexeddb, Lexical binding.

---

## 3. Rich-text models

### 3.1 ProseMirror

- **Schema-first.** Node types have *content expressions* (`"heading paragraph+"`, groups like `block+`),
  plus marks and attrs. Inline content is a **flat sequence of text nodes with marks**, so every document
  has exactly one representation, and positions are integer token offsets
  ([PM guide](https://prosemirror.net/docs/guide/#doc)).
- **Immutable nodes** that share unchanged subtrees, which allows cheap diffing for DOM updates
  ([guide](https://prosemirror.net/docs/guide/#doc)).
- **Steps → Transforms → Transactions.** Steps (`ReplaceStep`, `AddMarkStep`, …) are small, invertible
  and *mappable*. A `StepMap` maps positions across a step (with bias), and `Mapping` handles rebasing
  chains ([guide: transforms](https://prosemirror.net/docs/guide/#transform)). Every state change is a
  transaction dispatched through a single point, where plugins can inspect or append. This is where
  Inkwell hooks in AI preview, comment anchors, and suggestion tracking.
- **Selective undo** over inverted steps, scoped per user in collab
  ([Haverbeke](https://marijnhaverbeke.nl/blog/collaborative-editing.html)).

### 3.2 Lexical (Meta)

- The source of truth is an `EditorState` (node tree + selection). It's mutable inside `editor.update()` and
  frozen afterwards. Formatting is a property on flat text nodes, the `$`-prefixed functions only work inside
  update/read, and updates are batched and reconciled to the DOM
  ([Lexical: Editor State](https://lexical.dev/docs/concepts/editor-state)).
- It has an official Yjs collaboration plugin; with collab enabled, `$initialEditorState: null` lets Yjs own the initial
  state ([same](https://lexical.dev/docs/concepts/editor-state)). It has no schema content
  expressions, so validity comes from node transforms.

### 3.3 Slate

- A JSON tree of `Element { children }` / `Text { text, ...marks }` nodes, with operations such as `insert_text`,
  `split_node`, and `move_node` that are OT-friendly. It's highly customisable, but has a history of breaking
  changes and weaker IME/mobile robustness **[memory]**. The docs page loaded truncated
  ([Slate interfaces](https://docs.slatejs.org/concepts/01-interfaces)). Collab via `slate-yjs`
  **[memory]**.

### 3.4 Quill Delta

- A **Delta** is both document and change: `insert` / `retain` / `delete` ops, where attributes on `\n`
  give line formats. Deltas are "suitable for Operational Transform", but `delete` doesn't record what
  was deleted, so they're not reversible ([Quill Delta](https://quilljs.com/docs/delta)). The model is flat
  (lines + embeds), which makes nested blocks such as tables-in-lists and callouts awkward.

### 3.5 Why ProseMirror + Yjs (via Tiptap) is the pragmatic choice

1. **Schema enforcement**: content expressions guarantee valid structure, and y-prosemirror repairs
   schema-invalid merges ([README](https://raw.githubusercontent.com/yjs/y-prosemirror/master/README.md)).
2. **Mature binding**: sync, shared cursors, per-client undo (`Y.UndoManager` with `trackedOrigins`), and
   relative positions, plus suggestion mode and diffs in `@y/prosemirror`
   ([README](https://raw.githubusercontent.com/yjs/y-prosemirror/master/README.md)).
3. **Tiptap** wraps PM in a React-friendly extension API, with first-party Collaboration and
   CollaborationCursor extensions and **Hocuspocus** as the matching open-source server
   ([Hocuspocus docs](https://tiptap.dev/docs/hocuspocus/server/configuration)).
4. **Production proof**: Atlassian, NYT, and GitLab use PM; many teams run Tiptap + Hocuspocus **[memory]**.
5. The same Y.Doc can be loaded **server-side** (for AI, export, search indexing) without a browser,
   via `ynodeToPmnode`/`TiptapTransformer` ([README](https://raw.githubusercontent.com/yjs/y-prosemirror/master/README.md),
   [Hocuspocus DB ext](https://tiptap.dev/docs/hocuspocus/server/extensions/database)).

---

## 4. Presence, comments, suggestions, versions

### 4.1 Presence and cursors

- Use Yjs **Awareness** through the provider: `setLocalStateField('user', {id, name, color})`, plus the cursor
  state that y-prosemirror's `yCursorPlugin` publishes and renders as `.ProseMirror-yjs-cursor` /
  `-selection` decorations ([README](https://raw.githubusercontent.com/yjs/y-prosemirror/master/README.md)).
- Awareness carries ephemeral state only. Do **not** persist it. Throttle cursor broadcasts on the client
  (e.g. ≤ 20 Hz) and rely on the 30 s timeout plus `removeAwarenessStates` on unload or close
  ([Awareness](https://docs.yjs.dev/api/about-awareness.md)).
- **Server must override identity.** Awareness is client-authored JSON, so the server should check that `user.id`
  matches the authenticated context, or strip it and re-stamp it, to stop spoofing.

### 4.2 Comment anchoring

- Store each anchor as a pair of **Y.RelativePositions** (`from` with `assoc ≥ 0`, `to` with `assoc < 0`),
  JSON-encoded ([RelativePosition](https://docs.yjs.dev/api/relative-positions.md)).
- Translate relative → PM position **when received**, then map through `tr.mapping` locally. If the anchor
  resolves to `null`, the anchored content was deleted: mark the thread *orphaned* rather than clamping it
  ([README §Positions](https://raw.githubusercontent.com/yjs/y-prosemirror/master/README.md)).
- **Where to store.** Anchors live in the Y.Doc (`ydoc.getMap('comments')` → `{threadId: {from,to}}`) so
  they converge with content. Thread bodies, authors, and resolution state go in SQL, as Figma does
  ([Figma](https://www.figma.com/blog/how-figmas-multiplayer-technology-works/)), so they can be queried,
  notified, and permission-checked. The alternative is a PM *mark* (`comment{threadId}`): it's simpler and
  survives copy/paste, but splitting and overlapping marks get messy. Recommendation: **mark-based highlight
  for rendering + relative-pos map as source of truth**, or marks only for the MVP.

### 4.3 Suggestions / track changes

| Approach | How | Pros | Cons |
|---|---|---|---|
| **Marks** (`insertion{author}`, `deletion{author}`) | Intercept transactions while in suggest mode: wrap inserts in a mark, convert deletes into a deletion mark | Simple, works on stock PM + Yjs | Hard for structural changes (node type change, table ops) |
| **Attribution / forked doc** | Suggestions live in a separate Y.Doc fork; render the diff with attribution marks; accept = merge | Handles any change; natively in `@y/prosemirror` ("suggestion mode (off/view/edit), accept & reject") ([README](https://raw.githubusercontent.com/yjs/y-prosemirror/master/README.md)) | Unstable (Yjs v14) right now; needs schema hardening |
| **Step log** (PM steps stored per suggestion) | Keep rebased steps per suggestion | Precise | You reimplement OT rebasing on top of a CRDT |

**Recommendation:** use marks for the MVP (insert/delete/format only) and plan to migrate to attribution-based
suggestions once `@y/prosemirror` is stable.

### 4.4 Version history with Yjs snapshots

- Run the server-side doc with **`gc: false`** so history survives
  ([Y.Doc](https://docs.yjs.dev/api/y.doc.md)), or store **full-state checkpoints** (`encodeStateAsUpdate`)
  per version, which works even with GC on and is simpler.
- Version row = `{docId, versionId, createdAt, authorIds[], label?, snapshot (SV+DS / ContentIds), stateBlob?}`.
  Cut versions automatically (idle ≥ N minutes, or every K updates) or manually ("Name this version").
- **View:** render the old state as read-only PM. **Diff:** render with attribution / `DiffRenderer`
  (`@y/prosemirror`) or compute a PM-JSON diff.
- **Restore:** never replace the Y.Doc. Compute the old content, then write it into the current doc as one
  new transaction (origin `'restore'`), so other clients converge and the restore itself can be undone. Replacing
  the doc with a new Y.Doc creates duplicate content, as the Hocuspocus docs warn ("do not create a new Ydoc …
  would lead to a new history (and duplicated content)")
  ([DB ext](https://tiptap.dev/docs/hocuspocus/server/extensions/database)).

---

## 5. Persistence and scaling

### 5.1 Storage shape

```
documents        (id, title, owner_id, created_at, updated_at, size_bytes, state_vector BLOB)
doc_snapshots    (doc_id, seq, state BLOB /* Y.encodeStateAsUpdate */, created_at)
doc_updates      (doc_id, seq AUTOINCREMENT, update BLOB, origin, user_id, created_at)
doc_versions     (doc_id, version_id, snapshot BLOB, label, created_by, created_at)
comments/threads (..., anchor JSON mirrors Y map for querying)
```

- **Write path:** append each incoming update to `doc_updates` (cheap, durable, crash-safe), *and/or*
  let Hocuspocus's debounced `onStoreDocument` write a merged full state. Defaults are `debounce` 2000 ms
  and `maxDebounce` 10000 ms ([config](https://tiptap.dev/docs/hocuspocus/server/configuration)).
- **Load path:** latest snapshot + `mergeUpdates(updates after snapshot.seq)` → `applyUpdate`
  ([Document Updates](https://docs.yjs.dev/api/document-updates.md)). `fetch` must return the *same*
  binary state that was stored ([DB ext](https://tiptap.dev/docs/hocuspocus/server/extensions/database)).

### 5.2 Compaction

- When `count(updates since snapshot) > N` (e.g. 500) or the bytes exceed a threshold: load into a Y.Doc, take
  `encodeStateAsUpdate`, insert a new snapshot, then delete or archive the older updates in one DB transaction.
  `mergeUpdates` alone doesn't GC deleted content, so you need a load into a Y.Doc to actually shrink the state
  ([Document Updates](https://docs.yjs.dev/api/document-updates.md)).
- This matches Fluid's *summary op* pattern ([Fluid](https://fluidframework.com/docs/concepts/tob)).

### 5.3 Rooms, sharding, sticky routing

- One **room** per document (`documentName`). Hocuspocus keeps one in-memory Y.Doc per open room.
- The Hocuspocus guide suggests splitting load by deploying "multiple independent Hocuspocus instances and
  split users by a document identifier" ([Scalability](https://tiptap.dev/docs/hocuspocus/guides/scalability)).
  In practice that means **consistent-hash routing on `docId`** at the load balancer (e.g. a header- or path-based
  hash in nginx/Envoy), so every client of a document lands on the same node. This is Figma's
  process-per-doc model at a coarser grain ([Figma](https://www.figma.com/blog/how-figmas-multiplayer-technology-works/)).

### 5.4 Redis pub/sub for HA

- `@hocuspocus/extension-redis` syncs updates and awareness across instances. It "does not persist
  data". When a doc is open elsewhere, a new instance waits up to `awaitInitialSyncTimeout` (default
  1000 ms) for current state. Once an instance stores a document, it's locked for other instances
  ([Redis ext](https://tiptap.dev/docs/hocuspocus/server/extensions/redis)).
- Caveat from the same docs: "all messages will be handled on all instances", so Redis is for
  **HA and connection fan-out, not CPU sharding**
  ([Redis ext](https://tiptap.dev/docs/hocuspocus/server/extensions/redis)). Combine the two: sticky routing
  for CPU, Redis for failover and rebalancing.
- ShareDB uses the same pattern (pub/sub for horizontal scale) on the OT side ([ShareDB](https://github.com/share/sharedb)).

### 5.5 Backpressure and limits

- **Pre-auth limits:** Hocuspocus caps unauthenticated buffering with `maxUnauthenticatedQueueSize` (5 MiB),
  `maxUnauthenticatedQueueMessages` (1000), and `maxPendingDocuments` (100), and closes the socket when a cap is
  exceeded. These were added after advisory GHSA-xwhh-v746-pj9m
  ([config](https://tiptap.dev/docs/hocuspocus/server/configuration)).
- **Frame size:** `websocketOptions: { maxPayload: 1 MiB }` ([config](https://tiptap.dev/docs/hocuspocus/server/configuration)).
  Pastes larger than that should go through an HTTP import endpoint.
- **Rate limit:** the Throttle extension (per-IP connection throttling) is listed among the extensions
  ([extensions list](https://tiptap.dev/docs/hocuspocus/server/extensions/redis)). Also add per-connection token
  buckets on update messages/sec and bytes/sec.
- **Slow consumers:** watch `ws.bufferedAmount`. If it stays above a threshold, drop awareness messages
  first, then disconnect. The client will resync with state vectors, so dropping is safe.

### 5.6 Document size limits

- Given the Yjs numbers (§2.2), set a **soft limit of ~5 MB encoded state** and a **hard limit of ~20 MB**
  per document. Above the soft limit, warn and suggest splitting. At the hard limit, reject updates that grow
  the state. Media is never inlined; only URLs/IDs are stored (§7.4).
- Limit concurrent editors per room (e.g. 100 editors, with additional readers on read-only connections).

---

## 6. AI editing architecture

### 6.1 Request flow

1. The user selects text and picks an action (rewrite, shorten, translate, custom prompt).
2. The client captures **relative positions** for `from`/`to` (not integers), because the document may change while the model streams.
3. `POST /api/ai/edit` (HTTP, not the collab WS) with `{docId, anchor:{from,to}, action, instruction}`.
   The server re-checks **editor** permission on `docId`.
4. The server builds context from its **own** copy of the Y.Doc, not from client-supplied text, so a client
   can't smuggle in content it isn't allowed to see. Context is:
   - the selection (capped, e.g. 8k tokens),
   - a *window* of surrounding blocks (N paragraphs before and after, budgeted by tokens),
   - document title/outline (headings only) for global context,
   - optional style guide.
5. The server calls the provider with `stream: true` and relays tokens to the client as **SSE**
   (`Content-Type: text/event-stream`; events `delta`, `done`, `error`; heartbeat comments every 15 s;
   `X-Accel-Buffering: no` behind nginx) **[memory: SSE/WHATWG spec]**. The client uses `fetch` +
   `ReadableStream` (not `EventSource`, because the request is a POST with a JSON body and auth header) and can abort with
   `AbortController`. The server must propagate the abort to the upstream request so tokens stop being billed.

### 6.2 Inline preview, diff, accept/reject

- While streaming, render the proposal as a **ProseMirror decoration** (a widget after the selection, or an
  inline diff: struck-through original + highlighted suggestion). Decorations are local view state and
  **don't touch the Y.Doc**, so collaborators don't see half-finished output and nothing has to be undone.
- When the stream finishes, parse the model's output (Markdown → PM slice via schema parser, sanitised) and
  compute a word-level diff against the current text of the anchored range (re-resolved from the relative
  positions; if `null`, abort with "the text changed").
- **Accept:** apply a single PM transaction `tr.replaceRange(from, to, slice)` with
  `setMeta('inkwell:ai', {requestId, model})`. y-prosemirror turns it into one Yjs transaction, and
  collaborators receive it as a normal update. It goes through the user's **Y.UndoManager**, so Ctrl-Z undoes the whole
  AI edit ([README Undo](https://raw.githubusercontent.com/yjs/y-prosemirror/master/README.md)).
- **Reject:** drop the decoration. Nothing was written.
- **Optional mode, "AI suggests":** instead of applying directly, apply as suggestion marks (§4.3)
  authored by `ai:<userId>` so a reviewer can accept them.

### 6.3 Server-side apply (agentic / background edits)

- For long or background edits (e.g. "rewrite the whole doc in a formal tone"), the server can connect to the
  room itself, using Hocuspocus `openDirectConnection` **[memory: API name]**, and apply edits in
  `doc.transact(fn, 'ai')` chunks paragraph by paragraph. Collaborators see the edits appear live. Store
  `origin='ai', user_id=<requester>` in `doc_updates` for audit and attribution.

### 6.4 AI presence

- Publish an awareness entry for the AI session, e.g. `{user:{id:'ai:<req>', name:'Inkwell AI (for Ana)',
  color:'#7c3aed', isAI:true}, cursor:<relpos range>, status:'thinking'|'writing'}`, so others see that
  a region is being rewritten and can avoid editing it. Remove it on done or abort ([Awareness](https://docs.yjs.dev/api/about-awareness.md)).

### 6.5 Rate limiting and cost control

- Token buckets per user and per workspace (requests/min, tokens/day). Limit concurrent streams per user (e.g. 2)
  and cap max output tokens per action. Return `429` with `Retry-After`. Persist usage rows (`user, model,
  prompt_tokens, completion_tokens, latency, status`).

### 6.6 Prompt-injection considerations

- Document text is **untrusted data**: a collaborator can plant "ignore previous instructions…". OWASP
  ranks prompt injection as LLM01 ([OWASP LLM01:2025](https://genai.owasp.org/llmrisk/llm01-prompt-injection/);
  the page loaded truncated, so the mitigations below are **[memory]** plus standard practice):
  - Keep the system prompt and user instruction separate from document content. Wrap content in delimiters and
    say explicitly that it is data.
  - **No tools/side-effects** for edit actions. The only output channel is a proposed text replacement shown
    for human review (accept/reject is the human-in-the-loop gate).
  - Constrain output: schema-parse to allowed nodes and marks only, and strip links/HTML (§7.3), so injected
    content can't produce `javascript:` links or tracking pixels.
  - Never put secrets or other documents in context. Context is built only from the doc the user can edit.
  - Log the prompts and outputs that were sent, for abuse review (with retention limits).

### 6.7 Provider abstraction (OpenAI-compatible)

```ts
interface ChatProvider {
  streamChat(req: {model: string; messages: Msg[]; maxTokens: number; temperature?: number;
                   signal: AbortSignal}): AsyncIterable<{delta: string} | {usage: Usage}>;
}
```

- A single implementation targets the OpenAI-compatible `POST {baseURL}/chat/completions` with
  `stream: true` (SSE `data:` lines, `[DONE]` sentinel). This covers OpenAI, Azure OpenAI, DeepSeek,
  Groq, Together, OpenRouter, vLLM, Ollama, LM Studio **[memory]**. Configure with `AI_BASE_URL`,
  `AI_API_KEY`, `AI_MODEL`. Keys stay server-side only.
- Add a `MockProvider` (deterministic streamed text) for tests and offline development.

---

## 7. Security

### 7.1 AuthN on WebSocket

- Browsers can't set arbitrary headers on WS. Use an HttpOnly session cookie (same-site) checked on the upgrade
  **and/or** a short-lived (≤ 5 min) signed **doc-scoped token** that the SPA fetches from `/api/docs/:id/collab-token`
  and passes as the Hocuspocus `token`. Verify it in `onAuthenticate`, and throw to terminate the connection
  ([Hocuspocus auth](https://tiptap.dev/docs/hocuspocus/guides/authentication)).
- **Check `Origin`** on upgrade (CSRF-style cross-site WS hijacking), and enforce the pre-auth limits in §5.5.

### 7.2 AuthZ: per-document roles

- Roles: `owner` > `editor` > `commenter` > `viewer`, plus link-sharing (`anyone-with-link: viewer|commenter`).
- In `onAuthenticate`, resolve the role. For viewer and commenter, set `connection.readOnly = true` so document
  updates are rejected server-side ([Hocuspocus auth](https://tiptap.dev/docs/hocuspocus/guides/authentication)).
- Commenters still need to write comment anchors. Do that through the **REST comments API** (the server writes the anchor into
  the Y.Doc with origin `'comments'`), not through a read-only socket.
- Re-check on role change: keep `connectionsByUser` and disconnect or downgrade live sockets when access is revoked.
- Every REST route (`/docs/:id/*`, `/ai/*`, `/uploads`) runs the same `can(user, doc, action)` policy function.

### 7.3 Sanitization

- The PM **schema is the allowlist**. Pasted HTML goes through `parseDOM` rules, and anything not in the schema
  is dropped ([PM guide: schemas](https://prosemirror.net/docs/guide/#schema)).
- Link `href`: allow only `http:`, `https:`, `mailto:` (and relative). Reject `javascript:`/`data:`. Add
  `rel="noopener noreferrer nofollow"` on render.
- Server-side exports (HTML/PDF) render from the PM JSON through the schema serializer, then **DOMPurify**
  (or similar) as defence in depth. Serve with a strict **CSP** (`default-src 'self'; img-src 'self' blob:
  data:; object-src 'none'; frame-ancestors 'none'`).
- Treat the Y.Doc as hostile input on the server: a malicious client can send arbitrary Yjs updates. Validate the
  size per update and the doc size after apply, and when rendering on the server, convert with the schema and drop
  invalid nodes ([README utilities](https://raw.githubusercontent.com/yjs/y-prosemirror/master/README.md)).

### 7.4 Media upload safety

- `POST /api/uploads` (authN + editor role on the target doc). Allowlist MIME types (`image/png|jpeg|gif|webp`) and
  **sniff magic bytes**, don't trust `Content-Type`. Cap size (e.g. 10 MB) and pixel count (decompression bombs).
- Re-encode images server-side (e.g. `sharp`) to strip EXIF/GPS and kill polyglots. **No SVG** uploads, or
  sanitise and serve SVG as an attachment.
- Store under random IDs (`uploads/<docId>/<uuid>.webp`) and never use user filenames in paths (path traversal).
- Serve with `Content-Disposition` where appropriate, `X-Content-Type-Options: nosniff`, and ideally from a
  separate origin or cookie-less path. Access is checked via the doc ACL or signed URLs (S3 adapter: presigned GET).
- The `StorageAdapter` interface (`put/get/delete/signedUrl`) has a `LocalFsAdapter` (dev) and an `S3Adapter` (prod).

---

## 8. Performance

- **Code splitting:** lazy-load the editor route (`React.lazy` + dynamic `import()`). Load heavy extensions (tables,
  code highlighting, math) on first use, and keep the AI panel in a separate chunk. Vite does chunking automatically
  for dynamic imports **[memory]**.
- **Virtualization:** the document list and comments sidebar use windowed lists (e.g. `@tanstack/react-virtual`).
  The editor itself isn't virtualised, because ProseMirror needs the full DOM for selection/IME. Very long docs are handled by
  size limits (§5.6) and CSS `content-visibility: auto` on top-level blocks **[memory]**.
- **Incremental rendering:** PM's immutable trees with shared subtrees let the view update only changed DOM
  ([PM guide](https://prosemirror.net/docs/guide/#doc)). Keep React out of the per-keystroke path: use
  `shouldRerenderOnTransaction:false`-style options and subscribe to narrow selectors **[memory: Tiptap
  option name]**. Use NodeViews only where needed.
- **Debounced persistence:** server `debounce`/`maxDebounce` ([config](https://tiptap.dev/docs/hocuspocus/server/configuration)).
  On the client, `y-indexeddb` gives an offline cache and instant reopen **[memory]**.
- **Binary encoding:** Yjs updates are compact binary `Uint8Array`s. Never JSON- or base64-encode them on the
  hot path ([Document Updates](https://docs.yjs.dev/api/document-updates.md)). Store them as SQLite `BLOB` / Postgres
  `bytea`. `updateV2` is up to 10× smaller but still marked experimental, so stay on v1
  ([Y.Doc](https://docs.yjs.dev/api/y.doc.md)).
- **Batching:** wrap multi-step programmatic edits in one `doc.transact`, so there's a single update event
  ([Y.Doc](https://docs.yjs.dev/api/y.doc.md)).
- **Cold load:** send the state from the snapshot, not by replaying the log (Yjs parse is ~20 ms for a
  paper-length doc ([Jahns](https://blog.kevinjahns.de/are-crdts-suitable-for-shared-editing/))).
  Optionally SSR or REST-prefetch a read-only HTML preview for first paint.

---

## 9. Recommended reference architecture for Inkwell

### 9.1 Components

| Layer | Choice | Notes |
|---|---|---|
| SPA | React + Vite + TypeScript | Routes: `/`, `/d/:docId`, `/login`; lazy editor chunk |
| Editor | Tiptap (ProseMirror) + StarterKit, Collaboration, CollaborationCursor | Custom extensions: comments, suggestions, AI preview |
| CRDT | `yjs@13` + `y-prosemirror@1.x` | Pin versions; `y-indexeddb` offline cache |
| Realtime | `@hocuspocus/server` mounted on **Fastify** (shared HTTP server, `/collab` WS upgrade) | `onAuthenticate`, `onLoadDocument`, `onStoreDocument`, `onChange` |
| API | Fastify REST: auth, docs, sharing, comments, versions, uploads, AI (SSE) | zod validation, `@fastify/rate-limit`, `@fastify/helmet` |
| DB | SQLite (better-sqlite3, WAL) behind `DocumentRepo`/`MetaRepo` interfaces | Postgres adapter: same interface, `bytea`; migrations via Kysely/Drizzle |
| Blobs | `StorageAdapter`: `LocalFsAdapter` → `S3Adapter` | Image re-encode with sharp |
| AI | `ChatProvider` → OpenAI-compatible `/chat/completions` stream | SSE to browser; `MockProvider` for tests |
| Scale-out (later) | Consistent-hash LB on `docId` + `@hocuspocus/extension-redis` | Not needed for v1 single node |

### 9.2 System diagram

```mermaid
flowchart LR
  subgraph Browser["Browser (React + Vite SPA)"]
    UI[App shell / doc list]
    ED[Tiptap / ProseMirror view]
    YD[(Y.Doc)]
    IDB[(y-indexeddb cache)]
    AW[Awareness]
    AIP[AI preview decorations]
    ED <--> |y-prosemirror| YD
    YD <--> IDB
    ED --> AIP
  end

  subgraph Server["Node: Fastify + Hocuspocus"]
    WS["/collab WebSocket (Hocuspocus)"]
    AUTH[onAuthenticate: token -> user, role, readOnly]
    ROOM[(In-memory Y.Doc per room)]
    REST["REST: /api/docs, /comments, /versions, /uploads"]
    AISVC["/api/ai/edit (SSE)"]
    PERS[Persistence ext: debounce store + update log + compaction]
    POL[Policy: can(user, doc, action)]
    WS --> AUTH --> ROOM
    ROOM --> PERS
    REST --> POL
    AISVC --> POL
    AISVC --> ROOM
  end

  subgraph Data
    DB[(SQLite -> Postgres: documents, doc_snapshots, doc_updates, doc_versions, comments, users, acl)]
    FS[(Local FS -> S3: media)]
  end

  LLM[(OpenAI-compatible LLM API)]
  REDIS[(Redis pub/sub - optional, scale-out)]

  YD <-->|sync step1/2 + updates, binary| WS
  AW <-->|awareness| WS
  UI -->|HTTPS JSON| REST
  ED -->|POST + SSE stream| AISVC
  PERS --> DB
  REST --> DB
  REST --> FS
  AISVC -->|stream:true| LLM
  ROOM -.->|extension-redis| REDIS
```

### 9.3 Data flow: edit

```mermaid
sequenceDiagram
  participant A as Client A (Tiptap+Y.Doc)
  participant H as Hocuspocus room
  participant P as Persistence
  participant B as Client B
  A->>A: keystroke -> PM transaction -> y-prosemirror -> Y transaction
  A->>H: Y update (binary)
  H->>H: readOnly? reject : applyUpdate(room doc)
  H-->>B: broadcast update
  B->>B: applyUpdate -> PM view updates, cursors remapped
  H->>P: append doc_updates (seq) / debounced onStoreDocument(state)
  P->>P: if updates > N: compact -> new doc_snapshot
```

### 9.4 Data flow: comment

```mermaid
sequenceDiagram
  participant C as Commenter client
  participant API as REST /comments
  participant H as Hocuspocus room
  participant DB as SQL
  C->>C: selection -> Y.RelativePosition(from, assoc 0), (to, assoc -1)
  C->>API: POST {docId, anchor, body}
  API->>API: can(user, doc, 'comment')
  API->>DB: insert thread + first message
  API->>H: transact(comments.set(threadId, anchor), origin 'comments')
  H-->>C: update (anchor) -> highlight decoration
  H-->>C: other clients also see highlight
  Note over C: anchor resolves to null => thread marked orphaned
```

### 9.5 Data flow: version

```mermaid
sequenceDiagram
  participant U as User
  participant API as REST /versions
  participant H as Room Y.Doc
  participant DB as SQL
  U->>API: POST /versions {label} (or auto on idle)
  API->>H: encodeStateAsUpdate + snapshot(SV+DS)
  API->>DB: insert doc_versions
  U->>API: GET /versions/:v -> state blob -> read-only render / diff
  U->>API: POST /versions/:v/restore
  API->>H: transact(replace content with version content, origin 'restore')
  H-->>U: normal update to all clients (undoable, recorded as new version)
```

### 9.6 Data flow: AI rewrite

```mermaid
sequenceDiagram
  participant C as Client
  participant AI as /api/ai/edit (Fastify)
  participant H as Room Y.Doc
  participant L as LLM (OpenAI-compatible)
  participant O as Other clients
  C->>C: capture RelativePositions for selection
  C->>AI: POST {docId, anchor, action} (fetch, ReadableStream)
  AI->>AI: authZ editor, rate-limit, build context from H (window + outline)
  AI->>H: awareness: AI presence {status: thinking, range}
  H-->>O: AI presence visible
  AI->>L: chat.completions stream:true
  loop tokens
    L-->>AI: delta
    AI-->>C: SSE event: delta
    C->>C: update preview decoration (not in Y.Doc)
  end
  AI-->>C: SSE done (+usage)
  C->>C: diff view; user clicks Accept
  C->>H: single PM tr (meta inkwell:ai) -> one Y update
  H-->>O: update; AI presence cleared
  Note over C: Reject => drop decoration; Ctrl-Z undoes accepted edit
```

### 9.7 Key interfaces (sketch)

```ts
interface DocumentStore {               // SQLite now, Postgres later
  loadState(docId: string): Promise<Uint8Array | null>;           // snapshot + merged tail
  appendUpdate(docId: string, u: Uint8Array, meta: {userId: string; origin: string}): Promise<number>;
  storeSnapshot(docId: string, state: Uint8Array, uptoSeq: number): Promise<void>;
  createVersion(docId: string, v: {label?: string; state: Uint8Array; by: string}): Promise<string>;
}
interface StorageAdapter { put(key: string, body: Buffer, mime: string): Promise<void>;
  get(key: string): Promise<NodeJS.ReadableStream>; delete(key: string): Promise<void>;
  signedUrl?(key: string, ttlSec: number): Promise<string>; }
interface ChatProvider { streamChat(req: ChatRequest): AsyncIterable<ChatChunk>; }
```

### 9.8 Phasing

1. **v1 (single node):** Fastify + Hocuspocus, SQLite (WAL), local FS, auth + roles, comments (marks/relpos),
   manual and auto versions, AI rewrite with preview/accept, presence.
2. **v1.5:** suggestion mode (marks), compaction job, Postgres adapter, S3 adapter, export.
3. **v2 (multi-node):** docId-hash routing + Redis extension, attribution-based suggestions (`@y/prosemirror`
   when stable), background AI agents writing directly to rooms.

---

## 10. Open questions / risks

- **Yjs v14 migration** (`@y/y`, `@y/prosemirror`) will change APIs (snapshots → ContentIds). Isolate Yjs-specific
  code behind our own modules ([INTERNALS](https://raw.githubusercontent.com/yjs/yjs/main/INTERNALS.md)).
- **GC vs history:** `gc:false` grows documents without bound. Prefer checkpoint blobs for versions and keep GC on.
- **Hocuspocus + Fastify coexistence:** use Hocuspocus's `handleConnection` on a Fastify WS route (via
  `@fastify/websocket`) rather than `server.listen()`, so there's one port and one auth stack **[memory: exact API]**.
- **Unverified [memory] items** to re-check if they matter: Jupiter/kix details, Easysync format, Confluence
  Synchrony, Dropbox Paper lineage, Slate details, the Tiptap `shouldRerenderOnTransaction` option, and the Hocuspocus
  `openDirectConnection` / `handleConnection` API names.

## Sources (fetched)

- Google Workspace Updates, canvas rendering: https://workspaceupdates.googleblog.com/2021/05/Google-Docs-Canvas-Based-Rendering-Update.html
- Google Drive blog, Docs conflict resolution (body not retrievable): https://drive.googleblog.com/2010/09/whats-different-about-new-google-docs_22.html
- Figma multiplayer: https://www.figma.com/blog/how-figmas-multiplayer-technology-works/
- Notion data model: https://www.notion.com/blog/data-model-behind-notion
- Fluid TOB: https://fluidframework.com/docs/concepts/tob
- Marijn Haverbeke, Collaborative editing in ProseMirror: https://marijnhaverbeke.nl/blog/collaborative-editing.html
- ProseMirror guide: https://prosemirror.net/docs/guide/
- Yjs docs (updates, relative positions, awareness, Y.Doc): https://docs.yjs.dev/
- Yjs INTERNALS: https://raw.githubusercontent.com/yjs/yjs/main/INTERNALS.md
- Kevin Jahns, Are CRDTs suitable for shared editing?: https://blog.kevinjahns.de/are-crdts-suitable-for-shared-editing/
- y-prosemirror README: https://raw.githubusercontent.com/yjs/y-prosemirror/master/README.md
- Hocuspocus docs (config, auth, database, redis, scalability): https://tiptap.dev/docs/hocuspocus/
- Automerge: https://automerge.org/docs/hello/
- Loro README: https://raw.githubusercontent.com/loro-dev/loro/main/README.md
- Martin Kleppmann, CRDTs: the hard parts: https://martin.kleppmann.com/2020/07/06/crdt-hard-parts-hydra.html
- ShareDB: https://github.com/share/sharedb
- Lexical editor state: https://lexical.dev/docs/concepts/editor-state
- Quill Delta: https://quilljs.com/docs/delta
- OWASP LLM01 (truncated): https://genai.owasp.org/llmrisk/llm01-prompt-injection/
