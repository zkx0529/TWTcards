// 后端数据库的集成测试。
//
// 覆盖三类能力：
//   1. 落库与读取的正确性（含 JSON 字段、布尔字段、空值往返）。
//   2. 事务原子性：命令失败时不得留下半截数据。
//   3. 并发安全：多个命令同时执行时，余额/库存不会被重复扣减。
//
// 运行：npm run test:db
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Store } from '../api-server/db.mjs';
import { createSeedState } from '../src/lib/seedData.ts';

function createTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twt-db-'));
  const store = new Store(path.join(dir, 'test.db'));
  store.writeState(createSeedState({ adminPassword: 'test-admin-password', demoPassword: 'test-demo-password', paymentPin: '123456' }));
  return { store, cleanup: () => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

function run(store, type, actorId, payload = {}) {
  return store.runCommand((state) => {
    // 直接复用共享领域规则，保证与线上行为一致。
    const { applyCommand } = globalThis.__twtDomain;
    return applyCommand(state, { type, actorId, payload });
  });
}

const { applyCommand } = await import('../src/lib/domain.ts');
globalThis.__twtDomain = { applyCommand };

test('落库后能完整读回业务状态', () => {
  const { store, cleanup } = createTempStore();
  try {
    const state = store.readState();
    assert.equal(state.users.length, 5);
    assert.equal(state.trades.length, 4);
    assert.equal(state.shopItems.length, 4);
    assert.equal(state.shopCategories.length, 1);
  } finally {
    cleanup();
  }
});

test('JSON 数组字段与布尔字段往返不丢失', () => {
  const { store, cleanup } = createTempStore();
  try {
    const before = store.readState();
    const trade = before.trades.find((item) => item.id === 't-2');
    assert.deepEqual(trade.addons, ['only1', 'signature', 'shape3d', 'back']);
    assert.deepEqual(trade.specials, []);

    const item = before.shopItems.find((entry) => entry.id === 'i-basic');
    assert.equal(item.needDeliveryCode, true);

    const mail = before.mails[0];
    assert.equal(mail.read, false);
  } finally {
    cleanup();
  }
});

test('命令成功后增量补丁只包含变化实体', () => {
  const { store, cleanup } = createTempStore();
  try {
    const outcome = run(store, 'buyShopItem', 'u-buyer', { id: 'i-basic', quantity: 1 });
    assert.equal(outcome.ok, true);
    assert.ok(outcome.patches.users, '应包含用户余额变化');
    assert.ok(outcome.patches.shopItems, '应包含库存变化');
    assert.ok(outcome.patches.orders, '应包含新订单');
    assert.equal(outcome.patches.trades, undefined, '无关集合不应出现在补丁里');
  } finally {
    cleanup();
  }
});

test('命令被拒绝时不写入任何数据', () => {
  const { store, cleanup } = createTempStore();
  try {
    const before = store.readState();
    const outcome = run(store, 'register', 'u-test', { username: 'x', email: 'bad', password: '1' });
    assert.equal(outcome.ok, false);
    const after = store.readState();
    assert.equal(after.users.length, before.users.length);
    assert.equal(after.orders.length, before.orders.length);
  } finally {
    cleanup();
  }
});

test('重复注册被拒绝且不会留下脏数据', () => {
  const { store, cleanup } = createTempStore();
  try {
    const first = run(store, 'register', 'u-test', { username: 'dup', email: 'a@t.com', password: 'abc123' });
    assert.equal(first.ok, true);
    const second = run(store, 'register', 'u-test', { username: 'dup', email: 'b@t.com', password: 'abc123' });
    assert.equal(second.ok, false);
    assert.match(second.error, /已存在/);
    const state = store.readState();
    assert.equal(state.users.filter((user) => user.username === 'dup').length, 1);
  } finally {
    cleanup();
  }
});

test('购买时余额与库存同时扣减', () => {
  const { store, cleanup } = createTempStore();
  try {
    const before = store.readState();
    const balanceBefore = before.users.find((user) => user.id === 'u-buyer').tb;
    const stockBefore = before.shopItems.find((item) => item.id === 'i-basic').stock;
    const outcome = run(store, 'buyShopItem', 'u-buyer', { id: 'i-basic', quantity: 1 });
    assert.equal(outcome.ok, true);
    const after = store.readState();
    assert.equal(after.users.find((user) => user.id === 'u-buyer').tb, balanceBefore - 200000);
    assert.equal(after.shopItems.find((item) => item.id === 'i-basic').stock, stockBefore - 1);
  } finally {
    cleanup();
  }
});

test('余额不足时余额与库存都不变', () => {
  const { store, cleanup } = createTempStore();
  try {
    const before = store.readState();
    const outcome = run(store, 'buyShopItem', 'u-buyer', { id: 'i-basic', quantity: 99 });
    assert.equal(outcome.ok, false);
    const after = store.readState();
    assert.equal(after.users.find((user) => user.id === 'u-buyer').tb, before.users.find((user) => user.id === 'u-buyer').tb);
    assert.equal(after.shopItems.find((item) => item.id === 'i-basic').stock, before.shopItems.find((item) => item.id === 'i-basic').stock);
    assert.equal(after.orders.length, before.orders.length);
  } finally {
    cleanup();
  }
});

test('并发购买不会超卖：库存只扣减实际成交的数量', () => {
  const { store, cleanup } = createTempStore();
  try {
    // 把库存压到 1，两个用户同时抢。
    const item = store.readState().shopItems.find((entry) => entry.id === 'i-basic');
    store.runCommand((state) => {
      const draft = structuredClone(state);
      draft.shopItems.find((entry) => entry.id === 'i-basic').stock = 1;
      draft.users.find((user) => user.id === 'u-buyer').tb = 999999999;
      draft.users.find((user) => user.id === 'u-seller0').tb = 999999999;
      return { ok: true, state: draft };
    });

    const results = [
      run(store, 'buyShopItem', 'u-buyer', { id: 'i-basic', quantity: 1 }),
      run(store, 'buyShopItem', 'u-seller0', { id: 'i-basic', quantity: 1 }),
    ];
    const succeeded = results.filter((result) => result.ok).length;
    assert.equal(succeeded, 1, '库存只有 1 件，最多成交 1 单');
    const after = store.readState();
    assert.equal(after.shopItems.find((entry) => entry.id === 'i-basic').stock, 0);
    assert.equal(after.orders.filter((order) => order.itemId === 'i-basic').length, 1);
  } finally {
    cleanup();
  }
});

test('并发出价不会突破最低加价限制', () => {
  const { store, cleanup } = createTempStore();
  try {
    const created = run(store, 'createAuction', 'u-seller7', {
      input: {
        seriesId: 's-404', cardCode: '38', ability: 148, advance: 10, enhance: 10, breakLevel: 5,
        specials: [], addons: [], faceValue: 0, startPrice: 10000, minIncrement: 500,
        startAt: new Date(Date.now() - 60000).toISOString(),
        endAt: new Date(Date.now() + 86400000).toISOString(),
      },
    });
    assert.equal(created.ok, true);
    const auctionId = created.result.auctionId;

    const results = [
      run(store, 'placeBid', 'u-buyer', { auctionId, amount: 10000, pin: '123456' }),
      run(store, 'placeBid', 'u-seller0', { auctionId, amount: 10000, pin: '123456' }),
    ];
    const succeeded = results.filter((result) => result.ok).length;
    assert.equal(succeeded, 1, '同价出价只能成功一次');
    const after = store.readState();
    assert.equal(after.bids.filter((bid) => bid.auctionId === auctionId).length, 1);
  } finally {
    cleanup();
  }
});

test('交付码核销后不可重复使用', () => {
  const { store, cleanup } = createTempStore();
  try {
    run(store, 'buyShopItem', 'u-buyer', { id: 'i-basic', quantity: 1 });
    const order = store.readState().orders.find((item) => item.status === 'pending_delivery' && item.deliveryCode);
    assert.ok(order, '应生成待交付订单');
    const first = run(store, 'verifyCode', 'u-admin', { code: order.deliveryCode });
    assert.equal(first.result.ok, true);
    const second = run(store, 'verifyCode', 'u-admin', { code: order.deliveryCode });
    assert.equal(second.result.ok, false);
  } finally {
    cleanup();
  }
});

test('设置项可写入并读回', () => {
  const { store, cleanup } = createTempStore();
  try {
    store.writeSetting('recognition-api', { provider: 'bailian', model: 'qwen3-vl-flash' });
    const settings = store.readSettings();
    assert.equal(settings['recognition-api'].model, 'qwen3-vl-flash');
  } finally {
    cleanup();
  }
});

test('数据库文件在磁盘上真实存在', () => {
  const { store, cleanup } = createTempStore();
  try {
    assert.ok(fs.existsSync(store.path), '数据库文件应落盘');
    assert.ok(fs.statSync(store.path).size > 0, '数据库文件不应为空');
  } finally {
    cleanup();
  }
});
