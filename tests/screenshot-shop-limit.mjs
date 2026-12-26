// 截图脚本：把本次改动的三处界面拍下来，便于人工复核。
// 运行：
//   TWT_PLAYWRIGHT_PATH=<playwright 路径> \
//   TWT_WEB=http://127.0.0.1:28887 \
//   TWT_ADMIN_WEB=http://127.0.0.1:28888 \
//   TWT_API_VERIFY=http://127.0.0.1:8787 \
//   node tests/screenshot-shop-limit.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TWT_PLAYWRIGHT_PATH || 'playwright');

const API = process.env.TWT_API_VERIFY || 'http://127.0.0.1:8787';
const WEB = process.env.TWT_WEB || 'http://127.0.0.1:28887';
const ADMIN = process.env.TWT_ADMIN_WEB || 'http://127.0.0.1:28888';
const OUT = 'outputs';

const browser = await chromium.launch({ headless: true, channel: 'msedge' });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const web = await context.newPage();
const admin = await context.newPage();

const command = async (type, actorId, payload) => {
  const response = await fetch(`${API}/api/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type, actorId, payload }),
  });
  return response.json();
};

// 给商品贴一张可见的图（复用项目 outputs 里的示例图，转成 data URL）。
import fs from 'node:fs';
import { resetDemoData } from './helpers/reset.mjs';
const sampleFile = ['outputs/qa-03-shop.png', 'outputs/admin-dashboard.png'].find((file) => fs.existsSync(file));
const sampleImage = sampleFile
  ? `data:image/png;base64,${fs.readFileSync(sampleFile).toString('base64')}`
  : null;

await resetDemoData(API);
if (sampleImage) {
  await command('updateShopItem', 'u-admin', { id: 'i-premium', patch: { imageDataUrl: sampleImage } });
  await command('updateShopItem', 'u-admin', { id: 'i-city', patch: { imageDataUrl: sampleImage } });
}
await command('buyShopItem', 'u-test', { id: 'i-premium', quantity: 1 });

// ── 管理后台：限购表单 ──────────────────────────────────────────
await admin.goto(`${ADMIN}/`);
await admin.getByLabel('管理员账号').fill('admin');
await admin.getByLabel('密码', { exact: true }).fill('123456');
await admin.getByRole('button', { name: '登录管理后台' }).click();
await admin.getByText('后台管理', { exact: true }).first().waitFor({ timeout: 15000 });
await admin.getByRole('tab', { name: '商城' }).click();
await admin.waitForTimeout(1200);
await admin.screenshot({ path: `${OUT}/shot-admin-shop-limit.png`, fullPage: true });
console.log(`已保存 ${OUT}/shot-admin-shop-limit.png`);

// ── 用户端：商城 + 购买弹窗 ────────────────────────────────────
await web.goto(`${WEB}/`);
await web.getByLabel('用户名或邮箱').fill('test_vip7');
await web.getByLabel('登录密码', { exact: true }).fill('123456');
await web.getByRole('button', { name: '登录' }).click();
await web.getByText('TB 商城', { exact: true }).first().waitFor({ timeout: 15000 });
await web.goto(`${WEB}/shop`);
await web.waitForTimeout(1500);
await web.screenshot({ path: `${OUT}/shot-shop-list.png`, fullPage: true });
console.log(`已保存 ${OUT}/shot-shop-list.png`);

const saleCard = web.locator('div.card-lift').filter({ hasText: '基础人员卡包（特价）' });
await saleCard.getByRole('button', { name: '购买' }).click();
const buyDialog = web.locator('[role="dialog"]').filter({ hasText: '确认购买' });
await buyDialog.waitFor({ timeout: 10000 });
await web.waitForTimeout(500);
await web.screenshot({ path: `${OUT}/shot-shop-buy-dialog.png` });
console.log(`已保存 ${OUT}/shot-shop-buy-dialog.png`);
await web.keyboard.press('Escape');
await web.waitForTimeout(400);

// ── 用户端：我的订单 ───────────────────────────────────────────
await web.goto(`${WEB}/my-orders`);
await web.getByText('我的订单 · 交易 · 拍卖', { exact: true }).waitFor({ timeout: 15000 });
await web.waitForTimeout(1000);
await web.screenshot({ path: `${OUT}/shot-my-orders.png`, fullPage: true });
console.log(`已保存 ${OUT}/shot-my-orders.png`);

await browser.close();
