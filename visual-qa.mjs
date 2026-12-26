import { createRequire } from 'node:module';
const require = createRequire('E:/code/TWTcards/package.json');
const { chromium } = require('playwright');

const BASE = 'http://127.0.0.1:28887';
const OUT = 'E:/code/TWTcards/outputs';

const browser = await chromium.launch({ headless: true, channel: 'msedge' });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

const shot = async (name, ms = 900) => {
  await page.waitForTimeout(ms);
  await page.screenshot({ path: `${OUT}/qa-${name}.png` });
  console.log(`shot qa-${name}.png`);
};

try {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await shot('01-login');

  await page.locator('input').nth(0).fill('test_vip7');
  await page.locator('input').nth(1).fill('demo1234');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.getByRole('link', { name: '交易大厅', exact: true }).waitFor({ timeout: 15000 });
  await shot('02-home', 1400);

  await page.goto(`${BASE}/shop`, { waitUntil: 'networkidle' });
  await shot('03-shop');

  await page.goto(`${BASE}/auction`, { waitUntil: 'networkidle' });
  await shot('04-auction');

  await page.goto(`${BASE}/mailbox`, { waitUntil: 'networkidle' });
  await shot('05-mailbox');

  await page.goto(`${BASE}/trade/new`, { waitUntil: 'networkidle' });
  await shot('06-newtrade');

  // 进入一个交易详情（若有）
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  const detail = page.locator('a[href^="/trade/"]').first();
  if (await detail.count()) {
    await detail.click();
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${OUT}/qa-07-tradedetail.png` });
    console.log('shot qa-07-tradedetail.png');
  }
} catch (e) {
  console.error('QA-FLOW-ERROR:', e.message);
}
if (errors.length) console.error('PAGE-ERRORS:', errors.join(' | '));
else console.log('NO-PAGE-ERRORS');
await browser.close();
