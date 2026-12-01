import { expect, test, type Page } from '@playwright/test';
import { netWorthValue, onboard, typeAmount, autoConfirm } from './helpers';

test.beforeEach(async ({ page }) => autoConfirm(page));

/**
 * v1.3.0 "Going out": Home 500 → take 150 → spend 40 + 30 while out → home with 60 counted
 * (Rs 20 unaccounted, logged as Untracked cash) → history. Net worth only moves by what was spent.
 * With SHOTS=1 it also saves screenshots to screenshots/<scheme>/v130-*.png in light and dark.
 */

const SHOTS = !!process.env.SHOTS;

async function shot(page: Page, scheme: string, name: string) {
  if (!SHOTS) return;
  const dialogs = page.getByRole('dialog');
  const n = await dialogs.count();
  if (n) await expect(dialogs.nth(n - 1).getByRole('button').first()).toBeInViewport({ ratio: 1, timeout: 4000 }).catch(() => undefined);
  await page.waitForTimeout(n ? 700 : 500);
  await page.screenshot({ path: `screenshots/${scheme}/${name}.png` });
}

const cashSplit = (page: Page) => page.getByTestId('cash-split');

async function spend(page: Page, amount: string, category: string) {
  const outside = page.getByRole('region', { name: 'Outside' });
  await outside.getByRole('button', { name: 'Add expense' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add transaction' });
  await expect(sheet.getByTestId('outing-tag')).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Account' })).toContainText('Cash in wallet');
  await typeAmount(page, amount);
  await sheet.getByRole('radio', { name: category }).click();
  await sheet.getByRole('button', { name: 'Save', exact: true }).last().click();
  await expect(sheet).toBeHidden();
}

async function flow(page: Page, scheme: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: scheme });
  await onboard(page, { name: 'Cash', balance: '500' });
  const prompt = page.getByRole('region', { name: 'Your name' });
  await prompt.getByPlaceholder('Your name').fill('Rishab');
  await prompt.getByRole('button', { name: 'Save' }).click();
  const before = await netWorthValue(page);

  // idle: Home vs Wallet
  await expect(cashSplit(page)).toContainText('Home');
  await expect(cashSplit(page).getByRole('button', { name: 'Home cash' })).toContainText('Rs 500');
  await expect(cashSplit(page).getByRole('button', { name: 'Wallet cash' })).toContainText('Rs 0');
  await page.getByTestId('cash-card').scrollIntoViewIfNeeded();
  await shot(page, scheme, 'v130-01-home-idle');

  // start: more than home is refused with a clear warning
  await page.getByRole('button', { name: 'Going out' }).click();
  const start = page.getByRole('dialog', { name: 'Going out' });
  await expect(start.getByText('How much are you taking?')).toBeVisible();
  await typeAmount(page, '600');
  await expect(start.getByRole('alert')).toContainText('more than the Rs 500 at home');
  await expect(start.getByRole('button', { name: 'Start', exact: true })).toBeDisabled();
  for (let i = 0; i < 3; i++) await start.getByRole('button', { name: 'Delete' }).click();
  await start.getByRole('button', { name: 'Rs 100', exact: true }).click();
  await typeAmount(page, ''); // no-op, keeps the chip value
  for (let i = 0; i < 3; i++) await start.getByRole('button', { name: 'Delete' }).click();
  await typeAmount(page, '150');
  await start.getByLabel('Where to').fill('Thamel with friends');
  await shot(page, scheme, 'v130-02-start-sheet');
  await start.getByRole('button', { name: 'Take Rs 150' }).click();
  await expect(start).toBeHidden();

  // outside: the banner, two expenses tagged to the outing
  const outside = page.getByRole('region', { name: 'Outside' });
  await expect(outside).toBeVisible();
  await expect(outside.getByTestId('outside-wallet')).toHaveAttribute('data-value', '15000');
  await spend(page, '40', 'Food');
  await spend(page, '30', 'Transport');
  await expect(outside.getByTestId('outside-spent')).toHaveAttribute('data-value', '7000');
  await expect(outside.getByTestId('outside-wallet')).toHaveAttribute('data-value', '8000');
  expect(await netWorthValue(page)).toBe(before - 7000);
  await outside.scrollIntoViewIfNeeded();
  await shot(page, scheme, 'v130-03-outside-banner');

  // end with only 60 in the wallet: Rs 20 unaccounted, logged as an expense by default
  await outside.getByRole('button', { name: 'I’m home' }).click();
  const end = page.getByRole('dialog', { name: "I'm home" });
  await expect(end.getByLabel('Left in wallet')).toHaveValue('80');
  await end.getByLabel('Left in wallet').fill('60');
  await expect(end.getByTestId('outing-diff')).toContainText('Rs 20 unaccounted');
  await expect(end.getByRole('tab', { name: 'Log as expense' })).toHaveAttribute('aria-selected', 'true');
  await expect(end.getByLabel('Category')).toHaveValue('');
  await expect(end.getByText(/Rs 60 goes back home/)).toBeVisible();
  await shot(page, scheme, 'v130-04-end-sheet-difference');
  await end.getByRole('button', { name: 'I’m home' }).click();

  // summary
  const summary = page.getByRole('dialog', { name: 'Outing summary' });
  await expect(summary.getByText('Welcome Home')).toBeVisible();
  await expect(summary.getByTestId('outing-spent')).toHaveAttribute('data-value', '7000');
  await expect(summary.getByTestId('outing-summary')).toContainText('Unaccounted');
  await expect(summary.getByText('Untracked cash')).toBeVisible();
  await shot(page, scheme, 'v130-05-summary');
  await summary.getByRole('button', { name: 'Done' }).click();

  // back home: 500 − 150 + 60, wallet empty; net worth fell by 40 + 30 + 20
  await expect(cashSplit(page).getByRole('button', { name: 'Home cash' })).toContainText('Rs 410');
  await expect(cashSplit(page).getByRole('button', { name: 'Wallet cash' })).toContainText('Rs 0');
  await expect.poll(() => netWorthValue(page)).toBe(before - 9000);

  // history from Money → Cash → Outings
  await page.getByRole('tab', { name: 'Money' }).click();
  await page.getByRole('button', { name: /^Outings/ }).click();
  const hist = page.getByRole('dialog', { name: 'Outings' });
  await expect(hist.getByRole('button', { name: /Rs 20 untracked/ })).toBeVisible();
  await shot(page, scheme, 'v130-06-history');
  await hist.getByRole('button', { name: 'Done' }).click();

  // the audit shows the Going out section
  await page.getByRole('tab', { name: 'Audit' }).click();
  await expect(page.getByText(/Spent outside · 1 outing/)).toBeVisible();
  if (SHOTS) {
    await page.getByText(/Spent outside · 1 outing/).scrollIntoViewIfNeeded();
    await shot(page, scheme, 'v130-07-audit');
  }
}

test('going out: take cash, spend while out, come home with less; Home, Wallet, net worth and audit add up', async ({ page }) => {
  test.setTimeout(150_000);
  await flow(page, 'light');
});

test('a mistaken outing can be discarded; deleting the start transfer is blocked', async ({ page }) => {
  test.setTimeout(90_000);
  await onboard(page, { name: 'Cash', balance: '500' });
  await page.getByRole('region', { name: 'Your name' }).getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('button', { name: 'Going out' }).click();
  const start = page.getByRole('dialog', { name: 'Going out' });
  await typeAmount(page, '200');
  await start.getByRole('button', { name: 'Take Rs 200' }).click();
  await expect(cashSplit(page)).toBeHidden();

  // the transfer row can't be swiped away: it started the outing
  await page.getByRole('button', { name: /^Edit Cash at home → Cash in wallet/ }).click();
  const edit = page.getByRole('dialog', { name: 'Add transaction' });
  await edit.getByRole('button', { name: 'Delete transaction' }).click();
  await expect(page.getByText('This transfer started your outing. To undo it, discard the outing.')).toBeVisible();
  await edit.getByRole('button', { name: 'Cancel' }).click();

  await page.getByRole('region', { name: 'Outside' }).getByRole('button', { name: 'I’m home' }).click();
  const end = page.getByRole('dialog', { name: "I'm home" });
  await end.getByRole('button', { name: 'Discard outing' }).click();
  await page.getByRole('button', { name: 'Discard Outing', exact: true }).click();
  await expect(cashSplit(page).getByRole('button', { name: 'Home cash' })).toContainText('Rs 500');
  await expect(cashSplit(page).getByRole('button', { name: 'Wallet cash' })).toContainText('Rs 0');
});

for (const scheme of ['light', 'dark'] as const) {
  test(`going out screenshots (${scheme})`, async ({ page }) => {
    test.skip(!SHOTS, 'set SHOTS=1 to capture screenshots');
    test.setTimeout(180_000);
    await flow(page, scheme);
  });
}
