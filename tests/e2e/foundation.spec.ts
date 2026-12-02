import { expect, test } from '@playwright/test';

test('loads the shared shell and its connected sign-in screen', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/today$/);
  await page.goto('/sign-in');
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect(page.getByLabel('Email address')).toBeVisible();
});
test('offers a recovery path for an unknown route', async ({ page }) => {
  await page.goto('/missing-page');
  await expect(page.getByRole('heading', { name:'Page not found' })).toBeVisible();
  await page.getByRole('link',{name:'Open Today'}).click();
  await expect(page).toHaveURL(/\/today$/);
});
test('offers registration and password recovery', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  async function expectInputsFit() {
    await expect(page.getByLabel('Email address')).toBeVisible();
    const inputsFit = await page.locator('.identity-panel label > input').evaluateAll(inputs =>
      inputs.length > 0 && inputs.every(input => {
        const field = input.getBoundingClientRect();
        const label = input.parentElement!.getBoundingClientRect();
        return field.left >= label.left && field.right <= label.right + 0.5;
      }));
    expect(inputsFit).toBe(true);
  }
  await page.goto('/sign-in');
  await expectInputsFit();
  await page.getByRole('button',{name:'Create an account',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Create your account'})).toBeVisible();
  await expectInputsFit();
  await page.getByRole('button',{name:'Back to sign in'}).click();
  await page.getByRole('button',{name:'Forgot password?'}).click();
  await expect(page.getByRole('heading',{name:'Reset your password'})).toBeVisible();
});
