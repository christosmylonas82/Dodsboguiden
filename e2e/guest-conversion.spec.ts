import { expect, test } from '@playwright/test';
import { API_URL } from './playwright.config';
import { createGuestProject, db, dismissOverlays, guestStatCount, guestStorageKeys, startGuestFromLanding } from './helpers';

const email = `guest-e2e-${Date.now()}@example.invalid`;
const password = 'Gast-Konto-123!';

test.afterAll(async () => {
  const user = await db.user.findUnique({ where: { email }, select: { id: true } });
  if (user) {
    await db.project.deleteMany({ where: { ownerId: user.id } });
    await db.emailVerification.deleteMany({ where: { userId: user.id } });
    await db.authEvent.deleteMany({ where: { userId: user.id } });
    await db.user.delete({ where: { id: user.id } });
  }
  await db.$disconnect();
});

test('guest converts to an account: data moves to the account and local data is cleared', async ({ page }) => {
  await startGuestFromLanding(page);
  await createGuestProject(page, 'Konrad Konvertering');

  await page.getByRole('button', { name: 'Kontaktlista' }).first().click();
  await page.getByRole('button', { name: '+ Lägg till ny kontakt' }).click();
  await page.getByPlaceholder('Namn').fill('Klara Kontakt');
  await page.getByPlaceholder('Relation (t.ex. Barn, Advokat)').fill('Dotter');
  await page.getByRole('button', { name: '+ Lägg till', exact: true }).click();
  // Saved contacts render as editable rows.
  await expect(page.locator('table input').first()).toHaveValue('Klara Kontakt');
  await page.keyboard.press('Escape');

  // Convert: banner -> the normal, unchanged registration form.
  await page.getByRole('button', { name: 'Skapa konto för att spara' }).click();
  await expect(page).toHaveURL(/\/register$/);
  await page.locator('#firstName').fill('Gäst');
  await page.locator('#lastName').fill('Testsson');
  await page.locator('#registerEmail').fill(email);
  await page.locator('#registerPassword').fill(password);
  await page.locator('input[type="checkbox"]').check();
  await page.getByRole('button', { name: 'Skapa konto', exact: true }).click();
  await expect(page.getByText('Vi har skickat ett verifieringsmejl')).toBeVisible();

  // Registering alone must not move anything: the account isn't verified yet.
  const user = await db.user.findUniqueOrThrow({ where: { email } });
  expect(await db.project.count({ where: { ownerId: user.id } })).toBe(0);
  expect(await guestStorageKeys(page)).toContain('dodsbo-guest-id');

  // Existing email verification, as the user would click it in the mail.
  const verification = await db.emailVerification.findFirstOrThrow({ where: { userId: user.id, usedAt: null } });
  await page.goto(`${API_URL}/api/auth/verify?token=${verification.token}`);
  await expect(page).toHaveURL(/\/login\?emailVerified=1$/);

  const conversionsBefore = await guestStatCount('CONVERSION');
  await page.locator('#loginEmail').fill(email);
  await page.locator('#loginPassword').fill(password);
  await page.getByRole('button', { name: 'Logga in med Email' }).click();
  await dismissOverlays(page);

  await expect(page.getByText('Klart! Det du gjorde utan konto är nu sparat på ditt konto.')).toBeVisible();
  await expect(page.getByRole('link', { name: /Konrad Konvertering/ })).toBeVisible();
  await expect(page.getByText('Du använder DödsboGuiden utan konto.')).toHaveCount(0);

  // On the account, server-side.
  const projects = await db.project.findMany({
    where: { ownerId: user.id },
    include: { contacts: true, members: true, _count: { select: { tasks: true } } },
  });
  expect(projects).toHaveLength(1);
  expect(projects[0].deceasedName).toBe('Konrad Konvertering');
  expect(projects[0].contacts.map((c) => c.name)).toEqual(['Klara Kontakt']);
  expect(projects[0].members).toEqual([expect.objectContaining({ userId: user.id, role: 'ADMIN' })]);
  expect(projects[0]._count.tasks).toBeGreaterThan(20);

  // Local copy gone only now; the conversion was counted with a fresh token.
  expect(await guestStorageKeys(page)).toEqual([]);
  await expect.poll(() => guestStatCount('CONVERSION')).toBe(conversionsBefore + 1);
});
