// 后端 API 客户端。
//
// 所有业务数据都在服务端 SQLite 里，前端只负责：
//   1. 启动时 GET /api/state 拉取全量状态；
//   2. 用户操作时 POST /api/command 提交命令，拿到增量补丁后合并到本地状态。
//
// 这样做的关键收益：余额扣减、库存扣减、出价校验都在服务端事务内完成，
// 不再依赖浏览器的 localStorage，也就不会出现「两个页面各扣一次」的问题。
import type { IAppState } from './types.ts';
import type { IPatchSet, IStateCollection } from './domain.ts';

/**
 * 后端 API 地址。
 *
 * 开发环境下 vite 已把 /api 同源代理到数据库服务（见 vite.config.ts），
 * 因此默认走同源相对路径 —— 这样手机端开启 https 后也不会触发混合内容拦截，
 * 且不必为每个访问端口单独配置 CORS 白名单。
 * 需要直连其它实例时用 VITE_TWT_API 覆盖。
 */
export const API_BASE = (import.meta.env.VITE_TWT_API as string) || '';

const SESSION_KEY = 'twtcards-local-v1:session';

/** 读取本地保存的会话 token（与 seed.ts 的 ISession 同一存储键）。 */
export function getSessionToken(): string {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw) as { sessionToken?: unknown };
    return typeof parsed.sessionToken === 'string' ? parsed.sessionToken : '';
  } catch {
    return '';
  }
}

function authHeaders(): Record<string, string> {
  const token = getSessionToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export interface ICommandResponse<T = unknown> {
  ok: boolean;
  error?: string;
  result?: T;
}

interface IStateResponse {
  ok: boolean;
  error?: string;
  /** 服务端直接返回完整业务状态对象。 */
  data?: IAppState;
}

interface IPatchResponse {
  ok: boolean;
  error?: string;
  data?: { patches: IPatchSet; result: unknown };
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(),
      ...(init?.headers ?? {}),
    },
  });
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`后端返回了无法解析的内容（HTTP ${response.status}）`);
  }
  const body = payload as { ok?: boolean; error?: string };
  if (!response.ok || body?.ok === false) {
    throw new Error(body?.error || `请求失败（HTTP ${response.status}）`);
  }
  return payload as T;
}

/** 拉取全量业务状态。 */
export async function fetchState(): Promise<IAppState> {
  const payload = await request<IStateResponse>('/api/state');
  if (!payload.data) throw new Error('后端没有返回业务状态');
  return payload.data;
}

/**
 * 登录：密码只发往服务端校验，本地不做任何哈希运算。
 *
 * 后端 /api/state 已脱敏，前端拿不到 loginPasswordHash，
 * 因此账号密码校验只能在服务端完成。
 */
export interface ILoginResult {
  userId: string;
  sessionToken: string;
}

export async function loginRequest(account: string, password: string): Promise<ILoginResult> {
  const response = await sendCommand<ILoginResult>('login', '', { account, password });
  if (!response.result?.userId || !response.result.sessionToken) {
    throw new Error('登录失败：服务端未返回会话');
  }
  return response.result;
}

/** 登出：吊销服务端会话（本地会话由调用方清除）。 */
export async function logoutRequest(): Promise<void> {
  try {
    await request('/api/logout', { method: 'POST', body: '{}' });
  } catch {
    // 会话可能已过期，本地清除即可。
  }
}

/**
 * 提交一条业务命令。
 * 服务端在事务内执行规则并落库，返回受影响实体的增量补丁。
 */
export async function sendCommand<T = unknown>(
  type: string,
  actorId: string,
  payload: Record<string, unknown> = {},
): Promise<{ patches: IPatchSet; result: T }> {
  const body = await request<IPatchResponse>('/api/command', {
    method: 'POST',
    body: JSON.stringify({ type, actorId, payload }),
  });
  return { patches: body.data?.patches ?? {}, result: (body.data?.result ?? null) as T };
}

/** 重置为演示数据。 */
export async function resetServerState(): Promise<void> {
  // 重置后旧会话全部失效，初始凭证只打印在服务端控制台，前端需重新登录。
  await request('/api/reset', { method: 'POST', body: '{}' });
}

/** 把服务端返回的增量补丁合并进本地状态。 */
export function applyPatches(state: IAppState, patches: IPatchSet): IAppState {
  const next: IAppState = {
    ...state,
    users: [...state.users],
    series: [...state.series],
    trades: [...state.trades],
    shopCategories: [...state.shopCategories],
    shopItems: [...state.shopItems],
    orders: [...state.orders],
    auctions: [...state.auctions],
    bids: [...state.bids],
    mails: [...state.mails],
  };
  (Object.keys(patches) as IStateCollection[]).forEach((collection) => {
    const patch = patches[collection];
    if (!patch) return;
    const list = next[collection] as Array<{ id: string }>;
    if (patch.remove.length) {
      const removed = new Set(patch.remove);
      next[collection] = list.filter((item) => !removed.has(item.id)) as never;
    }
    if (patch.upsert.length) {
      const updated = new Map(list.map((item) => [item.id, item]));
      patch.upsert.forEach((entity) => {
        updated.set(String(entity.id), entity as never);
      });
      next[collection] = [...updated.values()] as never;
    }
  });
  return next;
}

/** 检查后端是否可用，用于启动时的连通性提示。 */
export async function pingServer(): Promise<boolean> {
  try {
    await request('/health');
    return true;
  } catch {
    return false;
  }
}

export interface IEventHandlers {
  /** 其他客户端（含自己）提交命令后产生的增量补丁。 */
  onPatches: (patches: IPatchSet) => void;
  /** 服务端重置了演示数据，客户端需要整体重载。 */
  onReset: () => void;
  /** 连接状态变化，用于在界面上提示同步是否在线。 */
  onStatus?: (connected: boolean) => void;
}

/**
 * 订阅服务端事件流，实现多端实时一致。
 *
 * 浏览器 EventSource 自带断线重连，无需自己写重试循环。
 * 返回取消订阅函数，组件卸载时调用。
 */
export function subscribeEvents(handlers: IEventHandlers): () => void {
  if (typeof EventSource === 'undefined') return () => undefined;
  let closed = false;
  let source: EventSource | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const connect = async () => {
    if (closed) return;
    try {
      // EventSource 不能带 Authorization 头：先换 60 秒一次性 ticket 再建连。
      const payload = await request<{ data?: { ticket?: string } }>('/api/events/ticket', {
        method: 'POST',
        body: '{}',
      });
      const ticket = payload.data?.ticket;
      if (!ticket || closed) return;
      source = new EventSource(`${API_BASE}/api/events?ticket=${encodeURIComponent(ticket)}`);
      source.addEventListener('open', () => handlers.onStatus?.(true));
      source.addEventListener('error', () => {
        handlers.onStatus?.(false);
        source?.close();
        source = null;
        if (!closed) retryTimer = setTimeout(() => void connect(), 3000);
      });
      source.addEventListener('patches', (event) => {
        try {
          const data = JSON.parse((event as MessageEvent).data) as { patches?: IPatchSet };
          if (data.patches) handlers.onPatches(data.patches);
        } catch {
          // 单条事件解析失败不应中断整条连接。
        }
      });
      source.addEventListener('reset', () => handlers.onReset());
    } catch {
      handlers.onStatus?.(false);
      if (!closed) retryTimer = setTimeout(() => void connect(), 5000);
    }
  };
  void connect();

  return () => {
    closed = true;
    if (retryTimer) clearTimeout(retryTimer);
    source?.close();
  };
}
