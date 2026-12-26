import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TWT_PLAYWRIGHT_PATH || 'playwright');
const stateKey = 'twtcards-local-v1:state';
const browser = await chromium.launch({ headless: true, channel: process.env.TWT_BROWSER_CHANNEL || 'msedge' });
const context = await browser.newContext();
const errors = [];
context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)));
const web = await context.newPage();
const admin = await context.newPage();
try {
  await web.goto('http://127.0.0.1:28887/');
  await web.getByRole('link', { name: '交易大厅' }).waitFor();
  const readState = () => web.evaluate((key) => JSON.parse(localStorage.getItem(key)), stateKey);
  const initial = await readState();
  await admin.goto('http://127.0.0.1:28888/');
  await admin.getByText('管理员登录', { exact: true }).waitFor();
  assert.equal(await admin.title(), 'TWTcards 独立管理后台');
  assert.equal(await admin.getByRole('button', { name: '签到', exact: true }).count(), 0);
  await admin.getByLabel('管理员账号').fill('admin');
  await admin.getByLabel('密码', { exact: true }).fill('admin');
  await admin.getByRole('button', { name: '登录管理后台' }).click();
  await admin.getByRole('heading', { name: '后台管理', exact: true }).waitFor();
  assert.equal((await readState()).currentUserId, initial.currentUserId, '后台登录不能改变用户端身份');
  console.log('PASS 独立后台、管理员登录、去除用户导航、会话隔离');

  const name = 'bridge_test_user';
  await admin.getByPlaceholder('用户名', { exact: true }).fill(name);
  await admin.getByRole('button', { name: '创建', exact: true }).click();
  await web.waitForFunction(({ key, name }) => JSON.parse(localStorage.getItem(key)).users.some((user) => user.username === name), { key: stateKey, name });
  console.log('PASS 后台创建用户同步到用户端存储');
  await admin.reload();
  await admin.getByRole('heading', { name: '后台管理', exact: true }).waitFor();
  assert.equal(await admin.getByText(name, { exact: false }).count() > 0, true);
  console.log('PASS 后台刷新保持会话与业务数据');

  await admin.getByRole('tab', { name: '识别 API', exact: true }).click();
  await admin.getByRole('tabpanel').locator('input').nth(2).fill('bridge-test-model');
  await admin.getByRole('button', { name: '保存配置', exact: true }).click();
  await web.waitForFunction(() => JSON.parse(localStorage.getItem('twtcards-local-v1:recognition-api'))?.model === 'bridge-test-model');
  console.log('PASS 后台识别设置同步到用户端');

  await admin.getByRole('tab', { name: '用户', exact: true }).click();
  const loggedInId = initial.currentUserId;
  const changedBalance = 1234567;
  const target = initial.users.find((user) => user.id === loggedInId);
  const row = admin.locator('div.grid.rounded-lg.border.p-3').filter({ hasText: target.username });
  await row.locator('input[type="number"]').fill(String(changedBalance));
  await web.waitForFunction((balance) => document.body.innerText.includes(`${balance.toLocaleString('zh-CN')} TB`), changedBalance);
  console.log('PASS 后台改余额即时更新已打开的用户端页面');

  await web.getByRole('button', { name: '签到', exact: true }).click();
  await admin.getByText('每日签到成功', { exact: true }).count();
  const updated = await readState();
  await admin.waitForFunction(({ name, balance }) => {
    const rows = [...document.querySelectorAll('div.grid.rounded-lg.border.p-3')];
    return rows.some((row) => row.textContent.includes(name) && row.querySelector('input[type="number"]')?.value === String(balance));
  }, { name: target.username, balance: updated.users.find((user) => user.id === loggedInId).tb });
  console.log('PASS 用户端业务更新即时同步到后台');

  await admin.getByRole('button', { name: '退出后台', exact: true }).click();
  await admin.getByText('管理员登录', { exact: true }).waitFor();
  assert.equal((await readState()).currentUserId, initial.currentUserId);
  await admin.getByLabel('管理员账号').fill('seller_v0');
  await admin.getByLabel('密码', { exact: true }).fill('123456');
  await admin.getByRole('button', { name: '登录管理后台' }).click();
  await admin.getByRole('alert').filter({ hasText: '该账号不是管理员' }).waitFor();
  assert.equal(await admin.getByRole('heading', { name: '后台管理', exact: true }).count(), 0);
  console.log('PASS 后台退出不影响用户端，普通用户无法进入后台');

  const redirect = await context.newPage();
  await redirect.goto('http://127.0.0.1:28887/admin');
  await redirect.waitForURL('http://127.0.0.1:28888/');
  console.log('PASS 旧 /admin 地址重定向到 28888');
  assert.deepEqual(errors, []);
  console.log('PASS 无浏览器脚本异常');
} finally {
  await browser.close();
}
