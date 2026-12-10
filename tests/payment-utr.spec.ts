import { test, expect, type Page } from '@playwright/test';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * AUDIT P0-1 regression — inline UTR entry (no window.prompt).
 *
 * BEFORE (bug): tapping "I've paid" called window.prompt(), which never
 * appears in automated browsers and is suppressed by several mobile
 * in-app browsers — the customer could not submit their UTR.
 * AFTER (fix): the Smart Print Studio payment step renders a labelled
 * 12-digit UTR input. The submit button stays disabled until exactly 12
 * digits are present, then submits the SAME API contract
 * (POST /api/v1/o/{token}/payment) and shows the in-studio confirmation
 * ("Payment submitted") while the shopkeeper verifies the reference.
 *
 * Journey (current SmartPrintStudio flow):
 *   /s/{slug} landing → "Start Printing" → upload PDF → "Continue (N
 *   ready)" → "Review order" → phone + "Proceed to payment" → UTR entry
 *   → "Submit UTR · ₹N" → confirmation heading.
 *
 * Requires a running server with at least one active seeded shop
 * (E2E_BASE, default http://localhost:3000). The shop slug is resolved at
 * runtime from the shops API so the test survives seed-data changes; the
 * 3-page PDF fixture is generated on the fly if the file is missing (CI
 * runners start with an empty /tmp).
 */
const BASE = process.env.E2E_BASE ?? 'http://localhost:3000';
const PDF_DIR = process.env.E2E_PDF_DIR || '/tmp/journey-files';
const PDF = path.join(PDF_DIR, 'valid-3p.pdf');

/**
 * Mobile-overflow regression (360px): the studio must never expand the
 * page horizontally — mobile Chrome shrink-to-fits an overflowing page,
 * zooming the whole studio out and dropping the sticky Proceed bar below
 * the fold (the exact bug that made Proceed untappable on real phones).
 * Asserted at every step of this journey.
 */
async function expectNoHorizontalOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect.soft(overflow, `horizontal overflow on ${label}`).toBeLessThanOrEqual(0);
}

/** Minimal valid 3-page PDF (same content as the parse-page-count unit fixture). */
function minimal3PagePdf(): Uint8Array {
  const content = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >> endobj
4 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >> endobj
5 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >> endobj
xref
0 6
0000000000 65535 f
0000000009 00000 n
0000000058 00000 n
0000000115 00000 n
0000000176 00000 n
0000000237 00000 n
trailer << /Size 6 /Root 1 0 R >>
startxref
298
%%EOF`;
  return new TextEncoder().encode(content);
}

if (!existsSync(PDF)) {
  mkdirSync(PDF_DIR, { recursive: true });
  writeFileSync(PDF, minimal3PagePdf());
}

test('customer can enter UTR inline in the print studio payment step', async ({ page, request }) => {
  // Resolve a seeded shop that actually accepts orders at runtime (slug and
  // payment mode differ between seeds — e.g. leftover test shops may be
  // active but counter-payment/closed). Try the first active shops until
  // one shows the landing CTA.
  const shopsRes = await request.get(`${BASE}/api/v1/shops?limit=5`);
  expect(shopsRes.ok(), 'shops API reachable').toBeTruthy();
  const shops: Array<{ slug: string; isActive: boolean }> = (await shopsRes.json())?.data?.shops ?? [];
  const candidates = shops.filter((s) => s.isActive).slice(0, 3).map((s) => s.slug);
  test.skip(candidates.length === 0, 'no active shop seeded');

  let slug = candidates[0]!;
  for (const candidate of candidates) {
    await page.goto(`${BASE}/s/${candidate}`, { waitUntil: 'networkidle' });
    const cta = page.getByRole('button', { name: 'Start Printing' });
    if (await cta.isVisible({ timeout: 4000 }).catch(() => false)) {
      slug = candidate;
      break;
    }
  }
  await page.goto(`${BASE}/s/${slug}`, { waitUntil: 'networkidle' });

  // The landing card's CTA mounts the Smart Print Studio (lazy-loaded).
  await page.getByRole('button', { name: 'Start Printing' }).click();

  // Step 1 — upload: the studio dropzone mounts after the lazy chunk.
  const fileInput = page.locator('input[type="file"]').first();
  await fileInput.waitFor({ state: 'attached', timeout: 30000 });
  await fileInput.setInputFiles(PDF);

  // Wait until the file is processed (page count known) — the pill turns
  // "Ready" and the Continue CTA unlocks.
  await page.getByText('Ready', { exact: true }).first().waitFor({ state: 'visible', timeout: 60000 });
  await expectNoHorizontalOverflow(page, 'studio upload step');
  await page.getByRole('button', { name: /Continue \(\d+ ready\)/ }).click();

  // Step 2 — settings: defaults (B&W, 1 copy, single-sided) are valid;
  // advance to review.
  await expectNoHorizontalOverflow(page, 'studio settings step');
  await page.getByRole('button', { name: 'Review order' }).click();

  // Step 3 — review: a 10-digit mobile number is required before the
  // "Proceed to payment" CTA unlocks.
  const phone = page.locator('#preview-phone');
  await phone.waitFor({ state: 'visible', timeout: 15000 });
  await phone.fill('9876543210');
  // On mobile viewports the sticky bottom bar ("Proceed") can cover the
  // in-flow CTA — wait for either to unlock, then click the sticky one.
  const stickyProceed = page.getByRole('button', { name: 'Proceed', exact: true });
  const proceed = page.getByRole('button', { name: /Proceed to payment/ });
  await expect(proceed).toBeEnabled({ timeout: 30000 });
  await expectNoHorizontalOverflow(page, 'studio review step');
  // Let the step's DirectionalSlide entrance settle (~220ms): while the
  // slide transform is live the fixed bar is pinned to the animated
  // wrapper (its containing block), not the viewport — measuring mid-
  // entrance reports a below-the-fold bar that a settled user never sees.
  await page.waitForTimeout(450);
  // The sticky bar (and its Proceed button) must sit inside the viewport —
  // it was previously pushed below the fold by the overflow zoom-out.
  const stickyBox = await stickyProceed.boundingBox();
  expect.soft(stickyBox, 'sticky Proceed rendered').toBeTruthy();
  if (stickyBox) {
    expect.soft(
      stickyBox.y + stickyBox.height,
      'sticky Proceed above the fold',
    ).toBeLessThanOrEqual(800);
  }
  await stickyProceed.click({ timeout: 15000 });

  // Step 4 — payment: the UPI panel with the inline UTR entry (the P0-1
  // fix — this used to be window.prompt, unreachable in automated and
  // in-app browsers).
  await page.getByRole('heading', { name: 'Pay by UPI' }).waitFor({ state: 'visible', timeout: 30000 });
  await expectNoHorizontalOverflow(page, 'studio payment step');
  const utrInput = page.getByLabel(/Enter UTR/i);
  await expect(utrInput).toBeVisible({ timeout: 10000 });

  // Fewer than 12 digits → the submit button stays disabled and explains why.
  await utrInput.fill('12345');
  await expect(page.getByRole('button', { name: 'Enter 12-digit UTR to pay' })).toBeDisabled();

  // A full 12-digit UTR unlocks "Submit UTR · ₹N". The UTR is unique per
  // run: the server rejects a reference already submitted for another
  // order in the same shop (P0-1 requirement), so a hardcoded UTR would
  // fail every run after the first.
  const utr = String(Date.now() % 1_000_000_000_000).padStart(12, '0');
  await utrInput.fill(utr);
  const submit = page.getByRole('button', { name: /Submit UTR/ });
  await expect(submit).toBeEnabled();
  await submit.click();

  // Step 5 — confirmation: the payment reference was accepted and the
  // awaiting-confirmation state is shown in-studio.
  await page.getByRole('heading', { name: 'Payment submitted' }).waitFor({ state: 'visible', timeout: 30000 });
  await expectNoHorizontalOverflow(page, 'studio confirmation step');
  await expect(page.getByText(/verify your payment reference|confirm it shortly/i).first()).toBeVisible();
});
