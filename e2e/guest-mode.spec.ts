import { expect, test } from '@playwright/test';
import { API_URL, CLIENT_NO_KEY_URL } from './playwright.config';
import {
  createGuestProject,
  db,
  dismissOverlays,
  guestStatCount,
  guestStorageKeys,
  startGuestFromLanding,
} from './helpers';

test.afterAll(async () => {
  await db.$disconnect();
});

test('guest flow: landing → checklist, kept locally across reloads, no data sent to the API', async ({ page }) => {
  const apiDataCalls: string[] = [];
  page.on('request', (req) => {
    const url = req.url();
    if (url.startsWith(API_URL) && !url.includes('/api/stats/')) apiDataCalls.push(url);
  });

  const sessionsBefore = await guestStatCount('SESSION_START');
  await startGuestFromLanding(page);
  expect(await guestStatCount('SESSION_START')).toBe(sessionsBefore + 1);

  await createGuestProject(page, 'Gunnar Gästsson');
  await expect(page.getByText('Nästa steg').first()).toBeVisible();

  // The checklist itself: open the first phase and see real template tasks.
  await page.getByRole('link', { name: /Direkt efter dödsfall/ }).first().click();
  await dismissOverlays(page);
  await expect(page).toHaveURL(/\/direkt-efter-dodsfall$/);
  await expect(page.getByText('Säkra den avlidnes hem och tillhörigheter').first()).toBeVisible();

  const keys = await guestStorageKeys(page);
  expect(keys).toEqual(expect.arrayContaining(['dodsbo-guest-id']));
  expect(keys.some((k) => /^dodsbo-guest:[0-9a-f-]{36}$/.test(k))).toBe(true);

  await page.reload();
  await page.goto('/dashboard');
  await expect(page.getByRole('link', { name: /Gunnar Gästsson/ })).toBeVisible();

  expect(apiDataCalls).toEqual([]);
});

test('document upload and inviting family are locked in guest mode', async ({ page }) => {
  await startGuestFromLanding(page);
  await createGuestProject(page, 'Doris Dokument');
  await page.getByRole('button', { name: 'Dokument' }).first().click();
  await expect(page.getByRole('button', { name: 'Skapa konto för att ladda upp dokument' })).toBeVisible();
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Inviting needs an account: the guest is told up front, no email form.
  await page.getByRole('button', { name: 'Bjud in familjemedlem' }).click();
  await expect(page.getByText('Skapa ett konto för att bjuda in familjen')).toBeVisible();
  await expect(page.locator('#inviteEmail')).toHaveCount(0);
  await page.getByRole('button', { name: 'Skapa konto för att bjuda in' }).click();
  await expect(page).toHaveURL(/\/register$/);
});

test('a rejected bot check starts no session and records nothing', async ({ page }) => {
  // Tamper with the request so the real API sees no token, as a bot would.
  await page.route('**/api/stats/guest-session', (route) =>
    route.continue({ postData: JSON.stringify({ turnstileToken: '' }) }),
  );
  const sessionsBefore = await guestStatCount('SESSION_START');

  await page.goto('/');
  await dismissOverlays(page);
  const response = page.waitForResponse('**/api/stats/guest-session');
  await page.getByRole('button', { name: 'Prova utan konto' }).first().click();
  expect((await response).status()).toBe(403);

  await expect(page.getByRole('alert').first()).toContainText('Vi kunde inte starta gästläget just nu');
  await expect(page).toHaveURL(/\/$/);
  expect(await guestStorageKeys(page)).toEqual([]);
  expect(await guestStatCount('SESSION_START')).toBe(sessionsBefore);
});

test('a blocked Turnstile script shows an error and never falls back to unguarded access', async ({ page }) => {
  await page.route('https://challenges.cloudflare.com/**', (route) => route.abort());
  let statsCalled = false;
  page.on('request', (req) => {
    if (req.url().includes('/api/stats/guest-session')) statsCalled = true;
  });

  await page.goto('/login');
  await dismissOverlays(page);
  await page.getByRole('button', { name: 'Prova utan konto' }).click();

  await expect(page.getByRole('alert')).toContainText('Säkerhetskontrollen kunde inte laddas');
  await expect(page).toHaveURL(/\/login$/);
  expect(await guestStorageKeys(page)).toEqual([]);
  expect(statsCalled).toBe(false);
});

test('without a site key the guest button is disabled (fail closed)', async ({ page }) => {
  const outbound: string[] = [];
  page.on('request', (req) => {
    if (/challenges\.cloudflare\.com|\/api\/stats\//.test(req.url())) outbound.push(req.url());
  });

  await page.goto(`${CLIENT_NO_KEY_URL}/login`);
  await dismissOverlays(page);
  const button = page.getByRole('button', { name: 'Prova utan konto' });
  await expect(button).toBeDisabled();
  await expect(page.getByText('Gästläget är tillfälligt otillgängligt.')).toBeVisible();

  await button.click({ force: true });
  expect(await guestStorageKeys(page)).toEqual([]);
  expect(outbound).toEqual([]);
});
