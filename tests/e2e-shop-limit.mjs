// 商城限购显示 / 前置商品激活 / 订单页缩略图的浏览器端回归验证。
//
// 验证单元测试覆盖不到的部分：弹窗里的文案是否与后端规则对得上、
// 后台下拉是否真的去掉了「前置商品解锁」、订单卡片是否显示商品图而不是核销码。
//
// 运行：
//   TWT_PLAYWRIGHT_PATH=<playwright 路径> \
//   TWT_WEB=http://127.0.0.1:28887 \
//   TWT_ADMIN_WEB=http://127.0.0.1:28888 \
//   TWT_API_VERIFY=http://127.0.0.1:8787 \
//   node tests/e2e-shop-limit.mjs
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

async function login(page, base, account, password, buttonLabel, expectText) {
  await page.goto(`${base}/`);
  const accountLabel = base === ADMIN ? '管理员账号' : '用户名或邮箱';
  const passwordLabel = base === ADMIN ? '密码' : '登录密码';
  await page.getByLabel(accountLabel).fill(account);
  await page.getByLabel(passwordLabel, { exact: true }).fill(password);
  await page.getByRole('button', { name: buttonLabel }).click();
  await page.getByText(expectText, { exact: true }).first().waitFor({ timeout: 15000 });
}

try {
  await resetDemoData(API);
  // ── 后台：限购方式下拉不应再有「前置商品解锁」，且有「不限购」 ──
  await login(admin, ADMIN, 'admin', '123456', '登录管理后台', '后台管理');
  await admin.getByRole('tab', { name: '商城' }).click();

  const limitSelect = admin.locator('select').filter({ has: admin.locator('option[value="none"]') });
  await limitSelect.first().waitFor({ timeout: 10000 });
  const options = await limitSelect.first().locator('option').allTextContents();
  console.log(`PASS 限购方式选项：${options.join(' / ')}`);
  assert.ok(options.includes('不限购'), '限购方式里应有「不限购」');
  assert.ok(!options.some((text) => text.includes('前置商品解锁')), '限购方式里不应再有「前置商品解锁」');

  // 前置商品 ID 输入框始终可编辑（不再是「仅解锁型生效」）
  const unlockInput = admin.getByPlaceholder('前置商品 ID（可从下方商品维护列表复制）');
  assert.equal(await unlockInput.count(), 1, '前置商品 ID 输入框应存在');
  assert.equal(await unlockInput.isDisabled(), false, '前置商品 ID 输入框不应被禁用');
  console.log('PASS 前置商品 ID 输入框始终可填');

  // ── 用户端：确认购买弹窗的限购文案要与商品实际配置一致 ──────
  await login(web, WEB, 'test_vip7', '123456', '登录', 'TB 商城');
  await web.goto(`${WEB}/shop`);
  await web.getByText('TB 商城', { exact: true }).first().waitFor({ timeout: 15000 });

  // 「基础人员卡包（特价）」是总限购 1 件 —— 弹窗必须显示 1，而不是写死的 99。
  const saleCard = web.locator('div.card-lift').filter({ hasText: '基础人员卡包（特价）' });
  await saleCard.getByRole('button', { name: '购买' }).click();
  const buyDialog = web.locator('[role="dialog"]').filter({ hasText: '确认购买' });
  await buyDialog.waitFor({ timeout: 10000 });

  const dialogText = (await buyDialog.textContent()) ?? '';
  console.log(`PASS 购买弹窗文案：${dialogText.replace(/\s+/g, ' ').trim().slice(0, 220)}`);
  assert.ok(dialogText.includes('限购 1 件'), `弹窗应显示限购 1 件，实际：${dialogText}`);
  assert.ok(dialogText.includes('已购 0 件'), '弹窗应显示已购 0 件');
  assert.ok(dialogText.includes('最多可购 1 件'), '弹窗应显示本次最多可购 1 件');
  assert.ok(!dialogText.includes('单次最多购买 99 件'), '弹窗不应再显示写死的「单次最多购买 99 件」');

  // 数量输入框的上限应被压到 1
  const quantityInput = buyDialog.locator('#buy-quantity');
  assert.equal(await quantityInput.getAttribute('max'), '1', '数量输入框上限应为实际可购数量 1');
  console.log('PASS 数量输入框上限与限购一致（max=1）');

  await buyDialog.getByRole('button', { name: '取消' }).click().catch(async () => {
    await pageEscape(web);
  });

  // ── 前置商品：「曼城联名包」需先买「至尊精选包」，未满足时购买按钮禁用 ──
  await web.goto(`${WEB}/shop`);
  await web.getByText('TB 商城', { exact: true }).first().waitFor({ timeout: 15000 });
  const cityCard = web.locator('div.card-lift').filter({ hasText: '曼城联名包1张' });
  const cityText = (await cityCard.textContent()) ?? '';
  assert.ok(cityText.includes('需先购买「至尊精选包」满 1 件'), `商品卡应提示前置商品要求，实际：${cityText}`);
  assert.ok(cityText.includes('已购 0 件'), '商品卡应显示前置商品已购数量');
  console.log('PASS 前置商品要求在商品卡上如实展示');
  const cityBuy = cityCard.getByRole('button', { name: '购买' });
  assert.equal(await cityBuy.isDisabled(), true, '未满足前置条件时购买按钮应禁用');
  console.log('PASS 前置条件未满足时购买按钮禁用');

  // ── 订单页：缩略图应是商品图，不是核销码 ──────────────────
  // 先通过命令接口给商品贴一张图并下单，这样订单卡上才有图可显示。
  // 判别依据：商品图是 JPEG（data:image/jpeg），核销码是 qrcode 库生成的 PNG（data:image/png）。
  const PRODUCT_IMAGE = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';
  const command = async (type, actorId, payload) => {
    const response = await fetch(`${API}/api/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, actorId, payload }),
    });
    return response.json();
  };
  const patched = await command('updateShopItem', 'u-admin', {
    id: 'i-premium',
    patch: { imageDataUrl: PRODUCT_IMAGE },
  });
  assert.equal(patched.ok, true, '给商品设置图片应成功');
  const bought = await command('buyShopItem', 'u-test', { id: 'i-premium', quantity: 1 });
  assert.equal(bought.ok, true, '下单应成功');

  await web.goto(`${WEB}/my-orders`);
  await web.getByText('我的订单 · 交易 · 拍卖', { exact: true }).waitFor({ timeout: 15000 });
  const orderCard = web.locator('a[href^="/order/"]').first();
  await orderCard.waitFor({ timeout: 10000 });

  const imgSrcs = await orderCard.locator('img').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('src') ?? ''));
  console.log(`PASS 订单卡图片数量：${imgSrcs.length}`);
  assert.ok(imgSrcs.length > 0, '订单卡应至少有一张缩略图');
  assert.ok(
    imgSrcs.every((src) => src.startsWith('data:image/jpeg')),
    `订单卡缩略图应是商品图片（JPEG），实际：${imgSrcs.map((src) => src.slice(0, 24)).join(' | ')}`,
  );
  console.log('PASS 订单卡缩略图是商品图而非核销码（无 PNG 二维码）');

  // 核销码以文字形式出现，方便直接复制给管理员。
  const orderText = (await orderCard.textContent()) ?? '';
  assert.ok(orderText.includes('交付码'), '订单卡应以文字展示交付码');
  console.log('PASS 订单卡以文字展示交付码');

  if (errors.length) {
    throw new Error(`浏览器出现未捕获异常：\n${errors.join('\n')}`);
  }
  console.log('\n全部通过');
} finally {
  await browser.close();
}

async function pageEscape(page) {
  await page.keyboard.press('Escape');
}
