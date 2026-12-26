// 识别结果归一化与卡面解析规则（纯函数模块）。
//
// 单独成文件的原因：recognition.ts 依赖浏览器侧的配置模块（含 import.meta.env），
// 抽出纯逻辑后 Node 测试（--experimental-strip-types）才能直接加载并验证映射规则。
// 映射必须同时接受英文枚举（模型被要求输出的格式）与中文写法。
//
// 卡面解析规则来自《TWT智能识别卡面基础信息功能》需求文档：
//   - 倒数第二行＝能力值 / 进阶 / 突破 / 强化：
//       （+X）＝强化，红色空心三角内的数字＝进阶，绿色空心圆内的数字＝突破；
//   - 最后一行＝人员代号（即交易时的卡片代号，只有数字）；
//   - 第一行＝卡面系列：纯绿横线＝经典（绿），荧光黄＝经典（金），其余系列带文字标注。
import type { AddonType, SpecialType } from './types.ts';

export function normalizeNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.replace(/[^\d.]/g, ''));
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

export function normalizeStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item).toLowerCase());
  if (typeof value === 'string') return value.split(/[，,、\s/]+/).map((item) => item.toLowerCase()).filter(Boolean);
  return [];
}

/** 特殊卡类型：英文精确匹配优先，再兜底中文子串。 */
export function normalizeSpecials(values: string[]): SpecialType[] {
  return values
    .filter((item) => ['pre', 'error', 'restricted', '预版', '错版', '限制'].includes(item))
    .map((item) => {
      if (item === 'pre' || item.includes('预')) return 'pre' as const;
      if (item === 'error' || item.includes('错')) return 'error' as const;
      return 'restricted' as const;
    });
}

/**
 * 附加项归一化。
 *
 * 白名单与映射必须一致：原实现白名单只认 'only1'，而映射分支还处理 '3d'/'异形'/'卡背'，
 * 两者错位会让「3d」「异形」这类写法被白名单先丢掉、映射分支永远走不到。
 *
 * 大小写不敏感：卡面印的是「Only1」「ONLY1」，模型原样抄回来时不能因为大小写丢掉。
 */
export function normalizeAddons(values: string[]): AddonType[] {
  return values
    .map((item) => {
      const text = String(item ?? '').toLowerCase();
      if (text.includes('only')) return 'only1' as const;
      if (text === 'signature' || text.includes('签名')) return 'signature' as const;
      if (text.includes('shape3d') || text.includes('3d') || text.includes('异形')) return 'shape3d' as const;
      if (text === 'back' || text.includes('卡背')) return 'back' as const;
      return undefined;
    })
    .filter((item): item is AddonType => Boolean(item));
}

/**
 * 卡面「Only1」标记的字样。
 *
 * 卡面上的写法不统一（Only1 / ONLY1 / Only 1 / Only-1 / Only One），
 * 所以按「only + 间隔 + 1/one」这一族来认，忽略大小写。
 */
const ONLY1_MARK_PATTERNS = [
  /only[\s\-_]*1\b/i,
  /only[\s\-_]*one\b/i,
];

/**
 * 从模型抄录的卡面文字里检出 Only1 标记。
 *
 * 模型可能把标记写进 addons，也可能只抄进了 cardText 或其它行文本；
 * 这两种情况都要兜住，否则「卡面印着 Only1」就勾不上。
 */
export function detectOnly1Mark(texts: Array<string | undefined | null>): boolean {
  return texts.some((text) => {
    const source = String(text ?? '');
    if (!source) return false;
    return ONLY1_MARK_PATTERNS.some((pattern) => pattern.test(source));
  });
}

/**
 * 从文字里剥掉 Only1 这类标记词。
 *
 * 卡面标记常与系列名印在一起（如同一行「2025周年庆 Only1」），
 * 做系列模糊检索前先剥掉，否则相似度会被无关字符拉低。
 */
export function stripAddonMarks(text: string): string {
  return String(text ?? '')
    .replace(/only[\s\-_]*(?:1|one)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 合并附加项：识别的结果与用户手工勾选的取并集。
 *
 * 识别只做加法 —— 自动勾上的 Only1 不能被后续识别覆盖掉，
 * 用户之前手工勾的项也不能因为模型没报而被清空。
 */
export function mergeAddonMarks(recognized: AddonType[] | undefined, manual: AddonType[]): AddonType[] {
  const order: AddonType[] = ['only1', 'signature', 'shape3d', 'back'];
  const merged = new Set<AddonType>([...(manual ?? []), ...(recognized ?? [])]);
  return order.filter((item) => merged.has(item));
}

/** 合并特殊卡类型：同样是识别只做加法，不清空用户手工勾选。 */
export function mergeSpecials(recognized: SpecialType[] | undefined, manual: SpecialType[]): SpecialType[] {
  const order: SpecialType[] = ['pre', 'error', 'restricted'];
  const merged = new Set<SpecialType>([...(manual ?? []), ...(recognized ?? [])]);
  return order.filter((item) => merged.has(item));
}

/* ── 系列识别 ─────────────────────────────────────────────────── */

/** 卡面第一行横线的颜色分类。 */
export type SeriesColor = 'green' | 'yellow' | 'other';

export interface ISeriesCandidate {
  id: string;
  name: string;
}

export interface ISeriesMatch {
  /** 命中的系列 id；没命中时为 undefined（交由人工选择）。 */
  seriesId?: string;
  /** 识别出的系列名（未命中库内系列时也有值，用于回显给用户）。 */
  label?: string;
  /** 匹配得分 0-1。 */
  score: number;
  /** 命中方式：颜色判定 / 文字检索。 */
  matchedBy: 'color' | 'name' | 'none';
  /** 候选系列（按得分降序），供人工挑选。 */
  candidates: Array<{ id: string; name: string; score: number }>;
}

/** 低于该得分不自动选中系列，避免张冠李戴。 */
export const SERIES_MATCH_THRESHOLD = 0.45;

/** 归一化系列名：全角转半角、去空白与括号标点，便于模糊比较。 */
export function normalizeSeriesText(value: unknown): string {
  if (value === undefined || value === null) return '';
  return String(value)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s（）()【】[\]{}「」『』《》〈〉·・.,，。、:：;；!！?？"'“”‘’~～\-_/\\|]+/g, '');
}

/** 字符二元组集合，用于 Dice 相似度。 */
function bigrams(value: string): string[] {
  if (value.length <= 1) return value ? [value] : [];
  const result: string[] = [];
  for (let i = 0; i < value.length - 1; i += 1) result.push(value.slice(i, i + 2));
  return result;
}

/** 两个字符串的相似度 0-1：完全相等 1，包含关系接近 1，否则用 Dice 系数。 */
export function seriesSimilarity(left: string, right: string): number {
  const a = normalizeSeriesText(left);
  const b = normalizeSeriesText(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.includes(b)) return 0.85 + 0.14 * (b.length / a.length);
  if (b.includes(a)) return 0.8 + 0.14 * (a.length / b.length);
  const ga = bigrams(a);
  const gb = bigrams(b);
  if (!ga.length || !gb.length) return 0;
  const pool = new Map<string, number>();
  ga.forEach((gram) => pool.set(gram, (pool.get(gram) ?? 0) + 1));
  let hit = 0;
  gb.forEach((gram) => {
    const count = pool.get(gram) ?? 0;
    if (count > 0) {
      hit += 1;
      pool.set(gram, count - 1);
    }
  });
  return (2 * hit) / (ga.length + gb.length);
}

/** 颜色 → 文档规定的系列名。 */
export function seriesColorLabel(color: unknown): string | undefined {
  const value = String(color ?? '').toLowerCase().trim();
  if (!value || value === 'other') return undefined;
  if (value.includes('green') || value.includes('绿')) return '经典（绿）';
  if (value.includes('yellow') || value.includes('黄')) return '经典（金）';
  return undefined;
}

/**
 * 系列检索。
 *
 * 文档要求「需要模糊检索」：
 *   - 第一行是纯绿横线 → 经典（绿）；荧光黄 → 经典（金）；
 *   - 其余系列在卡面上有文字标注，按文字做模糊检索。
 * 命中不到时返回候选列表，由用户在下拉里挑，避免识别错系列直接写脏数据。
 */
export function matchSeries(
  input: { seriesName?: string; seriesColor?: string; seriesText?: string },
  series: ISeriesCandidate[],
): ISeriesMatch {
  // 卡片标记常与系列名印在同一行，先剥掉再比相似度。
  const query = stripAddonMarks(input.seriesName ?? input.seriesText ?? '');
  const scored = series
    .map((item) => ({ id: item.id, name: item.name, score: seriesSimilarity(query, item.name) }))
    .sort((a, b) => b.score - a.score);
  const candidates = scored.filter((item) => item.score > 0).slice(0, 8);

  const colorLabel = seriesColorLabel(input.seriesColor);
  if (colorLabel) {
    // 颜色是硬信号：优先在库内找同色系列，找不到就按颜色名模糊检索。
    const colorScored = series
      .map((item) => ({ id: item.id, name: item.name, score: seriesSimilarity(colorLabel, item.name) }))
      .sort((a, b) => b.score - a.score);
    const best = colorScored[0];
    if (best && best.score >= SERIES_MATCH_THRESHOLD) {
      return { seriesId: best.id, label: best.name, score: best.score, matchedBy: 'color', candidates: colorScored.filter((item) => item.score > 0).slice(0, 8) };
    }
    return { label: colorLabel, score: 0, matchedBy: 'color', candidates: colorScored.filter((item) => item.score > 0).slice(0, 8) };
  }

  const best = scored[0];
  if (!query.trim() || !best || best.score < SERIES_MATCH_THRESHOLD) {
    return { label: query.trim() || undefined, score: best?.score ?? 0, matchedBy: 'none', candidates };
  }
  return { seriesId: best.id, label: best.name, score: best.score, matchedBy: 'name', candidates };
}

/* ── 属性行与人员代号解析 ─────────────────────────────────────── */

export interface IAttributeValues {
  ability?: number;
  advance?: number;
  enhance?: number;
  breakLevel?: number;
}

/** 属性行数值的合法区间，与 domain.ts 的提交校验一致。 */
export const ATTRIBUTE_RANGES = {
  ability: { min: 1, max: 149 },
  advance: { min: 0, max: 15 },
  enhance: { min: 0, max: 20 },
  breakLevel: { min: 0, max: 8 },
} as const;

export type AttributeKey = keyof typeof ATTRIBUTE_RANGES;

export function isAttributeInRange(key: AttributeKey, value: number): boolean {
  const range = ATTRIBUTE_RANGES[key];
  return Number.isFinite(value) && value >= range.min && value <= range.max;
}

/**
 * 取出 text 中第一个匹配 pattern 的数字，并从工作串里移除该片段。
 * 移除的目的：避免同一个数字被后续规则重复认领。
 */
function takeNumber(text: string, patterns: RegExp[]): { value: number; rest: string } | undefined {
  const working = text;
  for (const pattern of patterns) {
    const match = working.match(pattern);
    if (!match) continue;
    const value = normalizeNumber(match[1]);
    if (value === undefined) continue;
    // 用空格替换整段命中：数字连同它的标签一起从工作串里消失。
    return { value, rest: working.replace(match[0], ' ') };
  }
  return undefined;
}

/**
 * 解析卡面「倒数第二行」（属性行）的四个数值。
 *
 * 文档给出的三种线索都支持：
 *   - 符号线索：（+X）是强化，△ 里是进阶，○ 里是突破；
 *   - 文字线索：「能力143 进阶5 强化5 特训8」这类标签；
 *   - 兜底：剩下的裸数字当能力值。
 *
 * 「特训」与「突破」是同一个位置（绿色空心圆）——卡面印法不同，数值位相同。
 *
 * 四条规则共用同一个工作串：某条规则认领的片段会从串里移除，
 * 不会被后面的规则重复认领（例如「(+5)」只算强化，不会又被当成能力值）。
 */
export function parseAttributeRow(text: string): IAttributeValues {
  let working = String(text ?? '').normalize('NFKC');
  if (!working.trim()) return {};

  const result: IAttributeValues = {};
  const claim = (key: AttributeKey, patterns: RegExp[]) => {
    const hit = takeNumber(working, patterns);
    if (!hit) return;
    working = hit.rest;
    result[key] = hit.value;
  };

  claim('enhance', [
    /\(\s*\+\s*(\d+)\s*\)/,
    /\+\s*(\d+)/,
    /(?:强化|enhance)[^0-9]{0,4}(\d+)/i,
  ]);
  claim('advance', [
    /(?:进阶|advance)[^0-9]{0,4}(\d+)/i,
    /[△▲▷◁⭓]\s*(\d+)/,
    /(\d+)\s*[△▲▷◁⭓]/,
  ]);
  claim('breakLevel', [
    /(?:突破|特训|break(?:Level)?)[^0-9]{0,4}(\d+)/i,
    /[○◯●⭒]\s*(\d+)/,
    /(\d+)\s*[○◯●⭒]/,
  ]);
  claim('ability', [
    /(?:能力值|能力|ability)[^0-9]{0,4}(\d+)/i,
  ]);

  // 兜底：剩下没被认领的裸数字里，最大的那个当能力值。
  if (result.ability === undefined) {
    const rest = working.match(/\d+/g)?.map(Number) ?? [];
    if (rest.length) result.ability = Math.max(...rest);
  }

  return result;
}

/**
 * 解析卡面「最后一行」的人员代号。
 * 优先按「代号/code」标签取数，否则取该行里最后一个独立数字。
 */
export function parsePersonCode(text: string): number | undefined {
  const source = String(text ?? '').normalize('NFKC');
  if (!source.trim()) return undefined;
  const labeled = source.match(/(?:代号|code|no\.?)[^0-9]{0,4}(\d+)/i);
  if (labeled) return normalizeNumber(labeled[1]);
  const numbers = source.match(/\d+/g)?.map(Number) ?? [];
  return numbers.length ? numbers[numbers.length - 1] : undefined;
}

/**
 * 卡片代号：卡面最后一行（人员代号）里的那个数字。
 *
 * 交易时填的就是这个纯数字，系列由另一个字段单独记录，
 * 因此不再像从前那样合成「系列名-代号」—— 那串东西本来也只是展示用的。
 */
export function composeCardCode(personCode: number | undefined): string | undefined {
  if (personCode === undefined || !Number.isFinite(personCode)) return undefined;
  return String(Math.trunc(personCode));
}

/* ── 模型返回值的归一化 ───────────────────────────────────────── */

export interface IRecognitionFields {
  seriesName?: string;
  seriesColor?: SeriesColor;
  seriesText?: string;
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

/** 把模型返回的任意结构收敛成统一形状，并接受中英文别名。 */
export function normalizeRecognitionResult(data: unknown): IRecognitionFields {
  const raw = (data ?? {}) as Record<string, unknown>;
  const nested = raw.data as Record<string, unknown> | undefined;
  const source = nested ?? raw;

  const colorRaw = String(source.seriesColor ?? source.lineColor ?? source.topLineColor ?? '').toLowerCase();
  const seriesColor: SeriesColor | undefined = colorRaw.includes('green') || colorRaw.includes('绿')
    ? 'green'
    : colorRaw.includes('yellow') || colorRaw.includes('黄')
      ? 'yellow'
      : colorRaw.trim() ? 'other' : undefined;

  const attributeRowText = String(source.attributeRowText ?? source.row2Text ?? source.statsText ?? '');
  const lastRowText = String(source.lastRowText ?? source.row3Text ?? source.codeText ?? '');
  const cardText = String(source.cardText ?? source.allText ?? source.fullText ?? '');

  const fields: IRecognitionFields = {
    seriesName: source.seriesName ? String(source.seriesName) : source.series ? String(source.series) : undefined,
    seriesColor,
    seriesText: source.seriesText ? String(source.seriesText) : source.topRowText ? String(source.topRowText) : undefined,
    personCode: normalizeNumber(source.personCode ?? source.personnelCode ?? source.characterCode),
    ability: normalizeNumber(source.ability),
    advance: normalizeNumber(source.advance),
    enhance: normalizeNumber(source.enhance),
    breakLevel: normalizeNumber(source.breakLevel ?? source.break),
    specials: normalizeSpecials(normalizeStringArray(source.specials ?? source.specialTypes)),
    addons: normalizeAddons(normalizeStringArray(source.addons ?? source.addons)),
    cardText: cardText || undefined,
    confidence: normalizeNumber(source.confidence),
    raw: JSON.stringify(data, null, 2),
  };

  // 模型漏给结构化字段时，用它抄录的属性行/末行原文按规则补齐。
  const parsed = parseAttributeRow(attributeRowText);
  (['ability', 'advance', 'enhance', 'breakLevel'] as const).forEach((key) => {
    if (fields[key] === undefined && parsed[key] !== undefined) fields[key] = parsed[key];
  });
  if (fields.personCode === undefined) {
    const code = parsePersonCode(lastRowText);
    if (code !== undefined) fields.personCode = code;
  }

  // 卡面印着 Only1 就必须勾上：模型可能只把标记抄进了文字、没填进 addons，
  // 这里从所有抄录文本里再兜一遍。
  if (detectOnly1Mark([cardText, fields.seriesText, attributeRowText, lastRowText])) {
    if (!fields.addons?.includes('only1')) {
      fields.addons = [...(fields.addons ?? []), 'only1'];
    }
  }

  return fields;
}

/* ── 识别结果 → 估值字段（计算器与发布表单共用） ───────────────── */

/** 参与卡面估值的四个属性，顺序与界面输入框一致。 */
export const VALUATION_ATTRIBUTE_KEYS: AttributeKey[] = ['ability', 'advance', 'enhance', 'breakLevel'];

export interface IValuationFill {
  /** 识别到且落在合法区间内的属性，可直接 patch 到表单 / 计算器。 */
  patch: Partial<Record<AttributeKey, number>>;
  /** 成功回填的属性，用于「已填入能力值、进阶……」这类回执。 */
  filled: AttributeKey[];
  /** 识别出但越界的属性：不静默钳制，交回用户核对。 */
  rejected: AttributeKey[];
  /** 合并后的附加项（识别只做加法，不会清空手工勾选项）。 */
  addons: AddonType[];
  /** 本轮因识别而新勾上的附加项。 */
  newAddons: AddonType[];
}

/**
 * 把识别结果收敛成「估值输入」。
 *
 * 用户端计算器的「识别卡面计算」与发布表单的「调用识别 API」共用这一处规则：
 *   - 属性必须在 ATTRIBUTE_RANGES 内；越界的值直接丢弃并回报，
 *     不做静默钳制（钳到 149 会让用户误以为识别结果可信）；
 *   - 未识别到的字段不出现在 patch 里，保留用户已填的值；
 *   - 附加项取并集，且从抄录文字里再兜一遍 Only1 —— 二次识别合并后的
 *     cardText 可能才带上角落标记，模型却没写进 addons。
 */
export function fillValuationFromRecognition(
  result: IRecognitionFields,
  currentAddons: AddonType[] = [],
): IValuationFill {
  const source = result ?? ({} as IRecognitionFields);
  const patch: IValuationFill['patch'] = {};
  const filled: AttributeKey[] = [];
  const rejected: AttributeKey[] = [];

  VALUATION_ATTRIBUTE_KEYS.forEach((key) => {
    const raw = source[key];
    if (raw === undefined || raw === null || !Number.isFinite(raw)) return;
    const rounded = Math.round(Number(raw));
    if (!isAttributeInRange(key, rounded)) {
      rejected.push(key);
      return;
    }
    patch[key] = rounded;
    filled.push(key);
  });

  const only1FromText = detectOnly1Mark([
    source.cardText,
    source.seriesText,
    source.seriesName,
    source.raw,
  ]);
  const recognized = mergeAddonMarks(
    [...(source.addons ?? []), ...(only1FromText ? ['only1' as const] : [])],
    [],
  );
  const addons = mergeAddonMarks(recognized, currentAddons);
  const newAddons = addons.filter((item) => !currentAddons.includes(item));

  return { patch, filled, rejected, addons, newAddons };
}
