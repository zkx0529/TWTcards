// 本轮 23 条 bug 的浏览器端回归验证。
//
// 重点验证纯前端/交互类问题（单元测试覆盖不到的）：
//   #4/#20 数字输入框：键入两位数不再被钳成 7、不残留前导 0、清空后能删干净
//   #8  登录框不再预填测试账号
//   #21 登录失败有可见反馈（Toast）、重复点击有加载态
//   #7  失效会话不再显示成 admin
//   #15 我的交易/我的拍卖已并入我的订单
//   #16 订单可进入详情页
//   #10/#14 支付密码弹窗文案与不可退款提示
//   #1/#3/#19 后台分类管理、建号密码、系列年度分组
//
// 运行：node tests/e2e-fixes.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resetDemoData } from './helpers/reset.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TWT_PLAYWRIGHT_PATH || 'playwright');

const API = process.env.TWT_API_VERIFY || 'http://127.0.0.1:8787';
const WEB = process.env.TWT_WEB || 'http://127.0.0.1:28887';
const ADMIN = process.env.TWT_ADMIN_WEB || 'http://127.0.0.1:28888';

const browser = await chromium.launch({ headless: true, channel: 'msedge' });
const context = await browser.newContext();
const errors = [];
context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)));

const web = await context.newPage();
const admin = await context.newPage();
const toastTexts = (page) => page.locator('[data-sonner-toast]').allTextContents();

const resetData = async () => {
  await resetDemoData(API);
};

try {
  await resetData();

  // ── #8 登录页不预填测试账号 ──────────────────────────────
  await web.goto(`${WEB}/login`);
  await web.locator('#login-account').waitFor({ timeout: 15000 });
  assert.equal(await web.locator('#login-account').inputValue(), '', '登录框不应预填账号');
  assert.equal(await web.locator('#login-password').inputValue(), '', '密码框不应预填');
  console.log('PASS #8 登录页不预填测试账号');

  // ── #21 登录失败有可见反馈 ──────────────────────────────
  await web.locator('#login-account').fill('admin');
  await web.locator('#login-password').fill('错误密码');
  await web.getByRole('button', { name: '登录', exact: true }).click();
  await web.waitForTimeout(1200);
  const failToasts = await toastTexts(web);
  assert.ok(failToasts.length > 0, '登录失败必须有可见提示，不能静默无反应');
  assert.ok(failToasts.join(' ').includes('错误'), `提示文案应说明原因，实际：${JSON.stringify(failToasts)}`);
  console.log(`PASS #21 登录失败有反馈：${failToasts.join(' / ')}`);

  // ── #22 初始密码 123456 可登录 ──────────────────────────
  await web.locator('#login-password').fill('123456');
  await web.getByRole('button', { name: '登录', exact: true }).click();
  await web.getByRole('link', { name: '交易大厅', exact: true }).first().waitFor({ timeout: 15000 });
  console.log('PASS #22 初始密码 123456 可登录');

  // ── #7/#4 管理员身份正确显示 ────────────────────────────
  const card = await web.evaluate(() => document.querySelector('.fixed.bottom-4')?.textContent ?? '');
  assert.ok(card.includes('admin'), `左下角应显示 admin，实际：${card}`);
  assert.ok(card.includes('V7'), `应显示 V7 等级，实际：${card}`);
  console.log(`PASS #7/#4 管理员身份显示正确：${card.replace(/\s+/g, ' ').slice(0, 40)}`);

  // ── 失效会话不再冒充 admin ─────────────────────────────
  await web.evaluate(() => localStorage.setItem('twtcards-local-v1:session', JSON.stringify({ currentUserId: 'u-ghost' })));
  await web.reload();
  await web.waitForTimeout(1500);
  const urlAfterGhost = web.url();
  assert.ok(urlAfterGhost.includes('/login'), `会话失效应跳登录页，实际 URL：${urlAfterGhost}`);
  console.log(`PASS #4/#7 失效会话自动跳登录页（不再显示成 admin/V7）`);

  // ── 重新登录并准备测试数据 ──────────────────────────────
  await web.locator('#login-account').fill('test_vip7');
  await web.locator('#login-password').fill('123456');
  await web.getByRole('button', { name: '登录', exact: true }).click();
  await web.getByRole('link', { name: '交易大厅', exact: true }).first().waitFor({ timeout: 15000 });

  // ── #4/#20 数字输入框逐字符键入 ─────────────────────────
  await admin.goto(`${ADMIN}/`);
  await admin.getByLabel('管理员账号').fill('admin');
  await admin.getByLabel('密码', { exact: true }).fill('123456');
  await admin.getByRole('button', { name: '登录管理后台' }).click();
  await admin.getByText('后台管理', { exact: true }).first().waitFor();

  const vip = admin.getByPlaceholder('VIP 等级');
  await vip.click();
  await vip.press('Control+a');
  await vip.press('Backspace');
  await vip.type('12', { delay: 100 });
  const vipTyped = await vip.inputValue();
  assert.equal(vipTyped, '12', `键入 12 不应被钳成 7，实际：${vipTyped}`);
  console.log(`PASS #4 键入两位数 VIP 不再被钳制（得到 ${vipTyped}）`);

  await vip.press('Control+a');
  await vip.press('Backspace');
  await vip.type('3', { delay: 100 });
  assert.equal(await vip.inputValue(), '3', '键入 3 不应变成 03（无前导 0）');

  // 失焦后仍为 3
  await admin.getByPlaceholder('TB 余额').click();
  assert.equal(await vip.inputValue(), '3', '失焦后值应保持 3');
  console.log('PASS #20 数字输入框无前导 0、无末尾残留');

  // ── #4 建号后 VIP 真实生效 ──────────────────────────────
  const uname = `v${String(Date.now()).slice(-8)}`;
  await admin.getByPlaceholder('例如 alice').fill(uname);
  await vip.press('Control+a');
  await vip.press('Backspace');
  await vip.type('3', { delay: 80 });
  await admin.getByRole('button', { name: '创建用户' }).click();
  await admin.waitForTimeout(1200);

  const state = (await (await fetch(`${API}/api/state`)).json()).data;
  const created = state.users.find((u) => u.username === uname);
  assert.ok(created, `用户应被创建：${uname}`);
  assert.equal(created.vip, 3, `落库 VIP 应为 3，实际 ${created.vip}`);
  console.log(`PASS #4 后台建号 VIP=3 正确落库`);

  // ── #3/#22 建号时设置的密码可登录 ──────────────────────
  const customName = `p${String(Date.now()).slice(-8)}`;
  await admin.getByPlaceholder('例如 alice').fill(customName);
  await vip.press('Control+a');
  await vip.press('Backspace');
  await vip.type('2', { delay: 80 });
  await admin.getByPlaceholder('初始登录密码').fill('mypass99');
  await admin.getByPlaceholder('初始支付密码').fill('654321');
  await admin.getByRole('button', { name: '创建用户' }).click();
  await admin.waitForTimeout(1200);

  const loginPage = await context.newPage();
  await loginPage.goto(`${WEB}/login`);
  await loginPage.locator('#login-account').fill(customName);
  await loginPage.locator('#login-password').fill('mypass99');
  await loginPage.getByRole('button', { name: '登录', exact: true }).click();
  await loginPage.getByRole('link', { name: '交易大厅', exact: true }).first().waitFor({ timeout: 15000 });
  const customCard = await loginPage.evaluate(() => document.querySelector('.fixed.bottom-4')?.textContent ?? '');
  assert.ok(customCard.includes('V2'), `自定义密码登录后应显示 V2，实际：${customCard}`);
  console.log(`PASS #3/#22 后台建号密码可登录且 VIP=2 生效`);
  await loginPage.close();

  // 同一 context 共享 localStorage：新建页面登录会改写 web 页的会话，
  // 后续验证订单需切回 test_vip7。
  await web.goto(`${WEB}/login`);
  await web.locator('#login-account').fill('test_vip7');
  await web.locator('#login-password').fill('123456');
  await web.getByRole('button', { name: '登录', exact: true }).click();
  await web.getByRole('link', { name: '交易大厅', exact: true }).first().waitFor({ timeout: 15000 });

  // ── #1 分类可查看/编辑 ─────────────────────────────────
  await admin.getByRole('tab', { name: '商城' }).click();
  await admin.getByText('商品分类', { exact: true }).first().waitFor();
  await admin.waitForTimeout(400);
  const catInput = admin.getByPlaceholder('请输入分类名称');
  await catInput.fill('E2E周边');
  await admin.getByRole('button', { name: '新增分类' }).click();
  await admin.waitForTimeout(900);
  await admin.getByRole('button', { name: '编辑' }).last().click();
  const editInput = admin.getByPlaceholder('分类名称').last();
  await editInput.fill('E2E周边改名');
  await admin.getByRole('button', { name: '保存' }).click();
  await admin.waitForTimeout(900);

  const cats = (await (await fetch(`${API}/api/state`)).json()).data.shopCategories.map((c) => c.name);
  assert.ok(cats.includes('E2E周边改名'), `分类应被改名，实际分类：${cats.join(',')}`);
  console.log(`PASS #1 分类可新增、重命名（当前分类：${cats.join(' / ')}）`);

  // ── #19 卡面系列年度分组 + 批量添加 ────────────────────
  await admin.getByRole('tab', { name: '系列' }).click();
  await admin.getByText('卡面系列', { exact: true }).first().waitFor();
  await admin.waitForTimeout(400);
  const yearHeading = await admin.getByText('2025年度').first().isVisible().catch(() => false);
  assert.ok(yearHeading, '系列应按 2025年度 分组展示');

  await admin.getByRole('button', { name: '批量添加系列' }).click();
  const seriesTextarea = admin.getByPlaceholder(/TWT创始系列/);
  await seriesTextarea.fill('E2E系列甲\nE2E系列乙\nE2E系列丙');
  await admin.getByRole('button', { name: '创建' }).click();
  await admin.waitForTimeout(1000);

  const series = (await (await fetch(`${API}/api/state`)).json()).data.series;
  const added = series.filter((s) => s.name.startsWith('E2E系列'));
  assert.equal(added.length, 3, `应批量创建 3 个系列，实际 ${added.length}`);
  assert.ok(added.every((s) => s.year === '2025'), '新系列应归入 2025 年度');
  console.log(`PASS #19 批量添加系列成功并按年度分组（新增 ${added.length} 个）`);

  // ── #10/#14 支付密码弹窗文案与不可退款提示 ──────────────
  await web.goto(`${WEB}/`);
  await web.getByRole('link', { name: '查看详情' }).first().click();
  await web.getByRole('button', { name: '立即购买' }).click();
  await web.getByLabel('6 位支付密码').waitFor();
  const placeholder = await web.locator('#payment-pin').getAttribute('placeholder');
  assert.equal(placeholder, '6 位数字', `密码框提示应为「6 位数字」，实际：${placeholder}`);
  const warn = await web.getByText('购买后不能退款').isVisible();
  assert.ok(warn, '支付密码弹窗应醒目提示购买后不能退款');
  console.log('PASS #10/#14 支付密码框提示正确且醒目提示不可退款');
  await web.getByRole('button', { name: '取消' }).click();

  // ── #16 订单详情页 ─────────────────────────────────────
  // 当前登录身份是 test_vip7，让它买一笔卡，这样订单就会出现在「我的订单」里
  const s0 = (await (await fetch(`${API}/api/state`)).json()).data;
  const testUser = s0.users.find((u) => u.username === 'test_vip7');
  const buyRes = await fetch(`${API}/api/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'buyTrade', actorId: testUser.id, payload: { id: 't-1', method: 'now', pin: '123456' } }),
  });
  const buyJson = await buyRes.json();
  assert.ok(buyJson.ok, `下单应成功：${buyJson.error}`);

  await web.goto(`${WEB}/my-orders`);
  await web.getByText('我的订单', { exact: true }).first().waitFor();
  // 页面可能还持有重置前的旧状态，强制刷新以确保读到最新订单
  await web.reload();
  await web.getByText('我的订单', { exact: true }).first().waitFor();
  // 等待订单卡片出现（多客户端同步存在短暂延迟）
  const orderLink = web.locator('a[href^="/order/"]').first();
  for (let i = 0; i < 20 && (await orderLink.count()) === 0; i += 1) {
    await web.waitForTimeout(500);
  }
  assert.ok(await orderLink.count() > 0, `订单列表应出现可点击的订单卡片（诊断：session=${await web.evaluate(() => localStorage.getItem('twtcards-local-v1:session'))} url=${web.url()} 文本=${(await web.locator('body').innerText()).slice(0, 200).replace(/\n+/g, ' | ')}）`);
  await orderLink.click();
  await web.locator('h1').first().waitFor({ timeout: 10000 });
  await web.waitForTimeout(500);
  const detailText = await web.locator('body').innerText();
  for (const label of ['订单号', '买家信息', '卖家信息', '核销情况', '卡面信息', '订单与时间线']) {
    assert.ok(detailText.includes(label), `订单详情应包含「${label}」`);
  }
  console.log('PASS #16 订单可进入详情页（含卡面/买卖双方/核销情况）');

  // ── #15 我的交易/我的拍卖已并入我的订单 ────────────────
  await web.goto(`${WEB}/my-orders`);
  await web.waitForTimeout(700);
  for (const tab of ['我卖出的', '我买入的', '我发起的拍卖', '我参与的出价']) {
    await web.getByRole('tab', { name: tab }).click();
    await web.waitForTimeout(250);
  }
  console.log('PASS #15 我的订单已含交易/拍卖标签页');

  // ── #17 后台用订单号核销 ──────────────────────────────
  const stateNow = (await (await fetch(`${API}/api/state`)).json()).data;
  const pendingOrder = stateNow.orders.find((o) => o.status === 'pending_delivery' && o.deliveryCode);
  if (pendingOrder) {
    await admin.goto(`${ADMIN}/`);
    await admin.waitForTimeout(800);
    // 后台可能仍保持登录态；只有在看到登录框时才需要重新登录
    const adminLoginBox = admin.getByLabel('管理员账号');
    if (await adminLoginBox.count()) {
      await adminLoginBox.fill('admin');
      await admin.getByLabel('密码', { exact: true }).fill('123456');
      await admin.getByRole('button', { name: '登录管理后台' }).click();
    }
    await admin.getByText('后台管理', { exact: true }).first().waitFor();
    await admin.getByRole('tab', { name: '核销' }).click();
    await admin.waitForTimeout(400);

    // 输入订单号（而非交付码）完成核销
    await admin.getByPlaceholder('输入或扫码得到的交付码 / 订单号').fill(pendingOrder.code);
    await admin.getByRole('button', { name: '手动核销' }).click();
    await admin.waitForTimeout(1200);
    const verifyToast = (await toastTexts(admin)).join(' ');
    assert.ok(verifyToast.includes('核销成功'), `订单号核销应成功，实际提示：${verifyToast}`);

    const afterOrder = (await (await fetch(`${API}/api/state`)).json()).data.orders.find((o) => o.id === pendingOrder.id);
    assert.equal(afterOrder.status, 'delivered', '核销后订单状态应为已交付');
    assert.ok(afterOrder.deliveredAt, '核销时间应被记录');
    console.log(`PASS #17 后台用订单号 ${pendingOrder.code} 核销成功，且记录了核销时间`);
  } else {
    console.log('SKIP #17 没有待核销订单');
  }

  // ── #2 扫码核销入口可用 ─────────────────────────────
  await admin.getByRole('tab', { name: '核销' }).click();
  await admin.waitForTimeout(300);
  const scanBtn = admin.getByRole('button', { name: '扫码核销' });
  assert.ok(await scanBtn.count() > 0, '核销页应有扫码核销入口');
  // 点击后应弹出带实时画面的弹窗（完整的画面/解码/核销链路见 tests/e2e-scanner.mjs）
  await scanBtn.click();
  const scannerDialog = admin.locator('[role="dialog"]').filter({ hasText: '将交付二维码对准取景框' });
  await scannerDialog.waitFor({ timeout: 8000 });
  assert.ok(await scannerDialog.isVisible(), '扫码核销应弹出弹窗');
  const hasVideo = await admin.locator('[role="dialog"] video').count();
  assert.ok(hasVideo > 0, '扫码弹窗内应包含显示实时画面的 video 元素');
  console.log('PASS #2 扫码核销弹窗可打开且包含实时画面');
  await admin.getByRole('button', { name: '取消' }).click();
  await admin.waitForTimeout(500);

  console.log(`\n页面 JS 错误：${errors.length ? JSON.stringify(errors) : '无'}`);
} catch (error) {
  console.log(`FAIL ${error.message}`);
  if (errors.length) console.log(`页面 JS 错误：${JSON.stringify(errors)}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}