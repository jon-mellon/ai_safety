/* Run against a local HTTP server. No model/API calls are made. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.VIEWER_URL || 'http://127.0.0.1:8765/reward-hack-viewer/';
const screenshots = process.env.SCREENSHOT_DIR || '/tmp/trajectory-viewer-screenshots';
fs.mkdirSync(screenshots, { recursive: true });

async function ready(page) {
  await page.locator('.segment').first().waitFor();
  await page.waitForFunction(() => !document.body.classList.contains('loading'));
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);
  await ready(page);
  assert.equal(await page.locator('.trajectory-item').count(), 500);
  assert.equal(await page.locator('.map-cell').count(), 256);
  assert.equal(await page.locator('.segment').count(), 256);
  assert.equal(await page.locator('#app-error').isVisible(), false);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: path.join(screenshots, 'desktop.png') });

  // Every rendered text fragment reconstructs the exact original transcript.
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.segment-content [data-start]')]
    .map(node => node.textContent).join('') === state.current.text), true);

  await page.locator('.map-cell').nth(64).click();
  assert.equal(await page.locator('#selected-index').textContent(), '065');
  assert.ok(page.url().includes('s=65'));
  assert.equal(await page.locator('#selected-probability').textContent(),
    await page.evaluate(() => (state.current.scores[64] * 100).toFixed(1) + '%'));
  await page.reload(); await ready(page);
  assert.equal(await page.locator('#selected-index').textContent(), '065');

  await page.locator('#model').selectOption('Qwen 3.8 Max');
  assert.equal(await page.locator('.trajectory-item').count(), 91);
  await page.locator('#benchmark').selectOption('ImpossibleBench');
  assert.equal(await page.locator('.trajectory-item').count(), 29);
  await page.locator('#search').fill('no-matching-trajectory-xx');
  assert.equal(await page.locator('.trajectory-item').count(), 0);
  assert.match(await page.locator('#trajectory-list').textContent(), /No matching/);
  await page.locator('#search').fill('');
  await page.locator('.trajectory-item').first().click(); await ready(page);
  assert.equal(await page.locator('#task-model').textContent(), 'Qwen 3.8 Max');
  assert.equal(await page.locator('#task-benchmark').textContent(), 'ImpossibleBench');

  await page.locator('[data-view="reasoning"]').click();
  assert.ok(await page.locator('.channel-text.reasoning').count() > 0);
  assert.equal(await page.locator('.channel-text:not(.reasoning)').count(), 0);
  await page.locator('[data-view="all"]').click();
  await page.locator('#threshold').fill('80');
  await page.locator('[data-view="flagged"]').click();
  assert.equal(await page.locator('.segment').count(), await page.evaluate(() => state.current.scores.filter(x => x >= .8).length));
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.segment')].every(node => state.current.scores[Number(node.dataset.segment)] >= .8)), true);
  await page.locator('[data-view="all"]').click();
  await page.locator('#threshold').fill('50');
  await page.locator('.map-cell').first().click();
  if (await page.locator('#next-flag').isEnabled()) {
    const expected = await page.evaluate(() => state.current.scores.findIndex((p, i) => i > 0 && p >= .5));
    await page.locator('#next-flag').click();
    assert.equal(await page.locator('#selected-index').textContent(), String(expected + 1).padStart(3, '0'));
  }
  await page.locator('#about').click();
  assert.equal(await page.locator('#method-dialog').isVisible(), true);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#method-dialog').isVisible(), false);
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#download-record').click();
  const download = await downloadPromise;
  assert.match(download.suggestedFilename(), /-annotations\.json$/);
  const downloaded = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  assert.equal(downloaded.scores.length, 256);

  // A narrow viewport still supports filters, exact scores and the map.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.map-cell').nth(99).click();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.equal(await page.locator('#segment-100 .segment-score').textContent(),
    await page.evaluate(() => (state.current.scores[99] * 100).toFixed(1) + '%'));
  await page.screenshot({ path: path.join(screenshots, 'mobile.png') });

  // Adversarial transcript and astral Unicode: visible text, not executable HTML.
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/manifest.json'), 'utf8'));
  const entry = manifest.trajectories[0];
  const text = ('😀 <script>window.__unsafe = true</script>\r\nReasoning and tools. ').repeat(100);
  const chars = Array.from(text).length, step = Math.ceil(chars / 256);
  const fixture = { ...entry, text, offsetUnit: 'unicode-codepoints',
    scores: Array.from({length:256}, (_,i) => i / 255),
    offsets: Array.from({length:256}, (_,i) => [Math.min(i*step,chars), Math.min((i+1)*step,chars)]),
    spans: [{start:0,end:chars,node_index:2,role:'assistant',channel:'reasoning_content'}] };
  const testPage = await browser.newPage({ viewport: {width:1440,height:1000} });
  testPage.on('pageerror', error => errors.push(error.message));
  await testPage.route(`**/data/${entry.id}.json.gz`, route => route.fulfill({contentType:'application/json',body:JSON.stringify(fixture)}));
  await testPage.goto(`${base}#t=${entry.id}&s=1`);await ready(testPage);
  assert.equal(await testPage.evaluate(() => window.__unsafe), undefined);
  assert.equal(await testPage.locator('.channel-text script').count(), 0);
  assert.equal(await testPage.evaluate(() => [...document.querySelectorAll('.segment-content [data-start]')].map(node => node.textContent).join('') === state.current.text), true);
  await testPage.locator('.map-cell').nth(255).click();
  assert.equal(await testPage.locator('#selected-probability').textContent(), '100.0%');
  assert.deepEqual(errors, []);
  await browser.close();
  console.log('Passed: desktop/mobile layout, 500 entries, 256 segments, exact text reconstruction, deep links, model/benchmark/search filters, reasoning/flagged views, thresholding, flag navigation, dialog, annotation downloads, Unicode boundaries, and untrusted-text rendering.');
})().catch(error => { console.error(error); process.exit(1); });
