// HTTP 边界安全集成测试：真实启动 api-server，验证会话认证与识别配置规则。
// 运行：node --experimental-strip-types --test tests/security-http.test.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolveRecognitionConfig } from '../api-server/security.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 18988;
const API = `http://127.0.0.1:${PORT}`;

let server;
let tmpDir;

async function waitForServer() {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${API}/health`);
      if (response.ok) return;
    } catch {
      // 还没起来，继续等。
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error('api-server 启动超时');
}

async function call(route, { method = 'GET', token = '', body } = {}) {
  const response = await fetch(`${API}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  return { status: response.status, payload };
}

async function login(account, password) {
  const { status, payload } = await call('/api/command', {
    method: 'POST',
    body: { type: 'login', actorId: '', payload: { account, password } },
  });
  assert.equal(status, 200, JSON.stringify(payload));
  return payload.data.result;
}

test.before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'twt-http-sec-'));
  server = spawn(process.execPath, ['--experimental-strip-types', 'api-server/server.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: '127.0.0.1',
      TWT_DB_PATH: path.join(tmpDir, 'test.db'),
      TWT_SEED_ADMIN_PASSWORD: 'test-admin-password',
      TWT_SEED_DEMO_PASSWORD: 'test-demo-password',
      TWT_SEED_PAYMENT_PIN: '654321',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stderr.on('data', (chunk) => {
    const text = String(chunk);
    if (!text.includes('ExperimentalWarning')) process.stderr.write(text);
  });
  await waitForServer();
});

test.after(async () => {
  if (server && server.exitCode === null) {
    const exited = new Promise((resolve) => server.once('exit', resolve));
    server.kill();
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 3000))]);
  }
  if (tmpDir) {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // Windows 上 SQLite 文件句柄释放有延迟，临时目录残留不影响测试结论。
    }
  }
});

test('未登录访问 state/settings/recognize/events 一律 401', async () => {
  assert.equal((await call('/api/state')).status, 401);
  assert.equal((await call('/api/settings')).status, 401);
  assert.equal((await call('/api/settings', { method: 'POST', body: {} })).status, 401);
  assert.equal((await call('/api/recognize-card', { method: 'POST', body: { ping: true } })).status, 401);
  assert.equal((await call('/api/events')).status, 401);
  assert.equal((await call('/api/command', {
    method: 'POST',
    body: { type: 'adminUpdateUser', actorId: 'u-admin', payload: { id: 'u-buyer', patch: { tb: 1 } } },
  })).status, 401);
});

test('登录签发会话，actorId 冒充被拒，settings 仅管理员', async () => {
  const demo = await login('buyer_v5', 'test-demo-password');
  assert.ok(demo.sessionToken, '登录应返回 sessionToken');
  assert.equal((await call('/api/state', { token: demo.sessionToken })).status, 200);

  // 普通用户自报管理员 actorId 执行管理命令：403。
  const impersonate = await call('/api/command', {
    method: 'POST',
    token: demo.sessionToken,
    body: { type: 'adminUpdateUser', actorId: 'u-admin', payload: { id: 'u-buyer', patch: { tb: 999999999 } } },
  });
  assert.equal(impersonate.status, 403);

  // 普通用户以自己身份执行管理命令：业务层拒绝。
  const notAdmin = await call('/api/command', {
    method: 'POST',
    token: demo.sessionToken,
    body: { type: 'adminUpdateUser', actorId: demo.userId, payload: { id: 'u-buyer', patch: { tb: 999999999 } } },
  });
  assert.equal(notAdmin.status, 409);

  assert.equal((await call('/api/settings', { token: demo.sessionToken })).status, 403);

  const admin = await login('admin', 'test-admin-password');
  assert.equal((await call('/api/settings', { token: admin.sessionToken })).status, 200);

  // SSE ticket：换票后可建连，ticket 一次性。
  const ticketRes = await call('/api/events/ticket', { method: 'POST', token: demo.sessionToken, body: {} });
  assert.equal(ticketRes.status, 200);
  const ticket = ticketRes.payload.data.ticket;
  const controller = new AbortController();
  const eventsResponse = await fetch(`${API}/api/events?ticket=${encodeURIComponent(ticket)}`, {
    signal: controller.signal,
  });
  assert.equal(eventsResponse.status, 200);
  controller.abort();
  assert.equal((await call(`/api/events?ticket=${encodeURIComponent(ticket)}`)).status, 401);

  // 登出后 token 失效。
  assert.equal((await call('/api/logout', { method: 'POST', token: demo.sessionToken, body: {} })).status, 200);
  assert.equal((await call('/api/state', { token: demo.sessionToken })).status, 401);
});

test('识别：local 已移除，覆盖 baseUrl 不带已保存 Key，普通用户不能覆盖配置', async () => {
  const admin = await login('admin', 'test-admin-password');
  const demo = await login('seller_v0', 'test-demo-password');

  // 管理员保存云端配置（Key 为测试假值）。
  const saved = await call('/api/settings', {
    method: 'POST',
    token: admin.sessionToken,
    body: {
      'recognition-api': {
        provider: 'openai-compatible',
        baseUrl: 'https://provider.example.com/v1',
        apiKey: 'test-stored-key',
        model: 'vision-model',
        enabled: true,
      },
    },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.payload));
  assert.ok(!JSON.stringify(saved.payload).includes('test-stored-key'), '保存响应不得回显 Key 明文');

  // 保存 local provider 被拒。
  const localSave = await call('/api/settings', {
    method: 'POST',
    token: admin.sessionToken,
    body: { 'recognition-api': { provider: 'local', baseUrl: '', apiKey: '', model: 'x', enabled: true } },
  });
  assert.equal(localSave.status, 400);

  // 管理员 ping 覆盖到其它地址但不带 Key：拒绝，绝不把已保存 Key 发过去。
  const override = await call('/api/recognize-card', {
    method: 'POST',
    token: admin.sessionToken,
    body: { ping: true, provider: 'openai-compatible', baseUrl: 'https://attacker.example.com/v1', model: 'vision-model' },
  });
  assert.equal(override.status, 503);
  assert.match(override.payload.error, /必须同时提供/);

  // 普通用户携带任何覆盖项：403。
  const userOverride = await call('/api/recognize-card', {
    method: 'POST',
    token: demo.sessionToken,
    body: { ping: true, provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash' },
  });
  assert.equal(userOverride.status, 403);

  // local provider 识别请求被拒。
  const localRecognize = await call('/api/recognize-card', {
    method: 'POST',
    token: admin.sessionToken,
    body: { ping: true, provider: 'local', model: 'vision-model' },
  });
  assert.equal(localRecognize.status, 400);
});

test('resolveRecognitionConfig：已保存 Key 只发往保存地址/固定厂商地址', () => {
  const stored = {
    provider: 'openai-compatible',
    baseUrl: 'https://provider.example.com/v1',
    apiKey: 'stored-key',
    model: 'vision-model',
  };
  // 覆盖地址 + 自带 Key：用自带 Key。
  const withFresh = resolveRecognitionConfig({
    payload: { provider: 'openai-compatible', baseUrl: 'https://other.example.com/v1', apiKey: 'fresh-key', model: 'm' },
    stored,
    isAdmin: true,
  });
  assert.equal(withFresh.apiKey, 'fresh-key');
  assert.equal(withFresh.baseUrl, 'https://other.example.com/v1');
  // 覆盖地址不带 Key：抛错，绝不回退 stored-key。
  assert.throws(
    () => resolveRecognitionConfig({
      payload: { provider: 'openai-compatible', baseUrl: 'https://other.example.com/v1', model: 'm' },
      stored,
      isAdmin: true,
    }),
    /必须同时提供/,
  );
  // 固定厂商覆盖地址被忽略，Key 只去固定地址。
  const fixed = resolveRecognitionConfig({
    payload: { provider: 'deepseek', baseUrl: 'https://attacker.example.com/v1', model: 'deepseek-flash' },
    stored: { provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'stored-key', model: 'deepseek-flash' },
    isAdmin: true,
  });
  assert.equal(fixed.baseUrl, 'https://api.deepseek.com/v1');
  assert.equal(fixed.apiKey, 'stored-key');
  // 普通用户覆盖一律拒绝。
  assert.throws(
    () => resolveRecognitionConfig({ payload: { provider: 'deepseek' }, stored, isAdmin: false }),
    /只能由管理员/,
  );
});
