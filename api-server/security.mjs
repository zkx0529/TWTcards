// 服务端安全辅助：会话令牌、限流、图片校验、识别配置解析、路径与 CORS。
// 纯逻辑（除随机数）放在这里，便于单元测试直接覆盖 HTTP 边界规则。
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const EVENTS_TICKET_TTL_MS = 60 * 1000;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export function createOpaqueToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

export function hashToken(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

/** 恒定时间比较两个字符串（先哈希到等长，避免长度泄漏与 timingSafeEqual 抛错）。 */
export function timingSafeStringEqual(a, b) {
  const left = Buffer.from(hashToken(a ?? ''), 'hex');
  const right = Buffer.from(hashToken(b ?? ''), 'hex');
  return timingSafeEqual(left, right);
}

export function bearerToken(request) {
  const header = request.headers.authorization || '';
  const matched = /^Bearer\s+(.+)$/i.exec(header);
  return matched ? matched[1].trim() : '';
}

export function clientIp(request) {
  return request.socket?.remoteAddress || 'unknown';
}

/**
 * 滑动窗口失败限流：只记录失败，成功后 clear。
 * check() 在执行前调用；recordFailure() 在校验失败后调用。
 */
export class FailureRateLimiter {
  constructor({ limit, windowMs }) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.failures = new Map();
  }

  #recent(key, now) {
    const cutoff = now - this.windowMs;
    const list = (this.failures.get(key) ?? []).filter((at) => at > cutoff);
    if (list.length) this.failures.set(key, list);
    else this.failures.delete(key);
    return list;
  }

  check(key, now = Date.now()) {
    const list = this.#recent(key, now);
    if (list.length < this.limit) return { ok: true };
    const retryAfterMs = Math.max(0, list[0] + this.windowMs - now);
    return { ok: false, retryAfterMs };
  }

  recordFailure(key, now = Date.now()) {
    const list = this.#recent(key, now);
    list.push(now);
    this.failures.set(key, list);
    return this.check(key, now);
  }

  clear(key) {
    this.failures.delete(key);
  }
}

/** 请求次数限流（识别接口用）：窗口内最多 limit 次，成功失败都计数。 */
export class RequestRateLimiter {
  constructor({ limit, windowMs }) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.requests = new Map();
  }

  hit(key, now = Date.now()) {
    const cutoff = now - this.windowMs;
    const list = (this.requests.get(key) ?? []).filter((at) => at > cutoff);
    if (list.length >= this.limit) {
      this.requests.set(key, list);
      return { ok: false, retryAfterMs: Math.max(0, list[0] + this.windowMs - now) };
    }
    list.push(now);
    this.requests.set(key, list);
    return { ok: true };
  }
}

const IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/;

/**
 * 校验图片 data URL：只允许 png/jpeg/webp/gif（拒绝 svg），解码后不超过 5MB。
 * 返回 { ok:true, bytes } 或 { ok:false, error }。空值视为未提供图片，由调用方决定是否必填。
 */
export function validateImageDataUrl(value, { required = false } = {}) {
  if (value === undefined || value === null || value === '') {
    return required ? { ok: false, error: '缺少图片' } : { ok: true, bytes: 0 };
  }
  if (typeof value !== 'string') return { ok: false, error: '图片格式不正确' };
  const matched = IMAGE_DATA_URL_RE.exec(value.trim());
  if (!matched) return { ok: false, error: '图片只支持 PNG/JPEG/WebP/GIF 格式' };
  const base64 = matched[2];
  // base64 长度换算解码字节数（不真正解码，避免大字符串二次分配）。
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  const bytes = Math.floor((base64.length * 3) / 4) - padding;
  if (bytes > MAX_IMAGE_BYTES) return { ok: false, error: '单张图片不能超过 5MB' };
  return { ok: true, bytes };
}

/** CORS：只放行显式配置的来源与本机 localhost 开发源，不再通配私网。 */
export function isOriginAllowed(origin, allowedOrigins) {
  if (!origin) return false;
  if (allowedOrigins.includes(origin)) return true;
  return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);
}

/**
 * 静态文件目标解析：带分隔符的包含判断 + realpath 防符号链接逃逸。
 * 返回可安全读取的绝对路径，或 null。
 */
export function resolveStaticPath(distDir, urlPathname) {
  let relative;
  try {
    relative = decodeURIComponent(urlPathname);
  } catch {
    return null;
  }
  if (relative === '/') relative = '/output/index.html';
  const root = path.resolve(distDir);
  const target = path.resolve(root, `.${relative.startsWith('/') ? relative : `/${relative}`}`);
  if (target !== root && !target.startsWith(root + path.sep)) return null;
  let realRoot;
  let realTarget;
  try {
    realRoot = fs.realpathSync(root);
    realTarget = fs.realpathSync(target);
  } catch {
    return null;
  }
  if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) return null;
  return realTarget;
}

// ── 云端识别配置解析 ─────────────────────────────────────────────
// 本地代理已删除：只保留云端厂商。百炼/DeepSeek 的 baseUrl 固定，
// openai-compatible 允许管理员保存自定义 https 地址。
export const RECOGNITION_PROVIDERS = {
  bailian: { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', fixedBaseUrl: true },
  deepseek: { baseUrl: 'https://api.deepseek.com/v1', fixedBaseUrl: true },
  'openai-compatible': { baseUrl: 'https://www.678api.ai/v1', fixedBaseUrl: false },
};

function normalizeBaseUrl(value) {
  return String(value ?? '').trim().replace(/\/+$/, '');
}

function isPublicHttpsUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local')) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    const [a, b] = host.split('.').map(Number);
    if (a === 10 || a === 127 || a === 0) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 169 && b === 254) return false;
  }
  if (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) return false;
  return true;
}

function securityError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

/**
 * 解析一次识别请求最终使用的 provider/baseUrl/apiKey/model。
 *
 * 安全规则：
 * - provider 只允许云端三家，'local' 直接拒绝；
 * - 普通用户不得携带任何覆盖项（provider/baseUrl/apiKey/model），一律用管理员保存的配置；
 * - 管理员可覆盖（连接测试用），但已保存的 Key 只会发往「保存时的 baseUrl」或厂商固定地址；
 *   覆盖到其它地址时必须自带新 Key，绝不回退已保存 Key；
 * - 自定义 baseUrl 只允许公网 https，防 SSRF 探内网。
 */
export function resolveRecognitionConfig({ payload = {}, stored = {}, isAdmin = false }) {
  const hasOverride = ['provider', 'baseUrl', 'apiKey', 'model'].some(
    (key) => payload[key] !== undefined && payload[key] !== null && String(payload[key]).trim() !== '',
  );
  if (hasOverride && !isAdmin) {
    throw securityError('识别配置只能由管理员修改', 403);
  }

  const provider = String(payload.provider || stored.provider || 'bailian');
  const spec = RECOGNITION_PROVIDERS[provider];
  if (!spec) throw securityError('不支持的识别服务商（本地代理已移除，请在后台选择云端厂商）');

  const storedBaseUrl = normalizeBaseUrl(stored.baseUrl);
  let baseUrl = normalizeBaseUrl(payload.baseUrl) || storedBaseUrl || spec.baseUrl;
  if (spec.fixedBaseUrl) {
    // 固定厂商：请求/存量里的其它地址一律不采用，防止把 Key 发往仿冒地址。
    baseUrl = spec.baseUrl;
  } else if (!isPublicHttpsUrl(baseUrl)) {
    throw securityError('识别服务地址必须是公网 https 地址');
  }

  const freshKey = typeof payload.apiKey === 'string' && payload.apiKey.trim()
    && !payload.apiKey.trim().startsWith('****')
    ? payload.apiKey.trim()
    : '';
  let apiKey = freshKey;
  if (!apiKey) {
    const sameProvider = stored.provider === provider;
    const savedDestination = baseUrl === storedBaseUrl || (spec.fixedBaseUrl && baseUrl === spec.baseUrl);
    if (sameProvider && savedDestination && typeof stored.apiKey === 'string') {
      apiKey = stored.apiKey;
    }
  }
  if (!apiKey) {
    throw securityError(
      hasOverride && normalizeBaseUrl(payload.baseUrl) && normalizeBaseUrl(payload.baseUrl) !== storedBaseUrl
        ? '覆盖识别服务地址时必须同时提供该地址的 API Key'
        : '未配置识别模型 API Key，请管理员在后台「识别 API」中填写并保存',
      503,
    );
  }

  const model = String(payload.model || stored.model || '').trim();
  if (!model) throw securityError('未配置识别模型，请管理员在后台「识别 API」中填写并保存', 503);
  return { provider, baseUrl, apiKey, model };
}

/** 保存识别设置前的校验：拒绝 local、拒绝非公网 https 自定义地址。 */
export function validateRecognitionSettings(value) {
  if (!value || typeof value !== 'object') throw securityError('识别配置格式不正确');
  const provider = String(value.provider || '');
  const spec = RECOGNITION_PROVIDERS[provider];
  if (!spec) throw securityError('不支持的识别服务商（本地代理已移除）');
  const baseUrl = normalizeBaseUrl(value.baseUrl) || spec.baseUrl;
  if (spec.fixedBaseUrl && baseUrl !== spec.baseUrl) {
    throw securityError('该厂商的服务地址为固定地址，不可修改');
  }
  if (!spec.fixedBaseUrl && !isPublicHttpsUrl(baseUrl)) {
    throw securityError('识别服务地址必须是公网 https 地址');
  }
  return { ...value, provider, baseUrl };
}
