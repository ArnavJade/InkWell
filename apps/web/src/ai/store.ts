/**
 * UI state for the AI features (one editor per page).
 */
import { create } from 'zustand';
import type { AiAction } from '@inkwell/shared';
import type { AiRequestInput } from './lib/stream';

export type AiSessionStatus = 'streaming' | 'done' | 'error' | 'stopped';

export interface AiSession {
  id: number;
  docId: string;
  action: AiAction;
  /** human label, e.g. "Improve writing" */
  label: string;
  request: AiRequestInput;
  /** text of the target range when the request started (for the diff view) */
  original: string;
  /** replace = a selection is being rewritten; insert = generating at the cursor */
  mode: 'replace' | 'insert';
  text: string;
  status: AiSessionStatus;
  error?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  status?: 'streaming' | 'done' | 'error';
  error?: string;
}

/** Minimal y-protocols Awareness surface we use. */
export interface AwarenessLike {
  getLocalState(): Record<string, unknown> | null;
  setLocalStateField(field: string, value: unknown): void;
}

interface AiState {
  paletteOpen: boolean;
  /** initial text of the palette input (e.g. from "Custom prompt…") */
  palettePrompt: string;
  session: AiSession | null;
  chats: Record<string, ChatMessage[]>;
  openPalette: (prompt?: string) => void;
  closePalette: () => void;
  setSession: (s: AiSession | null) => void;
  patchSession: (id: number, patch: Partial<AiSession>) => void;
  setChat: (docId: string, fn: (prev: ChatMessage[]) => ChatMessage[]) => void;
}

export const useAiStore = create<AiState>((set, get) => ({
  paletteOpen: false,
  palettePrompt: '',
  session: null,
  chats: {},
  openPalette: (prompt = '') => set({ paletteOpen: true, palettePrompt: prompt }),
  closePalette: () => set({ paletteOpen: false, palettePrompt: '' }),
  setSession: (session) => set({ session }),
  patchSession: (id, patch) => {
    const s = get().session;
    if (s && s.id === id) set({ session: { ...s, ...patch } });
  },
  setChat: (docId, fn) => set({ chats: { ...get().chats, [docId]: fn(get().chats[docId] ?? []) } }),
}));
