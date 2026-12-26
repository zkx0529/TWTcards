// 卡面识别流程的浏览器端到端验证。
//
// 起一个假视觉模型 + 真 api-server，用合成卡面图走完整链路：
//   1) 用户端上传卡面 → 点「调用识别 API」
//   2) 识别结果按文档规则回填：系列（纯绿横线）、能力值/进阶/强化/突破、人员代号
//   3) 卡片代号（卡面最下面方框里的数字）自动回填
//   4) 识别不出系列时给出候选，让用户点选
//
// 运行：
//   TWT_PLAYWRIGHT_PATH=<playwright-path> \
//   TWT_WEB=http://127.0.0.1:28994 TWT_API_VERIFY=http://127.0.0.1:8833 \
//   node tests/e2e-recognition.mjs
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

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TWT_PLAYWRIGHT_PATH || 'playwright');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = process.env.TWT_WEB || 'http://127.0.0.1:28994';
const API = process.env.TWT_API_VERIFY || 'http://127.0.0.1:8833';
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'twt-recog-e2e-'));

/** 假视觉模型：按调用次数返回预设结果，并记录收到的提示词。 */
const receivedPrompts = [];
const modelResults = [
  // 首轮：模型只给出属性行原文与人员代号，系列靠颜色判定。
  // 卡面文字里带 Only1 字样，但模型这一轮没填 addons —— 用来验证前端兜底检出。
  { seriesColor: 'green', seriesText: '', attributeRowText: '143 △5 ○8 (+5)', lastRowText: '29', cardText: '2025周年庆 ONLY1 29', confidence: 0.88 },
];
const fakeModel = http.createServer((request, response) => {
  let body = '';
  request.on('data', (chunk) => { body += chunk; });
  request.on('end', () => {
    const payload = JSON.parse(body);
    receivedPrompts.push(payload.messages?.[0]?.content?.[0]?.text ?? '');
    const content = JSON.stringify(modelResults[receivedPrompts.length - 1] ?? {});
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
});
await new Promise((resolve) => fakeModel.listen(0, '127.0.0.1', resolve));
const fakePort = fakeModel.address().port;

// 真 api-server：识别配置指向假模型。
const apiServer = spawn(process.execPath, ['--experimental-strip-types', 'api-server/server.mjs'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: new URL(API).port || '8833',
    HOST: '127.0.0.1',
    TWT_DB_PATH: path.join(tmpDir, 'e2e.db'),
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
      if (response.ok) return;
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
page.on('pageerror', (e) => errors.push(e.message));

try {
  await waitForApi();

  // 造一个「经典（绿）」系列，供颜色判定命中。
  const seriesResponse = await fetch(`${API}/api/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'createSeries', actorId: 'u-admin', payload: { name: '经典（绿）', year: '2025' } }),
  });
  const seriesBody = await seriesResponse.json();
  assert.ok(seriesBody.ok, `建系列失败：${seriesBody.error}`);

  // 登录并进入新建交易页
  await page.goto(`${WEB}/login`, { waitUntil: 'networkidle' });
  await page.fill('#login-account', 'admin');
  await page.fill('#login-password', '123456');
  // 「登录」既是 Tab 名也是提交按钮文案，这里精确点表单里的那个。
  await page.locator('button.w-full', { hasText: '登录' }).first().click();
  await page.waitForTimeout(1200);
  await page.goto(`${WEB}/trade/new`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  // 没登录成功会被弹回登录页，先确认一下再继续。
  if (!page.url().includes('/trade/new')) throw new Error(`未进入新建交易页，当前 ${page.url()}`);
  await page.waitForSelector('#card-image', { timeout: 15000 });

  // 造一张合成卡面图（纯绿顶线 + 属性行 + 末行数字）
  const cardPng = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 1200;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#f2f0e8';
    ctx.fillRect(0, 0, 900, 1200);
    ctx.fillStyle = '#1f9d4d';       // 纯绿横线
    ctx.fillRect(0, 120, 900, 40);
    ctx.fillStyle = '#000';
    ctx.font = 'bold 90px sans-serif';
    ctx.fillText('143', 80, 900);
    ctx.fillText('29', 80, 1150);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const buffer = Buffer.from(cardPng, 'base64');
  fs.writeFileSync(path.join(tmpDir, 'card.png'), buffer);

  // 上传图片
  await page.setInputFiles('#card-image', path.join(tmpDir, 'card.png'));
  await page.waitForTimeout(600);

  // 点「调用识别 API」
  await page.click('button:has-text("调用识别 API")');
  await page.waitForTimeout(3500);

  const readValue = async (id) => page.inputValue(id).catch(() => '');

  const seriesText = await page.locator('#card-series').evaluate((el) => el.selectedOptions?.[0]?.textContent ?? '');
  check('系列按纯绿横线命中「经典（绿）」', seriesText.includes('经典（绿）'), seriesText);

  const ability = await readValue('#card-ability');
  check('能力值回填 143', ability === '143', ability);

  const advance = await readValue('#card-advance');
  check('进阶回填 5（红色空心三角）', advance === '5', advance);

  const enhance = await readValue('#card-enhance');
  check('强化回填 5（+X）', enhance === '5', enhance);

  const breakLevel = await readValue('#card-breakLevel');
  check('突破回填 8（绿色空心圆）', breakLevel === '8', breakLevel);

  const cardCode = await readValue('#card-code');
  check('卡片代号回填数字 29', cardCode === '29', cardCode);

  // 卡面文字里带 Only1 字样 → Only1 复选框应被自动勾上。
  const only1Box = page.locator('label', { hasText: 'Only1' }).locator('button[role="checkbox"]');
  const only1State = await only1Box.getAttribute('data-state');
  check('卡面带 Only1 字样时自动勾选 Only1', only1State === 'checked', `data-state=${only1State}`);

  // 其余附加项不应被误勾。
  const signatureBox = page.locator('label', { hasText: '签名' }).locator('button[role="checkbox"]');
  const signatureState = await signatureBox.getAttribute('data-state');
  check('未识别到的附加项不被误勾', signatureState === 'unchecked', `data-state=${signatureState}`);

  check('提示词含卡面版式规则', receivedPrompts.length > 0 && /4 条横线/.test(receivedPrompts[0]));
  check('提示词点名要求查看 Only1 标记', receivedPrompts.length > 0 && /Only1/.test(receivedPrompts[0]));
  check('无页面脚本错误', errors.length === 0, errors.join(' | '));

  // 留一张识别后的表单截图，便于人工复核。
  await page.screenshot({ path: path.join(ROOT, 'outputs', 'cardform-recognition.png'), fullPage: true });
} finally {
  await browser.close();
  apiServer.kill();
  fakeModel.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

const failed = results.filter((item) => !item.ok);
console.log(`\n${results.length - failed.length}/${results.length} 项通过`);
process.exit(failed.length ? 1 : 0);
