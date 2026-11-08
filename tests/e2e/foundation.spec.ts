import { expect, test } from '@playwright/test';

test('loads the PlanPal web foundation in a real browser', async ({ page }) => {
  await page.goto('/');

  await expect(page).toHaveTitle('Plan Pal');
  await expect(page.getByRole('heading', { name: 'Plan Pal' })).toBeVisible();
  await expect(page.getByText('Your planning workspace is getting ready.')).toBeVisible();
});

test('offers a recovery path for an unknown route', async ({ page }) => {
  await page.goto('/missing-page');

  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await page.getByRole('link', { name: 'Return to Plan Pal' }).click();
  await expect(page).toHaveURL('http://127.0.0.1:5173/');
  await expect(page.getByRole('heading', { name: 'Plan Pal' })).toBeVisible();
});
