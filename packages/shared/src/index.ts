/**
 * Shared contracts between @inkwell/web and @inkwell/server.
 * This file is the single source of truth for API shapes. Change with care:
 * both apps depend on it.
 */
import { z } from 'zod';

// ---------------------------------------------------------------- roles
export const ROLES = ['owner', 'editor', 'commenter', 'viewer'] as const;
export type Role = (typeof ROLES)[number];
export const roleRank: Record<Role, number> = { viewer: 0, commenter: 1, editor: 2, owner: 3 };
export const roleAtLeast = (role: Role | null | undefined, min: Role) =>
  !!role && roleRank[role] >= roleRank[min];
export const canEdit = (r: Role | null | undefined) => roleAtLeast(r, 'editor');
export const canComment = (r: Role | null | undefined) => roleAtLeast(r, 'commenter');

// ---------------------------------------------------------------- auth
export const emailSchema = z.string().trim().toLowerCase().email().max(254);
export const passwordSchema = z.string().min(8, 'Password must be at least 8 characters').max(200);
export const registerSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80),
  email: emailSchema,
  password: passwordSchema,
});
export const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(200) });
export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;

export interface User {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  color: string; // stable cursor colour
  /** platform administrator (M2) */
  isAdmin?: boolean;
}
export interface MeResponse {
  user: User | null;
}
export interface AuthConfig {
  google: boolean;
  ai: { enabled: boolean; mock: boolean; model: string };
  /** M2: admin policy — new registrations allowed */
  signupAllowed?: boolean;
  /** M2: server can render real PDFs (headless Chromium available) */
  pdf?: boolean;
}

// ---------------------------------------------------------------- documents & folders
export interface DocMeta {
  id: string;
  title: string;
  ownerId: string;
  ownerName: string;
  folderId: string | null;
  starred: boolean;
  trashedAt: string | null;
  createdAt: string;
  updatedAt: string;
  lastOpenedAt: string | null;
  textPreview: string;
  role: Role; // caller's role on this doc
  linkRole: Role | null; // anyone-with-link role, null = restricted
  /** M2: caller may change sharing (owner, or editor when editorsCanShare) */
  canShare?: boolean;
  /** M2: viewers/commenters may not download, print or copy */
  restrictDownload?: boolean;
  /** M2: owner setting */
  editorsCanShare?: boolean;
  /** M2: how the caller got access */
  via?: 'owner' | 'direct' | 'link';
  /** M2: pending access requests (only for callers who can share) */
  pendingRequests?: number;
}

export const DOC_FILTERS = ['all', 'owned', 'shared', 'starred', 'recent', 'trash'] as const;
export type DocFilter = (typeof DOC_FILTERS)[number];

export const listDocsQuery = z.object({
  filter: z.enum(DOC_FILTERS).default('all'),
  folderId: z.string().optional(),
  q: z.string().max(200).optional(),
  sort: z.enum(['updated', 'title', 'created', 'opened']).default('updated'),
});
export type ListDocsQuery = z.infer<typeof listDocsQuery>;

export const TEMPLATES = ['blank', 'resume', 'letter', 'meeting-notes', 'project-proposal'] as const;
export type TemplateId = (typeof TEMPLATES)[number];

export const createDocSchema = z.object({
  title: z.string().trim().max(200).optional(),
  folderId: z.string().nullable().optional(),
  template: z.enum(TEMPLATES).optional(),
  /** optional initial HTML (used by import & templates) */
  html: z.string().max(5_000_000).optional(),
});
export const updateDocSchema = z.object({
  title: z.string().trim().max(200).optional(),
  folderId: z.string().nullable().optional(),
  starred: z.boolean().optional(),
  trashed: z.boolean().optional(),
});
export type CreateDocInput = z.infer<typeof createDocSchema>;
export type UpdateDocInput = z.infer<typeof updateDocSchema>;

export interface Folder {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: string;
  updatedAt: string;
}
export const createFolderSchema = z.object({
  name: z.string().trim().min(1).max(120),
  parentId: z.string().nullable().optional(),
});
export const updateFolderSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  parentId: z.string().nullable().optional(),
});

// ---------------------------------------------------------------- sharing
export interface Collaborator {
  userId: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  role: Role;
  /** M2: grant expiry (ISO) or null */
  expiresAt?: string | null;
}
export type ShareRole = 'editor' | 'commenter' | 'viewer';
export interface AccessRequest {
  id: string;
  docId: string;
  userId: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  role: ShareRole;
  message: string;
  status: 'pending' | 'approved' | 'denied';
  createdAt: string;
}
export interface SharingInfo {
  collaborators: Collaborator[];
  linkRole: Role | null;
  /** M2 additions */
  owner?: { userId: string; email: string; name: string; avatarUrl: string | null };
  editorsCanShare?: boolean;
  restrictDownload?: boolean;
  requests?: AccessRequest[];
  /** caller may change sharing */
  canShare?: boolean;
  /** admin policy, so the dialog can disable options */
  policy?: { linkSharingAllowed: boolean; maxLinkRole: ShareRole; allowedShareDomains: string[] };
}
export const shareSchema = z.object({
  email: emailSchema,
  role: z.enum(['editor', 'commenter', 'viewer']),
  /** M2 */
  expiresAt: z.string().datetime().nullable().optional(),
  notify: z.boolean().optional(),
  message: z.string().max(2000).optional(),
});
export const updateGrantSchema = z.object({
  role: z.enum(['editor', 'commenter', 'viewer']).nullable().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
});
export const docSettingsSchema = z.object({
  editorsCanShare: z.boolean().optional(),
  restrictDownload: z.boolean().optional(),
});
export const requestAccessSchema = z.object({
  role: z.enum(['editor', 'commenter', 'viewer']).default('viewer'),
  message: z.string().trim().max(2000).default(''),
});
export const resolveRequestSchema = z.object({
  approve: z.boolean(),
  /** role to grant when approving (defaults to requested role) */
  role: z.enum(['editor', 'commenter', 'viewer']).optional(),
});
export const transferOwnershipSchema = z.object({ userId: z.string().min(1) });

/**
 * GET /api/docs/:id/access — never 403s for an existing doc so the SPA can
 * render a "You need access" page. 404 when the doc does not exist/was deleted.
 */
export type DocAccessResponse =
  | { access: 'granted'; doc: DocMeta }
  | { access: 'none'; requestable: boolean; pendingRequest: { role: ShareRole; createdAt: string } | null };

// ---------------------------------------------------------------- notifications (M2)
export const NOTIFICATION_KINDS = ['share', 'access-request', 'access-resolved', 'mention', 'comment-reply', 'ownership'] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];
export interface AppNotification {
  id: string;
  kind: NotificationKind;
  docId: string | null;
  docTitle: string | null;
  actorId: string | null;
  actorName: string | null;
  actorAvatar: string | null;
  data: Record<string, unknown>;
  readAt: string | null;
  createdAt: string;
}
export const markNotificationsSchema = z.object({ ids: z.array(z.string()).max(500).optional(), all: z.boolean().optional() });

// ---------------------------------------------------------------- storage (M2)
export interface StorageUsage {
  /** media + documents + version history + comments (everything charged to the user) */
  usedBytes: number;
  quotaBytes: number; // 0 = unlimited
  /** media files only */
  fileCount: number;
  /** media only */
  byKind: Record<'image' | 'video' | 'audio' | 'file', number>;
  largest: Array<{ id: string; name: string; mime: string; size: number; createdAt: string; docs: Array<{ id: string; title: string }> }>;
  /** live content of documents the user owns (trashed included) */
  documentBytes: number;
  /** version-history snapshots of documents the user owns */
  versionBytes: number;
  /** comment text on documents the user owns */
  commentBytes: number;
  documentCount: number;
  largestDocs: Array<{ id: string; title: string; bytes: number; versionBytes: number; trashed: boolean }>;
}

/** Hard cap on document text (Docs caps at 1.02M chars; Inkwell is more generous). */
export const MAX_DOC_CHARS = 5_000_000;

// ---------------------------------------------------------------- admin (M2)
export interface AdminSettings {
  signupAllowed: boolean;
  linkSharingAllowed: boolean;
  maxLinkRole: ShareRole;
  /** empty = any domain */
  allowedShareDomains: string[];
  /** bytes; 0 = unlimited */
  defaultQuotaBytes: number;
}
export const DEFAULT_ADMIN_SETTINGS: AdminSettings = {
  signupAllowed: true,
  linkSharingAllowed: true,
  maxLinkRole: 'editor',
  allowedShareDomains: [],
  defaultQuotaBytes: 5 * 1024 * 1024 * 1024,
};
export const adminSettingsSchema = z.object({
  signupAllowed: z.boolean().optional(),
  linkSharingAllowed: z.boolean().optional(),
  maxLinkRole: z.enum(['editor', 'commenter', 'viewer']).optional(),
  allowedShareDomains: z.array(z.string().trim().toLowerCase().min(1).max(253)).max(100).optional(),
  defaultQuotaBytes: z.number().int().min(0).optional(),
});
export interface AdminUser {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  isAdmin: boolean;
  suspended: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  docCount: number;
  usedBytes: number;
  /** null = default quota */
  quotaBytes: number | null;
  activeSessions: number;
}
export interface AdminDoc {
  id: string;
  title: string;
  ownerId: string;
  ownerName: string;
  ownerEmail: string;
  linkRole: Role | null;
  collaboratorCount: number;
  sizeBytes: number;
  mediaBytes: number;
  /** version-history snapshots */
  versionBytes: number;
  trashedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface AdminStats {
  users: number;
  admins: number;
  suspended: number;
  documents: number;
  trashed: number;
  sharedByLink: number;
  storageBytes: number;
  mediaFiles: number;
  activeSessions: number;
  liveDocuments: number;
  liveConnections: number;
  signupsLast7d: number;
}
export interface AuditEntry {
  id: string;
  actorId: string | null;
  actorName: string | null;
  action: string;
  targetType: 'user' | 'doc' | 'settings' | 'system';
  targetId: string | null;
  targetLabel: string | null;
  data: Record<string, unknown>;
  createdAt: string;
}
export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
export const adminUpdateUserSchema = z.object({
  isAdmin: z.boolean().optional(),
  suspended: z.boolean().optional(),
  /** null = use default */
  quotaBytes: z.number().int().min(0).nullable().optional(),
  name: z.string().trim().min(1).max(80).optional(),
});
export const adminTransferSchema = z.object({ toUserId: z.string().min(1) });
export const adminDeleteUserSchema = z.object({ transferTo: z.string().min(1).nullable().default(null) });
export const adminDocUpdateSchema = z.object({
  linkRole: z.null().optional(),
  trashed: z.boolean().optional(),
  ownerId: z.string().min(1).optional(),
});
export const updatePermissionSchema = z.object({
  role: z.enum(['editor', 'commenter', 'viewer']).nullable(), // null = remove
});
export const linkShareSchema = z.object({
  role: z.enum(['editor', 'commenter', 'viewer']).nullable(),
});

// ---------------------------------------------------------------- versions
export interface VersionMeta {
  id: string;
  docId: string;
  name: string | null;
  authorId: string | null;
  authorName: string | null;
  createdAt: string;
  auto: boolean;
}
export const createVersionSchema = z.object({ name: z.string().trim().max(120).optional() });
export const renameVersionSchema = z.object({ name: z.string().trim().max(120).nullable() });

// ---------------------------------------------------------------- comments
/**
 * Comment threads. The text anchor lives inside the Y.Doc as a `comment` mark
 * whose `threadId` attribute equals Thread.id; the server only stores metadata.
 */
export interface CommentMsg {
  id: string;
  threadId: string;
  authorId: string;
  authorName: string;
  authorAvatar: string | null;
  body: string;
  createdAt: string;
  updatedAt: string;
  /** M2: users referenced by `@{userId}` tokens in body (resolved by the server) */
  mentions?: Array<{ id: string; name: string }>;
}
export interface CommentThread {
  id: string;
  docId: string;
  quote: string;
  resolved: boolean;
  createdAt: string;
  comments: CommentMsg[];
}
export const createThreadSchema = z.object({
  id: z.string().min(6).max(64), // client-generated so the mark can be applied immediately
  quote: z.string().max(2000),
  body: z.string().trim().min(1).max(10_000),
  /** Y.relativePositionToJSON values; used when the caller is read-only (commenter) */
  anchor: z.object({ from: z.any(), to: z.any() }).optional(),
});
export const replySchema = z.object({ body: z.string().trim().min(1).max(10_000) });
export const updateThreadSchema = z.object({ resolved: z.boolean() });
export const editCommentSchema = z.object({ body: z.string().trim().min(1).max(10_000) });

// ---------------------------------------------------------------- media
export interface MediaInfo {
  id: string;
  url: string; // /api/media/:id
  mime: string;
  size: number;
  kind: 'image' | 'video' | 'audio' | 'file';
  name: string;
}
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
export const ALLOWED_MIME_PREFIXES = ['image/', 'video/', 'audio/'] as const;
export const ALLOWED_MIME_EXACT = ['application/pdf'] as const;

// ---------------------------------------------------------------- import / export
export const EXPORT_FORMATS = ['docx', 'md', 'html', 'txt', 'pdf', 'epub'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];
export const IMPORT_EXTENSIONS = ['.docx', '.md', '.markdown', '.html', '.htm', '.txt'] as const;

// ---------------------------------------------------------------- AI
export const AI_ACTIONS = [
  'improve',
  'fix-grammar',
  'shorten',
  'expand',
  'tone',
  'translate',
  'summarize',
  'continue',
  'simplify',
  'custom',
  'chat',
] as const;
export type AiAction = (typeof AI_ACTIONS)[number];

export const AI_TONES = ['professional', 'casual', 'friendly', 'confident', 'academic', 'persuasive'] as const;

export const aiRequestSchema = z.object({
  docId: z.string(),
  action: z.enum(AI_ACTIONS),
  /** selected text (plain or markdown); may be empty for continue/chat */
  selection: z.string().max(40_000).default(''),
  /** surrounding context, trimmed by the client */
  context: z.string().max(60_000).default(''),
  tone: z.enum(AI_TONES).optional(),
  language: z.string().max(40).optional(),
  prompt: z.string().max(4000).optional(),
  /** chat history for action=chat */
  messages: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(20_000) }))
    .max(40)
    .optional(),
});
export type AiRequest = z.infer<typeof aiRequestSchema>;

/**
 * POST /api/ai/stream responds with text/event-stream. Events:
 *   data: {"type":"delta","text":"..."}
 *   data: {"type":"done"}
 *   data: {"type":"error","message":"..."}
 */
export type AiStreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'done' }
  | { type: 'error'; message: string };

// ---------------------------------------------------------------- collaboration
export const COLLAB_PATH = '/collab';
/** Name of the Y.XmlFragment that holds the ProseMirror document. */
export const YDOC_FIELD = 'default';
/** Y.Map holding doc-level metadata synced live (title, pageSetup ...). */
export const YMETA_MAP = 'meta';

export interface PageSetup {
  pageless: boolean;
  size: 'a4' | 'letter';
  /** margins in inches */
  margins: { top: number; right: number; bottom: number; left: number };
  /** M2 (optional for backward compatibility) */
  orientation?: 'portrait' | 'landscape';
  /** header/footer text; tokens {page} {pages} {title} {date} */
  header?: string;
  footer?: string;
  /** show "page / pages" at the bottom centre when footer is empty */
  pageNumbers?: boolean;
  /** hide header/footer on the first page */
  differentFirstPage?: boolean;
}
export const PAGE_SIZES_IN: Record<PageSetup['size'], { w: number; h: number }> = {
  letter: { w: 8.5, h: 11 },
  a4: { w: 8.27, h: 11.69 },
};
export const DEFAULT_PAGE_SETUP: PageSetup = {
  pageless: false,
  size: 'letter',
  margins: { top: 1, right: 1, bottom: 1, left: 1 },
};

export interface AwarenessUser {
  id: string;
  name: string;
  color: string;
  avatarUrl?: string | null;
  aiWriting?: boolean;
}

// ---------------------------------------------------------------- misc
export interface ApiError {
  error: string;
  details?: unknown;
}

export const CURSOR_COLORS = [
  '#e11d48', '#db2777', '#c026d3', '#9333ea', '#7c3aed', '#4f46e5', '#2563eb', '#0284c7',
  '#0891b2', '#0d9488', '#059669', '#16a34a', '#65a30d', '#ca8a04', '#d97706', '#ea580c',
];
export const colorForId = (id: string) => {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return CURSOR_COLORS[Math.abs(h) % CURSOR_COLORS.length]!;
};
