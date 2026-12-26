// 2026-10-24 全面排查修复的回归测试。
//
// 覆盖：
//   权限    管理命令服务端门禁（adminUpdateUser/sendMail/settleAuction/cancelAuction/updateTrade）
//   资金    未付款订单退款不得扣卖家；拍卖中标保证金在付款/退款两条路径都要退回
//   核销    已核销的码不能通过订单号再次「核销成功」
//   规则    封禁用户不能签到；出价不能超过余额（保证金回滚）；删除用户前的未完结业务守卫
//   邮箱    单封已读（markMailRead）只能标记本人邮件
//   识别    英文枚举（pre/error/signature）映射不再被错误归类
//
// 运行：npm run test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Store } from '../api-server/db.mjs';
import { createSeedState } from '../src/lib/seedData.ts';
import { applyCommand } from '../src/lib/domain.ts';
import { normalizeAddons, normalizeSpecials } from '../src/lib/recognitionMap.ts';

const PIN = '123456';

function createTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twt-fix2-'));
  const store = new Store(path.join(dir, 'test.db'));
  store.writeState(createSeedState({ adminPassword: 'test-admin-password', demoPassword: 'test-demo-password', paymentPin: '123456' }));
  return { store, cleanup: () => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

function run(store, type, actorId, payload = {}) {
  return store.runCommand((state) => applyCommand(state, { type, actorId, payload }));
}

/** 直接改库内状态（模拟时间流逝等测试前置），不经过业务命令。 */
function mutate(store, fn) {
  store.runCommand((state) => {
    const draft = structuredClone(state);
    fn(draft);
    return { ok: true, state: draft };
  });
}

function userBalance(store, id) {
  return store.readState().users.find((item) => item.id === id).tb;
}

// ── 权限：管理命令服务端门禁 ─────────────────────────────────────

test('普通用户调用 adminUpdateUser 提权/改余额被拒绝', () => {
  const { store, cleanup } = createTempStore();
  try {
    const result = run(store, 'adminUpdateUser', 'u-buyer', { id: 'u-buyer', patch: { tb: 999999999, vip: 7, role: 'admin' } });
    assert.equal(result.ok, false);
    assert.match(result.error, /管理员/);
    assert.equal(userBalance(store, 'u-buyer'), 500000, '余额不得被篡改');
    assert.equal(store.readState().users.find((u) => u.id === 'u-buyer').role, 'user', '角色不得被篡改');
  } finally {
    cleanup();
  }
});

test('普通用户发带补偿邮件铸币被拒绝', () => {
  const { store, cleanup } = createTempStore();
  try {
    const result = run(store, 'sendMail', 'u-buyer', { toUserId: 'u-buyer', title: 'x', body: 'x', compensation: 1000000 });
    assert.equal(result.ok, false);
    assert.match(result.error, /管理员/);
    assert.equal(userBalance(store, 'u-buyer'), 500000, '不得凭邮件铸币');
  } finally {
    cleanup();
  }
});

test('商城/分类/系列/退款命令仅管理员可用', () => {
  const { store, cleanup } = createTempStore();
  try {
    for (const [type, payload] of [
      ['createShopItem', { input: { categoryId: 'c-pack', name: 'x', price: 1, stock: 1, minVip: 0, needDeliveryCode: false, limitType: 'total', limitCount: 1, description: '' } }],
      ['addCategory', { name: '新分类' }],
      ['deleteSeries', { id: 's-found' }],
      ['refundOrder', { id: 'o-none' }],
    ]) {
      const result = run(store, type, 'u-buyer', payload);
      assert.equal(result.ok, false, `${type} 不应被普通用户执行`);
      assert.match(result.error, /管理员/);
    }
  } finally {
    cleanup();
  }
});

test('settleAuction 仅管理员可结算；cancelAuction 仅卖家或管理员', () => {
  const { store, cleanup } = createTempStore();
  try {
    const created = run(store, 'createAuction', 'u-seller7', {
      input: {
        seriesId: 's-anniv', cardCode: '29', ability: 143, advance: 0, enhance: 0, breakLevel: 0,
        specials: [], addons: [], startPrice: 10000, minIncrement: 100,
        startAt: new Date(Date.now() - 60000).toISOString(), endAt: new Date(Date.now() + 3600000).toISOString(),
      },
    });
    const auctionId = created.result.auctionId;
    // 他人取消：拒绝
    const cancelByOther = run(store, 'cancelAuction', 'u-buyer', { id: auctionId });
    assert.equal(cancelByOther.ok, false);
    assert.match(cancelByOther.error, /自己发起/);
    // 到点后普通用户结算：拒绝
    mutate(store, (draft) => {
      draft.auctions.find((a) => a.id === auctionId).endAt = new Date(Date.now() - 1000).toISOString();
    });
    const settleByUser = run(store, 'settleAuction', 'u-buyer', { id: auctionId });
    assert.equal(settleByUser.ok, false);
    assert.match(settleByUser.error, /管理员/);
  } finally {
    cleanup();
  }
});

// ── updateTrade：属主校验 + 字段白名单 + 规则复验 ─────────────────

test('updateTrade：非卖家修改他人交易被拒绝', () => {
  const { store, cleanup } = createTempStore();
  try {
    const result = run(store, 'updateTrade', 'u-buyer', { id: 't-1', patch: { price: 1, sellerId: 'u-buyer' } });
    assert.equal(result.ok, false);
    assert.match(result.error, /自己发布/);
    const trade = store.readState().trades.find((t) => t.id === 't-1');
    assert.equal(trade.price, 95000);
    assert.equal(trade.sellerId, 'u-seller0');
  } finally {
    cleanup();
  }
});

test('updateTrade：卖家可改，但 sellerId/status 不可被 patch 篡改，价格上限仍生效', () => {
  const { store, cleanup } = createTempStore();
  try {
    const hijack = run(store, 'updateTrade', 'u-seller0', { id: 't-1', patch: { price: 5000, sellerId: 'u-buyer', status: 'delivered' } });
    assert.equal(hijack.ok, true, hijack.error);
    const trade = store.readState().trades.find((t) => t.id === 't-1');
    assert.equal(trade.sellerId, 'u-seller0', '归属字段不可被 patch 改写');
    assert.equal(trade.status, 'on_sale', '状态不可被 patch 改写');
    assert.equal(trade.price, 5000);

    const overPriced = run(store, 'updateTrade', 'u-seller0', { id: 't-1', patch: { price: 600000 } });
    assert.equal(overPriced.ok, false, '不得超过卡面价值 6 倍');
    assert.match(overPriced.error, /6 倍/);
  } finally {
    cleanup();
  }
});

// ── 资金：未付款订单退款 ─────────────────────────────────────────

test('先买后付（未付款）订单退款：买家无资金变动，卖家不被扣款', () => {
  const { store, cleanup } = createTempStore();
  try {
    const sellerBefore = userBalance(store, 'u-seller0'); // 15000
    const buy = run(store, 'buyTrade', 'u-buyer', { id: 't-1', method: 'later', pin: PIN });
    assert.equal(buy.ok, true, buy.error);
    const order = store.readState().orders.find((o) => o.tradeId === 't-1');
    assert.equal(order.status, 'unpaid');

    const refund = run(store, 'refundOrder', 'u-admin', { id: order.id });
    assert.equal(refund.ok, true, refund.error);
    assert.equal(userBalance(store, 'u-seller0'), sellerBefore, '卖家从未收款，不得被扣 expectedReceive');
    assert.equal(store.readState().orders.find((o) => o.id === order.id).status, 'refunded');
  } finally {
    cleanup();
  }
});

// ── 拍卖保证金 ───────────────────────────────────────────────────

function createActiveAuction(store, cardCode) {
  const created = run(store, 'createAuction', 'u-seller7', {
    input: {
      seriesId: 's-anniv', cardCode, ability: 143, advance: 0, enhance: 0, breakLevel: 0,
      specials: [], addons: [], startPrice: 10000, minIncrement: 100,
      startAt: new Date(Date.now() - 60000).toISOString(), endAt: new Date(Date.now() + 3600000).toISOString(),
    },
  });
  assert.equal(created.ok, true, created.error);
  return created.result.auctionId;
}

test('中标者付款后保证金全额退回', () => {
  const { store, cleanup } = createTempStore();
  try {
    const auctionId = createActiveAuction(store, '29');
    const bid = run(store, 'placeBid', 'u-buyer', { auctionId, amount: 10000, pin: PIN });
    assert.equal(bid.ok, true, bid.error);
    assert.equal(userBalance(store, 'u-buyer'), 490000, '首次出价冻结 10,000 保证金');

    mutate(store, (draft) => {
      draft.auctions.find((a) => a.id === auctionId).endAt = new Date(Date.now() - 1000).toISOString();
    });
    const settle = run(store, 'settleAuction', 'u-admin', { id: auctionId });
    assert.equal(settle.ok, true, settle.error);
    const order = store.readState().orders.find((o) => o.auctionId === auctionId);

    const pay = run(store, 'payOrder', 'u-buyer', { id: order.id, pin: PIN });
    assert.equal(pay.ok, true, pay.error);
    // 500000 - 10000(保证金) - 10000(成交价) + 10000(保证金退回) = 490000
    assert.equal(userBalance(store, 'u-buyer'), 490000, '付款后保证金应退回');
  } finally {
    cleanup();
  }
});

test('中标者不付款、订单被退款：保证金退回且卖家不被扣款', () => {
  const { store, cleanup } = createTempStore();
  try {
    const auctionId = createActiveAuction(store, '30');
    run(store, 'placeBid', 'u-buyer', { auctionId, amount: 10000, pin: PIN });
    mutate(store, (draft) => {
      draft.auctions.find((a) => a.id === auctionId).endAt = new Date(Date.now() - 1000).toISOString();
    });
    run(store, 'settleAuction', 'u-admin', { id: auctionId });
    const order = store.readState().orders.find((o) => o.auctionId === auctionId);
    const sellerBefore = userBalance(store, 'u-seller7'); // 1200000，从未收到货款

    const refund = run(store, 'refundOrder', 'u-admin', { id: order.id });
    assert.equal(refund.ok, true, refund.error);
    // 500000 - 10000(保证金) + 10000(退回) = 500000
    assert.equal(userBalance(store, 'u-buyer'), 500000, '未付款退款应退回保证金且无其他资金变动');
    assert.equal(userBalance(store, 'u-seller7'), sellerBefore, '卖家从未收款，不得被扣 95% 成交价');
    assert.equal(store.readState().auctions.find((a) => a.id === auctionId).status, 'cancelled');
  } finally {
    cleanup();
  }
});

// ── 核销：防重复 ─────────────────────────────────────────────────

test('已核销的交付码不能通过订单号再次核销成功', () => {
  const { store, cleanup } = createTempStore();
  try {
    run(store, 'buyTrade', 'u-admin', { id: 't-1', method: 'now', pin: PIN });
    const order = store.readState().orders.find((o) => o.tradeId === 't-1');
    const first = run(store, 'verifyCode', 'u-admin', { code: order.deliveryCode });
    assert.equal(first.result.ok, true);

    const viaOrderCode = run(store, 'verifyCode', 'u-admin', { code: order.code });
    assert.equal(viaOrderCode.ok, true);
    assert.equal(viaOrderCode.result.ok, false, '已核销订单再用订单号核销必须失败');
    assert.match(viaOrderCode.result.message, /已核销|不能重复/);
  } finally {
    cleanup();
  }
});

// ── 规则补漏 ─────────────────────────────────────────────────────

test('封禁用户不能签到', () => {
  const { store, cleanup } = createTempStore();
  try {
    run(store, 'adminBan', 'u-admin', { id: 'u-test', days: 7 });
    const result = run(store, 'checkIn', 'u-test');
    assert.equal(result.ok, false);
    assert.match(result.error, /封禁/);
  } finally {
    cleanup();
  }
});

test('出价金额不能超过余额，被拒时保证金回滚', () => {
  const { store, cleanup } = createTempStore();
  try {
    const auctionId = createActiveAuction(store, '31');
    // u-seller0 余额 15000，出价 20000：应被拒且 10,000 保证金立即回滚
    const result = run(store, 'placeBid', 'u-seller0', { auctionId, amount: 20000, pin: PIN });
    assert.equal(result.ok, false);
    assert.match(result.error, /余额/);
    assert.equal(userBalance(store, 'u-seller0'), 15000, '拒绝时不得扣走保证金');
  } finally {
    cleanup();
  }
});

test('删除用户：有未完结业务被拒，干净用户可删除且邮件一并清理', () => {
  const { store, cleanup } = createTempStore();
  try {
    // u-seller0 有在售交易 t-1/t-3
    const blocked = run(store, 'adminDeleteUser', 'u-admin', { id: 'u-seller0' });
    assert.equal(blocked.ok, false);
    assert.match(blocked.error, /先处理/);

    // 新建无业务用户 → 可删除
    run(store, 'adminCreateUser', 'u-admin', { username: 'to_delete', vip: 0, tb: 100, role: 'user', loginPassword: 'created-password', paymentPin: '654321' });
    const target = store.readState().users.find((u) => u.username === 'to_delete');
    const removed = run(store, 'adminDeleteUser', 'u-admin', { id: target.id });
    assert.equal(removed.ok, true, removed.error);
    assert.equal(store.readState().users.some((u) => u.id === target.id), false);
    assert.equal(store.readState().mails.some((m) => m.toUserId === target.id), false, '其站内邮件应一并清理');
  } finally {
    cleanup();
  }
});

// ── 邮箱：单封已读 ───────────────────────────────────────────────

test('markMailRead 只能标记发给本人的邮件', () => {
  const { store, cleanup } = createTempStore();
  try {
    const own = run(store, 'markMailRead', 'u-test', { id: 'm-welcome' });
    assert.equal(own.ok, true, own.error);
    assert.equal(store.readState().mails.find((m) => m.id === 'm-welcome').read, true);

    run(store, 'markMailRead', 'u-test', { id: 'm-none' });
    run(store, 'sendMail', 'u-admin', { toUserId: 'u-buyer', title: 't', body: 'b' });
    const mail = store.readState().mails.find((m) => m.toUserId === 'u-buyer');
    const foreign = run(store, 'markMailRead', 'u-test', { id: mail.id });
    assert.equal(foreign.ok, false, '不得标记他人邮件');
  } finally {
    cleanup();
  }
});

// ── 识别：英文枚举映射 ───────────────────────────────────────────

test('识别映射：pre/error/signature 不再被错误归类', () => {
  assert.deepEqual(normalizeSpecials(['pre', 'error', 'restricted']), ['pre', 'error', 'restricted']);
  assert.deepEqual(normalizeSpecials(['预版', '错版']), ['pre', 'error']);
  assert.deepEqual(normalizeAddons(['signature', 'only1', 'shape3d', 'back']), ['signature', 'only1', 'shape3d', 'back']);
  assert.deepEqual(normalizeAddons(['签名', '卡背']), ['signature', 'back']);
  // 白名单外的值仍被丢弃
  assert.deepEqual(normalizeSpecials(['unknown']), []);
  assert.deepEqual(normalizeAddons(['unknown']), []);
});
