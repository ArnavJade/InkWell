/**
 * Inkwell M2 end-to-end flows. Every test is self-contained: users and
 * documents are seeded through the API, then driven through the real UI.
 * Server :4300 (fresh data dir, mock AI) + Vite :5300 — see playwright.config.ts.
 */
import { test, expect, type Browser, type Page } from '@playwright/test';
import fs from 'node:fs';

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
  'base64',
);

let seq = 0;
const uniqueEmail = (tag: string) => `${tag}-${Date.now()}-${++seq}@e2e.test`;

async function newUser(browser: Browser, name: string, fixedEmail?: string) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  const email = fixedEmail ?? uniqueEmail(name.toLowerCase().replace(/\W+/g, ''));
  const res = await page.request.post('/api/auth/register', { data: { name, email, password: 'password123' } });
  expect(res.ok(), await res.text()).toBeTruthy();
  const { user } = (await res.json()) as { user: { id: string; isAdmin?: boolean } };
  return { context, page, email, user };
}

async function newDoc(page: Page, title = 'E2E document') {
  const res = await page.request.post('/api/docs', { data: { title } });
  expect(res.ok()).toBeTruthy();
  return ((await res.json()) as { id: string }).id;
}

async function openEditor(page: Page, id: string) {
  await page.goto(`/d/${id}`);
  await expect(page.locator('.ProseMirror')).toBeVisible({ timeout: 20_000 });
}

async function download(page: Page, label: RegExp) {
  await page.locator('.ink-menubar__trigger', { hasText: 'File' }).click();
  await page.getByRole('menuitem', { name: /Download/ }).hover();
  const pending = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: label }).click();
  const dl = await pending;
  return { name: dl.suggestedFilename(), body: fs.readFileSync((await dl.path())!) };
}

test('editor: register via UI, create doc, format, upload image, persists after reload', async ({ page }) => {
  // Register through the real form (first user in a fresh data dir becomes admin).
  await page.goto('/register');
  await page.getByLabel('Name').fill('E2E Writer');
  await page.getByLabel('Email').fill(uniqueEmail('writer'));
  await page.getByLabel('Password', { exact: true }).fill('password123');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/$/);

  await page.getByRole('button', { name: /New document/ }).first().click();
  await expect(page).toHaveURL(/\/d\/[\w-]+/);
  const editor = page.locator('.ProseMirror');
  await expect(editor).toHaveAttribute('contenteditable', 'true', { timeout: 20_000 });

  await editor.click();
  await page.keyboard.type('Hello Inkwell');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Second paragraph.');

  // Bold via toolbar, heading via shortcut.
  await page.locator('.ProseMirror p').nth(1).click({ clickCount: 3 });
  await page.getByRole('button', { name: 'Bold' }).first().click();
  await expect(page.locator('.ProseMirror strong')).toHaveText('Second paragraph.');
  await page.locator('.ProseMirror p').first().click();
  await page.keyboard.press('Control+Alt+1');
  await expect(page.locator('.ProseMirror h1')).toHaveText('Hello Inkwell');

  // Slash command → table.
  await page.locator('.ProseMirror p').last().click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/table');
  await expect(page.locator('.ink-suggest')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.locator('.ProseMirror table')).toBeVisible();

  // Image upload through Insert → Image → Upload from computer.
  await page.locator('.ProseMirror h1').click();
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.ink-menubar__trigger', { hasText: 'Insert' }).click();
  await page.getByRole('menuitem', { name: /^Image/ }).hover();
  await page.getByRole('menuitem', { name: /Upload from computer/ }).first().click();
  await (await chooser).setFiles({ name: 'dot.png', mimeType: 'image/png', buffer: PNG_1PX });
  await expect(page.locator('.ProseMirror img').first()).toHaveAttribute('src', /\/api\/media\//, { timeout: 15_000 });

  await expect(page.getByText('Saved to Inkwell')).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(2500); // let the server debounce-persist
  await page.reload();
  await expect(page.locator('.ProseMirror h1')).toHaveText('Hello Inkwell', { timeout: 20_000 });
  await expect(page.locator('.ProseMirror strong')).toBeVisible();
  await expect(page.locator('.ProseMirror table')).toBeVisible();
  await expect(page.locator('.ProseMirror img').first()).toHaveAttribute('src', /\/api\/media\//);
});

test('export: PDF, DOCX, EPUB, Markdown, HTML and TXT download from the File menu', async ({ browser }) => {
  const owner = await newUser(browser, 'Exporter');
  const id = await newDoc(owner.page, 'Export test');
  await openEditor(owner.page, id);
  await owner.page.locator('.ProseMirror').click();
  await owner.page.keyboard.type('Exported content');
  await expect(owner.page.getByText('Saved to Inkwell')).toBeVisible({ timeout: 15_000 });
  await owner.page.waitForTimeout(2500);

  const docx = await download(owner.page, /Microsoft Word/);
  expect(docx.name).toMatch(/\.docx$/);
  expect(docx.body.subarray(0, 2).toString('latin1')).toBe('PK');
  expect(docx.body.length).toBeGreaterThan(1000);

  const epub = await download(owner.page, /EPUB/);
  expect(epub.name).toMatch(/\.epub$/);
  expect(epub.body.subarray(0, 2).toString('latin1')).toBe('PK');

  for (const [label, ext] of [[/Markdown/, 'md'], [/Web page/, 'html'], [/Plain text/, 'txt']] as const) {
    const f = await download(owner.page, label);
    expect(f.name).toMatch(new RegExp(`\\.${ext}$`));
    expect(f.body.toString('utf8')).toContain('Exported content');
  }

  // PDF: real file when Chromium is available, otherwise the server answers 501 {fallback:'print'}.
  const probe = await owner.page.request.get(`/api/docs/${id}/export?format=pdf`);
  if (probe.status() === 501) {
    expect(await probe.json()).toMatchObject({ fallback: 'print' });
  } else {
    const pdf = await download(owner.page, /PDF/);
    expect(pdf.name).toMatch(/\.pdf$/);
    expect(pdf.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  }
  await owner.context.close();
});

test('sharing: link visitor gets viewer, requests edit, owner approves, visitor edits live', async ({ browser }) => {
  const owner = await newUser(browser, 'Owner');
  const visitor = await newUser(browser, 'Visitor');
  const id = await newDoc(owner.page, 'Shared doc');
  await openEditor(owner.page, id);
  await owner.page.locator('.ProseMirror').click();
  await owner.page.keyboard.type('Owner text');

  // Owner sets "Anyone with the link" → Viewer.
  const link = await owner.page.request.put(`/api/docs/${id}/link`, { data: { role: 'viewer' } });
  expect(link.ok()).toBeTruthy();

  // Visitor opens the link under their own account: read-only.
  await openEditor(visitor.page, id);
  await expect(visitor.page.locator('.ProseMirror')).toContainText('Owner text', { timeout: 15_000 });
  await expect(visitor.page.locator('.ProseMirror')).toHaveAttribute('contenteditable', 'false');

  // Visitor requests edit access through the UI.
  await visitor.page.getByRole('button', { name: 'Request edit access' }).click();
  await visitor.page.getByLabel('Message to the owner').fill('May I edit?');
  await visitor.page.getByRole('button', { name: 'Send request' }).click();
  await expect(visitor.page.getByRole('button', { name: 'Edit access requested' })).toBeVisible();

  // Owner sees the pending request and approves it as editor.
  const requests = await owner.page.request.get(`/api/docs/${id}/access-requests`);
  const [req] = (await requests.json()) as Array<{ id: string; role: string }>;
  expect(req?.role).toBe('editor');
  const approve = await owner.page.request.patch(`/api/docs/${id}/access-requests/${req!.id}`, { data: { approve: true, role: 'editor' } });
  expect(approve.ok()).toBeTruthy();

  // Visitor's open tab upgrades without reload; edits sync to the owner.
  await expect(visitor.page.locator('.ProseMirror')).toHaveAttribute('contenteditable', 'true', { timeout: 15_000 });
  await visitor.page.locator('.ProseMirror p').first().click();
  await visitor.page.keyboard.press('End');
  await visitor.page.keyboard.type(' + visitor');
  await expect(owner.page.locator('.ProseMirror')).toContainText('+ visitor', { timeout: 10_000 });

  // Revocation downgrades live.
  const revoke = await owner.page.request.put(`/api/docs/${id}/link`, { data: { role: null } });
  expect(revoke.ok()).toBeTruthy();
  const del = await owner.page.request.patch(`/api/docs/${id}/sharing/${visitor.user.id}`, { data: { role: null } });
  expect(del.ok()).toBeTruthy();
  // With no grant and no link the visitor has no access at all: the open tab drops to the access gate (as in Docs).
  await expect(visitor.page.getByRole('heading', { name: 'You need access' })).toBeVisible({ timeout: 15_000 });
  await expect(visitor.page.locator('.ProseMirror')).toHaveCount(0);
  await owner.context.close();
  await visitor.context.close();
});

test('admin: suspends a user (sessions die), and cannot open a private document', async ({ browser }) => {
  // playwright.config.ts sets ADMIN_EMAILS=e2e-admin@e2e.test, so this account is an admin regardless of test order.
  const admin = await newUser(browser, 'Admin', 'e2e-admin@e2e.test');
  expect(admin.user.isAdmin).toBe(true);
  const target = await newUser(browser, 'Target');
  const privateId = await newDoc(target.page, 'Private notes');

  // Admin cannot open content of an unshared document.
  const peek = await admin.page.request.get(`/api/docs/${privateId}`);
  expect(peek.status()).toBe(404);

  // Admin console lists the user; suspend through the API used by the console.
  await admin.page.goto('/admin');
  await expect(admin.page.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible();
  await admin.page.getByRole('link', { name: 'Users' }).click();
  await expect(admin.page.getByText(target.email).first()).toBeVisible();
  const suspend = await admin.page.request.patch(`/api/admin/users/${target.user.id}`, { data: { suspended: true } });
  expect(suspend.ok(), await suspend.text()).toBeTruthy();

  // Suspended user's session is dead: the app sends them to /login.
  await target.page.goto(`/d/${privateId}`);
  await expect(target.page).toHaveURL(/\/login/, { timeout: 10_000 });

  // Every admin action is audited.
  const audit = await admin.page.request.get('/api/admin/audit');
  const entries = ((await audit.json()) as { items: Array<{ action: string }> }).items;
  expect(entries.some((e) => e.action === 'user.suspend')).toBeTruthy();
  await admin.context.close();
  await target.context.close();
});
