// 扫码核销弹窗的端到端验证。
//
// 用 Chromium 的 fake camera（--use-fake-device-for-media-stream）注入合成摄像头，
// 在画面上渲染一张真实 QR 图，验证：
//   1. 点击「扫码核销」弹出弹窗
//   2. 弹窗内 <video> 元素存在且真正挂载在 DOM 中（这是「能看到实时画面」的前提）
//   3. 视频流已连接（videoWidth > 0，即有真实画面帧）
//   4. 识别到二维码后自动完成核销并关闭弹窗
//
// 运行：node tests/e2e-scanner.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resetDemoData } from './helpers/reset.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TWT_PLAYWRIGHT_PATH || 'playwright');
const QRCode = require('qrcode');

const API = process.env.TWT_API_VERIFY || 'http://127.0.0.1:8787';
const ADMIN = process.env.TWT_ADMIN_WEB || 'http://127.0.0.1:28888';

const cmd = async (type, actorId, payload = {}) => (await (await fetch(`${API}/api/command`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ type, actorId, payload }),
})).json());

const browser = await chromium.launch({
  headless: true,
  channel: 'msedge',
  args: [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    '--allow-file-access-from-files',
  ],
});
const context = await browser.newContext({ permissions: ['camera'] });
const admin = await context.newPage();
const errors = [];
context.on('page', (page) => page.on('pageerror', (e) => errors.push(e.message)));

const results = [];
const check = (name, cond, detail = '') => {
  results.push({ name, ok: Boolean(cond) });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

try {
  await resetDemoData(API);
  // 造一笔带交付码的订单，其交付码就是要被扫描的内容
  const buy = await cmd('buyTrade', 'u-admin', { id: 't-1', method: 'now', pin: '123456' });
  assert.ok(buy.ok, `造订单失败：${buy.error}`);
  const state = (await (await fetch(`${API}/api/state`)).json()).data;
  const order = state.orders.find((o) => o.tradeId === 't-1');
  const deliveryCode = order.deliveryCode;
  console.log(`INFO 待扫码交付码：${deliveryCode}`);

  // 生成二维码图片，并用它伪造一路「摄像头」：
  // 把 getUserMedia 换成一个由 canvas.captureStream() 产生的 MediaStream，
  // canvas 上绘制真实二维码。这样走的是完整的 jsQR 解码链路，而不是绕开解码器。
  const qrDataUrl = await QRCode.toDataURL(deliveryCode, { width: 500, margin: 4 });
  await admin.addInitScript(`
    (() => {
      const QR_SRC = ${JSON.stringify(qrDataUrl)};
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 480;
      const ctx = canvas.getContext('2d');
      const img = new Image();
      let ready = false;
      img.onload = () => { ready = true; };
      img.src = QR_SRC;
      const paint = () => {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        if (ready) ctx.drawImage(img, 70, 40, 500, 500);
        requestAnimationFrame(paint);
      };
      paint();
      const fakeStream = canvas.captureStream(30);
      const orig = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
      if (navigator.mediaDevices) {
        navigator.mediaDevices.getUserMedia = async () => fakeStream;
      } else {
        navigator.mediaDevices = { getUserMedia: async () => fakeStream };
      }
      window.__origGetUserMedia = orig;
    })();
  `);

  await admin.goto(`${ADMIN}/`);
  await admin.waitForTimeout(800);
  if (await admin.getByLabel('管理员账号').count()) {
    await admin.getByLabel('管理员账号').fill('admin');
    await admin.getByLabel('密码', { exact: true }).fill('123456');
    await admin.getByRole('button', { name: '登录管理后台' }).click();
  }
  await admin.getByText('后台管理', { exact: true }).first().waitFor();
  await admin.getByRole('tab', { name: '核销' }).click();
  await admin.waitForTimeout(500);

  // ① 点击按钮 → 弹窗出现
  await admin.getByRole('button', { name: '扫码核销' }).click();
  const dialog = admin.locator('[role="dialog"]');
  await dialog.waitFor({ timeout: 8000 });
  check('① 点击「扫码核销」弹出弹窗', await dialog.count() > 0);

  // ② video 元素存在且在 DOM 中（不是游离元素）
  const videoInfo = await admin.evaluate(() => {
    const v = document.querySelector('[role="dialog"] video');
    if (!v) return null;
    return {
      inDom: document.body.contains(v),
      hasSrcObject: Boolean(v.srcObject),
      readyState: v.readyState,
      videoWidth: v.videoWidth,
      videoHeight: v.videoHeight,
      rect: v.getBoundingClientRect().toJSON(),
    };
  });
  check('② 弹窗内存在 <video> 元素', videoInfo !== null);
  check('② video 已挂载在 DOM 中（画面可渲染）', Boolean(videoInfo?.inDom));
  check('② video 有可见尺寸（不是 0×0）', (videoInfo?.rect?.width ?? 0) > 100 && (videoInfo?.rect?.height ?? 0) > 100,
    `尺寸 ${Math.round(videoInfo?.rect?.width ?? 0)}×${Math.round(videoInfo?.rect?.height ?? 0)}`);

  // ③ 等待真实画面帧到达
  let frames = null;
  for (let i = 0; i < 30; i += 1) {
    frames = await admin.evaluate(() => {
      const v = document.querySelector('[role="dialog"] video');
      return v ? { readyState: v.readyState, w: v.videoWidth, h: v.videoHeight } : null;
    });
    if (frames && frames.w > 0) break;
    await admin.waitForTimeout(300);
  }
  check('③ 视频流已出帧（videoWidth > 0）', (frames?.w ?? 0) > 0, `readyState=${frames?.readyState} ${frames?.w}x${frames?.h}`);
  check('③ 摄像头流已连接（srcObject 已赋值）', Boolean(videoInfo?.hasSrcObject) || (frames?.readyState ?? 0) >= 2);

  // ④ 画面确实被渲染：把 video 画到 canvas 检查像素非全黑
  const pixelCheck = await admin.evaluate(() => {
    const v = document.querySelector('[role="dialog"] video');
    if (!v || !v.videoWidth) return null;
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    const ctx = c.getContext('2d');
    ctx.drawImage(v, 0, 0);
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    let sum = 0;
    let max = 0;
    for (let i = 0; i < data.length; i += 400) {
      sum += data[i] + data[i + 1] + data[i + 2];
      max = Math.max(max, data[i], data[i + 1], data[i + 2]);
    }
    return { avg: sum / (data.length / 400) / 3, max };
  });
  check('④ 画面有真实像素内容（非全黑）', pixelCheck !== null && pixelCheck.max > 20,
    `平均亮度 ${pixelCheck?.avg?.toFixed(1)} 峰值 ${pixelCheck?.max}`);

  // ⑤ 识别到二维码后自动完成核销并关闭弹窗
  let toastText = '';
  for (let i = 0; i < 40; i += 1) {
    toastText = (await admin.locator('[data-sonner-toast]').allTextContents()).join(' ');
    if (toastText.includes('核销成功')) break;
    await admin.waitForTimeout(300);
  }
  check('⑤ 自动识别二维码并完成核销', toastText.includes('核销成功'), toastText || '(无提示)');

  const afterOrder = (await (await fetch(`${API}/api/state`)).json()).data.orders.find((o) => o.id === order.id);
  check('⑤ 订单状态已变为已交付', afterOrder.status === 'delivered', afterOrder.status);
  check('⑤ 核销时间已记录', Boolean(afterOrder.deliveredAt));
  // 弹窗关闭判定：Radix 关闭动画期间会保留 DOM 节点，
  // 因此以「弹窗内标题是否可见」为准，不能用全页文本匹配
  // （后台页面上也有一个同名「扫码核销」按钮，会造成误判）。
  const scannerDialog = admin.locator('[role="dialog"]').filter({ hasText: '将交付二维码对准取景框' });
  await scannerDialog.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => undefined);
  const dialogVisible = await scannerDialog.isVisible().catch(() => false);
  check('⑤ 核销后弹窗自动关闭', !dialogVisible);

  // ⑥ 核销后摄像头必须释放
  const stillStreaming = await admin.evaluate(() => {
    const v = document.querySelector('video');
    return v ? Boolean(v.srcObject) : false;
  });
  check('⑥ 核销后摄像头流已释放', !stillStreaming);
} catch (error) {
  check('扫码弹窗端到端验证', false, error.message);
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