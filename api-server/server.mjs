import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './db.mjs';
import { validateCommand } from './domain.mjs';
import * as domainModule from './domain.mjs';
import { addSubscriber, broadcastPatches, broadcastReset } from './events.mjs';
import {
  bearerToken,
  clientIp,
  createOpaqueToken,
  EVENTS_TICKET_TTL_MS,
  FailureRateLimiter,
  hashToken,
  isOriginAllowed,
  RequestRateLimiter,
  resolveRecognitionConfig,
  resolveStaticPath,
  timingSafeStringEqual,
  validateImageDataUrl,
  validateRecognitionSettings,
} from './security.mjs';
import { sanitizePatches, sanitizeState } from '../src/lib/domain.ts';
import { createSeedStateWithCredentials } from '../src/lib/seedData.ts';
import { callVisionProvider } from './recognition.mjs';

const PORT = Number(process.env.PORT || 8787);

// 跨域白名单：只放行显式配置的来源与 localhost 开发源。
// 不再通配任意私网来源——局域网设备上的任意网页不应能跨域调用 API；
// 局域网访问走 vite 同源代理或 api-server 同源托管，不需要 CORS 通配。
const DEFAULT_ORIGINS = [
  'http://127.0.0.1:28887',
  'http://localhost:28887',
  'http://127.0.0.1:28888',
  'http://localhost:28888',
];
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGIN || DEFAULT_ORIGINS.join(','))
  .split(',')
  .map((item) => item.trim())
  .filter((item) => item && item !== '*');

// 重置演示数据的开关（详见 /api/reset 处理分支）。
// 默认关闭 —— 打开意味着「一条 HTTP 请求清空整个数据库」，不能默认打开。
// 未配置 TWT_RESET_TOKEN 时重置不可用（不再有默认令牌）。
const ALLOW_RESET = process.env.TWT_ALLOW_RESET === '1';
const RESET_TOKEN = process.env.TWT_RESET_TOKEN || '';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(HERE, '..', 'dist');

const store = new Store();

function seedOptionsFromEnv() {
  return {
    adminPassword: process.env.TWT_SEED_ADMIN_PASSWORD || undefined,
    demoPassword: process.env.TWT_SEED_DEMO_PASSWORD || undefined,
    paymentPin: process.env.TWT_SEED_PAYMENT_PIN || undefined,
  };
}

/** 种子初始凭证只在服务端控制台打印一次，绝不经 HTTP 返回。 */
function printSeedCredentials(credentials) {
  console.log('[seed] 初始账号凭证（仅打印这一次，请妥善保存并尽快改密）：');
  credentials.forEach((item) => {
    console.log(`[seed]   ${item.username}  登录密码=${item.password}  支付密码=${item.paymentPin}`);
  });
}

// 首次启动且库为空时灌入演示数据，保证前端一打开就有内容。
if (store.isEmpty()) {
  const { state, credentials } = createSeedStateWithCredentials(seedOptionsFromEnv());
  store.writeState(state);
  console.log('[db] 已初始化演示数据');
  printSeedCredentials(credentials);
}

// ── 限流 ─────────────────────────────────────────────────────────
// 登录/支付密码按「IP + 账号」计失败次数；识别按用户计请求次数。
const loginLimiter = new FailureRateLimiter({ limit: 10, windowMs: 15 * 60 * 1000 });
const pinLimiter = new FailureRateLimiter({ limit: 10, windowMs: 15 * 60 * 1000 });
const registerLimiter = new RequestRateLimiter({ limit: 20, windowMs: 60 * 60 * 1000 });
const recognizeLimiter = new RequestRateLimiter({ limit: 30, windowMs: 60 * 1000 });

// SSE 一次性 ticket：EventSource 不能带 Authorization 头，
// 先用 Bearer 换 60 秒一次性 ticket，再用 ticket 建连；长期 token 不进 URL。
const eventTickets = new Map(); // ticketHash -> { userId, expiresAt }

function issueEventTicket(userId) {
  const now = Date.now();
  for (const [key, value] of eventTickets) {
    if (value.expiresAt <= now) eventTickets.delete(key);
  }
  const ticket = createOpaqueToken();
  eventTickets.set(hashToken(ticket), { userId, expiresAt: now + EVENTS_TICKET_TTL_MS });
  return ticket;
}

function consumeEventTicket(ticket) {
  if (!ticket) return null;
  const key = hashToken(ticket);
  const entry = eventTickets.get(key);
  eventTickets.delete(key); // 一次性：无论成败都作废
  if (!entry || entry.expiresAt <= Date.now()) return null;
  return entry.userId;
}

/** 只对白名单来源回显 CORS 头；其他来源不带 CORS 头，浏览器自会拦截。 */
function corsHeaders(request) {
  const origin = request.headers.origin;
  if (!origin || !isOriginAllowed(origin, ALLOWED_ORIGINS)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
  };
}

function sendJson(request, response, statusCode, payload) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    ...corsHeaders(request),
  });
  response.end(JSON.stringify(payload));
}

function sendError(request, response, statusCode, message) {
  sendJson(request, response, statusCode, { ok: false, error: message });
}

function readJson(request, limitBytes = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    request.on('data', (chunk) => {
      total += chunk.length;
      if (total > limitBytes) {
        const error = new Error('请求体过大');
        error.statusCode = 413;
        reject(error);
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try {
        const body = Buffer.concat(chunks).toString('utf8');
        resolve(body ? JSON.parse(body) : {});
      } catch {
        const error = new Error('请求格式不正确');
        error.statusCode = 400;
        reject(error);
      }
    });
    request.on('error', reject);
  });
}

/**
 * 会话认证：Authorization: Bearer <token> → 会话用户。
 * 返回 { user, token } 或 null。用户不存在/已封禁视为未登录。
 */
function authenticate(request) {
  const token = bearerToken(request);
  const userId = store.getSessionUserId(token);
  if (!userId) return null;
  const user = store.readState().users.find((item) => item.id === userId);
  if (!user) return null;
  if (user.banUntil && new Date(user.banUntil).getTime() > Date.now()) return null;
  return { user, token };
}

function requireAuth(request, response) {
  const auth = authenticate(request);
  if (!auth) {
    sendError(request, response, 401, '请先登录');
    return null;
  }
  return auth;
}

function requireAdmin(request, response) {
  const auth = requireAuth(request, response);
  if (!auth) return null;
  if (auth.user.role !== 'admin') {
    sendError(request, response, 403, '该操作需要管理员权限');
    return null;
  }
  return auth;
}

/** settings 表里识别配置的键；云端 Key 只存在这里，绝不经 /api/settings 下发明文。 */
const RECOGNITION_SETTINGS_KEY = 'recognition-api';

/**
 * 云端识别代理：请求统一经这里转发到管理员配置的云端厂商。
 * 配置解析与 Key 目的地校验在 security.mjs 的 resolveRecognitionConfig：
 * 普通用户不能覆盖配置；已保存 Key 只发往保存地址/厂商固定地址。
 */
async function recognizeWithVisionProvider(payload, auth) {
  const stored = store.readSetting(RECOGNITION_SETTINGS_KEY) || {};
  if (!payload.ping && stored.enabled === false) {
    const error = new Error('卡片识别 API 未启用');
    error.statusCode = 403;
    throw error;
  }
  const { baseUrl, apiKey, model } = resolveRecognitionConfig({
    payload,
    stored,
    isAdmin: auth.user.role === 'admin',
  });
  const requestedSeries = Array.isArray(payload.seriesNames)
    ? payload.seriesNames.map((item) => String(item)).filter(Boolean).slice(0, 200)
    : [];
  const seriesNames = requestedSeries.length ? requestedSeries : store.readState().series.map((item) => item.name);
  return callVisionProvider({ baseUrl, apiKey, model, payload, seriesNames });
}

/** 下发前脱敏：识别 API Key 只回显尾 4 位，明文永远不出服务端。 */
function maskSettings(settings) {
  const clone = { ...settings };
  const recognition = clone[RECOGNITION_SETTINGS_KEY];
  if (recognition && typeof recognition === 'object' && typeof recognition.apiKey === 'string' && recognition.apiKey) {
    clone[RECOGNITION_SETTINGS_KEY] = { ...recognition, apiKey: `****${recognition.apiKey.slice(-4)}` };
  }
  return clone;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

/** 静态托管构建产物，方便单进程部署。路径经 realpath 校验防目录逃逸。 */
function serveStatic(request, response, url) {
  if (!fs.existsSync(DIST_DIR)) return false;
  const target = resolveStaticPath(DIST_DIR, url.pathname);
  if (!target || !fs.statSync(target).isFile()) return false;
  response.writeHead(200, { 'Content-Type': MIME[path.extname(target)] || 'application/octet-stream' });
  response.end(fs.readFileSync(target));
  return true;
}

const PIN_COMMANDS = new Set(['buyTrade', 'payOrder', 'placeBid']);

const server = http.createServer(async (request, response) => {
  if (request.method === 'OPTIONS') {
    response.writeHead(204, corsHeaders(request));
    response.end();
    return;
  }

  const url = new URL(request.url, `http://${request.headers.host || '127.0.0.1'}`);
  const route = url.pathname;
  const ip = clientIp(request);

  if (request.method === 'GET' && route === '/health') {
    // 只回存活状态，不泄露数据库路径、模型、连接数等内部信息。
    sendJson(request, response, 200, { ok: true });
    return;
  }

  // 用 Bearer 换 SSE 一次性 ticket。
  if (request.method === 'POST' && route === '/api/events/ticket') {
    const auth = requireAuth(request, response);
    if (!auth) return;
    sendJson(request, response, 200, { ok: true, data: { ticket: issueEventTicket(auth.user.id) } });
    return;
  }

  // 增量补丁推送：必须持一次性 ticket（60 秒、单次有效）。
  if (request.method === 'GET' && route === '/api/events') {
    const userId = consumeEventTicket(url.searchParams.get('ticket'));
    const user = userId
      ? store.readState().users.find((item) => item.id === userId)
      : null;
    if (!user || (user.banUntil && new Date(user.banUntil).getTime() > Date.now())) {
      sendError(request, response, 401, '请先登录');
      return;
    }
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      ...corsHeaders(request),
    });
    response.write(': connected\n\n');
    const unsubscribe = addSubscriber({
      write: (event, data) => {
        response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      },
      comment: (text) => {
        response.write(`: ${text}\n\n`);
      },
      close: () => {
        try {
          response.end();
        } catch {
          // 连接可能已被对端关闭，忽略。
        }
      },
    });
    request.on('close', unsubscribe);
    request.on('error', unsubscribe);
    return;
  }

  // 拉取全量业务状态（登录后）。
  if (request.method === 'GET' && route === '/api/state') {
    if (!requireAuth(request, response)) return;
    try {
      sendJson(request, response, 200, { ok: true, data: sanitizeState(store.readState()) });
    } catch {
      sendError(request, response, 500, '读取业务数据失败');
    }
    return;
  }

  // 登出：吊销当前会话。
  if (request.method === 'POST' && route === '/api/logout') {
    const auth = requireAuth(request, response);
    if (!auth) return;
    store.deleteSession(auth.token);
    sendJson(request, response, 200, { ok: true, data: null });
    return;
  }

  // 执行业务命令：登录/注册匿名，其余以会话用户为准。
  if (request.method === 'POST' && route === '/api/command') {
    try {
      const body = await readJson(request);
      const validated = validateCommand(body);
      if (validated.error) {
        sendError(request, response, 400, validated.error);
        return;
      }
      const { type, payload } = validated.command;
      const anonymous = type === 'login' || type === 'register';

      let auth = null;
      if (!anonymous) {
        auth = requireAuth(request, response);
        if (!auth) return;
        // actorId 以会话为准：客户端自报不一致直接拒绝，防冒充。
        if (validated.command.actorId && validated.command.actorId !== auth.user.id) {
          sendError(request, response, 403, '会话身份与请求用户不一致');
          return;
        }
        validated.command.actorId = auth.user.id;
      }

      // 限流：登录失败、注册频率、支付密码失败。
      const loginKey = `${ip}:${String(payload.account ?? '').trim().toLowerCase()}`;
      const pinKey = auth ? `${ip}:${auth.user.id}` : '';
      if (type === 'login' && !loginLimiter.check(loginKey).ok) {
        sendError(request, response, 429, '登录尝试过于频繁，请稍后再试');
        return;
      }
      if (type === 'register' && !registerLimiter.hit(ip).ok) {
        sendError(request, response, 429, '注册过于频繁，请稍后再试');
        return;
      }
      if (PIN_COMMANDS.has(type) && !pinLimiter.check(pinKey).ok) {
        sendError(request, response, 429, '支付密码错误次数过多，请稍后再试');
        return;
      }

      const outcome = store.runCommand((state) => domainModule.runBusinessCommand(state, validated.command));
      if (!outcome.ok) {
        if (type === 'login') loginLimiter.recordFailure(loginKey);
        if (PIN_COMMANDS.has(type) && outcome.error === '支付密码错误') pinLimiter.recordFailure(pinKey);
        sendError(request, response, 409, outcome.error);
        return;
      }
      if (type === 'login') loginLimiter.clear(loginKey);
      if (PIN_COMMANDS.has(type)) pinLimiter.clear(pinKey);

      // 登录/注册成功签发会话；改密吊销其他会话；删号/封号吊销目标会话。
      let result = outcome.result ?? null;
      if ((type === 'login' || type === 'register') && result?.userId) {
        const session = store.createSession(result.userId);
        result = { ...result, sessionToken: session.token, sessionExpiresAt: session.expiresAt };
      }
      if (type === 'updateLoginPassword' && auth) store.deleteUserSessions(auth.user.id, auth.token);
      if ((type === 'adminDeleteUser' || type === 'adminBan') && payload.id) {
        store.deleteUserSessions(String(payload.id));
      }

      const patches = sanitizePatches(outcome.patches);
      broadcastPatches(patches, { origin: validated.command.actorId });
      sendJson(request, response, 200, { ok: true, data: { patches, result } });
    } catch (error) {
      sendError(request, response, error.statusCode || 400, error.statusCode ? error.message : '请求处理失败');
    }
    return;
  }

  // 应用设置：仅管理员可读写（识别 Key 脱敏后下发）。
  if (request.method === 'GET' && route === '/api/settings') {
    if (!requireAdmin(request, response)) return;
    try {
      sendJson(request, response, 200, { ok: true, data: maskSettings(store.readSettings()) });
    } catch {
      sendError(request, response, 500, '读取设置失败');
    }
    return;
  }

  if (request.method === 'POST' && route === '/api/settings') {
    if (!requireAdmin(request, response)) return;
    try {
      const body = await readJson(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('请求体必须是设置对象');
      for (const [key, value] of Object.entries(body)) {
        if (key === RECOGNITION_SETTINGS_KEY) {
          const incoming = validateRecognitionSettings(value);
          if (typeof incoming.apiKey === 'string' && incoming.apiKey.startsWith('****')) {
            const existing = store.readSetting(RECOGNITION_SETTINGS_KEY);
            incoming.apiKey = existing?.apiKey ?? '';
          }
          store.writeSetting(key, incoming);
        } else {
          store.writeSetting(key, value);
        }
      }
      sendJson(request, response, 200, { ok: true, data: maskSettings(store.readSettings()) });
    } catch (error) {
      sendError(request, response, error.statusCode || 400, error.message || '保存设置失败');
    }
    return;
  }

  // 重置演示数据：默认关闭 + 恒定时间 token 比较 + 管理员会话，三重保险。
  if (request.method === 'POST' && route === '/api/reset') {
    if (!ALLOW_RESET || !RESET_TOKEN) {
      sendError(request, response, 403, '该实例未开放重置功能');
      return;
    }
    if (!requireAdmin(request, response)) return;
    const token = request.headers['x-twt-reset-token'];
    if (!token || !timingSafeStringEqual(token, RESET_TOKEN)) {
      sendError(request, response, 403, '缺少或错误的重置令牌');
      return;
    }
    try {
      const { state, credentials } = createSeedStateWithCredentials(seedOptionsFromEnv());
      store.writeState(state);
      printSeedCredentials(credentials);
      broadcastReset();
      // 重置后旧会话已全部失效，前端需重新登录；不返回全量状态。
      sendJson(request, response, 200, { ok: true, data: { reset: true } });
    } catch {
      sendError(request, response, 500, '重置失败');
    }
    return;
  }

  if (request.method === 'POST' && route === '/api/recognize-card') {
    const auth = requireAuth(request, response);
    if (!auth) return;
    if (!recognizeLimiter.hit(`${ip}:${auth.user.id}`).ok) {
      sendError(request, response, 429, '识别请求过于频繁，请稍后再试');
      return;
    }
    try {
      const payload = await readJson(request);
      if (!payload.ping) {
        const imageCheck = validateImageDataUrl(payload.image, { required: true });
        if (!imageCheck.ok) {
          sendError(request, response, 400, imageCheck.error);
          return;
        }
      }
      const recognized = await recognizeWithVisionProvider(payload, auth);
      sendJson(request, response, 200, { ok: true, data: recognized });
    } catch (error) {
      sendError(request, response, error.statusCode || 400, error.message || '识别失败');
    }
    return;
  }

  if (request.method === 'GET' && serveStatic(request, response, url)) return;

  sendError(request, response, 404, 'Not found');
});

const HOST = process.env.HOST || '0.0.0.0'; // 默认监听所有网卡，允许局域网访问；可用 HOST=127.0.0.1 收回
server.listen(PORT, HOST, () => {
  console.log(`TWTcards server listening on http://${HOST}:${PORT}`);
  console.log(`Health check: http://127.0.0.1:${PORT}/health`);
  console.log(`Database: ${store.path}`);
});
