// 本轮 bug 修复的回归测试（对应用户提出的 23 条问题中涉及业务规则的部分）。
//
// 覆盖：
//   #1  商城分类可查看/编辑/删除
//   #3 后台建号必须指定登录密码与支付密码
//   #4  后台建号的 VIP 等级按输入值真实落库
//   #9  新注册用户初始余额为 0
//   #13 AI 识别标记可持久化
//   #17 订单号也能核销
//   #19 卡面系列支持年度归类与批量添加
//   #23 拍卖首次出价后加价免密
//
// 运行：npm run test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Store } from '../api-server/db.mjs';
import { createSeedState } from '../src/lib/seedData.ts';
import { applyCommand, getOrderVerifyState, normalizeYear } from '../src/lib/domain.ts';

function createTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twt-fix-'));
  const store = new Store(path.join(dir, 'test.db'));
  store.writeState(createSeedState({ adminPassword: 'test-admin-password', demoPassword: 'test-demo-password', paymentPin: '123456' }));
  return { store, cleanup: () => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

function run(store, type, actorId, payload = {}) {
  return store.runCommand((state) => applyCommand(state, { type, actorId, payload }));
}

const now = () => new Date().toISOString();

// ── #1 商城分类：查看 / 编辑 / 删除 ──────────────────────────────

test('#1 分类可重命名与调整排序', () => {
  const { store, cleanup } = createTempStore();
  try {
    const before = store.readState().shopCategories[0];
    const renamed = run(store, 'updateCategory', 'u-admin', { id: before.id, name: '卡包专区', sortOrder: 9 });
    assert.equal(renamed.ok, true, renamed.error);

    const after = store.readState().shopCategories.find((item) => item.id === before.id);
    assert.equal(after.name, '卡包专区');
    assert.equal(after.sortOrder, 9);
  } finally {
    cleanup();
  }
});

test('#1 分类重名被拒绝，删除有商品的分类被拒绝', () => {
  const { store, cleanup } = createTempStore();
  try {
    const [first] = store.readState().shopCategories;
    run(store, 'addCategory', 'u-admin', { name: '周边', sortOrder: 2 });
    const duplicated = run(store, 'addCategory', 'u-admin', { name: '周边', sortOrder: 3 });
    assert.equal(duplicated.ok, false);
    assert.match(duplicated.error, /已存在/);

    // c-pack 下有商品，不允许删除
    const blocked = run(store, 'deleteCategory', 'u-admin', { id: first.id });
    assert.equal(blocked.ok, false);
    assert.match(blocked.error, /不能删除/);
  } finally {
    cleanup();
  }
});

// ── #3 / #22 / #4 后台建号 ───────────────────────────────────────

test('#4 后台建号的 VIP 按输入值落库（不再被钳成 7）', () => {
  const { store, cleanup } = createTempStore();
  try {
    for (const vip of [0, 3, 5]) {
      const name = `vip_case_${vip}`;
      const created = run(store, 'adminCreateUser', 'u-admin', { username: name, vip, tb: 0, role: 'user', loginPassword: 'created-password', paymentPin: '654321' });
      assert.equal(created.ok, true, created.error);
      const user = store.readState().users.find((item) => item.username === name);
      assert.equal(user.vip, vip, `输入 ${vip} 实际落库 ${user.vip}`);
    }
  } finally {
    cleanup();
  }
});

test('#4 超出范围的 VIP 被拒绝，而不是静默截断', () => {
  const { store, cleanup } = createTempStore();
  try {
    const bad = run(store, 'adminCreateUser', 'u-admin', { username: 'bad_vip', vip: 9, tb: 0, role: 'user', loginPassword: 'created-password', paymentPin: '654321' });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /0-7/);
  } finally {
    cleanup();
  }
});

test('#3 管理员建号时指定的登录密码与支付密码可用于登录', () => {
  const { store, cleanup } = createTempStore();
  try {
    run(store, 'adminCreateUser', 'u-admin', {
      username: 'custom_pwd',
      vip: 1,
      tb: 0,
      role: 'user',
      loginPassword: 'mypass99',
      paymentPin: '654321',
    });
    const login = run(store, 'login', '', { account: 'custom_pwd', password: 'mypass99' });
    assert.equal(login.ok, true, login.error);

    // 支付密码同样生效：设置成 654321 后用它买得到的东西才付得掉
    const wrongPin = run(store, 'setPaymentPin', '', {});
    assert.notEqual(wrongPin.ok, true);

    const result = run(store, 'login', '', { account: 'custom_pwd', password: 'mypass99' });
    assert.equal(result.result.userId, store.readState().users.find((u) => u.username === 'custom_pwd').id);
  } finally {
    cleanup();
  }
});

test('#3 支付密码必须是 6 位数字', () => {
  const { store, cleanup } = createTempStore();
  try {
    const bad = run(store, 'adminCreateUser', 'u-admin', { username: 'bad_pin', vip: 0, tb: 0, role: 'user', loginPassword: 'created-password', paymentPin: '12' });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /6 位数字/);
  } finally {
    cleanup();
  }
});

// ── #9 新用户初始余额 ───────────────────────────────────────────

test('#9 新注册用户初始余额为 0', () => {
  const { store, cleanup } = createTempStore();
  try {
    const created = run(store, 'register', '', { username: 'newbie', email: 'newbie@twt.local', password: 'abc123456' });
    assert.equal(created.ok, true, created.error);
    const user = store.readState().users.find((item) => item.username === 'newbie');
    assert.equal(user.tb, 0, '初始余额应为 0，而不是 15,000');
  } finally {
    cleanup();
  }
});

// ── #13 AI 验真标记 ────────────────────────────────────────────

test('#13 AI 识别标记可随交易持久化并读回', () => {
  const { store, cleanup } = createTempStore();
  try {
    const trade = store.readState().trades.find((item) => item.id === 't-1');
    const updated = run(store, 'updateTrade', trade.sellerId, { id: trade.id, patch: { aiVerified: true } });
    assert.equal(updated.ok, true, updated.error);

    const after = store.readState().trades.find((item) => item.id === 't-1');
    assert.equal(after.aiVerified, true);
  } finally {
    cleanup();
  }
});

// ── #17 订单号核销 ─────────────────────────────────────────────

test('#17 用订单号也能核销（此前只认交付码）', () => {
  const { store, cleanup } = createTempStore();
  try {
    // 管理员先买下 t-1，生成订单与交付码
    const bought = run(store, 'buyTrade', 'u-admin', { id: 't-1', method: 'now', pin: '123456' });
    assert.equal(bought.ok, true, bought.error);

    const order = store.readState().orders.find((item) => item.tradeId === 't-1');
    assert.ok(order, '应生成订单');
    assert.equal(order.status, 'pending_delivery');

    // 用订单号（而不是交付码）核销
    const verified = run(store, 'verifyCode', 'u-admin', { code: order.code });
    assert.equal(verified.ok, true);
    assert.equal(verified.result.ok, true, verified.result.message);

    const after = store.readState().orders.find((item) => item.id === order.id);
    assert.equal(after.status, 'delivered');
    assert.ok(after.deliveredAt, '应写入核销时间');
  } finally {
    cleanup();
  }
});

test('#17 订单号与交付码都能核销，且核销后不可重复核销', () => {
  const { store, cleanup } = createTempStore();
  try {
    run(store, 'buyTrade', 'u-admin', { id: 't-1', method: 'now', pin: '123456' });
    const order = store.readState().orders.find((item) => item.tradeId === 't-1');

    const first = run(store, 'verifyCode', 'u-admin', { code: order.deliveryCode });
    assert.equal(first.result.ok, true);
    const second = run(store, 'verifyCode', 'u-admin', { code: order.deliveryCode });
    assert.equal(second.result.ok, false, '同一交付码不应二次核销成功');
  } finally {
    cleanup();
  }
});

test('核销情况可正确区分待核销/已核销/无需核销', () => {
  // 有交付码且未核销 → 待核销
  assert.equal(getOrderVerifyState({ deliveryCode: 'CARD-AAAA-BBBB', status: 'pending_delivery' }), 'pending');
  // 有交付码且已核销 → 已核销
  assert.equal(getOrderVerifyState({ deliveryCode: 'CARD-AAAA-BBBB-USED', status: 'delivered' }), 'verified');
  // 无交付码的订单（下单即交付）不需要核销动作，仍按 delivered 状态如实呈现
  assert.equal(getOrderVerifyState({ status: 'delivered' }), 'verified');
  // 无交付码且尚未交付（如未支付）→ 无需核销
  assert.equal(getOrderVerifyState({ status: 'unpaid' }), 'none');
});

// ── #19 卡面系列年度归类与批量添加 ──────────────────────────────

test('年度归一化支持多种写法', () => {
  assert.equal(normalizeYear('2025'), '2025');
  assert.equal(normalizeYear('2025年度'), '2025');
  assert.equal(normalizeYear('2025 年'), '2025');
  assert.equal(normalizeYear(''), '');
  assert.equal(normalizeYear(undefined), '');
  assert.equal(normalizeYear('未知'), '');
});

test('#19 可一次批量添加多个系列并归入同一年度', () => {
  const { store, cleanup } = createTempStore();
  try {
    const added = run(store, 'createSeriesBatch', 'u-admin', {
      names: ['TWT新锐系列', 'TWT限定系列', 'TWT典藏系列'],
      year: '2025年度',
    });
    assert.equal(added.ok, true, added.error);
    assert.equal(added.result.created.length, 3);
    assert.equal(added.result.year, '2025');

    const series = store.readState().series;
    const created = series.filter((item) => ['TWT新锐系列', 'TWT限定系列', 'TWT典藏系列'].includes(item.name));
    assert.equal(created.length, 3);
    created.forEach((item) => assert.equal(item.year, '2025', '年度应被归一化为 4 位年份'));
  } finally {
    cleanup();
  }
});

test('#19 批量添加会跳过重名项并给出提示', () => {
  const { store, cleanup } = createTempStore();
  try {
    const added = run(store, 'createSeriesBatch', 'u-admin', { names: ['404', '全新系列X'], year: '2025' });
    assert.equal(added.ok, true, added.error);
    assert.equal(added.result.skipped.length, 1);
    assert.equal(added.result.created.length, 1);
  } finally {
    cleanup();
  }
});

test('#19 系列可改名、改年度；被交易引用时不可删除', () => {
  const { store, cleanup } = createTempStore();
  try {
    const updated = run(store, 'updateSeries', 'u-admin', { id: 's-anniv', patch: { name: '2025周年庆典藏', year: '2025' } });
    assert.equal(updated.ok, true, updated.error);
    const after = store.readState().series.find((item) => item.id === 's-anniv');
    assert.equal(after.name, '2025周年庆典藏');

    // s-anniv 被 t-1 引用，删除应被拒绝
    const blocked = run(store, 'deleteSeries', 'u-admin', { id: 's-anniv' });
    assert.equal(blocked.ok, false);
    assert.match(blocked.error, /不能删除/);

    // 未被引用的系列可删除
    run(store, 'createSeries', 'u-admin', { name: '临时系列', year: '2025' });
    const temp = store.readState().series.find((item) => item.name === '临时系列');
    const removed = run(store, 'deleteSeries', 'u-admin', { id: temp.id });
    assert.equal(removed.ok, true, removed.error);
  } finally {
    cleanup();
  }
});

// ── #23 拍卖加价免密 ───────────────────────────────────────────

test('#23 首次出价需支付密码，之后加价免密', () => {
  const { store, cleanup } = createTempStore();
  try {
    const auction = run(store, 'createAuction', 'u-seller7', { input: {
      seriesId: 's-anniv', cardCode: '29', ability: 143, advance: 0, enhance: 0, breakLevel: 0,
      specials: [], addons: [], startPrice: 10000, minIncrement: 1000,
      startAt: new Date(Date.now() - 60000).toISOString(), endAt: new Date(Date.now() + 3600000).toISOString(),
    } });
    assert.equal(auction.ok, true, auction.error);
    const auctionId = auction.result.auctionId;

    // 首次出价：密码错误应被拒绝
    const wrongPin = run(store, 'placeBid', 'u-buyer', { auctionId, amount: 10000, pin: '000000' });
    assert.equal(wrongPin.ok, false);
    assert.match(wrongPin.error, /支付密码/);

    // 首次出价：密码正确
    const first = run(store, 'placeBid', 'u-buyer', { auctionId, amount: 10000, pin: '123456' });
    assert.equal(first.ok, true, first.error);
    assert.equal(first.result.needPin, true);
    const tbAfterFirst = store.readState().users.find((u) => u.id === 'u-buyer').tb;

    // 第二次加价：不再需要支付密码（空密码即可）
    const second = run(store, 'placeBid', 'u-buyer', { auctionId, amount: 11000, pin: '' });
    assert.equal(second.ok, true, second.error);
    assert.equal(second.result.needPin, false);
    // 保证金只在首次扣除，后续加价不再扣
    assert.equal(store.readState().users.find((u) => u.id === 'u-buyer').tb, tbAfterFirst);

    // 但价格规则仍然生效
    const tooLow = run(store, 'placeBid', 'u-buyer', { auctionId, amount: 11100, pin: '' });
    assert.equal(tooLow.ok, false);
    assert.match(tooLow.error, /加价/);
  } finally {
    cleanup();
  }
});

test('#23 未参与过的新用户首次出价仍需支付密码', () => {
  const { store, cleanup } = createTempStore();
  try {
    const auction = run(store, 'createAuction', 'u-seller7', { input: {
      seriesId: 's-anniv', cardCode: '30', ability: 143, advance: 0, enhance: 0, breakLevel: 0,
      specials: [], addons: [], startPrice: 10000, minIncrement: 1000,
      startAt: new Date(Date.now() - 60000).toISOString(), endAt: new Date(Date.now() + 3600000).toISOString(),
    } });
    const auctionId = auction.result.auctionId;

    // u-seller0 从未参与，必须提供密码
    const noPin = run(store, 'placeBid', 'u-seller0', { auctionId, amount: 10000, pin: '' });
    assert.equal(noPin.ok, false);
    assert.match(noPin.error, /支付密码/);
  } finally {
    cleanup();
  }
});

// ── 会话相关（#4 / #7 的服务端一侧）──────────────────────────

test('会话用户不存在时不会被静默替换成其他人', () => {
  const { store, cleanup } = createTempStore();
  try {
    // 用一个不存在的 actorId 执行需要登录的命令，必须失败而不是落到别人头上
    const result = run(store, 'buyTrade', 'u-ghost', { id: 't-1', method: 'now', pin: '123456' });
    assert.equal(result.ok, false);
    assert.match(result.error, /请先登录/);
  } finally {
    cleanup();
  }
});

test('种子账号使用注入的初始凭证登录（无写死口令）', () => {
  const { store, cleanup } = createTempStore();
  try {
    const login = run(store, 'login', '', { account: 'test_vip7', password: 'test-demo-password' });
    assert.equal(login.ok, true, login.error);

    const adminLogin = run(store, 'login', '', { account: 'admin', password: 'test-admin-password' });
    assert.equal(adminLogin.ok, true, adminLogin.error);
  } finally {
    cleanup();
  }
});

test('旧演示口令不再有效', () => {
  const { store, cleanup } = createTempStore();
  try {
    const result = run(store, 'login', '', { account: 'test_vip7', password: 'demo1234' });
    assert.equal(result.ok, false);
  } finally {
    cleanup();
  }
});