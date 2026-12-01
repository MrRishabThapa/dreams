import { expect, test, type Page } from '@playwright/test';
import { netWorthValue, onboard, typeAmount } from './helpers';

/**
 * v1.3.1: outing purposes and "confirm before saving". No autoConfirm here: every review is
 * answered by hand. With SHOTS=1 it saves screenshots to screenshots/<scheme>/v131-*.png.
 */

const SHOTS = !!process.env.SHOTS;

async function shot(page: Page, scheme: string, name: string) {
  if (!SHOTS) return;
  await page.waitForTimeout(700);
  await page.screenshot({ path: `screenshots/${scheme}/${name}.png` });
}

const review = (page: Page) => page.getByTestId('review-sheet');

async function setName(page: Page) {
  const prompt = page.getByRole('region', { name: 'Your name' });
  await prompt.getByPlaceholder('Your name').fill('Rishab');
  await prompt.getByRole('button', { name: 'Save' }).click();
}

async function schoolDay(page: Page, scheme: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: scheme });
  await onboard(page, { name: 'Cash', balance: '1000' });
  await setName(page);
  const before = await netWorthValue(page);

  // pick School and take 300
  await page.getByRole('button', { name: 'Going out' }).click();
  const start = page.getByRole('dialog', { name: 'Going out' });
  const chips = start.getByTestId('purpose-chips');
  await expect(chips.getByRole('radio', { name: 'School' })).toBeVisible();
  await chips.getByRole('radio', { name: 'School' }).click();
  await expect(chips.getByRole('radio', { name: 'School' })).toHaveAttribute('aria-checked', 'true');
  await typeAmount(page, '300');
  await shot(page, scheme, 'v131-01-purpose-picker');
  await start.getByRole('button', { name: 'Take Rs 300' }).click();

  // review: Cancel writes nothing and drops the outing
  await expect(review(page)).toContainText('Going out for School?');
  await expect(review(page)).toContainText('Cash at home');
  await review(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(start).toBeHidden();
  await expect(page.getByRole('region', { name: 'Outside' })).toHaveCount(0);
  expect(await netWorthValue(page)).toBe(before);

  // again, and this time Confirm
  await page.getByRole('button', { name: 'Going out' }).click();
  await start.getByTestId('purpose-chips').getByRole('radio', { name: 'School' }).click();
  await typeAmount(page, '300');
  await start.getByRole('button', { name: 'Take Rs 300' }).click();
  await review(page).getByTestId('review-confirm').click();
  await expect(start).toBeHidden();
  await expect(page.getByTestId('receipt')).toContainText('Out for School');

  // the Outside card shows the purpose
  const outside = page.getByRole('region', { name: 'Outside' });
  await expect(outside.getByTestId('outside-purpose')).toContainText('School');
  await outside.scrollIntoViewIfNeeded();
  await shot(page, scheme, 'v131-02-outside-card');

  // spend 120 on Food: review shows the wallet going 300 → 180 and the outing
  await outside.getByRole('button', { name: 'Add expense' }).click();
  const add = page.getByRole('dialog', { name: 'Add transaction' });
  await typeAmount(page, '120');
  await add.getByRole('radio', { name: 'Food' }).click();
  await add.getByRole('button', { name: 'Save', exact: true }).last().click();
  await expect(review(page)).toContainText('Add expense?');
  await expect(review(page)).toContainText('Cash in wallet');
  await expect(review(page)).toContainText('Outing');
  await expect(review(page)).toContainText('School');
  await shot(page, scheme, 'v131-05-confirm-expense');
  // Edit goes back with the amount kept
  await review(page).getByRole('button', { name: 'Edit' }).click();
  await expect(review(page)).toHaveCount(0);
  await expect(add.getByTestId('amount')).toContainText('120');
  await add.getByRole('button', { name: 'Save', exact: true }).last().click();
  await review(page).getByTestId('review-confirm').click();
  await expect(add).toBeHidden();
  await expect(page.getByTestId('receipt')).toContainText('Expense added');
  await shot(page, scheme, 'v131-07-receipt-undo');
  await expect(outside.getByTestId('outside-spent')).toHaveAttribute('data-value', '12000');

  // come home with 180: no difference
  await outside.getByRole('button', { name: 'I’m home' }).click();
  const end = page.getByRole('dialog', { name: "I'm home" });
  await expect(end.getByLabel('Left in wallet')).toHaveValue('180');
  await end.getByRole('button', { name: 'I’m home' }).click();
  await expect(review(page)).toContainText('Home now?');
  await review(page).getByTestId('review-confirm').click();
  const summary = page.getByRole('dialog', { name: 'Outing summary' });
  await expect(summary.getByText('Welcome Home')).toBeVisible();
  await expect(summary.getByTestId('outing-purpose')).toContainText('School');
  await summary.getByRole('button', { name: 'Done' }).click();
  await expect.poll(() => netWorthValue(page)).toBe(before - 12000);

  // history: purpose filter and per-purpose totals
  await page.getByRole('tab', { name: 'Money' }).click();
  await page.getByRole('button', { name: /^Outings/ }).click();
  const hist = page.getByRole('dialog', { name: 'Outings' });
  await expect(hist.getByTestId('purpose-total').first()).toContainText('1 trip');
  await expect(hist.getByRole('button', { name: /School/ }).first()).toBeVisible();
  await shot(page, scheme, 'v131-03-history');
  await hist.getByRole('button', { name: 'Done' }).click();

  // audit: per-purpose breakdown
  await page.getByRole('tab', { name: 'Audit' }).click();
  const br = page.getByTestId('audit-purposes');
  await expect(br).toContainText('School · 1 trip');
  await expect(br).toContainText('Rs 120');
  if (SHOTS) {
    await br.scrollIntoViewIfNeeded();
    await shot(page, scheme, 'v131-04-audit-breakdown');
  }
}

test('a School outing: purpose picker, review with Cancel / Edit / Confirm, spend, come home; history and audit by purpose', async ({ page }) => {
  await schoolDay(page, 'light');
});

test('the same School outing in dark mode (screenshots only)', async ({ page }) => {
  test.skip(!SHOTS, 'screenshots only');
  await schoolDay(page, 'dark');
});

test('rebalance: Cancel leaves the balance alone; Confirm writes the adjustment; Undo takes it back', async ({ page }) => {
  await onboard(page, { name: 'Cash', balance: '1000' });
  await setName(page);
  const before = await netWorthValue(page);
  await page.getByRole('tab', { name: 'Money' }).click();
  await page.getByRole('button', { name: /^Cash at home/ }).click();
  const detail = page.getByRole('dialog', { name: 'Account detail' });
  const fix = page.getByRole('dialog', { name: 'Correct balance' });

  // Cancel: nothing written
  await detail.getByRole('button', { name: 'Correct' }).click();
  await page.getByLabel('Actual balance').fill('950');
  await fix.getByRole('button', { name: 'Save' }).click();
  await expect(review(page)).toContainText('Rebalance Cash at home?');
  await expect(review(page)).toContainText('Adjustment, not income or spending');
  await expect(review(page).getByTestId('review-amount')).toContainText('−Rs 50');
  await review(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(fix).toBeHidden();
  await expect(detail.getByText('Balance correction')).toHaveCount(0);

  // Confirm writes one adjustment
  await detail.getByRole('button', { name: 'Correct' }).click();
  await page.getByLabel('Actual balance').fill('950');
  await fix.getByRole('button', { name: 'Save' }).click();
  await shot(page, 'light', 'v131-06-confirm-rebalance');
  await review(page).getByTestId('review-confirm').click();
  await expect(detail.getByText('Balance correction')).toHaveCount(1);
  await expect(page.getByTestId('receipt')).toContainText('Balance corrected');

  // Undo from the receipt: gone again, net worth back where it started
  await page.getByTestId('receipt').getByRole('button', { name: 'Undo' }).click();
  await expect(detail.getByText('Balance correction')).toHaveCount(0);
  await detail.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('tab', { name: 'Home' }).click();
  await expect.poll(() => netWorthValue(page)).toBe(before);
});

test('a big amount gets the stronger warning; Settings → Confirmations can turn expenses off', async ({ page }) => {
  await onboard(page, { name: 'Cash', balance: '100000' });
  await setName(page);
  await page.getByRole('button', { name: 'Add transaction', exact: true }).click();
  const add = page.getByRole('dialog', { name: 'Add transaction' });
  await typeAmount(page, '60000');
  await add.getByRole('radio', { name: 'Food' }).click();
  await add.getByRole('button', { name: 'Save', exact: true }).last().click();
  await expect(review(page).getByTestId('review-warning')).toContainText('more than Rs 50,000');
  await review(page).getByRole('button', { name: 'Edit' }).click();

  // turn expense confirmations off: the save goes straight through, with the receipt
  await add.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: /^Confirmations/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Confirmations' });
  await sheet.getByRole('switch', { name: 'Confirm Expenses' }).click();
  await expect(sheet.getByRole('switch', { name: 'Confirm Expenses' })).toHaveAttribute('aria-checked', 'false');
  // a guarded one asks first
  await sheet.getByRole('switch', { name: 'Confirm Deletes' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('Stop confirming deletes?');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(sheet.getByRole('switch', { name: 'Confirm Deletes' })).toHaveAttribute('aria-checked', 'true');
  await sheet.getByRole('button', { name: 'Back to Settings' }).click();
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Done' }).click();

  const before = await netWorthValue(page);
  await page.getByRole('button', { name: 'Add transaction', exact: true }).click();
  await typeAmount(page, '25');
  await add.getByRole('radio', { name: 'Food' }).click();
  await add.getByRole('button', { name: 'Save', exact: true }).last().click();
  await expect(add).toBeHidden();
  await expect(review(page)).toHaveCount(0);
  await expect(page.getByTestId('receipt')).toContainText('Expense added');
  await expect.poll(() => netWorthValue(page)).toBe(before - 2500);
});
