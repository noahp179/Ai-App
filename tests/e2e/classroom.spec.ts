import { chromium, expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import path from 'node:path';
import { startKit, type Kit } from '../integration/classroom-kit';

// TeachAID in a real browser: whatever goes wrong, typed work comes back. Needs `npm run classroom:build` first.
let kit: Kit;
let base = '';
let browser: Browser;
let ctx: BrowserContext;
let page: Page;

test.beforeAll(async () => {
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
test.afterAll(() => browser.close());
test.beforeEach(async () => {
  kit = await startKit(new Date().toISOString(), path.resolve('dist/classroom-web'));
  base = kit.base;
  ctx = await browser.newContext({ timezoneId: 'America/Toronto', locale: 'en-CA' });
  page = await ctx.newPage();
});
test.afterEach(async () => {
  await ctx.close();
  await kit.close();
});

const signIn = async (email: string, password = 'password1') => {
  await page.getByLabel('Email').fill(email);
  await page.locator('input[autocomplete="current-password"]').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
};
/** Skips the first-visit tour, which these tests aren't about. */
const quiet = async (token: string) => {
  await kit.call('POST', '/onboarding/welcome', token, { skipped: true, answers: {} }).catch(() => {});
};
const open = async (hash: string) => {
  await page.goto(`${base}/${hash}`);
};
const essay = { questions: [{ type: 'long', prompt: 'Explain A', answer: 'x', points: 4 }, { type: 'long', prompt: 'Explain B', answer: 'x', points: 4 }], dueAt: new Date(Date.now() + 864e5).toISOString() };
const first = () => page.getByLabel('Answer to question 1');
const saved = async (aid: string) => (await kit.call<{ submission: { answers: Record<string, string> } }>('GET', `/assignments/${aid}`, kit.ava)).submission.answers;

test('a student keeps their answers when the internet drops, the sign-in runs out or two tabs are open', async () => {
  await quiet(kit.ava);
  const aid = await kit.assign(essay);
  await kit.call('POST', `/assignments/${aid}/start`, kit.ava);
  await open('#/');
  await signIn('ava@x.test');
  await expect(page.getByRole('heading', { name: /Hi, Ava/ })).toBeVisible();

  await open(`#/assignment/${aid}`);
  await expect(first()).toBeVisible();
  await ctx.setOffline(true);
  await first().fill('Written with no internet');
  await page.getByRole('button', { name: 'Turn in', exact: true }).click();
  await page.getByRole('button', { name: 'Turn it in' }).click();
  await expect(page.getByText(/isn’t turned in yet/)).toBeVisible();
  await ctx.setOffline(false);
  await expect.poll(async () => Object.values(await saved(aid)), { timeout: 15_000 }).toContain('Written with no internet');

  const tab = await ctx.newPage();
  await tab.goto(`${base}/#/assignment/${aid}`);
  await tab.getByLabel('Answer to question 2').fill('From the second tab');
  await first().fill('Written with no internet, then more');
  await expect.poll(async () => Object.values(await saved(aid)).sort(), { timeout: 15_000 }).toEqual(['From the second tab', 'Written with no internet, then more']);
  // The next save here brings in what the other tab wrote.
  await first().press('End');
  await first().pressSequentially('!');
  await expect(page.getByLabel('Answer to question 2')).toHaveValue('From the second tab', { timeout: 10_000 });
  await tab.close();

  await first().fill('Typed as the sign-in ran out');
  kit.srv.db.run('DELETE FROM sessions WHERE user_id = ?', [kit.ids.ava]);
  await expect(page.getByText(/You were signed out/)).toBeVisible({ timeout: 15_000 });
  await signIn('ava@x.test');
  await expect(first()).toHaveValue('Typed as the sign-in ran out');
});

test('a teacher gets back an assignment, a post and a grade comment they had not saved', async () => {
  await quiet(kit.teacher);
  const aid = await kit.assign(essay);
  await kit.handIn(kit.ava, aid, {});
  await kit.handIn(kit.liam, aid, {});
  await open('#/');
  await signIn('b@x.test');
  await expect(page.getByRole('heading', { name: /Mr\. B/ })).toBeVisible();

  await open(`#/new-assignment/${kit.classId}`);
  await page.getByLabel('Title').fill('Half an hour of work');
  await page.getByLabel('Question 1', { exact: true }).fill('My long question');
  await page.reload();
  await expect(page.getByLabel('Title')).toHaveValue('Half an hour of work');
  await expect(page.getByLabel('Question 1', { exact: true })).toHaveValue('My long question');
  await expect(page.getByText(/We kept what you hadn’t saved/)).toBeVisible();

  await open(`#/class/${kit.classId}/stream`);
  const post = page.locator('main textarea').first();
  await post.fill('A long announcement');
  await open('#/calendar');
  await open(`#/class/${kit.classId}/stream`);
  await expect(post).toHaveValue('A long announcement');

  await open(`#/work/${aid}/${kit.ids.ava}`);
  await page.getByLabel('Comment for the student').fill('Lovely detail about leaves');
  await page.getByRole('button', { name: /^Next student/ }).click();
  await expect(page.getByRole('heading', { name: 'Liam Roy' })).toBeVisible();
  await expect(page.getByLabel('Comment for the student')).toHaveValue('');
  await page.getByRole('button', { name: /Previous student/ }).click();
  await expect(page.getByLabel('Comment for the student')).toHaveValue('Lovely detail about leaves');
});
