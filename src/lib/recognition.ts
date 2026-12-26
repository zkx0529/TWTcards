import type { AddonType, SpecialType } from './types';
import {
  composeCardCode,
  matchSeries,
  mergeAddonMarks,
  mergeSpecials,
  normalizeRecognitionResult as normalizeRecognitionFields,
  type ISeriesCandidate,
  type ISeriesMatch,
  type SeriesColor,
} from './recognitionMap';
import { getSessionToken } from './api';
import {
  DEFAULT_RECOGNITION_SETTINGS,
  loadRecognitionSettings,
  saveRecognitionSettings,
} from './recognitionSettings';

export type RecognitionProviderId = 'bailian' | 'deepseek' | 'openai-compatible';

export interface IRecognitionProvider {
  id: RecognitionProviderId;
  name: string;
  vendor: string;
  baseUrl: string;
  keyHint: string;
  visionNote: string;
  models: { id: string; label: string; note: string }[];
}

export const RECOGNITION_PROVIDERS: IRecognitionProvider[] = [
  {
    id: 'bailian',
    name: '阿里云百炼（通义千问）',
    vendor: 'Alibaba Cloud Model Studio',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    keyHint: '百炼控制台创建的 API Key（国内站，非国际站）',
    visionNote: '模型名称需带 3-vl；qwen-flash 是纯文本模型，不能识别卡牌图片',
    models: [
      { id: 'qwen3-vl-flash', label: 'qwen3-vl-flash', note: '输入 ¥0.15／输出 ¥1.5 每百万 Token，性价比首选' },
      { id: 'qwen3-vl-plus', label: 'qwen3-vl-plus', note: '输入 ¥1／输出 ¥10 每百万 Token，单价约为 Flash 的 6.7 倍' },
    ],
  },
  {
    id: 'deepseek',
    name: 'DeepSeek 官方',
    vendor: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    keyHint: 'DeepSeek 开放平台 API Key',
    visionNote: '只有 Flash 支持图片输入；deepseek-v4-pro 不支持图像理解',
    models: [
      { id: 'deepseek-flash', label: 'deepseek-flash', note: '视觉理解，对应 V4.1-Flash-1017' },
    ],
  },
  {
    id: 'openai-compatible',
    name: '其他兼容接口（含第三方中转）',
    vendor: 'OpenAI 兼容 /v1/chat/completions',
    baseUrl: 'https://www.678api.ai/v1',
    keyHint: '该平台的 API Key',
    visionNote: '名称带 image、imagine、banana 的是画图模型，不能用于卡牌识别',
    models: [
      { id: 'gpt-6.1-sol', label: 'gpt-6.1-sol', note: '支持图片输入' },
      { id: 'claude-sonnet-5-5', label: 'claude-sonnet-5-5', note: '支持图片输入' },
    ],
  },
];

export interface IRecognitionSettings {
  provider: RecognitionProviderId;
  baseUrl: string;
  apiKey: string;
  model: string;
  enabled: boolean;
}

export interface IRecognitionResult {
  seriesName?: string;
  /** 第一行横线颜色：green=经典（绿）、yellow=经典（金）、other=文字标注系列。 */
  seriesColor?: SeriesColor;
  /** 第一行的文字原样抄录。 */
  seriesText?: string;
  /** 最后一行的人员代号 —— 即交易时的卡片代号（纯数字）。 */
  personCode?: number;
  ability?: number;
  advance?: number;
  enhance?: number;
  breakLevel?: number;
  specials?: SpecialType[];
  addons?: AddonType[];
  /** 卡面全部可见文字的抄录（含 Only1 等角落标记）。 */
  cardText?: string;
  confidence?: number;
  raw?: string;
}

export { DEFAULT_RECOGNITION_SETTINGS, loadRecognitionSettings, saveRecognitionSettings };
export { mergeAddonMarks, mergeSpecials };

export function getRecognitionProvider(id: RecognitionProviderId): IRecognitionProvider {
  return RECOGNITION_PROVIDERS.find((item) => item.id === id) ?? RECOGNITION_PROVIDERS[0];
}

/**
 * 把模型返回的任意结构收敛成统一形状。
 *
 * 实现放在 recognitionMap.ts（纯函数），这里只做转发，
 * 这样 Node 测试能直接加载规则而不必牵入浏览器配置模块。
 */
export function normalizeRecognitionResult(data: unknown): IRecognitionResult {
  return normalizeRecognitionFields(data);
}

export interface IRecognitionConnectionResult {
  ok: boolean;
  message: string;
  /** 实测往返耗时（毫秒） */
  latencyMs?: number;
}

/** GET /api/settings 返回的是脱敏 Key（****尾号），用于判断「用户没有改过 Key」。 */
export function isMaskedApiKey(key: string): boolean {
  return key.startsWith('****');
}

/** 仅当用户本次输入了新 Key（非脱敏占位）时才随请求带给代理。 */
function freshApiKey(settings: IRecognitionSettings): string | undefined {
  const key = settings.apiKey.trim();
  return key && !isMaskedApiKey(key) ? key : undefined;
}

/**
 * 连接测试：不发送图片，只验证「地址可达 + Key 有效 + 模型可用」。
 * 经 api-server 发一次极短的文本对话请求（Key 只存在服务端，浏览器不持有明文）
 */
export async function testRecognitionConnection(settings: IRecognitionSettings): Promise<IRecognitionConnectionResult> {
  const startedAt = Date.now();
  if (!settings.model.trim()) throw new Error('请先填写视觉模型（Model）');
  let response: Response;
  try {
    // 连接测试仅管理员可做：覆盖项随请求带给服务端校验，
    // 已保存 Key 只会发往保存地址/厂商固定地址（服务端强制）。
    response = await fetch('/api/recognize-card', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(getSessionToken() ? { Authorization: `Bearer ${getSessionToken()}` } : {}),
      },
      body: JSON.stringify({
        ping: true,
        provider: settings.provider,
        baseUrl: settings.baseUrl,
        model: settings.model,
        apiKey: freshApiKey(settings),
      }),
    });
  } catch {
    throw new Error('无法连接识别服务（请确认已运行 npm run api）');
  }
  const latencyMs = Date.now() - startedAt;
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(payload.error || `连接失败（HTTP ${response.status}）`);
  }
  return { ok: true, message: `连接成功，模型 ${settings.model} 可用`, latencyMs };
}

/** 针对性二次识别的关注点。 */
export type RecognitionFocus = 'series' | 'attributes' | 'personCode' | 'addons';

export interface IRecognizeOptions {
  /** 只关心这些部分；不传＝全量识别。 */
  focus?: RecognitionFocus[];
  /** 库中已有的系列名，让模型在真实候选里挑，减少臆造系列名。 */
  seriesNames?: string[];
}

/**
 * 识别卡面。所有云端服务商统一经 api-server 的 /api/recognize-card 转发：
 * 云端 Key 保存在服务端数据库，浏览器侧永远拿不到明文（GET /api/settings 已脱敏）。
 */
export async function recognizeCard(
  imageDataUrl: string,
  settings: IRecognitionSettings,
  options: IRecognizeOptions = {},
): Promise<IRecognitionResult> {
  if (!settings.enabled) throw new Error('卡片识别 API 未启用');
  const response = await fetch('/api/recognize-card', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(getSessionToken() ? { Authorization: `Bearer ${getSessionToken()}` } : {}),
    },
    // 普通识别不携带任何配置覆盖项：provider/baseUrl/Key/model 以管理员保存的配置为准。
    body: JSON.stringify({
      image: imageDataUrl,
      focus: options.focus,
      seriesNames: options.seriesNames,
    }),
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(payload.error || `识别服务返回 ${response.status}`);
  }
  const payload = (await response.json()) as { data?: unknown };
  return normalizeRecognitionResult(payload.data ?? payload);
}

/**
 * 按文档规则把识别结果对齐到库内系列。
 *
 * - 第一行是纯绿横线 → 经典（绿）；荧光黄 → 经典（金）；
 * - 其余系列按卡面文字做模糊检索；
 * - 命中不到时返回候选列表，由用户手工挑，不擅自写脏数据。
 */
export function resolveSeries(result: IRecognitionResult, series: ISeriesCandidate[]): ISeriesMatch {
  return matchSeries(
    { seriesName: result.seriesName, seriesColor: result.seriesColor, seriesText: result.seriesText },
    series,
  );
}

/**
 * 卡片代号：取卡面最后一行的人员代号，转成纯数字字符串。
 * 交易时填的就是这个数字，系列由另一个字段单独记录。
 */
export function buildCardCode(personCode: number | undefined): string | undefined {
  return composeCardCode(personCode);
}
