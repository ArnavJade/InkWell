import type { DOC_FILTERS, DocFilter, IMPORT_EXTENSIONS, TEMPLATES, TemplateId } from '@inkwell/shared';
import type { SortKey } from './data';

/*
 * Runtime constants mirrored from @inkwell/shared. Importing values from the shared barrel
 * would drag zod into the home chunk; the `satisfies` checks keep these in sync at compile time.
 */
export const IMPORT_EXTS = ['.docx', '.md', '.markdown', '.html', '.htm', '.txt'] as const satisfies typeof IMPORT_EXTENSIONS;
export const FILTERS = ['all', 'owned', 'shared', 'starred', 'recent', 'trash'] as const satisfies typeof DOC_FILTERS;
export const TEMPLATE_IDS = ['blank', 'resume', 'letter', 'meeting-notes', 'project-proposal'] as const satisfies typeof TEMPLATES;

export const isFilter = (v: string | null): v is DocFilter => !!v && (FILTERS as readonly string[]).includes(v);

export const SORTS: ReadonlyArray<{ value: SortKey; label: string }> = [
  { value: 'updated', label: 'Last modified' },
  { value: 'opened', label: 'Last opened by me' },
  { value: 'title', label: 'Title' },
  { value: 'created', label: 'Created' },
];
export const isSort = (v: string | null): v is SortKey => !!v && SORTS.some((s) => s.value === v);

export const VIEW_LABELS: Record<DocFilter, string> = {
  all: 'Home',
  owned: 'My documents',
  shared: 'Shared with me',
  starred: 'Starred',
  recent: 'Recent',
  trash: 'Trash',
};

export const TEMPLATE_LABELS: Record<TemplateId, string> = {
  blank: 'Blank document',
  resume: 'Resume',
  letter: 'Letter',
  'meeting-notes': 'Meeting notes',
  'project-proposal': 'Project proposal',
};

export function isImportable(file: File) {
  const name = file.name.toLowerCase();
  return IMPORT_EXTS.some((ext) => name.endsWith(ext));
}
