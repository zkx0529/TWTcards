// 识别 API 配置的存取。
//
// 改造前：识别配置存在 localStorage，用户端与管理后台靠 iframe 消息桥接同步。
// 改造后：业务数据与本配置都存在服务端 SQLite，
//         两端各自连同一个库，不再需要跨窗口消息桥接。
import type { IRecognitionSettings, RecognitionProviderId } from './recognition';
import { getSessionToken } from './api';

const SETTINGS_KEY = 'recognition-api';

/** 与 api.ts 一致走同源相对路径：开发期由 vite 把 /api 代理到数据库服务。 */
function defaultApiBase(): string {
  return '';
}

export const DEFAULT_RECOGNITION_SETTINGS: IRecognitionSettings = {
  provider: 'bailian',
  baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  apiKey: '',
  model: 'qwen3-vl-flash',
  enabled: true,
};

interface ISettingsResponse {
  ok: boolean;
  error?: string;
  data?: Record<string, unknown>;
}

/** 兼容旧版只存 endpoint 的配置结构。 */
type IStoredRecognitionSettings = Partial<IRecognitionSettings> & { endpoint?: string };

async function request(path: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const base = (import.meta.env.VITE_TWT_API as string) || defaultApiBase();
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(getSessionToken() ? { Authorization: `Bearer ${getSessionToken()}` } : {}), ...(init?.headers ?? {}) },
  });
  const payload = (await response.json()) as ISettingsResponse;
  if (!response.ok || payload.ok === false) {
    throw new Error(payload.error || `请求失败（HTTP ${response.status}）`);
  }
  return payload.data ?? {};
}

/** 读取识别配置（仅管理员可读）；无权限/后端不可用时回退到默认配置，实际识别以服务端保存配置为准。 */
export async function loadRecognitionSettings(): Promise<IRecognitionSettings> {
  try {
    const data = await request('/api/settings');
    const raw = data[SETTINGS_KEY] as IStoredRecognitionSettings | undefined;
    if (!raw || raw.provider === ('local' as RecognitionProviderId)) return DEFAULT_RECOGNITION_SETTINGS;
    if (!raw.baseUrl && raw.endpoint) {
      return {
        ...DEFAULT_RECOGNITION_SETTINGS,
        ...raw,
        baseUrl: raw.endpoint.replace(/\/api\/recognize-card\/?$/, '/v1'),
      };
    }
    return { ...DEFAULT_RECOGNITION_SETTINGS, ...raw };
  } catch {
    return DEFAULT_RECOGNITION_SETTINGS;
  }
}

/** 保存识别配置到后端数据库。 */
export async function saveRecognitionSettings(settings: IRecognitionSettings): Promise<void> {
  await request('/api/settings', {
    method: 'POST',
    body: JSON.stringify({ [SETTINGS_KEY]: settings }),
  });
}

export type { RecognitionProviderId };
