// 「后台邮件只发给部分用户」的浏览器端回归验证。
//
// 单元测试覆盖的是规则层；这里验证真实交互：
//   1. 后台能切到「指定用户」模式，勾选若干用户；
//   2. 发送后只有被勾选的用户在站内邮箱收到邮件，补偿也只给他们；
//   3. 未勾选的用户邮箱为空、余额不变。
//
// 运行：
//   TWT_PLAYWRIGHT_PATH=<playwright 路径> \
//   TWT_WEB=http://127.0.0.1:28887 \
//   TWT_ADMIN_WEB=http://127.0.0.1:28888 \
//   TWT_API_VERIFY=http://127.0.0.1:8899 \
//   node tests/e2e-mail-target.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resetDemoData } from './helpers/reset.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TWT_PLAYWRIGHT_PATH || 'playwright');

const API = process.env.TWT_API_VERIFY || 'http://127.0.0.1:8899';
const WEB = process.env.TWT_WEB || 'http://127.0.0.1:28887';
const ADMIN = process.env.TWT_ADMIN_WEB || 'http://127.0.0.1:28888';

const browser = await chromium.launch({ headless: true, channel: 'msedge' });
const context = await browser.newContext();
const errors = [];
context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)));

const web = await context.newPage();
const admin = await context.newPage();

async function login(page, base, account, password, buttonLabel, expectText) {
  await page.goto(`${base}/`);
  // 后台是「管理员账号」/「密码」，用户端是「用户名或邮箱」/「登录密码」。
  const isAdminBase = base === ADMIN;
  await page.getByLabel(isAdminBase ? '管理员账号' : '用户名或邮箱').fill(account);
  await page.getByLabel(isAdminBase ? '密码' : '登录密码', { exact: true }).fill(password);
  await page.getByRole('button', { name: buttonLabel }).click();
  await page.getByText(expectText, { exact: true }).first().waitFor({ timeout: 15000 });
}

/** 读取服务端状态，核对邮件与余额。 */
async function fetchState() {
  const response = await fetch(`${API}/api/state`);
  const body = await response.json();
  return body.data;
}

try {
  await resetDemoData(API);

  // ── 后台：切到「指定用户」模式 ──────────────────────────────────
  await login(admin, ADMIN, 'admin', '123456', '登录管理后台', '后台管理');
  await admin.getByRole('tab', { name: '邮件' }).click();

  const scopeSelected = admin.getByRole('button', { name: /指定用户/ });
  await scopeSelected.waitFor({ timeout: 10000 });
  await scopeSelected.click();
  console.log('PASS 已切换到「指定用户」模式');

  // 搜索框按用户名过滤候选列表
  await admin.getByPlaceholder('输入用户名 / 邮箱 / ID').fill('seller');
  const rows = admin.locator('label', { has: admin.locator('[role="checkbox"]') });
  await rows.first().waitFor({ timeout: 10000 });
  const rowCount = await rows.count();
  console.log(`PASS 搜索「seller」后候选 ${rowCount} 人`);
  assert.ok(rowCount >= 2, '应至少筛出两个 seller 用户');

  // 勾选 seller_v0（第一行）
  await rows.first().locator('[role="checkbox"]').click();
  const selectedLabel = admin.locator('p').filter({ hasText: /^已选 1 人/ });
  await selectedLabel.waitFor({ timeout: 10000 });
  console.log('PASS 已勾选 1 位收件人');

  // 填邮件内容与补偿
  await admin.getByPlaceholder('例如：系统补偿发放').fill('定向补偿通知');
  await admin.getByPlaceholder('请输入邮件正文内容').fill('只有被选中的用户能看到这条邮件');
  await admin.getByLabel('每人补偿金额').fill('3000');

  const sendButton = admin.getByRole('button', { name: /发送给选中的/ });
  assert.equal(await sendButton.isDisabled(), false, '发送按钮不应禁用');
  await sendButton.click();

  await admin.getByText(/已发送给 1 位用户/).waitFor({ timeout: 15000 });
  console.log('PASS 发送成功提示：已发送给 1 位用户');
  // ── 服务端核对：只有被勾选的人收到邮件并拿到补偿 ──────────────────
  const state = await fetchState();
  const target = state.users.find((user) => user.username === 'seller_v0');
  const other = state.users.find((user) => user.username === 'seller_v7');
  assert.ok(target && other);

  const targetMails = state.mails.filter((mail) => mail.toUserId === target.id && mail.title === '定向补偿通知');
  const otherMails = state.mails.filter((mail) => mail.toUserId === other.id && mail.title === '定向补偿通知');
  assert.equal(targetMails.length, 1, '被勾选的用户应收到这封邮件');
  assert.equal(otherMails.length, 0, '未勾选的用户不应收到这封邮件');
  assert.equal(targetMails[0].compensation, 3000, '邮件应记录补偿金额');
  console.log('PASS 服务端只有被勾选的用户收到邮件');

  const targetUser = state.users.find((user) => user.id === target.id);
  const otherUser = state.users.find((user) => user.id === other.id);
  assert.equal(targetUser.tb, 15000 + 3000, '被勾选的用户应收到 3000 TB 补偿');
  assert.equal(otherUser.tb, 1200000, '未勾选的用户余额不应变动');
  console.log('PASS 补偿只发给被勾选的用户');

  // ── 用户端：被勾选的用户能在站内邮箱看到这封邮件 ─────────────────
  await login(web, WEB, 'seller_v0', '123456', '登录', 'TB 商城');
  await web.goto(`${WEB}/mailbox`);
  await web.getByText('站内邮箱', { exact: true }).first().waitFor({ timeout: 15000 });
  await web.getByText('定向补偿通知', { exact: true }).first().waitFor({ timeout: 15000 });
  const mailboxText = (await web.locator('main').textContent()) ?? '';
  assert.ok(mailboxText.includes('定向补偿通知'), '收件人应在邮箱看到该邮件');
  assert.ok(mailboxText.includes('只有被选中的用户能看到这条邮件'), '邮件正文应完整');
  assert.ok(mailboxText.includes('已发放补偿'), '邮件应显示补偿已发放');
  console.log('PASS 收件人在站内邮箱看到定向邮件与补偿标记');

  // ── 未被勾选的用户邮箱里没有这封邮件 ────────────────────────────
  // 必须用独立 context：登录态存在 localStorage，同一个 context 会复用上一位用户的会话。
  const context2 = await browser.newContext();
  const web2 = await context2.newPage();
  await login(web2, WEB, 'seller_v7', '123456', '登录', 'TB 商城');
  await web2.goto(`${WEB}/mailbox`);
  await web2.getByText('暂无站内邮件').first().waitFor({ timeout: 15000 });
  console.log('PASS 未被勾选的用户邮箱为空');
  await context2.close();

  if (errors.length) {
    throw new Error(`浏览器出现未捕获异常：\n${errors.join('\n')}`);
  }
  console.log('\n全部通过');
} finally {
  await browser.close();
}
