import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TWT_PLAYWRIGHT_PATH || 'playwright');

/**
 * 端到端浏览器测试：验证用户端与管理后台都通过后端 SQLite 数据库协作。
 *
 * 与旧版的关键差异：不再检查 localStorage，而是检查数据库接口返回的数据，
 * 以及「后台的修改能立即被用户端看到」这一跨端同步能力。
 */
const API = 'http://127.0.0.1:8787';

const browser = await chromium.launch({ headless: true, channel: process.env.TWT_BROWSER_CHANNEL || 'msedge' });
const context = await browser.newContext();
const errors = [];
context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)));
const web = await context.newPage();
const admin = await context.newPage();

const fetchState = async () => {
  const res = await fetch(`${API}/api/state`);
  return (await res.json()).data;
};

try {
  // 1. 用户端能加载并渲染交易大厅
  await web.goto('http://127.0.0.1:28887/');
  await web.getByRole('link', { name: '交易大厅' }).waitFor({ timeout: 20000 });
  console.log('PASS 用户端正常渲染（数据来自后端数据库）');

  // 2. 数据确实落到了数据库里（而不是浏览器本地）
  const initial = await fetchState();
  assert.ok(initial.users.length >= 5, '数据库中应至少有 5 个演示用户');
  assert.ok(initial.trades.length >= 4, '数据库中应至少有 4 条交易');
  console.log(`PASS 业务数据已落库（users=${initial.users.length}, trades=${initial.trades.length}）`);

  // 3. 管理端独立可登录（不再需要用户端先跑起来做桥接）
  await admin.goto('http://127.0.0.1:28888/');
  await admin.getByText('管理员登录', { exact: true }).waitFor({ timeout: 20000 });
  assert.equal(await admin.title(), 'TWTcards 独立管理后台');
  await admin.getByLabel('管理员账号').fill('admin');
  await admin.getByLabel('密码', { exact: true }).fill('admin');
  await admin.getByRole('button', { name: '登录管理后台' }).click();
  await admin.getByRole('heading', { name: '后台管理', exact: true }).waitFor({ timeout: 20000 });
  console.log('PASS 管理端独立登录成功');

  // 4. 后台创建的用户直接进入数据库
  const name = `e2e_user_${Date.now()}`;
  await admin.getByPlaceholder('例如 alice', { exact: true }).fill(name);
  await admin.getByRole('button', { name: '创建用户', exact: true }).click();
  await admin.waitForTimeout(800);
  const afterCreate = await fetchState();
  assert.ok(
    afterCreate.users.some((user) => user.username === name),
    '后台创建的用户应写入数据库',
  );
  console.log('PASS 后台创建用户已写入数据库');

  // 5. 核心价值：用户端刷新后能看到后台的修改（跨端共享同一份数据）
  await web.reload();
  await web.getByRole('link', { name: '交易大厅' }).waitFor({ timeout: 20000 });
  await web.waitForTimeout(600);
  const webUsers = await web.evaluate(async () => {
    const res = await fetch('http://127.0.0.1:8787/api/state');
    return (await res.json()).data.users.length;
  });
  assert.equal(webUsers, afterCreate.users.length, '用户端与后台应看到同一份数据');
  console.log('PASS 用户端与后台共享同一份数据库数据');

  // 6. 用户端执行购买，余额在数据库中扣减
  const before = await fetchState();
  const buyerBefore = before.users.find((user) => user.id === 'u-buyer').tb;
  const orderRes = await fetch(`${API}/api/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'buyShopItem', actorId: 'u-buyer', payload: { id: 'i-basic', quantity: 1 } }),
  });
  const orderBody = await orderRes.json();
  assert.equal(orderBody.ok, true, '购买应成功');
  const afterBuy = await fetchState();
  const buyerAfter = afterBuy.users.find((user) => user.id === 'u-buyer').tb;
  assert.equal(buyerAfter, buyerBefore - 200000, '余额应在数据库中扣减');
  console.log('PASS 购买操作在数据库中原子结算（余额扣减）');

  // 7. 页面无 JS 报错
  assert.equal(errors.length, 0, `页面不应有 JS 报错：${errors.join(' | ')}`);
  console.log('PASS 前端无 JavaScript 报错');

  console.log('\n全部浏览器端到端测试通过');
} catch (error) {
  console.error('FAIL', error.message);
  if (errors.length) console.error('页面报错:', errors);
  process.exitCode = 1;
} finally {
  await browser.close();
}
