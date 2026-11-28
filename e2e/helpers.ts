import path from 'node:path';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { expect, type Page } from '@playwright/test';

// The tests read the same database the API under test uses (server/.env).
dotenv.config({ path: path.resolve(__dirname, '../server/.env'), quiet: true });
export const db = new PrismaClient();

export async function guestStatCount(eventType: 'SESSION_START' | 'CONVERSION') {
  return db.guestStat.count({ where: { eventType } });
}

/** Closes the cookie banner and first-visit dialogs that would cover the page. */
export async function dismissOverlays(page: Page) {
  for (const name of ['Stäng', 'Hoppa över']) {
    const button = page.getByRole('button', { name, exact: true }).first();
    if (await button.isVisible().catch(() => false)) await button.click();
  }
}

export async function startGuestFromLanding(page: Page) {
  await page.goto('/');
  await dismissOverlays(page);
  await page.getByRole('button', { name: 'Prova utan konto' }).first().click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByText('Du använder DödsboGuiden utan konto.')).toBeVisible();
  await dismissOverlays(page);
}

export async function createGuestProject(page: Page, deceasedName: string) {
  await page.getByRole('button', { name: 'Skapa dödsbo' }).click();
  await page.locator('#deceasedName').fill(deceasedName);
  const submit = page.locator('form button[type="submit"]');
  await submit.click();
  // Without a date of death the form asks for a second click to confirm.
  if (await page.getByText('Tryck igen på "Skapa dödsbo"').isVisible().catch(() => false)) await submit.click();
  await expect(page).toHaveURL(/\/projects\/[^/]+\/dashboard$/);
  // A new user's first project opens the guided tour shortly after load.
  await page.getByRole('button', { name: 'Hoppa över' }).click({ timeout: 5000 }).catch(() => {});
  await dismissOverlays(page);
  await expect(page.getByRole('heading', { name: new RegExp(deceasedName) }).first()).toBeVisible();
}

export async function guestStorageKeys(page: Page): Promise<string[]> {
  return page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('dodsbo-guest')));
}
