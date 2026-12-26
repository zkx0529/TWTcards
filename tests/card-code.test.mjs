// 卡片代号的回归测试。
//
// 需求：卡片交易时填写的「卡片编号」改为「卡片代号」——
//       代号只有数字，就是卡面最下面方框里的那个数字。
//
// 覆盖：
//   1. 代号校验 —— 纯数字、1-9999；前后端共用同一套规则（isValidCardCode）；
//   2. 展示名合成 —— 「系列-代号」，系列改名后展示跟着变；
//   3. 落库与回填 —— createTrade / updateTrade / createAuction 都只接受数字代号；
//   4. 旧库迁移 —— 老数据里的「系列名-数字」编号能自动拆成纯数字代号。
//
// 运行：npm run test:card-code
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../api-server/db.mjs';
import { createSeedState } from '../src/lib/seedData.ts';
import { applyCommand } from '../src/lib/domain.ts';
import { cardDisplayName, cardTitle, isValidCardCode } from '../src/lib/twt.ts';

function createTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twt-code-'));
  const store = new Store(path.join(dir, 'test.db'));
  store.writeState(createSeedState({ adminPassword: 'test-admin-password', demoPassword: 'test-demo-password', paymentPin: '123456' }));
  return { store, cleanup: () => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

function run(store, type, actorId, payload = {}) {
  return store.runCommand((state) => applyCommand(state, { type, actorId, payload }));
}

/** 造一笔合法的交易输入。 */
function tradeInput(overrides = {}) {
  return {
    seriesId: 's-anniv',
    cardCode: '29',
    ability: 143,
    advance: 0,
    enhance: 0,
    breakLevel: 0,
    specials: [],
    addons: [],
    faceValue: 0,
    price: 1000,
    delivery: 'official',
    ...overrides,
  };
}

// ── 代号校验 ────────────────────────────────────────────────────

test('卡片代号：纯数字且在 1-9999 之间才合法', () => {
  assert.equal(isValidCardCode('29'), true);
  assert.equal(isValidCardCode('1'), true);
  assert.equal(isValidCardCode('9999'), true);
  assert.equal(isValidCardCode('007'), true, '前导零仍是有效数字');
});

test('卡片代号：非数字一律拒绝', () => {
  assert.equal(isValidCardCode('2025周年庆-1'), false);
  assert.equal(isValidCardCode('经典（绿）-29'), false);
  assert.equal(isValidCardCode('abc'), false);
  assert.equal(isValidCardCode('29a'), false);
  assert.equal(isValidCardCode('2 9'), false);
  assert.equal(isValidCardCode(''), false);
  assert.equal(isValidCardCode(undefined), false);
});

test('卡片代号：超出 1-9999 拒绝', () => {
  assert.equal(isValidCardCode('0'), false);
  assert.equal(isValidCardCode('10000'), false);
});

// ── 展示名合成 ──────────────────────────────────────────────────

test('展示名＝系列-代号', () => {
  assert.equal(cardDisplayName('2025周年庆', '29'), '2025周年庆-29');
  assert.equal(cardDisplayName('404', '38'), '404-38');
});

test('展示名：缺系列或缺代号时不拼出多余分隔符', () => {
  assert.equal(cardDisplayName('', '29'), '29');
  assert.equal(cardDisplayName(undefined, '29'), '29');
  assert.equal(cardDisplayName('2025周年庆', ''), '2025周年庆');
});

test('展示名：优先用系列表里的实时名称，系列改名后展示跟着变', () => {
  const card = { seriesId: 's-anniv', cardCode: '29' };
  assert.equal(cardTitle(card, [{ id: 's-anniv', name: '2025周年庆' }]), '2025周年庆-29');
  // 系列改名为「2026周年庆」后，展示名同步变化，不会出现编号与系列对不上的旧问题。
  assert.equal(cardTitle(card, [{ id: 's-anniv', name: '2026周年庆' }]), '2026周年庆-29');
  // 系列表里查不到时退回卡片自带的 seriesName 快照。
  assert.equal(cardTitle({ ...card, seriesName: '快照系列' }, []), '快照系列-29');
});

// ── 落库与拦截 ──────────────────────────────────────────────────

test('发布交易：数字代号正常入库', () => {
  const { store, cleanup } = createTempStore();
  try {
    const result = run(store, 'createTrade', 'u-seller0', { input: tradeInput() });
    assert.equal(result.ok, true, result.error);
    const trade = store.readState().trades.find((item) => item.id === result.result.tradeId);
    assert.equal(trade.cardCode, '29');
    // 不再有 codeName 字段 —— 展示名是算出来的，不是存出来的。
    assert.equal(trade.codeName, undefined);
  } finally {
    cleanup();
  }
});

test('发布交易：代号非数字被拒', () => {
  const { store, cleanup } = createTempStore();
  try {
    const before = store.readState().trades.length;
    const result = run(store, 'createTrade', 'u-seller0', { input: tradeInput({ cardCode: '2025周年庆-1' }) });
    assert.equal(result.ok, false);
    assert.match(result.error, /卡片代号/);
    assert.equal(store.readState().trades.length, before, '不应新增交易');
  } finally {
    cleanup();
  }
});

test('发布交易：代号为空被拒', () => {
  const { store, cleanup } = createTempStore();
  try {
    const result = run(store, 'createTrade', 'u-seller0', { input: tradeInput({ cardCode: '  ' }) });
    assert.equal(result.ok, false);
    assert.match(result.error, /卡片代号/);
  } finally {
    cleanup();
  }
});

test('修改交易：代号改成非数字被拒，原值保持不变', () => {
  const { store, cleanup } = createTempStore();
  try {
    const created = run(store, 'createTrade', 'u-seller0', { input: tradeInput() });
    const tradeId = created.result.tradeId;
    const bad = run(store, 'updateTrade', 'u-seller0', { id: tradeId, patch: { cardCode: 'abc' } });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /卡片代号/);
    const trade = store.readState().trades.find((item) => item.id === tradeId);
    assert.equal(trade.cardCode, '29');
  } finally {
    cleanup();
  }
});

test('发起拍卖：代号非数字被拒（拍卖此前完全没有代号校验）', () => {
  const { store, cleanup } = createTempStore();
  try {
    const now = new Date();
    const startAt = new Date(now.getTime() - 60000).toISOString();
    const endAt = new Date(now.getTime() + 86400000).toISOString();
    const input = {
      seriesId: 's-anniv',
      cardCode: 'abc',
      ability: 143, advance: 0, enhance: 0, breakLevel: 0,
      specials: [], addons: [], faceValue: 0,
      startPrice: 1000, minIncrement: 1000, startAt, endAt,
    };
    const result = run(store, 'createAuction', 'u-seller7', { input });
    assert.equal(result.ok, false);
    assert.match(result.error, /卡片代号/);
    assert.equal(store.readState().auctions.length, 0);
  } finally {
    cleanup();
  }
});

test('发起拍卖：数字代号正常入库', () => {
  const { store, cleanup } = createTempStore();
  try {
    const now = new Date();
    const startAt = new Date(now.getTime() - 60000).toISOString();
    const endAt = new Date(now.getTime() + 86400000).toISOString();
    const input = {
      seriesId: 's-anniv',
      cardCode: '29',
      ability: 143, advance: 0, enhance: 0, breakLevel: 0,
      specials: [], addons: [], faceValue: 0,
      startPrice: 1000, minIncrement: 1000, startAt, endAt,
    };
    const result = run(store, 'createAuction', 'u-seller7', { input });
    assert.equal(result.ok, true, result.error);
    const auction = store.readState().auctions.find((item) => item.id === result.result.auctionId);
    assert.equal(auction.cardCode, '29');
  } finally {
    cleanup();
  }
});

test('下单后订单名＝系列-代号（展示名现场合成）', () => {
  const { store, cleanup } = createTempStore();
  try {
    const created = run(store, 'createTrade', 'u-seller0', { input: tradeInput({ price: 1000 }) });
    const tradeId = created.result.tradeId;
    const bought = run(store, 'buyTrade', 'u-buyer', { id: tradeId, method: 'now', pin: '123456' });
    assert.equal(bought.ok, true, bought.error);
    const order = store.readState().orders.find((item) => item.tradeId === tradeId);
    assert.equal(order.name, '2025周年庆-29');
  } finally {
    cleanup();
  }
});

// ── 旧库迁移 ────────────────────────────────────────────────────

test('旧库迁移：「系列名-数字」编号自动拆成纯数字代号，并删掉旧列', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twt-code-mig-'));
  const dbPath = path.join(dir, 'mig.db');
  try {
    // 造一个「旧版」库：只有 codeName 列，没有 cardCode。
    const raw = new DatabaseSync(dbPath);
    raw.exec(`CREATE TABLE trades (
      id TEXT PRIMARY KEY, code TEXT NOT NULL, seriesId TEXT NOT NULL, seriesName TEXT,
      codeName TEXT NOT NULL, ability INTEGER NOT NULL, advance INTEGER NOT NULL, enhance INTEGER NOT NULL,
      breakLevel INTEGER NOT NULL, specials TEXT NOT NULL DEFAULT '[]', addons TEXT NOT NULL DEFAULT '[]',
      faceValue REAL NOT NULL, imageDataUrl TEXT, aiVerified INTEGER NOT NULL DEFAULT 0,
      sellerId TEXT NOT NULL, buyerId TEXT, price REAL NOT NULL, expectedReceive REAL NOT NULL,
      delivery TEXT NOT NULL, contact TEXT, deliveryCode TEXT, status TEXT NOT NULL, createdAt TEXT NOT NULL,
      paidAt TEXT, soldAt TEXT)`);
    raw.prepare(`INSERT INTO trades (id, code, seriesId, codeName, ability, advance, enhance, breakLevel,
      specials, addons, faceValue, sellerId, price, expectedReceive, delivery, status, createdAt)
      VALUES ('t-old','TWT20260101000000','s-anniv','2025周年庆-16',143,0,0,0,'[]','[]',16000,
      'u-seller0',1000,500,'official','on_sale','2026-01-01T00:00:00.000Z')`).run();
    raw.close();

    // 打开即触发迁移。
    const store = new Store(dbPath);
    const trade = store.readState().trades.find((item) => item.id === 't-old');
    assert.equal(trade.cardCode, '16', '末尾数字应被还原成代号');
    assert.equal(trade.codeName, undefined, '旧列应被删除');
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('旧库迁移：重复启动不会把数据改坏（幂等）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twt-code-idem-'));
  const dbPath = path.join(dir, 'idem.db');
  try {
    const store = new Store(dbPath);
    store.writeState(createSeedState({ adminPassword: 'test-admin-password', demoPassword: 'test-demo-password', paymentPin: '123456' }));
    store.close();
    // 第二次打开：迁移应无操作，原有代号保持不变。
    const reopened = new Store(dbPath);
    const trade = reopened.readState().trades.find((item) => item.id === 't-1');
    assert.equal(trade.cardCode, '1');
    reopened.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
