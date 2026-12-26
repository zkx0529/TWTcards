// 卡面识别规则测试。
//
// 覆盖《TWT智能识别卡面基础信息功能》文档里的规则：
//   版式    卡面由 4~5 条横线分隔；第一行＝系列，倒数第二行＝能力/进阶/突破/强化，最后一行＝人员代号
//   颜色    纯绿横线→经典（绿），荧光黄→经典（金），其余系列有文字标注
//   符号    （+X）＝强化，红色空心三角＝进阶，绿色空心圆＝突破
//   检索    系列需要模糊检索（OCR 文字与库内系列名不完全一致时也要能命中）
//   代号    卡片代号＝人员代号（纯数字，卡面最下面方框里的数字）
//
// 运行：npm run test:recognition
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  composeCardCode,
  detectOnly1Mark,
  isAttributeInRange,
  matchSeries,
  mergeAddonMarks,
  mergeSpecials,
  normalizeAddons,
  normalizeRecognitionResult,
  parseAttributeRow,
  parsePersonCode,
  seriesColorLabel,
  seriesSimilarity,
  stripAddonMarks,
} from '../src/lib/recognitionMap.ts';
import { buildRecognitionPrompt } from '../src/lib/recognitionPrompt.ts';

const SERIES = [
  { id: 's-green', name: '经典（绿）' },
  { id: 's-gold', name: '经典（金）' },
  { id: 's-anniv', name: '2025周年庆' },
  { id: 's-404', name: '404' },
  { id: 's-found', name: 'TWT创始系列' },
];

// ── 属性行解析：符号线索 ────────────────────────────────────────

test('属性行：裸数字是能力值，（+X）是强化', () => {
  const parsed = parseAttributeRow('143 (+5)');
  assert.equal(parsed.ability, 143);
  assert.equal(parsed.enhance, 5);
  assert.equal(parsed.advance, undefined);
  assert.equal(parsed.breakLevel, undefined);
});

test('属性行：红色空心三角是进阶，绿色空心圆是突破', () => {
  const parsed = parseAttributeRow('143 △5 ○8 (+2)');
  assert.equal(parsed.ability, 143);
  assert.equal(parsed.advance, 5);
  assert.equal(parsed.breakLevel, 8);
  assert.equal(parsed.enhance, 2);
});

test('属性行：全角符号与括号也能识别', () => {
  const parsed = parseAttributeRow('能力值143、▲5、●8、（＋3）');
  assert.equal(parsed.ability, 143);
  assert.equal(parsed.advance, 5);
  assert.equal(parsed.breakLevel, 8);
  assert.equal(parsed.enhance, 3);
});

test('属性行：文字标签可识别，且「特训」与「突破」同位', () => {
  const byLabel = parseAttributeRow('能力143 进阶5 强化5 特训8');
  assert.equal(byLabel.ability, 143);
  assert.equal(byLabel.advance, 5);
  assert.equal(byLabel.enhance, 5);
  assert.equal(byLabel.breakLevel, 8);

  const byBreakLabel = parseAttributeRow('能力143 进阶5 强化5 突破8');
  assert.equal(byBreakLabel.breakLevel, 8);
});

test('属性行：只有裸数字时取最大值当能力值', () => {
  const parsed = parseAttributeRow('143');
  assert.equal(parsed.ability, 143);
});

test('属性行：空串不产出任何字段', () => {
  assert.deepEqual(parseAttributeRow(''), {});
  assert.deepEqual(parseAttributeRow('   '), {});
});

test('属性行：同一数字不会被两个规则重复认领', () => {
  // 「+5」只能被强化认领，不能又被能力值认领。
  const parsed = parseAttributeRow('(+5)');
  assert.equal(parsed.enhance, 5);
  assert.equal(parsed.ability, undefined);
});

test('属性取值范围与 domain 校验一致', () => {
  assert.equal(isAttributeInRange('ability', 143), true);
  assert.equal(isAttributeInRange('ability', 150), false);
  assert.equal(isAttributeInRange('advance', 15), true);
  assert.equal(isAttributeInRange('advance', 16), false);
  assert.equal(isAttributeInRange('enhance', 20), true);
  assert.equal(isAttributeInRange('enhance', 21), false);
  assert.equal(isAttributeInRange('breakLevel', 8), true);
  assert.equal(isAttributeInRange('breakLevel', 9), false);
});

// ── 人员代号 ────────────────────────────────────────────────────

test('人员代号：取最后一行里那个孤立的数字', () => {
  assert.equal(parsePersonCode('29'), 29);
  assert.equal(parsePersonCode('人物代号 29'), 29);
  assert.equal(parsePersonCode('代号：29'), 29);
  assert.equal(parsePersonCode('Code 29'), 29);
});

test('人员代号：空串返回 undefined', () => {
  assert.equal(parsePersonCode(''), undefined);
  assert.equal(parsePersonCode('无'), undefined);
});

// ── 系列识别 ────────────────────────────────────────────────────

test('系列：纯绿横线识别为经典（绿）', () => {
  const matched = matchSeries({ seriesColor: 'green' }, SERIES);
  assert.equal(matched.seriesId, 's-green');
  assert.equal(matched.matchedBy, 'color');
});

test('系列：荧光黄横线识别为经典（金）', () => {
  const matched = matchSeries({ seriesColor: 'yellow' }, SERIES);
  assert.equal(matched.seriesId, 's-gold');
  assert.equal(matched.matchedBy, 'color');
});

test('系列：颜色判定优先于文字，库里没有对应系列时不硬套', () => {
  const matched = matchSeries({ seriesColor: 'green' }, [{ id: 's-x', name: '周年庆' }]);
  assert.equal(matched.seriesId, undefined);
  assert.equal(matched.label, '经典（绿）');
  assert.equal(matched.matchedBy, 'color');
});

test('系列：文字标注做模糊检索（OCR 与库内名不完全一致也能命中）', () => {
  const matched = matchSeries({ seriesText: '2025周年庆' }, SERIES);
  assert.equal(matched.seriesId, 's-anniv');
  assert.equal(matched.matchedBy, 'name');
});

test('系列：带空格与全角括号的写法也能命中', () => {
  const matched = matchSeries({ seriesName: '经典（绿）' }, SERIES);
  assert.equal(matched.seriesId, 's-green');
  const spaced = matchSeries({ seriesText: ' TWT创始系列 ' }, SERIES);
  assert.equal(spaced.seriesId, 's-found');
});

test('系列：检索不到时不返回 id，只给候选列表', () => {
  const matched = matchSeries({ seriesName: '完全不存在的系列XYZ' }, SERIES);
  assert.equal(matched.seriesId, undefined);
  assert.equal(matched.matchedBy, 'none');
});

test('系列相似度：完全相同为 1，无关为 0', () => {
  assert.equal(seriesSimilarity('2025周年庆', '2025周年庆'), 1);
  assert.equal(seriesSimilarity('经典（绿）', '经典绿'), 1);
  assert.equal(seriesSimilarity('2025周年庆', '404'), 0);
});

test('颜色标签映射只认绿与黄', () => {
  assert.equal(seriesColorLabel('green'), '经典（绿）');
  assert.equal(seriesColorLabel('黄'), '经典（金）');
  assert.equal(seriesColorLabel('other'), undefined);
  assert.equal(seriesColorLabel(''), undefined);
});

// ── 卡片代号 ────────────────────────────────────────────────────

test('卡片代号＝人员代号，只有数字', () => {
  assert.equal(composeCardCode(29), '29');
  assert.equal(composeCardCode(38), '38');
  assert.equal(composeCardCode(1), '1');
});

test('卡片代号：没有人员代号时不出半成品', () => {
  assert.equal(composeCardCode(undefined), undefined);
});

// ── 模型返回值归一化 ────────────────────────────────────────────

test('归一化：补齐 seriesColor / personCode 等新字段', () => {
  const fields = normalizeRecognitionResult({
    seriesColor: 'green',
    seriesText: '',
    personCode: 29,
    ability: 143,
    advance: 5,
    enhance: 5,
    breakLevel: 8,
    confidence: 0.92,
  });
  assert.equal(fields.seriesColor, 'green');
  assert.equal(fields.personCode, 29);
  assert.equal(fields.ability, 143);
  assert.equal(fields.breakLevel, 8);
  assert.equal(fields.confidence, 0.92);
});

test('归一化：模型只给属性行原文时，按规则解析出四个数值', () => {
  const fields = normalizeRecognitionResult({
    attributeRowText: '143 △5 ○8 (+5)',
    lastRowText: '29',
  });
  assert.equal(fields.ability, 143);
  assert.equal(fields.advance, 5);
  assert.equal(fields.breakLevel, 8);
  assert.equal(fields.enhance, 5);
  assert.equal(fields.personCode, 29);
});

test('归一化：data 包裹的返回结构同样能解', () => {
  const fields = normalizeRecognitionResult({ data: { ability: 143, personCode: 29 } });
  assert.equal(fields.ability, 143);
  assert.equal(fields.personCode, 29);
});

test('归一化：空输入不抛异常', () => {
  const fields = normalizeRecognitionResult(undefined);
  assert.equal(fields.ability, undefined);
  assert.equal(fields.personCode, undefined);
});

// ── 提示词 ──────────────────────────────────────────────────────

test('提示词包含文档规定的版式与取值规则', () => {
  const prompt = buildRecognitionPrompt();
  assert.match(prompt, /4 条横线/);
  assert.match(prompt, /卡片代号/);
  assert.match(prompt, /经典（绿）/);
  assert.match(prompt, /经典（金）/);
  assert.match(prompt, /\(\+X\)/);
  assert.match(prompt, /红色空心三角/);
  assert.match(prompt, /绿色空心圆/);
  assert.match(prompt, /人员代号/);
  assert.match(prompt, /personCode/);
});

test('提示词把已有系列名交给模型挑选', () => {
  const prompt = buildRecognitionPrompt({ seriesNames: ['经典（绿）', '2025周年庆'] });
  assert.match(prompt, /经典（绿）、2025周年庆/);
});

test('提示词：针对性二次识别只问指定部分', () => {
  const prompt = buildRecognitionPrompt({ focus: ['personCode'] });
  assert.match(prompt, /本次只问/);
  assert.match(prompt, /人员代号/);
  assert.doesNotMatch(prompt, /【本次只问】[\s\S]*?- 属性行：/);
});

// ── Only1 卡面标记 ──────────────────────────────────────────────

test('Only1 检出：各种写法都能认出', () => {
  ['Only1', 'ONLY1', 'only1', 'Only 1', 'Only-1', 'ONLY ONE', 'only one'].forEach((text) => {
    assert.equal(detectOnly1Mark([text]), true, `应识别为 Only1：${text}`);
  });
});

test('Only1 检出：无关文字不误报', () => {
  assert.equal(detectOnly1Mark(['2025周年庆']), false);
  assert.equal(detectOnly1Mark(['143 △5 ○8 (+5)']), false);
  assert.equal(detectOnly1Mark(['']), false);
  assert.equal(detectOnly1Mark([undefined, null]), false);
  // 「only」单独出现不算数 —— 必须带编号。
  assert.equal(detectOnly1Mark(['only this card']), false);
});

test('Only1 检出：多段文字里任一段命中即可', () => {
  assert.equal(detectOnly1Mark(['', 'ONLY1', '']), true);
});

test('归一化：模型把 Only1 填进 addons 时能识别', () => {
  const fields = normalizeRecognitionResult({ addons: ['only1'] });
  assert.deepEqual(fields.addons, ['only1']);
});

test('归一化：模型只把 Only1 抄进 cardText、没填 addons 时也能兜住', () => {
  const fields = normalizeRecognitionResult({
    addons: [],
    cardText: '2025周年庆 Only1 143',
  });
  assert.deepEqual(fields.addons, ['only1']);
});

test('归一化：模型把 Only1 抄进其它行文本时同样能兜住', () => {
  const fields = normalizeRecognitionResult({
    seriesText: 'Only1 2025周年庆',
    attributeRowText: '143 △5 ○8 (+5)',
  });
  assert.deepEqual(fields.addons, ['only1']);
});

test('归一化：卡面没有 Only1 时不乱加附加项', () => {
  const fields = normalizeRecognitionResult({
    addons: [],
    cardText: '2025周年庆 143 29',
  });
  assert.deepEqual(fields.addons, []);
});

test('归一化：已有附加项不会被 Only1 检测冲掉', () => {
  const fields = normalizeRecognitionResult({
    addons: ['signature'],
    cardText: 'Only1',
  });
  assert.deepEqual(fields.addons.sort(), ['only1', 'signature']);
});

test('附加项归一化：白名单与映射一致，「3d」「异形」不再被误丢', () => {
  assert.deepEqual(normalizeAddons(['3d']), ['shape3d']);
  assert.deepEqual(normalizeAddons(['异形']), ['shape3d']);
  assert.deepEqual(normalizeAddons(['ONLY1']), ['only1']);
  assert.deepEqual(normalizeAddons(['卡背']), ['back']);
  assert.deepEqual(normalizeAddons(['unknown']), []);
});

test('剥离标记：系列名旁的 Only1 不影响系列检索', () => {
  assert.equal(stripAddonMarks('Only1 2025周年庆'), '2025周年庆');
  assert.equal(stripAddonMarks('2025周年庆 Only1'), '2025周年庆');
  assert.equal(stripAddonMarks('2025周年庆'), '2025周年庆');
});

test('系列检索：卡面文字带 Only1 时仍能命中正确系列', () => {
  const matched = matchSeries({ seriesText: 'Only1 2025周年庆' }, SERIES);
  assert.equal(matched.seriesId, 's-anniv');
});

test('附加项合并：识别只做加法，不清空人工勾选', () => {
  assert.deepEqual(mergeAddonMarks(['only1'], ['signature']), ['only1', 'signature']);
  assert.deepEqual(mergeAddonMarks(['only1'], []), ['only1']);
  assert.deepEqual(mergeAddonMarks([], ['back']), ['back']);
  assert.deepEqual(mergeAddonMarks(undefined, ['only1']), ['only1']);
  assert.deepEqual(mergeAddonMarks(['only1'], ['only1']), ['only1']);
});

test('特殊卡类型合并：识别只做加法', () => {
  assert.deepEqual(mergeSpecials(['pre'], ['error']), ['pre', 'error']);
  assert.deepEqual(mergeSpecials(undefined, ['restricted']), ['restricted']);
  assert.deepEqual(mergeSpecials([], []), []);
});

test('提示词：点名要求查看卡面角落的 Only1 标记', () => {
  const prompt = buildRecognitionPrompt();
  assert.match(prompt, /Only1/);
  assert.match(prompt, /角落/);
  assert.match(prompt, /cardText/);
});

test('提示词：附加项复识别聚焦在卡面标记上', () => {
  const prompt = buildRecognitionPrompt({ focus: ['addons'] });
  assert.match(prompt, /卡面标记/);
  assert.match(prompt, /only1/);
});
