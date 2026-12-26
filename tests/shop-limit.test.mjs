// 商城限购与前置商品激活规则的回归测试。
//
// 覆盖需求：
//   1. 限购显示与实际一致 —— getShopLimitStatus 算出的 maxQuantity 必须与后端拦截口径一致；
//   2. 新增「不限购」选项 —— limitType='none' 时不再受数量限制；
//   3. 删除「前置商品解锁」选项，新机制为：
//        · 前置商品 ID 未填 → 不需要前置商品激活；
//        · 前置商品 ID 填了 → 必须先买够指定数量的前置商品才能购买；
//      且限购数量与前置商品激活是两个独立维度，任一不满足都拒单
//      （旧实现里 unlock_required 分支会整段跳过 limitCount 检查，限购形同虚设）。
//
// 运行：npm run test:shop-limit
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Store } from '../api-server/db.mjs';
import { createSeedState } from '../src/lib/seedData.ts';
import { applyCommand, getShopLimitStatus } from '../src/lib/domain.ts';

function createTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twt-limit-'));
  const store = new Store(path.join(dir, 'test.db'));
  store.writeState(createSeedState({ adminPassword: 'test-admin-password', demoPassword: 'test-demo-password', paymentPin: '123456' }));
  return { store, cleanup: () => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

function run(store, type, actorId, payload = {}) {
  return store.runCommand((state) => applyCommand(state, { type, actorId, payload }));
}

/** 造一个只有管理员与一个买家的干净状态，便于精确控制限购配置。 */
function baseState() {
  const state = createSeedState({ adminPassword: 'test-admin-password', demoPassword: 'test-demo-password', paymentPin: '123456' });
  state.orders = [];
  state.shopItems = [
    {
      id: 'i-gate',
      categoryId: 'c-pack',
      name: '前置商品',
      description: '',
      price: 1000,
      stock: 100,
      minVip: 0,
      needDeliveryCode: false,
      limitType: 'none',
      limitCount: 0,
      offShelfDate: null,
      createdAt: new Date().toISOString(),
    },
    {
      id: 'i-target',
      categoryId: 'c-pack',
      name: '目标商品',
      description: '',
      price: 2000,
      stock: 100,
      minVip: 0,
      needDeliveryCode: false,
      limitType: 'total',
      limitCount: 3,
      offShelfDate: null,
      createdAt: new Date().toISOString(),
    },
  ];
  return state;
}

function writeState(store, state) {
  store.writeState(state);
}

// ── 1. 限购显示与实际一致 ────────────────────────────────────────

test('限购状态算出的可购上限与后端拦截口径一致', () => {
  const { store, cleanup } = createTempStore();
  try {
    writeState(store, baseState());
    const state = store.readState();
    const item = state.shopItems.find((entry) => entry.id === 'i-target');

    const status = getShopLimitStatus(state, item, 'u-buyer');
    assert.equal(status.limitType, 'total');
    assert.equal(status.limitCount, 3);
    assert.equal(status.purchased, 0);
    assert.equal(status.maxQuantity, 3);
    assert.equal(status.reachedLimit, false);

    // 买 1 件后，状态应同步反映「已购 1、还可买 2」。
    const result = run(store, 'buyShopItem', 'u-buyer', { id: 'i-target', quantity: 1 });
    assert.equal(result.ok, true);

    const after = store.readState();
    const itemAfter = after.shopItems.find((entry) => entry.id === 'i-target');
    const statusAfter = getShopLimitStatus(after, itemAfter, 'u-buyer');
    assert.equal(statusAfter.purchased, 1);
    assert.equal(statusAfter.maxQuantity, 2);

    // 前端允许的 2 件能买成功（与 maxQuantity 一致）。
    const ok = run(store, 'buyShopItem', 'u-buyer', { id: 'i-target', quantity: 2 });
    assert.equal(ok.ok, true);

    // 超过上限被拒，且报错文案带上限购口径。
    const rejected = run(store, 'buyShopItem', 'u-buyer', { id: 'i-target', quantity: 1 });
    assert.equal(rejected.ok, false);
    assert.match(rejected.error, /限购/);
  } finally {
    cleanup();
  }
});

test('周期限购只统计当周期内的订单', () => {
  const { store, cleanup } = createTempStore();
  try {
    const state = baseState();
    const target = state.shopItems.find((entry) => entry.id === 'i-target');
    target.limitType = 'monthly';
    target.limitCount = 2;
    writeState(store, state);

    // 造一笔上个月的订单：不应计入本月限购。
    const old = store.readState();
    const buyer = old.users.find((user) => user.id === 'u-buyer');
    old.orders.push({
      id: 'o-old',
      code: 'ORD-OLD',
      type: 'shop',
      buyerId: 'u-buyer',
      itemId: 'i-target',
      name: '目标商品',
      quantity: 5,
      amount: 10000,
      status: 'delivered',
      createdAt: '2020-01-15T00:00:00.000Z',
      paidAt: '2020-01-15T00:00:00.000Z',
      deliveredAt: '2020-01-15T00:00:00.000Z',
    });
    old.users.find((user) => user.id === buyer.id).tb = 9_000_000;
    writeState(store, old);

    const after = store.readState();
    const item = after.shopItems.find((entry) => entry.id === 'i-target');
    const status = getShopLimitStatus(after, item, 'u-buyer');
    assert.equal(status.limitType, 'monthly');
    assert.equal(status.purchased, 0, '上个月的订单不应计入本月');
    assert.equal(status.maxQuantity, 2);
  } finally {
    cleanup();
  }
});

// ── 2. 不限购选项 ────────────────────────────────────────────────

test('不限购商品不受数量限制，但仍受单次 99 件与库存约束', () => {
  const { store, cleanup } = createTempStore();
  try {
    const state = baseState();
    const target = state.shopItems.find((entry) => entry.id === 'i-target');
    target.limitType = 'none';
    target.limitCount = 0;
    writeState(store, state);

    const after = store.readState();
    const item = after.shopItems.find((entry) => entry.id === 'i-target');
    const status = getShopLimitStatus(after, item, 'u-buyer');
    assert.equal(status.unlimited, true);
    assert.equal(status.reachedLimit, false);
    assert.equal(status.maxQuantity, 99);

    // 连买 5 次（共 5 件）都应成功 —— 不限量。
    for (let i = 0; i < 5; i += 1) {
      const result = run(store, 'buyShopItem', 'u-buyer', { id: 'i-target', quantity: 1 });
      assert.equal(result.ok, true, `第 ${i + 1} 次购买应成功`);
    }
    const final = store.readState();
    assert.equal(
      final.orders.filter((order) => order.itemId === 'i-target' && order.status !== 'cancelled').length,
      5,
    );

    // 但单次 99 件的平台硬上限依然生效。
    const tooMany = run(store, 'buyShopItem', 'u-buyer', { id: 'i-target', quantity: 100 });
    assert.equal(tooMany.ok, false);
    assert.match(tooMany.error, /1-99/);
  } finally {
    cleanup();
  }
});

test('创建商品时可以把限购方式设为不限购', () => {
  const { store, cleanup } = createTempStore();
  try {
    writeState(store, baseState());
    const created = run(store, 'createShopItem', 'u-admin', {
      input: {
        categoryId: 'c-pack',
        name: '不限购商品',
        description: '',
        price: 100,
        stock: 10,
        minVip: 0,
        needDeliveryCode: false,
        limitType: 'none',
        limitCount: 0,
        offShelfDate: null,
      },
    });
    assert.equal(created.ok, true);
    const item = store.readState().shopItems.find((entry) => entry.name === '不限购商品');
    assert.equal(item.limitType, 'none');
    assert.equal(item.limitCount, 0);
  } finally {
    cleanup();
  }
});

// ── 3. 前置商品激活机制 ──────────────────────────────────────────

test('前置商品 ID 未填 → 不需要前置激活，可直接购买', () => {
  const { store, cleanup } = createTempStore();
  try {
    writeState(store, baseState());
    const result = run(store, 'buyShopItem', 'u-buyer', { id: 'i-target', quantity: 1 });
    assert.equal(result.ok, true, '没有前置商品要求时应直接可买');
  } finally {
    cleanup();
  }
});

test('前置商品 ID 已填 → 未买够前置商品时拒单', () => {
  const { store, cleanup } = createTempStore();
  try {
    const state = baseState();
    const target = state.shopItems.find((entry) => entry.id === 'i-target');
    target.unlockItemId = 'i-gate';
    target.unlockMinQuantity = 2;
    writeState(store, state);

    const rejected = run(store, 'buyShopItem', 'u-buyer', { id: 'i-target', quantity: 1 });
    assert.equal(rejected.ok, false);
    assert.match(rejected.error, /前置商品|至尊|指定商品/);
  } finally {
    cleanup();
  }
});

test('买够指定数量的前置商品后即可购买目标商品', () => {
  const { store, cleanup } = createTempStore();
  try {
    const state = baseState();
    const target = state.shopItems.find((entry) => entry.id === 'i-target');
    target.unlockItemId = 'i-gate';
    target.unlockMinQuantity = 2;
    writeState(store, state);

    // 先买 1 件前置商品 —— 还不够 2 件。
    const first = run(store, 'buyShopItem', 'u-buyer', { id: 'i-gate', quantity: 1 });
    assert.equal(first.ok, true);
    const blocked = run(store, 'buyShopItem', 'u-buyer', { id: 'i-target', quantity: 1 });
    assert.equal(blocked.ok, false);

    // 再买 1 件，累计 2 件 —— 满足激活条件。
    const second = run(store, 'buyShopItem', 'u-buyer', { id: 'i-gate', quantity: 1 });
    assert.equal(second.ok, true);
    const allowed = run(store, 'buyShopItem', 'u-buyer', { id: 'i-target', quantity: 1 });
    assert.equal(allowed.ok, true);
  } finally {
    cleanup();
  }
});

test('前置商品激活与限购数量是两个独立维度：两者都必须满足', () => {
  const { store, cleanup } = createTempStore();
  try {
    const state = baseState();
    const target = state.shopItems.find((entry) => entry.id === 'i-target');
    target.limitType = 'total';
    target.limitCount = 2;
    target.unlockItemId = 'i-gate';
    target.unlockMinQuantity = 1;
    writeState(store, state);

    // 满足前置条件后购买 —— 但限购仍然生效。
    const gate = run(store, 'buyShopItem', 'u-buyer', { id: 'i-gate', quantity: 1 });
    assert.equal(gate.ok, true);

    const buy1 = run(store, 'buyShopItem', 'u-buyer', { id: 'i-target', quantity: 2 });
    assert.equal(buy1.ok, true, '限购额度内的 2 件应可买');

    // 限购已用尽，即使前置条件满足也要拒单（旧实现在此会放行）。
    const buy2 = run(store, 'buyShopItem', 'u-buyer', { id: 'i-target', quantity: 1 });
    assert.equal(buy2.ok, false);
    assert.match(buy2.error, /限购/);
  } finally {
    cleanup();
  }
});

test('前置商品不存在时给出明确报错，且不能指向自己', () => {
  const { store, cleanup } = createTempStore();
  try {
    writeState(store, baseState());
    const bad = run(store, 'updateShopItem', 'u-admin', {
      id: 'i-target',
      patch: { unlockItemId: 'i-not-exist' },
    });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /前置商品/);

    const self = run(store, 'updateShopItem', 'u-admin', {
      id: 'i-target',
      patch: { unlockItemId: 'i-target' },
    });
    assert.equal(self.ok, false);
  } finally {
    cleanup();
  }
});

// ── 存量数据迁移 ────────────────────────────────────────────────

test('存量 unlock_required 商品启动后迁移为 total 并保留前置商品配置', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twt-limit-mig-'));
  try {
    const dbPath = path.join(dir, 'mig.db');
    const store = new Store(dbPath);
    const state = createSeedState({ adminPassword: 'test-admin-password', demoPassword: 'test-demo-password', paymentPin: '123456' });
    const legacy = state.shopItems.find((item) => item.id === 'i-city');
    legacy.limitType = 'unlock_required';
    legacy.limitCount = 99;
    legacy.unlockItemId = 'i-premium';
    legacy.unlockMinQuantity = 1;
    store.writeState(state);
    store.close();

    // 重新打开库：构造函数里的迁移应把 unlock_required 改成 total。
    const reopened = new Store(dbPath);
    const migrated = reopened.readState().shopItems.find((item) => item.id === 'i-city');
    assert.equal(migrated.limitType, 'total');
    assert.equal(migrated.limitCount, 99);
    assert.equal(migrated.unlockItemId, 'i-premium');
    assert.equal(migrated.unlockMinQuantity, 1);

    // 迁移幂等：再开一次仍然稳定。
    reopened.close();
    const again = new Store(dbPath);
    const stable = again.readState().shopItems.find((item) => item.id === 'i-city');
    assert.equal(stable.limitType, 'total');
    again.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
