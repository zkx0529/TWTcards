// 安全与实时同步的回归测试。
//
// 覆盖三组此前缺失、且都属于「靠肉眼 review 很难发现」的问题：
//   1. 凭证安全：密码哈希不得随状态下发；登录校验只在服务端；哈希算法已升级。
//   2. 核销越权：交付码只能由管理员或买家本人核销。
//   3. 实时一致：SSE 广播中心能把补丁推给其他订阅者。
//
// 运行：npm run test:security
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

// 先 import Store 会顺带完成凭证策略注入（scrypt），
// 再引入领域规则才能保证注册/登录走的是慢哈希。
import { Store } from '../api-server/db.mjs';
import { createSeedState, createSeedStateWithCredentials } from '../src/lib/seedData.ts';
const { applyCommand, sanitizeState, sanitizePatches } = await import('../src/lib/domain.ts');
const { hashSecret, verifySecret, needsRehash } = await import('../api-server/credentials.mjs');
const events = await import('../api-server/events.mjs');

function createTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twt-sec-'));
  const store = new Store(path.join(dir, 'test.db'));
  store.writeState(createSeedState({ adminPassword: 'test-admin-password', demoPassword: 'test-demo-password', paymentPin: '123456' }));
  return { store, cleanup: () => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

function run(store, type, actorId, payload = {}) {
  return store.runCommand((state) => applyCommand(state, { type, actorId, payload }));
}

test('密码哈希不得随 /api/state 下发给客户端', () => {
  const { store, cleanup } = createTempStore();
  try {
    const sanitized = sanitizeState(store.readState());
    assert.equal(sanitized.users.length, 5);
    sanitized.users.forEach((user) => {
      assert.equal(user.loginPasswordHash, undefined, `${user.username} 的登录密码哈希泄漏到了客户端`);
      assert.equal(user.paymentPinHash, undefined, `${user.username} 的支付密码哈希泄漏到了客户端`);
    });
    // 脱敏只影响副本，库内仍保留凭证，否则无法完成登录校验。
    assert.ok(store.readState().users[0].loginPasswordHash, '库内必须保留密码哈希');
  } finally {
    cleanup();
  }
});

test('增量补丁同样不得携带密码哈希', () => {
  const { store, cleanup } = createTempStore();
  try {
    // register 会把新用户（含密码哈希）写进 patches.users。
    const outcome = run(store, 'register', 'u-test', { username: 'newbie', email: 'n@t.com', password: 'abc123' });
    assert.equal(outcome.ok, true);
    assert.ok(outcome.patches.users?.upsert.length, '应包含新用户');

    const sanitized = sanitizePatches(outcome.patches);
    sanitized.users.upsert.forEach((entity) => {
      assert.equal(entity.loginPasswordHash, undefined, '注册补丁泄漏了密码哈希');
    });
  } finally {
    cleanup();
  }
});

test('存储的密码哈希已是 scrypt 格式而非 FNV-1a', () => {
  const { store, cleanup } = createTempStore();
  try {
    const user = store.readState().users.find((item) => item.id === 'u-buyer');
    assert.ok(user.loginPasswordHash.startsWith('scrypt$'), `期望 scrypt 格式，实际：${user.loginPasswordHash}`);
    assert.equal(needsRehash(user.loginPasswordHash), false);
  } finally {
    cleanup();
  }
});

test('scrypt 校验：正确密码通过、错误密码拒绝', () => {
  const stored = hashSecret('correct-horse');
  assert.equal(verifySecret('correct-horse', stored), true);
  assert.equal(verifySecret('wrong', stored), false);
  assert.equal(verifySecret('correct-horse', undefined), false);
});

test('同一密码两次哈希结果不同（随机盐生效）', () => {
  assert.notEqual(hashSecret('same-password'), hashSecret('same-password'));
});

test('legacy FNV-1a 哈希仍可登录，并能被识别为待升级', () => {
  // 存量数据库里是 8 位十六进制哈希，升级后不能把老用户锁在门外。
  const { simpleHash } = globalThis.__twtTwt;
  const legacy = simpleHash('123456');
  assert.equal(needsRehash(legacy), true, 'legacy 哈希应被标记为待升级');
  assert.equal(verifySecret('123456', legacy), true, 'legacy 哈希应仍能校验通过');
  assert.equal(verifySecret('nope', legacy), false);
});

test('legacy 账号登录成功后哈希被无感升级为 scrypt', () => {
  const { store, cleanup } = createTempStore();
  try {
    // 手工把某个账号改回 legacy 哈希，模拟存量数据。
    const { simpleHash } = globalThis.__twtTwt;
    store.runCommand((state) => {
      const draft = structuredClone(state);
      draft.users.find((user) => user.id === 'u-buyer').loginPasswordHash = simpleHash('123456');
      return { ok: true, state: draft };
    });

    const result = run(store, 'login', '', { account: 'buyer_v5', password: '123456' });
    assert.equal(result.ok, true, 'legacy 账号应能登录');
    assert.equal(result.result.userId, 'u-buyer');

    const after = store.readState().users.find((user) => user.id === 'u-buyer');
    assert.ok(after.loginPasswordHash.startsWith('scrypt$'), '登录后应已升级为 scrypt');
  } finally {
    cleanup();
  }
});

test('登录命令：错误密码被拒绝且不区分账号是否存在', () => {
  const { store, cleanup } = createTempStore();
  try {
    const wrongPassword = run(store, 'login', '', { account: 'buyer_v5', password: 'bad' });
    const noSuchUser = run(store, 'login', '', { account: 'no_such_user', password: 'bad' });
    assert.equal(wrongPassword.ok, false);
    assert.equal(noSuchUser.ok, false);
    // 两者文案必须一致，否则可被用来枚举系统中存在哪些账号。
    assert.equal(wrongPassword.error, noSuchUser.error);
  } finally {
    cleanup();
  }
});

test('封禁用户无法登录', () => {
  const { store, cleanup } = createTempStore();
  try {
    run(store, 'adminBan', 'u-admin', { id: 'u-buyer', days: 7 });
    const result = run(store, 'login', '', { account: 'buyer_v5', password: 'test-demo-password' });
    assert.equal(result.ok, false);
    assert.match(result.error, /封禁/);
  } finally {
    cleanup();
  }
});

test('交付码不可被无关第三方越权核销', () => {
  const { store, cleanup } = createTempStore();
  try {
    // u-seller7 买一张需要交付码的商城商品，产生待核销订单。
    store.runCommand((state) => {
      const draft = structuredClone(state);
      draft.users.find((user) => user.id === 'u-seller7').tb = 999999999;
      return { ok: true, state: draft };
    });
    const bought = run(store, 'buyShopItem', 'u-seller7', { id: 'i-basic', quantity: 1 });
    assert.equal(bought.ok, true);
    const order = store.readState().orders.find((item) => item.deliveryCode && item.status === 'pending_delivery');
    assert.ok(order, '应产生待交付订单');

    // 无关第三方尝试核销 —— 必须被拒绝。
    const attacker = run(store, 'verifyCode', 'u-seller0', { code: order.deliveryCode });
    assert.equal(attacker.ok, false, '无关用户不得核销他人交付码');
    assert.match(attacker.error, /无权/);
    // 订单状态不得被改动。
    assert.equal(
      store.readState().orders.find((item) => item.id === order.id).status,
      'pending_delivery',
      '越权尝试后订单状态不得改变',
    );

    // 买家本人可以核销。
    const buyer = run(store, 'verifyCode', order.buyerId, { code: order.deliveryCode });
    assert.equal(buyer.ok, true, '买家本人应能核销');
  } finally {
    cleanup();
  }
});

test('管理员仍可核销任意交付码（后台扫码场景）', () => {
  const { store, cleanup } = createTempStore();
  try {
    store.runCommand((state) => {
      const draft = structuredClone(state);
      draft.users.find((user) => user.id === 'u-seller7').tb = 999999999;
      return { ok: true, state: draft };
    });
    run(store, 'buyShopItem', 'u-seller7', { id: 'i-basic', quantity: 1 });
    const order = store.readState().orders.find((item) => item.deliveryCode && item.status === 'pending_delivery');
    const admin = run(store, 'verifyCode', 'u-admin', { code: order.deliveryCode });
    assert.equal(admin.ok, true);
  } finally {
    cleanup();
  }
});

test('SSE 广播：一名订阅者能收到另一端产生的补丁', () => {
  events.clearSubscribers();
  const received = [];
  const unsubscribe = events.addSubscriber({
    write: (event, data) => received.push({ event, data }),
    close: () => undefined,
  });
  try {
    assert.equal(events.subscriberCount(), 1);
    events.broadcastPatches({ shopItems: { upsert: [{ id: 'i-basic', stock: 0 }], remove: [] } }, { origin: 'u-buyer' });
    assert.equal(received.length, 1);
    assert.equal(received[0].event, 'patches');
    assert.equal(received[0].data.patches.shopItems.upsert[0].stock, 0);
    assert.equal(received[0].data.origin, 'u-buyer');
  } finally {
    unsubscribe();
  }
});

test('SSE 广播：取消订阅后不再收到事件', () => {
  events.clearSubscribers();
  const received = [];
  const unsubscribe = events.addSubscriber({
    write: (event, data) => received.push({ event, data }),
    close: () => undefined,
  });
  unsubscribe();
  assert.equal(events.subscriberCount(), 0);
  events.broadcastPatches({ orders: { upsert: [], remove: [] } });
  assert.equal(received.length, 0, '已断开的连接不应再收到广播');
});

test('SSE 广播：单个订阅者写异常不影响其他订阅者', () => {
  events.clearSubscribers();
  const good = [];
  const unsubscribeBad = events.addSubscriber({
    write: () => { throw new Error('连接已断开'); },
    close: () => undefined,
  });
  const unsubscribeGood = events.addSubscriber({
    write: (event, data) => good.push({ event, data }),
    close: () => undefined,
  });
  try {
    events.broadcastReset();
    assert.equal(good.length, 1, '正常订阅者仍应收到广播');
    assert.equal(events.subscriberCount(), 1, '异常订阅者应被摘除');
  } finally {
    unsubscribeBad();
    unsubscribeGood();
    events.clearSubscribers();
  }
});

test('updateProfile 白名单：改 role/余额/VIP/密码哈希无效', () => {
  const { store, cleanup } = createTempStore();
  try {
    const before = store.readState().users.find((user) => user.id === 'u-buyer');
    const result = run(store, 'updateProfile', 'u-buyer', {
      patch: { avatarText: 'BU', role: 'admin', tb: 999999999, vip: 7, loginPasswordHash: 'x', paymentPinHash: 'y' },
    });
    assert.equal(result.ok, true, result.error);
    const after = store.readState().users.find((user) => user.id === 'u-buyer');
    assert.equal(after.avatarText, 'BU');
    assert.equal(after.role, before.role);
    assert.equal(after.tb, before.tb);
    assert.equal(after.vip, before.vip);
    assert.equal(after.loginPasswordHash, before.loginPasswordHash);
    assert.equal(after.paymentPinHash, before.paymentPinHash);
  } finally {
    cleanup();
  }
});

test('adminUpdateUser 白名单：管理员可改余额，但不能经 patch 改密码哈希/邮箱', () => {
  const { store, cleanup } = createTempStore();
  try {
    const before = store.readState().users.find((user) => user.id === 'u-buyer');
    const result = run(store, 'adminUpdateUser', 'u-admin', {
      id: 'u-buyer',
      patch: { tb: 12345, loginPasswordHash: 'x', email: 'evil@example.com', id: 'u-admin' },
    });
    assert.equal(result.ok, true, result.error);
    const after = store.readState().users.find((user) => user.id === 'u-buyer');
    assert.equal(after.tb, 12345);
    assert.equal(after.loginPasswordHash, before.loginPasswordHash);
    assert.equal(after.email, before.email);
  } finally {
    cleanup();
  }
});

test('图片校验：拒绝 svg 与超大图片', () => {
  const { store, cleanup } = createTempStore();
  try {
    const svg = run(store, 'updateProfile', 'u-buyer', {
      patch: { avatarDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' },
    });
    assert.equal(svg.ok, false);
    const huge = `data:image/png;base64,${'A'.repeat(7 * 1024 * 1024)}`;
    const tooBig = run(store, 'createSeries', 'u-admin', { name: '超大图系列', defaultImageDataUrl: huge });
    assert.equal(tooBig.ok, false);
    assert.match(tooBig.error, /5MB/);
  } finally {
    cleanup();
  }
});

test('种子凭证随机生成且管理员/演示密码不同', () => {
  const { credentials } = createSeedStateWithCredentials();
  const admin = credentials.find((item) => item.username === 'admin');
  const demo = credentials.find((item) => item.username === 'test_vip7');
  assert.ok(admin.password.length >= 12);
  assert.ok(demo.password.length >= 12);
  assert.notEqual(admin.password, demo.password);
  assert.match(admin.paymentPin, /^\d{6}$/);
});

// 供 legacy 相关用例取用 simpleHash。
const { simpleHash } = await import('../src/lib/twt.ts');
globalThis.__twtTwt = { simpleHash };