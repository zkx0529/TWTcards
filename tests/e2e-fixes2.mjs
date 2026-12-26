// 补充验证：#5 #6 #9 #11 #12 #13 #18 #23 中尚未覆盖的部分。
// 复用已启动的服务与 E2E 相同的运行方式。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { resetDemoData } from './helpers/reset.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TWT_PLAYWRIGHT_PATH || 'playwright');

const API = process.env.TWT_API_VERIFY || 'http://127.0.0.1:8787';
const WEB = process.env.TWT_WEB || 'http://127.0.0.1:28887';
const ADMIN = process.env.TWT_ADMIN_WEB || 'http://127.0.0.1:28888';
const ROOT = process.cwd();

const cmd = async (type, actorId, payload = {}) => (await (await fetch(`${API}/api/command`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ type, actorId, payload }),
})).json());
const state = async () => (await (await fetch(`${API}/api/state`)).json()).data;

const results = [];
const check = (name, cond, detail = '') => {
  results.push({ name, ok: Boolean(cond) });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

await resetDemoData(API);
// ── #5 启动脚本编码（静态检查，无需浏览器）────────────
const launcher = fs.readFileSync(path.join(ROOT, '启动本地服务.bat'));
check('#5 启动脚本无非 ASCII 字节', ![...launcher].some((b) => b > 127), `非 ASCII 字节数 ${[...launcher].filter((b) => b > 127).length}`);
check('#5 启动脚本使用 CRLF 换行', launcher.includes(13) && launcher.includes(10));
const launcherText = launcher.toString('ascii');
check('#5 脚本不提示写死初始密码', !launcherText.includes('123456'));
check('#5 本地识别脚本已删除', !fs.existsSync(path.join(ROOT, 'start-recognition-api.bat')));

const browser = await chromium.launch({ headless: true, channel: 'msedge' });
const context = await browser.newContext();
const web = await context.newPage();
const admin = await context.newPage();
const errors = [];
context.on('page', (page) => page.on('pageerror', (e) => errors.push(e.message)));

try {
  // ── #11 头像生成功能已删除 ──────────────────────────
  check('#11 domain 不再包含 generateAvatar 命令', !fs.readFileSync(path.join(ROOT, 'src/lib/domain.ts'), 'utf8').includes('generateAvatar'));
  check('#11 ProfilePage 不再含头像生成入口', !fs.readFileSync(path.join(ROOT, 'src/pages/ProfilePage/ProfilePage.tsx'), 'utf8').includes('生成本地头像'));
  const rulesText = fs.readFileSync(path.join(ROOT, 'src/pages/PublicRulesPage/PublicRulesPage.tsx'), 'utf8');
  check('#11 公示页已移除头像生成费用', !rulesText.includes('2,500 TB'));
  // 支付密码仍保留（不能连功能一起删掉）
  check('#11 支付密码设置功能仍保留', fs.readFileSync(path.join(ROOT, 'src/pages/ProfilePage/ProfilePage.tsx'), 'utf8').includes('设置支付密码'));

  // ── #12 重置演示数据只在后台 ────────────────────────
  check('#12 用户端已无重置演示数据按钮', !fs.readFileSync(path.join(ROOT, 'src/pages/ProfilePage/ProfilePage.tsx'), 'utf8').includes('重置演示数据'));
  check('#12 后台含重置演示数据按钮', fs.readFileSync(path.join(ROOT, 'src/pages/AdminPage/AdminPage.tsx'), 'utf8').includes('重置演示数据'));

  // ── #15 旧页面文件已删除 ────────────────────────────
  check('#15 我的交易独立页面已删除', !fs.existsSync(path.join(ROOT, 'src/pages/MyTradesPage/MyTradesPage.tsx')));
  check('#15 我的拍卖独立页面已删除', !fs.existsSync(path.join(ROOT, 'src/pages/MyAuctionsPage/MyAuctionsPage.tsx')));
  const layoutText = fs.readFileSync(path.join(ROOT, 'src/components/Layout.tsx'), 'utf8');
  check('#15 账户菜单不再有「我的交易」「我的拍卖」两项', !layoutText.includes("navigate('/my-trades')") && !layoutText.includes("navigate('/my-auctions')"));

  // ── #11/#6 登录后进入用户端 ──────────────────────────
  await web.goto(`${WEB}/login`);
  await web.locator('#login-account').fill('test_vip7');
  await web.locator('#login-password').fill(process.env.TWT_SEED_DEMO_PASSWORD || 'test-demo-password');
  await web.getByRole('button', { name: '登录', exact: true }).click();
  await web.getByRole('link', { name: '交易大厅', exact: true }).first().waitFor({ timeout: 15000 });

  // #9 注册页提示初始余额为 0
  await web.goto(`${WEB}/login`);
  await web.getByRole('tab', { name: '注册' }).click();
  await web.waitForTimeout(400);
  const registerText = await web.locator('body').innerText();
  check('#9 注册页说明初始余额为 0', registerText.includes('初始余额为 0'), registerText.match(/新用户[^\n]*/)?.[0] ?? '');
  check('#8 登录页不再提示演示账号密码', !registerText.includes('demo1234'));

  // ── #6 重复按钮去重：账户菜单只有单一「我的订单」入口 ──
  await web.goto(`${WEB}/`);
  await web.waitForTimeout(800);
  await web.locator('.fixed.bottom-4 button').first().click();
  await web.waitForTimeout(600);
  const menuItems = await web.locator('[role="menuitem"]').allTextContents();
  check('#6 菜单只有一处「我的订单」', menuItems.filter((t) => t.includes('我的订单')).length === 1, menuItems.join(' / '));
  check('#6 菜单无「我的交易」「我的拍卖」', !menuItems.some((t) => t.includes('我的交易') || t.includes('我的拍卖')));

  // ── #13 AI验真标签展示 ──────────────────────────────
  const s = await state();
  const tradeId = s.trades[0].id;
  await cmd('updateTrade', s.trades[0].sellerId, { id: tradeId, patch: { aiVerified: true } });
  await web.goto(`${WEB}/trade/${tradeId}`);
  await web.waitForTimeout(1200);
  const tradeText = await web.locator('body').innerText();
  check('#13 详情页显示「AI验真」标签', tradeText.includes('AI验真'));

  // 取消标记后标签应消失
  await cmd('updateTrade', s.trades[0].sellerId, { id: tradeId, patch: { aiVerified: false } });
  await web.reload();
  await web.waitForTimeout(1000);
  const tradeText2 = await web.locator('body').innerText();
  check('#13 未标记的卡不显示该标签', !tradeText2.includes('AI验真'));

  // ── #18 后台订单详情 ────────────────────────────────
  await cmd('buyTrade', 'u-admin', { id: s.trades[0].id, method: 'now', pin: '123456' });
  await admin.goto(`${ADMIN}/`);
  await admin.waitForTimeout(800);
  if (await admin.getByLabel('管理员账号').count()) {
    await admin.getByLabel('管理员账号').fill('admin');
    await admin.getByLabel('密码', { exact: true }).fill('123456');
    await admin.getByRole('button', { name: '登录管理后台' }).click();
  }
  await admin.getByText('后台管理', { exact: true }).first().waitFor();
  await admin.getByRole('tab', { name: '订单/交易' }).click();
  await admin.waitForTimeout(700);
  const adminText = await admin.locator('body').innerText();
  check('#18 后台订单列表显示核销情况', adminText.includes('待核销') || adminText.includes('已核销'), '核销情况列');
  await admin.getByRole('button', { name: '详情' }).first().click();
  await admin.waitForTimeout(900);
  const dialogText = await admin.locator('[role="dialog"]').innerText();
  for (const label of ['卡面信息', '买家', '卖家', '核销时间', '上架时间', '交付码']) {
    check(`#18 订单详情含「${label}」`, dialogText.includes(label));
  }
  await admin.getByRole('button', { name: '关闭' }).click();

  // ── #23 拍卖加价免密的界面提示 ──────────────────────
  await web.goto(`${WEB}/auction`);
  await web.waitForTimeout(800);
  const auctionCreated = await cmd('createAuction', 'u-seller7', {
    input: {
      seriesId: 's-anniv', cardCode: '29', ability: 145, advance: 0, enhance: 0, breakLevel: 0,
      specials: [], addons: [], startPrice: 10000, minIncrement: 1000,
      startAt: new Date(Date.now() - 60000).toISOString(),
      endAt: new Date(Date.now() + 3600000).toISOString(),
    },
  });
  const auctionId = auctionCreated.data?.result?.auctionId;
  // 以 test_vip7 身份登录（V7 可出价）
  await web.goto(`${WEB}/auction/${auctionId}`);
  await web.waitForTimeout(1200);
  const firstBidText = await web.locator('body').innerText();
  check('#23 首次出价提示需要支付密码', firstBidText.includes('首次参与需输入'), firstBidText.match(/首次[^\n]*/)?.[0] ?? '');

  await web.locator('#bid-amount').fill('10000');
  await web.getByRole('button', { name: '提交出价' }).click();
  await web.waitForTimeout(700);
  check('#23 首次出价弹出支付密码框', await web.locator('#payment-pin').count() > 0);
  await web.locator('#payment-pin').fill('123456');
  await web.getByRole('button', { name: '确认出价' }).click();
  await web.waitForTimeout(1500);

  await web.reload();
  await web.waitForTimeout(1200);
  const afterText = await web.locator('body').innerText();
  check('#23 二次加价提示免密', afterText.includes('后续加价无需再输入支付密码'), afterText.match(/你已参与[^\n]*/)?.[0] ?? '');
  await web.locator('#bid-amount').fill('11000');
  await web.getByRole('button', { name: '提交出价' }).click();
  await web.waitForTimeout(1200);
  const bidToast = (await web.locator('[data-sonner-toast]').allTextContents()).join(' ');
  check('#23 免密加价直接成功', bidToast.includes('加价成功'), bidToast || '(无提示)');
  check('#23 免密加价不再弹支付密码框', await web.locator('#payment-pin').count() === 0);
} catch (error) {
  check('E2E 执行', false, error.message);
} finally {
  console.log(`\n页面 JS 错误：${errors.length ? JSON.stringify(errors) : '无'}`);
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`=== 汇总：${results.length - failed.length}/${results.length} 通过 ===`);
if (failed.length) {
  failed.forEach((f) => console.log(`  未通过：${f.name}`));
  process.exitCode = 1;
}