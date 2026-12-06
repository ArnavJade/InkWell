/**
 * Platform-level helpers shared by every M2 module:
 *  - admin settings (policy) stored in the `settings` table
 *  - audit log writer
 *  - in-app notifications (with a seam for e-mail later)
 */
import { nanoid } from 'nanoid';
import { DEFAULT_ADMIN_SETTINGS, type AdminSettings, type NotificationKind } from '@inkwell/shared';
import type { DB } from '../db/index.ts';
import { nowIso } from '../db/index.ts';

// ---------------------------------------------------------------- settings

const SETTINGS_KEY = 'admin';

export function getSettings(db: DB): AdminSettings {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(SETTINGS_KEY) as { value: string } | undefined;
  if (!row) return { ...DEFAULT_ADMIN_SETTINGS };
  try {
    return { ...DEFAULT_ADMIN_SETTINGS, ...(JSON.parse(row.value) as Partial<AdminSettings>) };
  } catch {
    return { ...DEFAULT_ADMIN_SETTINGS };
  }
}

export function saveSettings(db: DB, patch: Partial<AdminSettings>): AdminSettings {
  const next = { ...getSettings(db), ...patch };
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    SETTINGS_KEY,
    JSON.stringify(next),
  );
  return next;
}

/** true when the email's domain may receive shares under current policy */
export function domainAllowed(settings: AdminSettings, email: string): boolean {
  if (!settings.allowedShareDomains.length) return true;
  const domain = email.split('@')[1]?.toLowerCase() ?? '';
  return settings.allowedShareDomains.some((d) => domain === d || domain.endsWith(`.${d}`));
}

// ---------------------------------------------------------------- audit

export type AuditTarget = 'user' | 'doc' | 'settings' | 'system';

export function audit(
  db: DB,
  e: { actorId: string | null; action: string; targetType: AuditTarget; targetId?: string | null; targetLabel?: string | null; data?: Record<string, unknown> },
) {
  try {
    db.prepare(
      `INSERT INTO audit_log (id, actor_id, action, target_type, target_id, target_label, data, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      nanoid(),
      e.actorId && db.prepare('SELECT 1 FROM users WHERE id = ?').get(e.actorId) ? e.actorId : null,
      e.action,
      e.targetType,
      e.targetId ?? null,
      e.targetLabel ?? null,
      JSON.stringify(e.data ?? {}),
      nowIso(),
    );
  } catch {
    /* auditing must never break the request */
  }
}

// ---------------------------------------------------------------- notifications

export function notify(
  db: DB,
  n: { userId: string; kind: NotificationKind; docId?: string | null; actorId?: string | null; data?: Record<string, unknown> },
) {
  if (n.actorId && n.actorId === n.userId) return; // never notify yourself
  try {
    db.prepare(
      `INSERT INTO notifications (id, user_id, kind, doc_id, actor_id, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(nanoid(), n.userId, n.kind, n.docId ?? null, n.actorId ?? null, JSON.stringify(n.data ?? {}), nowIso());
  } catch {
    /* ignore (e.g. user deleted meanwhile) */
  }
  // E-mail seam: an SMTP transport can be plugged in here later.
}

// ---------------------------------------------------------------- admins

/** ADMIN_EMAILS (comma separated) from env. */
export function adminEmails(): Set<string> {
  return new Set(
    (process.env.ADMIN_EMAILS ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

/**
 * Should a newly-created user be an admin? Yes if listed in ADMIN_EMAILS.
 * Outside production the first user also becomes admin (dev bootstrap); in
 * production that would hand the platform to whoever signs up first.
 */
export function shouldBeAdmin(db: DB, email: string, isProd: boolean): boolean {
  if (adminEmails().has(email.toLowerCase())) return true;
  if (isProd) return false;
  const any = db.prepare('SELECT 1 FROM users WHERE is_admin = 1 LIMIT 1').get();
  return !any;
}

/** Ensure env-listed admins exist, and outside production at least one admin (run at startup). */
export function reconcileAdmins(db: DB, isProd: boolean) {
  const emails = [...adminEmails()];
  for (const e of emails) db.prepare('UPDATE users SET is_admin = 1 WHERE email = ?').run(e);
  const any = db.prepare('SELECT 1 FROM users WHERE is_admin = 1 LIMIT 1').get();
  if (!any && !isProd) {
    const first = db.prepare('SELECT id FROM users WHERE suspended_at IS NULL ORDER BY created_at LIMIT 1').get() as { id: string } | undefined;
    if (first) db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(first.id);
  }
}
