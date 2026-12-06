import { test, expect } from '@playwright/test';

// The confirm dialog opens on top of the modal Held sales dialog, which disables
// pointer events on everything outside its own layer. APIs are mocked: only the
// layering is under test, so no database or seeded login is needed.
const user = { id: 7, username: 'held-e2e', name: 'Held E2E', role: 'admin' };
const heldRow = { id: 501, sale_number: 'HOLD-501', grand_total: 200, item_count: 1, cashier_name: 'Held E2E', held_at: '2026-01-01T00:00:00Z', customer_name: null };
const heldSale = {
  ...heldRow, customer_id: null, discount_amount: 0, notes: null,
  lines: [{ variant_id: 2, product_name_snapshot: 'Held item', variant_name_snapshot: '', sku_snapshot: 'H', quantity: 1, unit_price: 200, discount_amount: 0, serial_numbers: [] }],
};
const cartLine = { local_id: 'cart-line', variant_id: 1, name: 'Cart item', variant_name: '', sku: 'C', quantity: 1, unit_price: 100, discount_amount: 0, tracking_mode: 'none', serial_numbers: [] };

test.describe('held sales confirm dialog', () => {
  let cancelCalls;

  test.beforeEach(async ({ page }) => {
    cancelCalls = 0;
    await page.addInitScript(({ user, cartLine }) => {
      localStorage.setItem('pos_token', 'mock-token');
      localStorage.setItem('pos_user', JSON.stringify(user));
      if (!sessionStorage.getItem('commerce-cart-' + user.id)) {
        sessionStorage.setItem('commerce-cart-' + user.id, JSON.stringify({ cart: [cartLine], customer: null, discountAmount: 0 }));
      }
    }, { user, cartLine });
    await page.route('**/api/**', (route) => {
      const { pathname } = new URL(route.request().url());
      const json = (body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
      if (pathname === '/api/auth/verify') return json({ valid: true });
      if (pathname === '/api/auth/capabilities') return json({ role: 'admin', capabilities: {} });
      if (pathname.includes('business-days')) return json({ activeSession: { id: 1 } });
      if (pathname === '/api/admin/retail-sales') return json({ retail_sales: [heldRow] });
      if (pathname === '/api/admin/retail-sales/501/cancel') { cancelCalls += 1; return json({ ok: true }); }
      if (pathname === '/api/admin/retail-sales/501') return json({ retail_sale: heldSale });
      if (pathname.includes('commerce/search')) return json({ groups: [{ results: [] }] });
      return json({});
    });
    await page.goto('/cashier/billing');
    await page.getByRole('button', { name: /^Held \(1\)/ }).locator('visible=true').first().click({ timeout: 60_000 });
  });

  test('confirm replaces the cart; cancel and Escape keep it and the held list', async ({ page }) => {
    const heldList = page.getByRole('heading', { name: 'Held sales' });
    const confirmTitle = page.getByRole('heading', { name: 'Replace current cart?' });
    const resume = page.getByRole('button', { name: 'Resume' });

    await resume.click();
    await expect(page.getByText('Hold the current cart first if you need to keep it.')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click({ timeout: 5_000 });
    await expect(confirmTitle).toBeHidden();
    await expect(heldList).toBeVisible();

    await resume.click();
    await expect(confirmTitle).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(confirmTitle).toBeHidden();
    await expect(heldList).toBeVisible();

    await resume.click();
    await page.getByRole('button', { name: 'Confirm', exact: true }).click({ timeout: 5_000 });
    await expect(heldList).toBeHidden();
    await expect(page.getByText(/^Resumed HOLD-501/)).toBeVisible();
    await expect.poll(() => page.evaluate((id) => JSON.parse(sessionStorage.getItem('commerce-cart-' + id)).cart.map((line) => line.name), user.id)).toEqual(['Held item']);
    await expect.poll(() => page.evaluate(() => document.body.style.pointerEvents)).not.toBe('none');
  });

  test('deleting a held sale from the list confirms and posts the cancel', async ({ page }) => {
    await page.getByRole('button', { name: 'Cancel held sale HOLD-501' }).click();
    await expect(page.getByRole('heading', { name: 'Cancel held sale?' })).toBeVisible();
    await page.getByRole('button', { name: 'Confirm', exact: true }).click({ timeout: 5_000 });
    await expect.poll(() => cancelCalls).toBe(1);
  });
});
