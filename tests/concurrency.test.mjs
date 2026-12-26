import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resetDemoData } from './helpers/reset.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

/**
 * 关键场景验证：两个浏览器同时抢购库存仅剩 1 件的商品。
 *
 * 这是 localStorage 方案无法保证的 —— 两个页面各自扣各自的库存，会超卖。
 * SQLite 事务应当保证只有一单成交。
 */
const API = 'http://127.0.0.1:8787';

const browser = await chromium.launch({ headless: true, channel: 'msedge' });
const context = await browser.newContext();
const pageA = await context.newPage();
const pageB = await context.newPage();

const fetchState = async () => (await (await fetch(`${API}/api/state`)).json()).data;

try {
  await resetDemoData(API);
  const state = await fetchState();

  // 把 i-basic 库存压到 1，并把两位买家余额调高。
  const buyer = state.users.find((u) => u.id === 'u-buyer');
  const seller = state.users.find((u) => u.id === 'u-seller0');
  const item = state.shopItems.find((i) => i.id === 'i-basic');
  console.log(`准备：i-basic 库存 ${item.stock} → 1`);

  // 直接用命令接口把库存压到 1（用 admin 权限改商品）。
  await fetch(`${API}/api/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'updateShopItem', actorId: 'u-admin', payload: { id: 'i-basic', patch: { stock: 1 } } }),
  });
  await fetch(`${API}/api/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'adminUpdateUser', actorId: 'u-admin', payload: { id: 'u-buyer', patch: { tb: 999999999 } } }),
  });
  await fetch(`${API}/api/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'adminUpdateUser', actorId: 'u-admin', payload: { id: 'u-seller0', patch: { tb: 999999999 } } }),
  });

  // 两个页面同时下单（真正的并发）。
  const buy = async (page, actorId) => {
    await page.goto('http://127.0.0.1:28887/');
    await page.waitForTimeout(1500);
    const res = await page.evaluate(async (id) => {
      const r = await fetch('http://127.0.0.1:8787/api/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'buyShopItem', actorId: id, payload: { id: 'i-basic', quantity: 1 } }),
      });
      return r.json();
    }, actorId);
    return res;
  };

  const [resA, resB] = await Promise.all([
    buy(pageA, 'u-buyer'),
    buy(pageB, 'u-seller0'),
  ]);

  const okCount = [resA, resB].filter((r) => r.ok).length;
  console.log(`并发下单结果：A=${resA.ok ? '成功' : resA.error}，B=${resB.ok ? '成功' : resB.error}`);

  const after = await fetchState();
  const finalStock = after.shopItems.find((i) => i.id === 'i-basic').stock;
  const orders = after.orders.filter((o) => o.itemId === 'i-basic');

  assert.equal(okCount, 1, '库存只有 1 件，两个并发请求只能成交 1 单');
  assert.equal(finalStock, 0, '库存应为 0');
  assert.equal(orders.length, 1, '只能生成 1 张订单，不能超卖');
  console.log('PASS 并发抢购未超卖：只成交 1 单，库存归零');
  console.log('\n并发安全验证通过');
} catch (error) {
  console.error('FAIL', error.message);
  process.exitCode = 1;
} finally {
  await browser.close();
}
