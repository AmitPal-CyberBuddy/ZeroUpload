/**
 * Opt-in real-browser pass for Pentester Mode. Run `npm run build` (or keep
 * the dev server up), then
 * `BROWSER_PATH=/path/to/chromium npm run test:browser-fixtures`.
 *
 * Walks the route the way a visitor does: load the gate, confirm, enter the
 * workbench, generate a run — and asserts the things only a real browser can
 * answer: the three-pane grid collapses to exactly one tab pane below the
 * 980 px breakpoint, nothing overflows horizontally at any width, and the
 * generated rows render in the visible pane. Also exercises the mode switch
 * in both directions.
 */
import { chromium } from 'playwright-core';

const base = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const launchOptions = { headless: true };
if (process.env.BROWSER_PATH) launchOptions.executablePath = process.env.BROWSER_PATH;

// Tab regime at and below 980 px (the CSS breakpoint), three panes above.
const sizes = [
  [320, 568],
  [390, 844],
  [768, 1024],
  [980, 600],
  [1366, 768],
  [1920, 1080],
];

const problems = [];
const browser = await chromium.launch(launchOptions);

for (const [width, height] of sizes) {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on('pageerror', (error) => problems.push(`${width}px page error: ${error.message}`));

  // --- gate -----------------------------------------------------------------
  await page.goto(`${base}/test-fixtures/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.fixtures-gate__confirm input', { timeout: 15_000 });
  const enterDisabled = await page.locator('button:has-text("Enter fixture workbench")').isDisabled();
  if (!enterDisabled) problems.push(`${width}px: Enter enabled before the acknowledgement`);
  await page.click('.fixtures-gate__confirm input');
  await page.click('button:has-text("Enter fixture workbench")');
  await page.waitForSelector('.fx-grid', { timeout: 15_000 });

  // --- layout ---------------------------------------------------------------
  const overflow = await page.evaluate(() => {
    const out = [];
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth + 1) {
      out.push(`document scrolls ${document.documentElement.scrollWidth} > ${document.documentElement.clientWidth}`);
    }
    for (const el of document.querySelectorAll('.fx-pane, .fx-topbar, .mode-switch, .fx-chips')) {
      const rect = el.getBoundingClientRect();
      if (rect.right > window.innerWidth + 1 || rect.left < -1) {
        out.push(`${el.className} at ${Math.round(rect.left)}–${Math.round(rect.right)} (vw ${window.innerWidth})`);
      }
    }
    return out;
  });
  if (overflow.length) problems.push(`${width}px: ${overflow.join('; ')}`);

  const visible = await page.evaluate(() =>
    [...document.querySelectorAll('.fx-slot')]
      .filter((el) => getComputedStyle(el).display !== 'none')
      .map((el) => el.className),
  );
  const expectedPanes = width <= 980 ? 1 : 3;
  if (visible.length !== expectedPanes) {
    problems.push(`${width}px: ${visible.length} panes visible, expected ${expectedPanes}`);
  }

  // --- generate -------------------------------------------------------------
  await page.click('button:has-text("Generate 4 files")');
  await page.waitForSelector('.fx-row', { timeout: 30_000 });
  const rows = await page.locator('.fx-row').count();
  if (rows !== 4) problems.push(`${width}px: ${rows} rows, expected 4`);

  // --- mode switch round trip ----------------------------------------------
  // Below 860 px the segmented switch is hidden and the choice lives in the
  // burger menu instead — exercise whichever path this width actually shows.
  if (width <= 860) {
    await page.click('button[aria-label="Open menu"]');
    await page.click('.mobile-menu__mode:has-text("File Tools")');
  } else {
    await page.click('.mode-switch__seg:has-text("File Tools")');
  }
  await page.waitForURL((url) => !url.pathname.startsWith('/test-fixtures'), { timeout: 10_000 });

  console.log(`${width}x${height}: panes=${visible.length} rows=${rows} ok=${overflow.length === 0}`);
  await page.close();
}

await browser.close();
if (problems.length) {
  console.error('PROBLEMS:\n' + problems.join('\n'));
  process.exit(1);
}
console.log('fixture workbench ok at all sizes');
