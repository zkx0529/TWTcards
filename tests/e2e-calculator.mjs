// 用户端「计算器 / 识别卡面计算」全链路浏览器验证。
//
// 起一个假视觉模型 + 隔离的 api-server（独立端口、独立数据库），
// 用合成卡面图走完整链路：登录 → 打开计算器 → 上传卡面 → 识别回填 → 估值 → 停用开关。
//
// 准备（另开终端，用户端 Vite 必须指向下面这个隔离 API，否则脚本会拒绝运行）：
//   TWT_API_TARGET=http://127.0.0.1:8834 npx vite --port 28994 --strictPort
// 运行：
//   TWT_PLAYWRIGHT_PATH=<playwright-path> \
//   TWT_WEB=http://127.0.0.1:28994 TWT_API_VERIFY=http://127.0.0.1:8834 \
//   node --experimental-strip-types tests/e2e-calculator.mjs
// 本地代理识别已删除，云端 baseUrl 不允许指向本地假模型，本脚本的假模型链路已失效。
// 提示词/解析覆盖见 tests/recognition-proxy.mjs，HTTP 鉴权覆盖见 tests/security-http.test.mjs。
if (process.env.TWT_RUN_LEGACY_E2E !== '1') {
  console.log('SKIP: 云端识别无法使用本地假模型；设置 TWT_RUN_LEGACY_E2E=1 强制运行旧脚本');
  process.exit(0);
}
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { calculateCardValue } from '../src/lib/twt.ts';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TWT_PLAYWRIGHT_PATH || 'playwright');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = process.env.TWT_WEB || 'http://127.0.0.1:28994';
const API = process.env.TWT_API_VERIFY || 'http://127.0.0.1:8834';
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'twt-calc-e2e-'));
const dbPath = path.join(tmpDir, 'e2e.db');

// 首轮只抄属性行原文（结构化字段靠规则解析），且没报附加项 → 触发针对性复识别。
// 第二轮补上角落的 Only1 标记，验证「附加项只做加法」与两轮结果合并。
const receivedPrompts = [];
const modelResults = [
  { attributeRowText: '143 △5 ○8 (+5)', cardText: '经典（绿）', confidence: 0.91 },
  { addons: ['only1'], cardText: 'ONLY1 签名' },
];
const fakeModel = http.createServer((request, response) => {
  let body = '';
  request.on('data', (chunk) => { body += chunk; });
  request.on('end', () => {
    const payload = JSON.parse(body);
    receivedPrompts.push(payload.messages?.[0]?.content?.[0]?.text ?? '');
    const callIndex = receivedPrompts.length - 1;
    const content = JSON.stringify(modelResults[callIndex] ?? {});
    // 故意让模型慢一点：真实识别要几秒，这样前端的伪进度条有机会被观察到。
    const delay = callIndex === 0 ? 1100 : 450;
    setTimeout(() => {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ choices: [{ message: { content } }] }));
    }, delay);
  });
});
await new Promise((resolve) => fakeModel.listen(0, '127.0.0.1', resolve));
const fakePort = fakeModel.address().port;

// 真 api-server，但数据库在临时目录，绝不碰开发库。
const apiServer = spawn(process.execPath, ['--experimental-strip-types', 'api-server/server.mjs'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: new URL(API).port || '8834',
    HOST: '127.0.0.1',
    TWT_DB_PATH: dbPath,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
apiServer.stderr.on('data', (chunk) => {
  const text = String(chunk);
  if (!text.includes('ExperimentalWarning')) process.stderr.write(text);
});

async function waitForApi(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${API}/health`);
      if (response.ok) return await response.json();
    } catch { /* 还没起来 */ }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error('api-server 启动超时');
}

const results = [];
const check = (name, cond, detail = '') => {
  results.push({ name, ok: Boolean(cond) });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

const browser = await chromium.launch({ headless: true, channel: 'msedge' });
const context = await browser.newContext();
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

try {
  const health = await waitForApi();
  assert.equal(path.resolve(health.database.path), path.resolve(dbPath), '隔离 API 未使用临时数据库');

  // 关键安全校验：用户端 Vite 的 /api 代理必须指向这个隔离实例，
  // 否则识别请求和下面的设置写入会打到开发库。
  const proxied = await fetch(`${WEB}/health`).then((res) => res.json()).catch(() => null);
  assert.ok(proxied?.database?.path, `用户端 ${WEB} 未启动，或 /health 未代理到 API`);
  assert.equal(
    path.resolve(proxied.database.path),
    path.resolve(dbPath),
    `用户端 ${WEB} 没有指向隔离 API ${API}；请用 TWT_API_TARGET=${API} 启动 Vite`,
  );

  const stateBefore = await fetch(`${API}/api/state`).then((res) => res.json());

  await page.goto(`${WEB}/login`, { waitUntil: 'networkidle' });
  await page.fill('#login-account', 'admin');
  await page.fill('#login-password', '123456');
  await page.locator('button.w-full', { hasText: '登录' }).first().click();
  await page.waitForTimeout(1200);

  await page.getByRole('button', { name: '计算器' }).click();
  const dialog = page.locator('[role="dialog"]').filter({ hasText: '卡面价值计算器' });
  await dialog.waitFor({ timeout: 10000 });
  check('计算器出现识别入口', await dialog.getByText('卡片识别计算').isVisible());
  check('提供上传与拍照两种取图方式', await dialog.locator('#calc-image').count() === 1 && await dialog.locator('#calc-camera').count() === 1);

  const baseline = await dialog.locator('.text-gold-gradient').innerText();
  const runButton = dialog.getByRole('button', { name: '开始识别计算' });
  check('未上传卡面时识别按钮不可用', await runButton.isDisabled());

  // 合成一张卡面图（纯绿顶线 + 属性行 + 末行数字）。
  const cardPng = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 1200;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#f2f0e8';
    ctx.fillRect(0, 0, 900, 1200);
    ctx.fillStyle = '#1f9d4d';
    ctx.fillRect(0, 120, 900, 40);
    ctx.fillStyle = '#000';
    ctx.font = 'bold 90px sans-serif';
    ctx.fillText('143', 80, 900);
    ctx.fillText('29', 80, 1150);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const cardFile = path.join(tmpDir, 'card.png');
  fs.writeFileSync(cardFile, Buffer.from(cardPng, 'base64'));
  await page.setInputFiles('#calc-image', cardFile);
  await dialog.locator('img[alt="待识别卡面预览"]').waitFor({ timeout: 10000 });
  check('上传后出现卡面预览', await dialog.locator('img[alt="待识别卡面预览"]').isVisible());

  // 点击缩略图放大核对，且 Esc 只关大图、不能把计算器一起关掉。
  const zoomTrigger = dialog.getByRole('button', { name: '放大查看卡面大图' });
  check('预览图带放大入口', await zoomTrigger.isVisible());
  await zoomTrigger.click();
  const zoomDialog = page.locator('[role="dialog"]').filter({ hasText: '卡面大图' });
  await zoomDialog.waitFor({ timeout: 5000 });
  check('点击图片打开大图查看浮层', await zoomDialog.isVisible());
  // 等 Radix 的淡入动画结束再截图，否则会拍到半透明的中间帧。
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(ROOT, 'outputs', 'calculator-image-zoom.png'), fullPage: true });
  check('大图提供原始尺寸查看', await zoomDialog.getByRole('button', { name: '原始尺寸查看' }).isVisible());
  await zoomDialog.getByRole('button', { name: '原始尺寸查看' }).click();
  check('切换后可回到适应窗口', await zoomDialog.getByRole('button', { name: '适应窗口' }).isVisible());
  await page.keyboard.press('Escape');
  await zoomDialog.waitFor({ state: 'hidden', timeout: 5000 });
  check('Esc 只关大图，计算器仍打开', await dialog.isVisible());

  // 等识别配置加载完（按钮由 disabled 变可用），再发起识别。
  const deadline = Date.now() + 10000;
  while (await runButton.isDisabled() && Date.now() < deadline) await page.waitForTimeout(150);
  check('识别配置就绪后按钮可用', await runButton.isEnabled());

  await runButton.click();
  const progressBar = dialog.getByRole('progressbar', { name: '识别进度' });
  await progressBar.waitFor({ timeout: 5000 });
  check('识别期间显示伪进度条', await progressBar.isVisible());
  const phaseText = await page.locator('#calc-recognition-phase').innerText();
  check('进度条显示当前阶段文案', /正在/.test(phaseText), phaseText);
  await page.waitForTimeout(800);
  const progressed = Number(await progressBar.getAttribute('aria-valuenow'));
  check('进度随耗时推进', progressed > 3, `aria-valuenow=${progressed}`);
  await page.screenshot({ path: path.join(ROOT, 'outputs', 'calculator-recognition-progress.png'), fullPage: true });

  const receipt = dialog.locator('[role="status"]');
  await receipt.waitFor({ timeout: 20000 });
  check('识别完成后进度条收起', await progressBar.count() === 0);
  const receiptText = await receipt.innerText();
  check('识别回执列出已填入字段', /已填入能力值、进阶、强化、突破/.test(receiptText), receiptText);

  const readValue = async (id) => page.inputValue(id).catch(() => '');
  check('能力值自动回填 143', await readValue('#calc-ability') === '143', await readValue('#calc-ability'));
  check('进阶自动回填 5', await readValue('#calc-advance') === '5', await readValue('#calc-advance'));
  check('强化自动回填 5', await readValue('#calc-enhance') === '5', await readValue('#calc-enhance'));
  check('突破自动回填 8', await readValue('#calc-breakLevel') === '8', await readValue('#calc-breakLevel'));

  const only1State = await dialog.locator('label', { hasText: 'Only1' }).locator('button[role="checkbox"]').getAttribute('data-state');
  check('复识别补到的 Only1 自动勾选', only1State === 'checked', `data-state=${only1State}`);

  const expected = calculateCardValue({ ability: 143, advance: 5, enhance: 5, breakLevel: 8, addons: ['only1'] });
  const valueText = await dialog.locator('.text-gold-gradient').innerText();
  check('估值按回填参数重算', valueText.includes(expected.toLocaleString('zh-CN')) && valueText !== baseline, `${baseline} → ${valueText}`);
  check('结果标注参数来源为 AI 识别', (await dialog.getByText(/参数来源：/).innerText()).includes('AI 识别'));

  // 首轮全量识别、第二轮只补卡面标记：计算器不需要系列与代号的复识别。
  check('触发了针对性二次识别', receivedPrompts.length === 2, `模型调用 ${receivedPrompts.length} 次`);
  check('复识别提示词只问卡面标记', /卡面标记：只回答/.test(receivedPrompts[1] ?? ''));
  check('复识别不再追问系列 / 代号', !/- 系列：只回答|- 卡片代号（人员代号）：只回答/.test(receivedPrompts[1] ?? ''));

  const stateAfter = await fetch(`${API}/api/state`).then((res) => res.json());
  const counts = (state) => ({
    trades: state.data.trades?.length ?? 0,
    orders: state.data.orders?.length ?? 0,
    auctions: state.data.auctions?.length ?? 0,
    mails: state.data.mails?.length ?? 0,
    users: state.data.users?.length ?? 0,
  });
  check('识别只做估算，不改动业务数据', JSON.stringify(counts(stateAfter)) === JSON.stringify(counts(stateBefore)));
  // 留一张识别成功态截图：回执、回填参数与估值结果同屏，便于人工复核。
  await page.screenshot({ path: path.join(ROOT, 'outputs', 'calculator-recognition-result.png'), fullPage: true });

  // 手动微调后如实标注来源，不再冒充 AI 结论。
  await dialog.locator('#calc-ability').fill('120');
  await dialog.locator('#calc-ability').press('Tab');
  check('人工调整参数后来源变为「AI 识别 + 人工调整」', (await dialog.getByText(/参数来源：/).innerText()).includes('人工调整'));

  // 后台停用识别时，用户端只保留手动计算。
  await fetch(`${API}/api/settings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ 'recognition-api': { provider: 'bailian', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'fake-vl', enabled: false, apiKey: '' } }),
  });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: '计算器' }).click();
  await dialog.waitFor({ timeout: 10000 });
  await page.waitForTimeout(700);
  check('停用识别后给出提示', await dialog.getByText(/管理员已停用卡片识别/).isVisible());
  check('停用识别后按钮不可用', await dialog.getByRole('button', { name: '开始识别计算' }).isDisabled());

  check('无页面脚本错误', errors.length === 0, errors.join(' | '));
  await page.screenshot({ path: path.join(ROOT, 'outputs', 'calculator-recognition.png'), fullPage: true });
} finally {
  await browser.close();
  apiServer.kill();
  fakeModel.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

const failed = results.filter((item) => !item.ok);
console.log(`\n${results.length - failed.length}/${results.length} 项通过`);
process.exit(failed.length ? 1 : 0);
