# Inkwell: team build conventions

Read this before you write code.

## Layout
- `packages/shared`: API contracts (zod schemas and types). Owned by the lead. **Additive changes only**: add new exports with Edit; never rename or remove existing ones.
- `packages/schema`: the canonical Tiptap/ProseMirror document schema, used by both server and client. Additive changes only. Every node or mark that can appear in a document must be declared here.
- `apps/server`: Fastify 5 + Hocuspocus 4 + `node:sqlite`. Run it with `tsx`; there is no build step. ESM, with imports that use explicit `.ts` extensions.
  - Each feature module exports `register: RegisterFn` (see `src/lib/context.ts`). It is mounted in `src/app.ts`, which is owned by the lead and already wires every module.
  - Throw `HttpError` and its helpers (`badRequest`, `notFound`, …). Validate input with `parse(zodSchema, value)`.
  - Auth: `requireUser(ctx.db, req)`. Doc permissions: `requireDocRole(ctx.db, docId, user.id, 'viewer'|'commenter'|'editor'|'owner')`.
  - Yjs/HTML conversions: `src/lib/ydoc.ts`.
  - When a document may be open live, go through `ctx.live` (implemented by the collab module) instead of writing `documents.ydoc_state` directly.
- `apps/web`: React 19, Vite 8, Tailwind v4 (class dark mode via `.dark`; CSS variables in `src/styles.css`), TanStack Query, Zustand, Radix UI, lucide-react, React Router 7.
  - API calls go through `src/lib/api.ts`.
  - Auth hooks are in `src/lib/auth.tsx`; toasts are in `src/components/ui/toast.tsx`.
  - Import alias: `@/` resolves to `apps/web/src`.

## Library versions (already installed; do not change majors)
- Tiptap **v3** (`@tiptap/*` 3.35):
  - The cursor extension is `@tiptap/extension-collaboration-caret`. It replaces v2's CollaborationCursor.
  - `TextStyle`, `Color`, `FontFamily`, `FontSize`, `LineHeight` and `BackgroundColor` come from `@tiptap/extension-text-style`.
  - Lists come from `@tiptap/extension-list`; `Placeholder`, `CharacterCount` and `Focus` come from `@tiptap/extensions`.
  - The StarterKit history option is called `undoRedo`.
  - `useEditor` has `shouldRerenderOnTransaction` (use `false`) together with `useEditorState`.
  - `BubbleMenu` and `FloatingMenu` are imported from `@tiptap/react/menus`.
- Yjs 13.6, with `@tiptap/y-tiptap` as the y-prosemirror fork that Tiptap v3 uses.
- Hocuspocus **v4** (server and provider). Look at the `.d.ts` files in `node_modules` rather than relying on memory.
- Zod v4.

## Running things without clashing with other agents
- Do NOT run `pnpm install` or `pnpm add`. If you need a dependency, message `lead` with the package and the reason. Pure-JS dependencies are usually approved.
- Do NOT start long-running servers on ports 4000 or 5173. If you need a live server, use your assigned port (see your task) and kill it when you are done.
- Server tests: use Vitest with `app.inject` and `apps/server/test/helpers.ts` (`setup()` gives an isolated temp DB). Run `pnpm vitest run apps/server/test/<yours>.test.ts`.
- Web: `pnpm --filter @inkwell/web typecheck`. To check the production build, use `pnpm --filter @inkwell/web exec vite build --outDir ../../.tmp/<your-name>-dist`. Never build into the default `dist`.
- Only edit files inside your write scope. If a file outside it needs a change, message the owning agent or `lead`.
- Use the Edit tool for shared files. Never overwrite a whole file that you do not own.

## Quality bar
- Production quality, strict TypeScript, no `any` unless unavoidable. Handle loading, empty and error states.
- Accessible: labelled buttons, keyboard navigation, focus rings.
- Performance:
  - Memoize where it matters.
  - Load heavy libraries lazily with `import()`: KaTeX, lowlight languages, docx, mammoth, the AI panel.
  - The editor must not re-render React on every keystroke. Use `useEditorState` selectors.
