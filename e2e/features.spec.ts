/**
 * Session-6 regressions: AI quick actions / palette / chat, Title + Subtitle +
 * live table of contents, comment anchors (Yjs relative positions) and the
 * Special characters dialog. Mock AI provider (see playwright.config.ts).
 */
import { test, expect, type Browser, type Page } from '@playwright/test';

let seq = 0;
async function setup(browser: Browser, text: string) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const email = `feat-${Date.now()}-${++seq}@e2e.test`;
  const res = await page.request.post('/api/auth/register', { data: { name: 'Feat User', email, password: 'password123' } });
  expect(res.ok()).toBeTruthy();
  const { user } = (await res.json()) as { user: { id: string } };
  const { id } = (await (await page.request.post('/api/docs', { data: { title: 'Features' } })).json()) as { id: string };
  await page.goto(`/d/${id}`);
  const pm = page.locator('.ProseMirror');
  await expect(pm).toBeVisible({ timeout: 20_000 });
  await pm.click();
  await page.keyboard.type(text);
  return { page, pm, id, user, errors };
}

const card = (page: Page, label: RegExp) => page.getByRole('region', { name: label });

test('AI: bubble action uses shared ids, palette custom prompt, suggest as real user, chat streams into the panel', async ({ browser }) => {
  const { page, pm, user, errors } = await setup(browser, 'i think teh fox is quick.');
  await pm.locator('p').first().click({ clickCount: 3 });
  await page.getByRole('button', { name: 'AI actions' }).click();
  await page.getByRole('menuitem', { name: 'Fix spelling & grammar' }).click();
  await card(page, /Fix spelling/).getByRole('button', { name: 'Replace' }).click();
  await expect(pm).toContainText('I think the fox');

  // custom prompt goes through the palette (no window.prompt)
  page.on('dialog', () => {
    throw new Error('window.prompt/alert must not be used');
  });
  await pm.locator('p').first().click({ clickCount: 3 });
  await page.keyboard.press('Control+j');
  const box = page.getByRole('combobox', { name: /Ask AI/ });
  await box.fill('Make it formal');
  await box.press('ArrowUp');
  await box.press('Enter');
  await card(page, /Make it formal/).getByRole('button', { name: 'Suggest' }).click();
  await expect(pm.locator('ins[data-suggestion]').first()).toHaveAttribute('data-author-id', user.id);

  await page.locator('.ink-menubar__trigger', { hasText: 'Tools' }).click();
  await page.getByRole('menuitem', { name: 'Chat about this document' }).click();
  const panel = page.getByRole('region', { name: 'Chat with AI' });
  await panel.getByRole('textbox', { name: 'Message' }).fill('What is this about? <img src=x>');
  await panel.getByRole('textbox', { name: 'Message' }).press('Enter');
  await expect(panel.getByRole('button', { name: 'Insert' })).toBeVisible();
  await expect(panel.locator('.ink-ai-chat-panel__message--assistant')).toHaveCount(1);
  await expect(panel.locator('img')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Title, Subtitle and a live table of contents persist and export', async ({ browser }) => {
  const { page, pm, id } = await setup(browser, '/title');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Annual Plan');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/subtitle');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Draft');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/toc');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/heading');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Goals');
  await expect(pm.locator('p.ink-title')).toHaveText('Annual Plan');
  await expect(pm.locator('p.ink-subtitle')).toHaveText('Draft');
  await expect(pm.locator('nav.ink-toc').getByRole('link', { name: 'Goals' })).toBeVisible();
  await expect
    .poll(async () => (await page.request.get(`/api/docs/${id}/export?format=md`)).text(), { timeout: 10_000 })
    .toMatch(/# Annual Plan[\s\S]*\*Draft\*[\s\S]*\[Goals\]\(#goals\)/);
});

test('comments are anchored in the document; special characters insert from the dialog', async ({ browser }) => {
  const { page, pm, id } = await setup(browser, 'Anchor this word');
  await pm.locator('p').first().dblclick();
  await page.keyboard.press('Control+Alt+m');
  const ta = page.getByRole('combobox', { name: 'Comment' });
  await ta.fill('Needs a source');
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(pm.locator('[data-comment-id]')).toHaveCount(1);
  const threads = (await (await page.request.get(`/api/docs/${id}/comments`)).json()) as { id: string }[];
  await expect(pm.locator(`[data-comment-id="${threads[0]!.id}"]`)).toBeVisible();

  await pm.click();
  await page.keyboard.press('End');
  await page.locator('.ink-menubar__trigger', { hasText: 'Insert' }).click();
  await page.getByRole('menuitem', { name: 'Special characters' }).click();
  const dlg = page.getByRole('dialog', { name: 'Special characters' });
  await dlg.getByRole('textbox', { name: 'Search' }).fill('euro');
  await dlg.getByRole('textbox', { name: 'Search' }).press('Enter');
  await page.keyboard.press('Escape');
  await expect(pm).toContainText('€');
});
