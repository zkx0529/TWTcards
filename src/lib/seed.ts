// 业务状态的加载与保存入口。
//
// 改造前：状态存在浏览器 localStorage，用户端与管理后台靠 iframe 消息桥接同步。
// 改造后：状态存在服务端 SQLite，前端启动时拉取、每次操作提交命令并接收增量。
//         会话身份（当前登录用户）仍然是「每个标签页独立」的，不入库 ——
//         这正是原来 preserveFrontendSession 要处理的问题，现在由服务端天然满足。
import type { IAppState } from './types.ts';
import { createSeedState, isValidAppState } from './seedData.ts';

export { createSeedState, isValidAppState };

/** 会话身份在 localStorage 里的键（存 currentUserId 与会话 token，不存业务数据）。 */
export const SESSION_KEY = 'twtcards-local-v1:session';
/** 旧版本遗留的整份状态键，读取时用于一次性迁移，之后不再写入。 */
export const LEGACY_STATE_KEY = 'twtcards-local-v1:state';
export const STORAGE_KEY = LEGACY_STATE_KEY;

export interface ISession {
  currentUserId: string;
  /** 服务端会话 token（登录/注册时签发）；旧会话无 token 视为未登录，需重新登录。 */
  sessionToken?: string;
}

/**
 * 默认会话：未登录。
 *
 * 旧默认值是 'u-test'（演示账号），会让所有访客静默变成该账号，
 * 与「登录页不预填测试账号」的需求相冲突，也掩盖了真实的登录状态。
 */
const DEFAULT_SESSION: ISession = { currentUserId: '', sessionToken: '' };

/** 读取本标签页的会话身份。 */
export function loadSession(): ISession {
  if (typeof window === 'undefined') return DEFAULT_SESSION;
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return DEFAULT_SESSION;
    const parsed = JSON.parse(raw) as Partial<ISession>;
    if (typeof parsed.currentUserId !== 'string') return DEFAULT_SESSION;
    return {
      currentUserId: parsed.currentUserId,
      sessionToken: typeof parsed.sessionToken === 'string' ? parsed.sessionToken : '',
    };
  } catch {
    return DEFAULT_SESSION;
  }
}

/** 保存本标签页的会话身份。 */
export function saveSession(session: ISession): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // 存储不可用时不影响业务：会话仅在内存中维持。
  }
}

/**
 * 从旧版 localStorage 整份状态中恢复业务数据。
 * 升级后旧数据不会自动进入数据库，需要用户主动导入，避免静默覆盖服务端数据。
 */
export function readLegacyState(): IAppState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LEGACY_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return isValidAppState(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** 清除旧版整份状态缓存。 */
export function clearLegacyState(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(LEGACY_STATE_KEY);
  } catch {
    // 忽略：清理失败不影响功能。
  }
}
