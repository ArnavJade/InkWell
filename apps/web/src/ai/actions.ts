/**
 * Shared catalogue of AI quick actions (bubble menu + command palette).
 * Kept free of React components so it can be imported anywhere cheaply.
 */
import { AI_TONES } from '@inkwell/shared';
import type { RunAiOptions } from './controller';

export type AiTone = (typeof AI_TONES)[number];

export const TONE_LABELS: Record<AiTone, string> = {
  professional: 'Professional',
  casual: 'Casual',
  friendly: 'Friendly',
  confident: 'Confident',
  academic: 'Academic',
  persuasive: 'Persuasive',
};

/** Common translation targets (server accepts any language name ≤ 40 chars). */
export const AI_LANGUAGES = [
  'English',
  'Spanish',
  'French',
  'German',
  'Italian',
  'Portuguese',
  'Dutch',
  'Polish',
  'Russian',
  'Ukrainian',
  'Turkish',
  'Arabic',
  'Hindi',
  'Bengali',
  'Chinese (Simplified)',
  'Chinese (Traditional)',
  'Japanese',
  'Korean',
  'Indonesian',
  'Vietnamese',
] as const;

/** Rewrite actions shown first in both menus. */
export const REWRITE_ACTIONS: readonly RunAiOptions[] = [
  { action: 'improve', label: 'Improve writing' },
  { action: 'fix-grammar', label: 'Fix spelling & grammar' },
  { action: 'shorten', label: 'Make shorter' },
  { action: 'expand', label: 'Make longer' },
  { action: 'simplify', label: 'Simplify language' },
];

export const toneOption = (tone: AiTone): RunAiOptions => ({ action: 'tone', tone, label: `Change tone: ${TONE_LABELS[tone]}` });
export const translateOption = (language: string): RunAiOptions => ({ action: 'translate', language, label: `Translate to ${language}` });
export const SUMMARIZE_SELECTION: RunAiOptions = { action: 'summarize', label: 'Summarize' };
export const SUMMARIZE_DOCUMENT: RunAiOptions = { action: 'summarize', label: 'Summarize document' };
export const CONTINUE_WRITING: RunAiOptions = { action: 'continue', label: 'Continue writing' };
export const customOption = (prompt: string): RunAiOptions => ({
  action: 'custom',
  prompt,
  label: prompt.length > 48 ? `${prompt.slice(0, 47)}…` : prompt,
});

/** Max prompt length accepted by the server (aiRequestSchema.prompt). */
export const MAX_PROMPT = 4000;
