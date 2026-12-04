/** Small helpers shared by the sharing UI (no React components here). */
import type { DocAccessResponse, Role, ShareRole } from '@inkwell/shared';
import { api } from '@/lib/api';

export const SHARE_ROLES: readonly ShareRole[] = ['viewer', 'commenter', 'editor'];
const RANK: Record<Role, number> = { viewer: 0, commenter: 1, editor: 2, owner: 3 };
export const roleAbove = (a: Role, b: Role) => RANK[a] > RANK[b];

export const ROLE_LABEL: Record<Role, string> = { owner: 'Owner', editor: 'Editor', commenter: 'Commenter', viewer: 'Viewer' };

export const sharingKey = (docId: string) => ['sharing', docId] as const;
export const accessKey = (docId: string) => ['doc-access', docId] as const;
export const myRequestKey = (docId: string) => ['my-access-request', docId] as const;
export const notificationsCountKey = ['notifications', 'count'] as const;

/** GET /api/docs/:id/access-requests/mine → the caller's latest request on the doc. */
export interface MyAccessRequest {
  role: ShareRole;
  status: 'pending' | 'approved' | 'denied';
  createdAt: string;
  resolvedAt: string | null;
}
export const notificationsListKey = ['notifications', 'list'] as const;

export const fetchAccess = (docId: string) => api.get<DocAccessResponse>(`/api/docs/${encodeURIComponent(docId)}/access`);

export const docLink = (docId: string) => `${window.location.origin}/d/${docId}`;

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
const dateFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/** "just now", "5 minutes ago", "Mar 4, 2026". */
export function timeAgo(iso: string, now = Date.now()): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const s = (t - now) / 1000;
  const a = Math.abs(s);
  if (a < 45) return 'just now';
  if (a < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (a < 86_400) return rtf.format(Math.round(s / 3600), 'hour');
  if (a < 7 * 86_400) return rtf.format(Math.round(s / 86_400), 'day');
  return dateFmt.format(t);
}

/** "Access expires Mar 4, 2026" style date. */
export const formatDate = (iso: string) => dateFmt.format(Date.parse(iso));

/** `yyyy-mm-dd` (from <input type="date">) → ISO at the end of that local day. */
export function endOfLocalDay(date: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const d = new Date(`${date}T23:59:59`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** ISO for `days` days from now (end of that local day). */
export function daysFromNow(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(23, 59, 59, 0);
  return d.toISOString();
}

/** `yyyy-mm-dd` for <input type="date" min>. */
export function localDateInput(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export const errorMessage = (e: unknown, fallback = 'Something went wrong') => (e instanceof Error && e.message ? e.message : fallback);
