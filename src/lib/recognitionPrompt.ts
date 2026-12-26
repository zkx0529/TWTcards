// 卡面识别提示词（前后端共用的唯一事实来源）。
//
// 规则来自《TWT智能识别卡面基础信息功能》需求文档：
//   - 卡面由 4 条横线（部分卡面 5 条）分隔成若干行；
//   - 第一行（最上方）是卡面系列：纯绿横线＝经典（绿），荧光黄＝经典（金），其余系列带文字标注；
//   - 倒数第二行是能力值 / 进阶 / 突破 / 强化：
//       （+X）＝强化，红色空心三角内的数字＝进阶，绿色空心圆内的数字＝突破；
//   - 最后一行是人员代号（一个数字）—— 交易时它就是「卡片代号」。
//
// 为什么单独成文件：提示词是「识别规则」的一部分，
// 与 src/lib/recognitionMap.ts 的解析规则同属一类知识，
// 放在一起才能保证「问模型的话」和「解析模型答案的代码」始终一致。
// 本文件不含 import.meta.env 等浏览器专属依赖，
// 后端（node --experimental-strip-types）与 Node 测试都能直接加载。

/** 针对性二次识别的关注点。 */
export type RecognitionFocus = 'series' | 'attributes' | 'personCode' | 'addons';

export interface IRecognitionPromptOptions {
  /** 库中已有的卡面系列名，供模型直接选出最接近的一个（避免它自己编名字）。 */
  seriesNames?: string[];
  /** 只关心这些部分；不传＝全量识别。 */
  focus?: RecognitionFocus[];
}

/** 提示词里最多列出的系列名数量，防止系列过多时提示词膨胀。 */
const MAX_SERIES_NAMES = 60;

/** 卡面属性行四个数值的取值范围，与 domain.ts 的校验保持一致。 */
export const RECOGNITION_ATTRIBUTE_RANGES = {
  ability: { min: 1, max: 149 },
  advance: { min: 0, max: 15 },
  enhance: { min: 0, max: 20 },
  breakLevel: { min: 0, max: 8 },
} as const;

/**
 * 输出契约：模型必须只回一个 JSON 对象。
 *
 * seriesText / attributeRowText / lastRowText 是「原样抄录」，
 * 用来在结构化字段缺失时由前端按规则二次解析（见 recognitionMap.ts）。
 *
 * cardText 是卡面全部可见文字的抄录（含角落的 Only1 等小字标记），
 * 前端据此兜底检出 Only1 —— 模型漏报时仍能自动勾上。
 */
export const RECOGNITION_OUTPUT_CONTRACT = [
  '{',
  '  "seriesColor": "green | yellow | other",',
  '  "seriesText": "第一行的文字，原样抄录；没有文字填空字符串",',
  '  "seriesName": "从【已有系列】里选出最接近的系列名；无法确定就省略该字段",',
  '  "ability": 143,',
  '  "advance": 5,',
  '  "enhance": 5,',
  '  "breakLevel": 8,',
  '  "personCode": 29,',
  '  "specials": [],',
  '  "addons": [],',
  '  "attributeRowText": "倒数第二行的原样文字，保留 +X、△、○ 等符号",',
  '  "lastRowText": "最后一行的原样文字",',
  '  "cardText": "卡面上所有可见文字的原样抄录，包含角落与边缘的小字标记",',
  '  "confidence": 0.9',
  '}',
].join('\n');

/** 卡面版式说明：让模型先按行定位，再逐项取值。 */
function layoutSection(): string {
  return [
    '【卡面版式】卡面由 4 条横线（部分卡面 5 条）横向分隔线切成若干行，从上到下依次是：',
    '1) 第一行（最上方）：卡面系列标识。',
    '   - 只有一条纯绿色横线、没有任何文字 → 系列为「经典（绿）」，seriesColor="green"；',
    '   - 只有一条荧光黄（明黄）横线、没有任何文字 → 系列为「经典（金）」，seriesColor="yellow"；',
    '   - 该行带有文字 → seriesColor="other"，并把文字原样抄进 seriesText。',
    '2) 倒数第二行：卡面属性行，一共 4 个数值，位置固定：',
    '   - 能力值：普通数字（1-149）；',
    '   - 强化：以 (+X) 的形式显示（0-20）；',
    '   - 进阶：红色空心三角（△）内标注的数字（0-15）；',
    '   - 突破：绿色空心圆（○）内标注的数字（0-8）；部分卡面把这处印成「特训」，是同一个数值。',
    '3) 最后一行：人员代号（交易时填写的「卡片代号」），只有一个数字（1-9999），不要和属性行的数字混淆。',
  ].join('\n');
}

/**
 * 卡面标记说明：Only1 等附加项印在卡面角落/边缘，模型默认不会去看，
 * 必须显式点名，否则永远漏检。
 */
function marksSection(): string {
  return [
    '【卡面标记】附加项印在卡面角落、边缘或人物名旁边的小字上，务必逐处查看：',
    '- 看到「Only1」「ONLY1」「Only 1」「only1」等字样 → addons 里加 "only1"；',
    '- 看到「签名」「Signature」字样或手写签名笔迹 → addons 里加 "signature"；',
    '- 看到「3D」「异形」字样 → addons 里加 "shape3d"；',
    '- 看到「卡背」相关内容 → addons 里加 "back"。',
    'addons 只能取这些值：only1、signature、shape3d、back；没有就留空数组。',
    '同时把卡面上所有能看清的文字（包括上面这些小标记）原样抄进 cardText，不要漏。',
  ].join('\n');
}

/** 针对性二次识别时，额外强调要问的那几项。 */
function focusSection(focus: RecognitionFocus[]): string {
  const parts: string[] = ['【本次只问】只需要识别下面这些，其余字段一律省略：'];
  if (focus.includes('series')) {
    parts.push('- 系列：只回答 seriesColor / seriesText / seriesName。');
  }
  if (focus.includes('attributes')) {
    parts.push('- 属性行：只回答 ability / advance / enhance / breakLevel / attributeRowText。');
    parts.push('  提醒：（+X）是强化，红色空心三角△里的数字是进阶，绿色空心圆○里的数字是突破，裸数字是能力值。');
  }
  if (focus.includes('personCode')) {
    parts.push('- 卡片代号（人员代号）：只回答 personCode / lastRowText，取最后一行里那个孤立的数字。');
  }
  if (focus.includes('addons')) {
    parts.push('- 卡面标记：只回答 addons / cardText。');
    parts.push('  提醒：仔细查看卡面四角、边缘与人物名旁边的小字，看到「Only1」就把 "only1" 放进 addons。');
  }
  return parts.join('\n');
}

/**
 * 生成视觉模型的提示词。
 *
 * seriesNames 传库里的真实系列名：模型挑一个最接近的，
 * 前端再用模糊检索兜底，两边都指向同一批候选。
 */
export function buildRecognitionPrompt(options: IRecognitionPromptOptions = {}): string {
  const names = (options.seriesNames ?? []).map((name) => String(name).trim()).filter(Boolean);
  const sections: string[] = [
    '你是 TWT 卡牌交易平台的卡片识别服务。卡面版式固定，请先按行定位，再逐项取值，不要凭印象猜。',
    '',
    layoutSection(),
    '',
    marksSection(),
  ];

  if (names.length) {
    const shown = names.slice(0, MAX_SERIES_NAMES);
    sections.push('', `【已有系列】${shown.join('、')}`);
    if (names.length > shown.length) {
      sections.push(`（还有 ${names.length - shown.length} 个系列未列出，选最接近的一个即可。）`);
    }
  }

  const focus = options.focus ?? [];
  if (focus.length) {
    sections.push('', focusSection(focus));
  }

  sections.push(
    '',
    '【输出】只输出一个 JSON 对象，不要 Markdown 代码块，不要额外说明：',
    RECOGNITION_OUTPUT_CONTRACT,
    '看清才写；看不清或不确定的字段直接省略，不要用 0 或猜测值填充。',
  );

  return sections.join('\n');
}
