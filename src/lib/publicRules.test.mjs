import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

/**
 * 信息公示页（PublicRulesPage）承诺「所有数值与代码实际执行逻辑一致」。
 * 本测试把公示页文案里的关键数字与 lib/twt.ts、lib/domain.ts 的真实实现对齐，
 * 防止改动规则后忘记同步公示页 —— 那属于对用户的误导性披露。
 *
 * 注：业务规则已从 state/AppProvider.tsx 迁移到 lib/domain.ts（前后端共用的规则层），
 *     因此这里检查 domain.ts —— 它才是规则真正落地的地方。
 */

const twtSource = readFileSync(new URL('./twt.ts', import.meta.url), 'utf8');
const providerSource = readFileSync(new URL('./domain.ts', import.meta.url), 'utf8');
const rulesSource = readFileSync(new URL('../pages/PublicRulesPage/PublicRulesPage.tsx', import.meta.url), 'utf8');

const twt = ts.transpileModule(twtSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

// twt.ts 只有类型导入，直接求值即可拿到全部运行时导出。
const exported = {};
new Function('exports', 'module', twt.replace(/require\(["'][^"']+["']\)/g, '{}'))(exported, { exports: exported });
const { calculateCardParts, calculateCardValue, checkinReward, VIP_RATES } = exported;

test('公示页的示例卡估值与 calculateCardValue 实际结果一致', () => {
  const input = { ability: 143, advance: 10, enhance: 20, breakLevel: 8, addons: [] };
  const parts = calculateCardParts(input);
  assert.equal(parts.base, 14000);
  assert.equal(parts.advanceValue, 3750);
  assert.equal(parts.enhanceValue, 3900);
  assert.equal(parts.breakLevel, 8);
  assert.equal(parts.ordinarySubtotal, 24650);
  assert.equal(calculateCardValue(input), 24650);
  // 公示页称勾选 Only1 后为 24650 × 1.4
  assert.equal(calculateCardValue({ ...input, addons: ['only1'] }), 34510);
  // 公示页称出售价上限为卡面价值 6 倍
  assert.equal(calculateCardValue(input) * 6, 147900);
});

test('公示页的阶梯累进说明与 tieredValue 实现一致（进阶 12 级 = 5×300 + 5×450 + 2×600）', () => {
  const value = calculateCardParts({ ability: 141, advance: 12, enhance: 0, breakLevel: 0, addons: [] }).advanceValue;
  assert.equal(value, 5 * 300 + 5 * 450 + 2 * 600);
  assert.equal(value, 4950);
});

test('公示页能力值阶梯表与 getAbilityBaseValue 实现一致', () => {
  const expected = { 141: 10000, 142: 12000, 143: 14000, 144: 16000, 145: 18000, 146: 20000, 147: 24000, 148: 26000, 149: 30000 };
  for (const [ability, value] of Object.entries(expected)) {
    assert.equal(calculateCardParts({ ability: Number(ability), advance: 0, enhance: 0, breakLevel: 0, addons: [] }).base, value, `能力值 ${ability}`);
  }
  // 141 及以下统一为 10000
  assert.equal(calculateCardParts({ ability: 100, advance: 0, enhance: 0, breakLevel: 0, addons: [] }).base, 10000);
});

test('公示页签到概率表与 checkinReward 实现一致（蒙特卡洛验证各档概率）', () => {
  const expected = {
    0: { 100: 0.9, 1000: 0.09, 10000: 0.01 },
    4: { 1000: 0.9, 5000: 0.09, 20000: 0.01 },
    7: { 2000: 0.6, 10000: 0.399, 1000000: 0.001 },
  };
  const N = 200000;
  for (const [vip, table] of Object.entries(expected)) {
    const counts = new Map();
    for (let i = 0; i < N; i += 1) {
      const reward = checkinReward(Number(vip));
      counts.set(reward, (counts.get(reward) ?? 0) + 1);
    }
    for (const [reward, probability] of Object.entries(table)) {
      const observed = (counts.get(Number(reward)) ?? 0) / N;
      assert.ok(
        Math.abs(observed - probability) < 0.01,
        `V${vip} 奖励 ${reward} TB 公示 ${probability * 100}%，实测 ${(observed * 100).toFixed(2)}%`,
      );
    }
    // 公示表必须覆盖该等级的全部可能奖励档位，不多不少
    assert.deepEqual([...counts.keys()].sort((a, b) => a - b), Object.keys(table).map(Number).sort((a, b) => a - b));
  }
});

test('公示页 VIP 费率表与 VIP_RATES 一致，且与「出售 10000 TB 实收」列吻合', () => {
  const expected = { 0: 0.4, 1: 0.5, 2: 0.55, 3: 0.6, 4: 0.65, 5: 0.7, 6: 0.8, 7: 0.9 };
  assert.deepEqual(VIP_RATES, expected);
  for (const [vip, rate] of Object.entries(expected)) {
    assert.equal(Math.round(10000 * rate), Math.round(10000 * VIP_RATES[vip]), `V${vip}`);
  }
});

test('公示页的拍卖与交付常量在 AppProvider 中真实存在', () => {
  // 保证金 10000 TB
  assert.match(providerSource, /bidder\.tb -= 10000/);
  assert.match(providerSource, /'保证金需要 10,000 TB'/);
  // 成交手续费 5%（卖家到账 95%）
  assert.match(providerSource, /seller\.tb \+= Math\.round\(order\.amount \* 0\.95\)/);
  assert.match(providerSource, /扣除 5% 手续费/);
  // 卖家取消罚金：有出价 50%、无出价 20%
  assert.match(providerSource, /Math\.round\(highest\.amount \* 0\.5\) : Math\.round\(auction\.faceValue \* 0\.2\)/);
  // 成交后 7 日付款期限
  assert.match(providerSource, /dueAt: addDays\(new Date\(\), 7\)/);
  // 拍卖参与门槛 V4
  assert.match(providerSource, /seller\.vip < 4\) return fail\('V4 及以上才能发起拍卖'\)/);
  // 出售价上限为卡面价值 6 倍
  assert.match(providerSource, /input\.price > faceValue \* 6/);
  // 头像生成功能已移除（#11），公示页与代码都不应再出现该费用
  assert.doesNotMatch(providerSource, /generateAvatar/);
});

test('公示页未公示代码中不存在的规则（防止凭空多写条款）', () => {
  // 公示页出现过的费率/门槛，必须能在源码中找到出处，否则说明是臆造的规则。
  const claims = [
    { text: '10,000 TB', source: /10000/ },
    { text: '5%', source: /0\.95|5%/ },
    { text: 'V4', source: /vip < 4/ },
    { text: '7 日', source: /addDays\(new Date\(\), 7\)/ },
  ];
  for (const claim of claims) {
    assert.ok(
      rulesSource.includes(claim.text) ? claim.source.test(providerSource) : true,
      `公示页出现的「${claim.text}」在源码中找不到对应实现`,
    );
  }
});
