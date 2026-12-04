import { create } from 'zustand';

export type EditorMode = 'editing' | 'suggesting' | 'viewing';
export type EditorDialog =
  | null
  | 'share'
  | 'pageSetup'
  | 'wordCount'
  | 'shortcuts'
  | 'imageUrl'
  | 'videoUrl'
  | 'audioUrl'
  | 'youtube'
  | 'link'
  | 'equation'
  | 'specialChars'
  | 'import';

export type RightPanel = null | 'comments' | 'ai' | 'suggestions';

interface EditorUiState {
  mode: EditorMode;
  dialog: EditorDialog;
  /** extra payload for the open dialog (e.g. equation display mode) */
  dialogArg: string | null;
  findOpen: boolean;
  /** show the replace row in the find panel */
  findReplace: boolean;
  /** bumps when the find panel should re-focus its input */
  findFocusTick: number;
  rightPanel: RightPanel;
  historyOpen: boolean;
  outlineOpen: boolean;
  showWordCount: boolean;
  zoom: number;
  fullscreen: boolean;
  /** new-comment composer */
  composerOpen: boolean;
  /** viewers/commenters on a "restrict download" doc: no download, print or copy */
  restricted: boolean;
  /** approximate number of pages in page view (measured by the canvas) */
  pageCount: number;
  /**
   * Scale (≤ 1) needed to fit the page into the canvas width. The page is
   * rendered at min(zoom, fitScale), like Docs on narrow windows.
   */
  fitScale: number;
  setFitScale: (s: number) => void;
  setMode: (m: EditorMode) => void;
  setRestricted: (v: boolean) => void;
  setPageCount: (n: number) => void;
  openDialog: (d: EditorDialog, arg?: string | null) => void;
  closeDialog: () => void;
  openFind: (replace?: boolean) => void;
  closeFind: () => void;
  setRightPanel: (p: RightPanel) => void;
  toggleRightPanel: (p: Exclude<RightPanel, null>) => void;
  setHistoryOpen: (v: boolean) => void;
  setOutlineOpen: (v: boolean) => void;
  setShowWordCount: (v: boolean) => void;
  setZoom: (z: number) => void;
  setFullscreen: (v: boolean) => void;
  setComposerOpen: (v: boolean) => void;
  reset: () => void;
}

const readPref = <T,>(key: string, fallback: T): T => {
  try {
    const v = localStorage.getItem(`iw.editor.${key}`);
    return v == null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
};
const writePref = (key: string, v: unknown) => {
  try {
    localStorage.setItem(`iw.editor.${key}`, JSON.stringify(v));
  } catch {
    /* storage unavailable */
  }
};

const initial = () => ({
  mode: 'editing' as EditorMode,
  dialog: null as EditorDialog,
  dialogArg: null as string | null,
  findOpen: false,
  findReplace: false,
  findFocusTick: 0,
  rightPanel: null as RightPanel,
  historyOpen: false,
  outlineOpen: readPref('outline', true),
  showWordCount: readPref('wordCount', false),
  zoom: readPref('zoom', 1),
  fullscreen: false,
  composerOpen: false,
  restricted: false,
  pageCount: 1,
  fitScale: 1,
});

/** UI state for the (single) open editor page. Reset on page mount. */
export const useEditorUi = create<EditorUiState>((set, get) => ({
  ...initial(),
  setMode: (mode) => set({ mode }),
  setRestricted: (restricted) => set({ restricted }),
  setPageCount: (pageCount) => {
    if (pageCount !== get().pageCount) set({ pageCount });
  },
  openDialog: (dialog, arg = null) => set({ dialog, dialogArg: arg }),
  closeDialog: () => set({ dialog: null, dialogArg: null }),
  openFind: (replace = false) =>
    set({ findOpen: true, findReplace: replace || (get().findOpen && get().findReplace), findFocusTick: get().findFocusTick + 1 }),
  closeFind: () => set({ findOpen: false }),
  setRightPanel: (rightPanel) => set({ rightPanel }),
  toggleRightPanel: (p) => set({ rightPanel: get().rightPanel === p ? null : p }),
  setHistoryOpen: (historyOpen) => set({ historyOpen }),
  setOutlineOpen: (outlineOpen) => {
    writePref('outline', outlineOpen);
    set({ outlineOpen });
  },
  setShowWordCount: (showWordCount) => {
    writePref('wordCount', showWordCount);
    set({ showWordCount });
  },
  setZoom: (zoom) => {
    const z = Math.min(2, Math.max(0.5, Math.round(zoom * 100) / 100));
    writePref('zoom', z);
    set({ zoom: z });
  },
  setFitScale: (s) => {
    const v = Math.min(1, Math.max(0.25, Math.round(s * 1000) / 1000));
    if (v !== get().fitScale) set({ fitScale: v });
  },
  setFullscreen: (fullscreen) => set({ fullscreen }),
  setComposerOpen: (composerOpen) => set({ composerOpen }),
  reset: () => set(initial()),
}));

export const editorUi = () => useEditorUi.getState();

/** Zoom actually applied to the page: the user's zoom, capped to fit the window. */
export const effectiveZoom = (s: Pick<EditorUiState, 'zoom' | 'fitScale'> = useEditorUi.getState()) => Math.min(s.zoom, s.fitScale);
export const useEffectiveZoom = () => useEditorUi((s) => Math.min(s.zoom, s.fitScale));
