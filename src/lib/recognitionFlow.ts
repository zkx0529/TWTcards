// 卡面识别流程编排（浏览器侧）。
//
// 为什么要单独一层：识别不是「调一次模型」就完事 —— 属性行的小字、
// 角落的 Only1 标记常常首轮漏检，需要按缺失项做针对性复识别再合并。
// 用户端的「识别卡面计算」与发布表单的「调用识别 API」都走这一处，
// 避免两处各写一套复识别与合并规则（规则本身在 recognitionMap.ts）。
import {
  recognizeCard,
  type IRecognitionResult,
  type IRecognitionSettings,
  type RecognitionFocus,
} from './recognition';
import { mergeAddonMarks, mergeSpecials } from './recognitionMap';

/** 哪些部分必须识别到；缺了就触发针对性二次识别。 */
export interface IRecognitionRequirements {
  attributes: boolean;
  personCode: boolean;
  series: boolean;
  addons: boolean;
}

const ALL_REQUIRED: IRecognitionRequirements = {
  attributes: true,
  personCode: true,
  series: true,
  addons: true,
};

export interface IRecognizeFlowOptions {
  settings: IRecognitionSettings;
  /** 库中已有的系列名，让模型在真实候选里挑，减少臆造系列名。 */
  seriesNames?: string[];
  /** 首轮只问这些部分；不传＝全量识别（发布表单需要系列与代号）。 */
  focus?: RecognitionFocus[];
  /** 计算器只关心属性与附加项，可关掉系列 / 代号的复识别以省一次调用。 */
  required?: Partial<IRecognitionRequirements>;
}

/** 合并两轮结果：结构化字段先到先得，附加项与特殊卡类型取并集。 */
function mergeRecognitionResults(
  first: IRecognitionResult,
  extra: IRecognitionResult,
): IRecognitionResult {
  return {
    ...first,
    seriesName: first.seriesName ?? extra.seriesName,
    seriesColor: first.seriesColor ?? extra.seriesColor,
    seriesText: first.seriesText ?? extra.seriesText,
    personCode: first.personCode ?? extra.personCode,
    ability: first.ability ?? extra.ability,
    advance: first.advance ?? extra.advance,
    enhance: first.enhance ?? extra.enhance,
    breakLevel: first.breakLevel ?? extra.breakLevel,
    // 识别只做加法：模型这一轮没报某项，不能把上一轮或用户手工勾的清掉。
    addons: mergeAddonMarks([...(first.addons ?? []), ...(extra.addons ?? [])], []),
    specials: mergeSpecials([...(first.specials ?? []), ...(extra.specials ?? [])], []),
    cardText: [first.cardText, extra.cardText].filter(Boolean).join(' ') || undefined,
    confidence: first.confidence ?? extra.confidence,
    // 两轮原始 JSON 都留着：Only1 等角落标记可能只出现在其中一轮的抄录里。
    raw: [first.raw, extra.raw].filter(Boolean).join('\n') || undefined,
  };
}

/**
 * 识别卡面：首轮 + 缺项针对性复识别。
 *
 * 复识别只重问缺的那几项，省 token 也更聚焦；返回的是合并后的统一结果，
 * 上层再用 fillValuationFromRecognition 收敛成估值输入。
 */
export async function recognizeCardWithRetry(
  image: string,
  options: IRecognizeFlowOptions,
): Promise<IRecognitionResult> {
  const { settings, seriesNames, focus, required } = options;
  const needs = { ...ALL_REQUIRED, ...required };
  let result = await recognizeCard(image, settings, { seriesNames, focus });

  const missing: RecognitionFocus[] = [];
  if (needs.attributes && result.ability === undefined) missing.push('attributes');
  if (needs.personCode && result.personCode === undefined) missing.push('personCode');
  if (needs.series && !result.seriesColor && !result.seriesText && !result.seriesName) missing.push('series');
  // 卡面标记（Only1 等）印在角落，主轮常常漏看，单独补一次。
  if (needs.addons && !result.addons?.length) missing.push('addons');
  if (!missing.length) return result;

  const extra = await recognizeCard(image, settings, { focus: missing, seriesNames });
  result = mergeRecognitionResults(result, extra);
  return result;
}
