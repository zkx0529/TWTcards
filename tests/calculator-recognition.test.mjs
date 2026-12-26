// 用户端计算器「识别卡面计算」的规则测试。
//
// 覆盖 fillValuationFromRecognition —— 计算器与发布表单共用的回填规则：
//   属性范围校验、未识别字段不覆盖、附加项只做加法、Only1 文本兜底、
//   回填后的估值与手工填同样参数完全一致。
//
// 运行：npm run test:calculator-recognition
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ATTRIBUTE_RANGES,
  fillValuationFromRecognition,
  normalizeRecognitionResult,
  VALUATION_ATTRIBUTE_KEYS,
} from '../src/lib/recognitionMap.ts';
import { calculateCardValue } from '../src/lib/twt.ts';

// ── 属性回填 ────────────────────────────────────────────────────

test('识别到四个属性时全部回填，顺序与界面一致', () => {
  const result = normalizeRecognitionResult({ ability: 143, advance: 5, enhance: 5, breakLevel: 8, addons: ['only1'] });
  const fill = fillValuationFromRecognition(result, []);
  assert.deepEqual(fill.patch, { ability: 143, advance: 5, enhance: 5, breakLevel: 8 });
  assert.deepEqual(fill.filled, VALUATION_ATTRIBUTE_KEYS);
  assert.deepEqual(fill.rejected, []);
  assert.deepEqual(fill.addons, ['only1']);
  assert.deepEqual(fill.newAddons, ['only1']);
});

test('模型只抄录属性行原文时，计算器仍能靠解析规则拿到四个数值', () => {
  const result = normalizeRecognitionResult({ attributeRowText: '143 △5 ○8 (+5)' });
  const fill = fillValuationFromRecognition(result, []);
  assert.deepEqual(fill.patch, { ability: 143, advance: 5, enhance: 5, breakLevel: 8 });
});

test('未识别到的字段不出现在 patch 里，不会覆盖用户已填的值', () => {
  const fill = fillValuationFromRecognition({ ability: 120 }, []);
  assert.deepEqual(fill.patch, { ability: 120 });
  assert.deepEqual(fill.filled, ['ability']);
  assert.equal('advance' in fill.patch, false);
  assert.equal('enhance' in fill.patch, false);
  assert.equal('breakLevel' in fill.patch, false);
});

test('取值范围边界值全部采信', () => {
  const low = fillValuationFromRecognition({ ability: 1, advance: 0, enhance: 0, breakLevel: 0 }, []);
  assert.deepEqual(low.patch, { ability: 1, advance: 0, enhance: 0, breakLevel: 0 });
  const high = fillValuationFromRecognition({
    ability: ATTRIBUTE_RANGES.ability.max,
    advance: ATTRIBUTE_RANGES.advance.max,
    enhance: ATTRIBUTE_RANGES.enhance.max,
    breakLevel: ATTRIBUTE_RANGES.breakLevel.max,
  }, []);
  assert.deepEqual(high.patch, { ability: 149, advance: 15, enhance: 20, breakLevel: 8 });
  assert.deepEqual(high.rejected, []);
});

test('越界值一律丢弃并回报，不静默钳到边界', () => {
  const fill = fillValuationFromRecognition({ ability: 200, advance: 16, enhance: 21, breakLevel: 9 }, []);
  assert.deepEqual(fill.patch, {});
  assert.deepEqual(fill.rejected, VALUATION_ATTRIBUTE_KEYS);
  assert.deepEqual(fill.filled, []);
});

test('小数按四舍五入收敛后再判范围', () => {
  assert.equal(fillValuationFromRecognition({ ability: 143.6 }, []).patch.ability, 144);
  assert.deepEqual(fillValuationFromRecognition({ ability: 149.5 }, []).rejected, ['ability']);
});

test('空结果不改动任何现有参数或附加项', () => {
  const fill = fillValuationFromRecognition({}, ['only1', 'back']);
  assert.deepEqual(fill.patch, {});
  assert.deepEqual(fill.addons, ['only1', 'back']);
  assert.deepEqual(fill.newAddons, []);
});

// ── 附加项 ──────────────────────────────────────────────────────

test('附加项取并集：不清空用户手工勾选项，也不重复', () => {
  const fill = fillValuationFromRecognition({ addons: ['only1', 'signature', 'only1'] }, ['back', 'only1']);
  assert.deepEqual(fill.addons, ['only1', 'signature', 'back']);
  assert.deepEqual(fill.newAddons, ['signature']);
});

test('模型漏报 Only1 但抄进了 cardText 时，仍自动勾上', () => {
  const fill = fillValuationFromRecognition({ cardText: '2025周年庆 Only 1 143', addons: [] }, []);
  assert.deepEqual(fill.addons, ['only1']);
  assert.deepEqual(fill.newAddons, ['only1']);
});

test('二次识别合并进 raw 的角落标记也能兜底检出', () => {
  const raw = JSON.stringify({ cardText: '角落小字 Only One', addons: [] });
  const fill = fillValuationFromRecognition({ raw }, []);
  assert.ok(fill.addons.includes('only1'));
});

test('识别到的附加项与手工项一致时不产生冗余 patch', () => {
  const fill = fillValuationFromRecognition({ addons: ['signature'] }, ['signature']);
  assert.deepEqual(fill.addons, ['signature']);
  assert.deepEqual(fill.newAddons, []);
});

// ── 与估值计算的一致性 ──────────────────────────────────────────

test('识别回填后的估值与手工填同样参数完全一致', () => {
  const result = normalizeRecognitionResult({
    ability: 143,
    advance: 5,
    enhance: 5,
    breakLevel: 8,
    addons: ['only1', 'back'],
    cardText: 'ONLY1 143',
  });
  const fill = fillValuationFromRecognition(result, []);
  const form = { ability: 1, advance: 0, enhance: 0, breakLevel: 0, addons: [], ...fill.patch, addons: fill.addons };
  const manual = { ability: 143, advance: 5, enhance: 5, breakLevel: 8, addons: ['only1', 'back'] };
  assert.equal(calculateCardValue(form), calculateCardValue(manual));
  assert.ok(calculateCardValue(form) > calculateCardValue({ ...manual, addons: [] }));
});
