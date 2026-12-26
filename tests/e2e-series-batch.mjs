// 后台「批量添加卡面系列」的浏览器端回归验证。
//
// 验证的是单元测试覆盖不到的部分：弹窗交互、实时预览、提示文案是否如实。
//   · 年度可自由输入（不再受限于已有年度下拉）
//   · 混合分隔符的粘贴能被正确拆分
//   · 预览里的「将新建 / 会跳过」数量与实际落库一致
//   · 成功提示只把真正新建的算进去，跳过的重名单独说明
//
// 运行：
//   TWT_PLAYWRIGHT_PATH=<playwright 路径> \
//   TWT_ADMIN_WEB=http://127.0.0.1:28999 \
//   TWT_API_VERIFY=http://127.0.0.1:8899 \
//   node tests/e2e-series-batch.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resetDemoData } from './helpers/reset.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TWT_PLAYWRIGHT_PATH || 'playwright');

const API = process.env.TWT_API_VERIFY || 'http://127.0.0.1:8787';
const ADMIN = process.env.TWT_ADMIN_WEB || 'http://127.0.0.1:28888';

const browser = await chromium.launch({ headless: true, channel: 'msedge' });
const context = await browser.newContext();
const errors = [];
context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)));

const admin = await context.newPage();
const toastTexts = (page) => page.locator('[data-sonner-toast]').allTextContents();

try {
  await resetDemoData(API);
  await admin.goto(`${ADMIN}/`);
  await admin.getByLabel('管理员账号').fill('admin');
  await admin.getByLabel('密码', { exact: true }).fill('123456');
  await admin.getByRole('button', { name: '登录管理后台' }).click();
  await admin.getByText('后台管理', { exact: true }).first().waitFor({ timeout: 15000 });

  // ── 进入「系列」页签，打开批量添加弹窗 ──────────────────
  await admin.getByRole('tab', { name: '系列' }).click();
  await admin.getByRole('button', { name: '批量添加系列' }).first().click();
  const dialog = admin.locator('[role="dialog"]').filter({ hasText: '批量添加卡面系列' });
  await dialog.waitFor({ timeout: 10000 });

  // ── 年度可自由输入：2026 不在旧下拉的候选里 ──────────────
  const yearInput = dialog.locator('input[list="series-year-options"]');
  assert.equal(await yearInput.count(), 1, '年度应是可输入的输入框，而不是只能选的下拉');
  await yearInput.fill('2026年度');

  // ── 混合分隔符 + 批内重复 + 库里已有（404）──────────────
  const namesField = dialog.locator('textarea');
  await namesField.fill('星海系列\n彗星系列，星云系列、脉冲系列;脉冲系列\n404');

  // ── 预览数量必须与实际落库一致 ──────────────────────────
  const preview = dialog.locator('div').filter({ hasText: '识别到' }).last();
  const previewText = (await preview.textContent()) ?? '';
  assert.ok(previewText.includes('识别到 5'), `预览应识别到 5 个名称，实际：${previewText}`);
  assert.ok(previewText.includes('将新建 4'), `预览应显示将新建 4 个，实际：${previewText}`);
  assert.ok(previewText.includes('跳过 1'), `预览应显示跳过 1 个，实际：${previewText}`);
  console.log(`PASS 预览数量正确：${previewText.replace(/\s+/g, ' ').trim()}`);

  // ── 创建按钮上的数量与预览一致 ──────────────────────────
  const createButton = dialog.getByRole('button', { name: /创建 \d+ 个系列/ });
  assert.equal(await createButton.count(), 1, '创建按钮应显示将要创建的数量');
  assert.ok((await createButton.textContent())?.includes('4'), '创建按钮数量应与预览一致');
  console.log(`PASS 创建按钮：${(await createButton.textContent())?.trim()}`);

  // ── 提交：提示只把真正新建的算进去，跳过的重名单独说明 ──
  await createButton.click();
  await admin.waitForTimeout(1200);
  const toasts = await toastTexts(admin);
  const joined = toasts.join(' | ');
  assert.ok(joined.includes('已添加 4 个系列到 2026年度'), `成功提示应写明新增 4 个，实际：${joined}`);
  assert.ok(joined.includes('跳过 1 个已存在'), `成功提示应说明跳过的重名项，实际：${joined}`);
  assert.ok(joined.includes('404'), `跳过提示应点名被跳过的系列，实际：${joined}`);
  console.log(`PASS 成功提示如实：${joined.replace(/\s+/g, ' ')}`);

  // ── 列表里出现新年度分组与新系列 ────────────────────────
  const body = (await admin.locator('body').textContent()) ?? '';
  assert.ok(body.includes('2026年度'), '列表应出现 2026 年度分组');
  ['星海系列', '彗星系列', '星云系列', '脉冲系列'].forEach((name) => {
    assert.ok(body.includes(name), `列表应包含新建的系列「${name}」`);
  });
  console.log('PASS 列表已按 2026 年度分组展示 4 个新系列');

  // ── 服务端确实落了库，且只落了 4 个 ────────────────────
  const state = await (await fetch(`${API}/api/state`)).json();
  const series = state.data.series;
  const created = series.filter((item) => ['星海系列', '彗星系列', '星云系列', '脉冲系列'].includes(item.name));
  assert.equal(created.length, 4, '服务端应只落 4 个新系列');
  created.forEach((item) => assert.equal(item.year, '2026', '新系列应归入 2026 年度'));
  assert.equal(series.filter((item) => item.name === '脉冲系列').length, 1, '批内重复只应建一个');
  console.log('PASS 服务端落库正确：4 个新系列，年度均为 2026');

  // ── 再次提交同一批：全部已存在 → 应提示且不新增 ────────
  await admin.getByRole('button', { name: '批量添加系列' }).first().click();
  const dialog2 = admin.locator('[role="dialog"]').filter({ hasText: '批量添加卡面系列' });
  await dialog2.waitFor({ timeout: 10000 });
  await dialog2.locator('input[list="series-year-options"]').fill('2026');
  await dialog2.locator('textarea').fill('星海系列\n彗星系列');
  const createButton2 = dialog2.getByRole('button', { name: /创建/ });
  assert.equal(await createButton2.isDisabled(), true, '没有可新建的系列时创建按钮应禁用');
  console.log('PASS 全部已存在时创建按钮禁用');
  await admin.keyboard.press('Escape');

  // ── 年度留空 = 不归年度，应落进「未归类」分组 ──────────
  await admin.waitForTimeout(400);
  await admin.getByRole('button', { name: '批量添加系列' }).first().click();
  const dialog3 = admin.locator('[role="dialog"]').filter({ hasText: '批量添加卡面系列' });
  await dialog3.waitFor({ timeout: 10000 });
  await dialog3.locator('input[list="series-year-options"]').fill('');
  await dialog3.locator('textarea').fill('未归类系列甲\n未归类系列乙');
  const preview3 = dialog3.locator('div').filter({ hasText: '识别到' }).last();
  assert.ok(((await preview3.textContent()) ?? '').includes('归入：未归类'), '预览应显示归入未归类');
  await dialog3.getByRole('button', { name: /创建 2 个系列/ }).click();
  await admin.waitForTimeout(1200);
  const toasts3 = (await toastTexts(admin)).join(' | ');
  assert.ok(toasts3.includes('已添加 2 个系列（未归年度）'), `提示应写明未归年度，实际：${toasts3}`);
  const body3 = (await admin.locator('body').textContent()) ?? '';
  assert.ok(body3.includes('未归类'), '列表应出现「未归类」分组');
  const state3 = await (await fetch(`${API}/api/state`)).json();
  const ungrouped = state3.data.series.filter((item) => item.name.startsWith('未归类系列'));
  assert.equal(ungrouped.length, 2, '服务端应落 2 个未归类系列');
  ungrouped.forEach((item) => assert.equal(item.year, '', '未归年度的系列 year 应为空'));
  console.log('PASS 年度留空可提交，落入「未归类」分组');

  // ── 年度填了但识别不出年份 → 应拦下并提示 ──────────────
  await admin.waitForTimeout(400);
  await admin.getByRole('button', { name: '批量添加系列' }).first().click();
  const dialog4 = admin.locator('[role="dialog"]').filter({ hasText: '批量添加卡面系列' });
  await dialog4.waitFor({ timeout: 10000 });
  await dialog4.locator('input[list="series-year-options"]').fill('最新');
  await dialog4.locator('textarea').fill('非法年度系列');
  await dialog4.getByRole('button', { name: /创建 1 个系列/ }).click();
  await admin.waitForTimeout(800);
  const toasts4 = (await toastTexts(admin)).join(' | ');
  assert.ok(toasts4.includes('留空'), `应提示年度写法或留空，实际：${toasts4}`);
  const state4 = await (await fetch(`${API}/api/state`)).json();
  assert.equal(state4.data.series.some((item) => item.name === '非法年度系列'), false, '非法年度不应落库');
  console.log('PASS 年度识别不出年份时拦下并提示，未落库');
  await admin.keyboard.press('Escape');

  assert.equal(errors.length, 0, `页面不应有脚本错误：${errors.join(' | ')}`);
  console.log('\n全部通过：批量添加卡面系列');
} finally {
  await browser.close();
}
