// 「只发给部分用户」的回归测试。
//
// 覆盖需求：
//   1. 管理员可以给指定的一批用户发邮件（toUserIds 白名单），未勾选的人收不到；
//   2. 补偿金额只发给被选中的收件人，未选中的人余额不变；
//   3. toUserId='all' 与单个用户 ID 的旧行为保持不变；
//   4. 边界：空数组 / 不存在的用户 ID / 空标题正文 / 负数补偿一律拒绝；
//   5. 权限：非管理员仍不能发邮件（防止借「部分投递」绕过管理员门禁）。
//
// 运行：npm run test:mail-target
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Store } from '../api-server/db.mjs';
import { createSeedState } from '../src/lib/seedData.ts';
import { applyCommand } from '../src/lib/domain.ts';

function createTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twt-mail-'));
  const store = new Store(path.join(dir, 'test.db'));
  store.writeState(createSeedState({ adminPassword: 'test-admin-password', demoPassword: 'test-demo-password', paymentPin: '123456' }));
  return { store, cleanup: () => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

function run(store, type, actorId, payload = {}) {
  return store.runCommand((state) => applyCommand(state, { type, actorId, payload }));
}

function balance(store, id) {
  return store.readState().users.find((user) => user.id === id).tb;
}

function mailsTo(store, id, title) {
  return store.readState().mails.filter((mail) => (
    mail.toUserId === id && (title === undefined || mail.title === title)
  ));
}

// ── 指定部分用户 ────────────────────────────────────────────────

test('sendMail：只给 toUserIds 里的用户发邮件，其他人收不到', () => {
  const { store, cleanup } = createTempStore();
  try {
    const result = run(store, 'sendMail', 'u-admin', {
      toUserIds: ['u-seller0', 'u-buyer'],
      title: '定向通知',
      body: '只有你们能看到',
    });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.result.recipients, 2, '应返回实际收件人数');

    const state = store.readState();
    assert.equal(mailsTo(store, 'u-seller0', '定向通知').length, 1);
    assert.equal(mailsTo(store, 'u-buyer', '定向通知').length, 1);
    assert.equal(mailsTo(store, 'u-seller7', '定向通知').length, 0, '未勾选的用户不得收到邮件');
    assert.equal(mailsTo(store, 'u-test', '定向通知').length, 0, '未勾选的用户不得收到邮件');
    assert.equal(mailsTo(store, 'u-admin', '定向通知').length, 0, '未勾选的用户不得收到邮件');

    const mail = state.mails.find((item) => item.toUserId === 'u-buyer' && item.title === '定向通知');
    assert.ok(mail, '收件人应收到该邮件');
    assert.equal(mail.body, '只有你们能看到');
    assert.equal(mail.from, '管理员');
    assert.equal(mail.read, false);
  } finally {
    cleanup();
  }
});

test('sendMail：部分投递时补偿只发给被选中的用户', () => {
  const { store, cleanup } = createTempStore();
  try {
    const before = {
      seller0: balance(store, 'u-seller0'),
      buyer: balance(store, 'u-buyer'),
      seller7: balance(store, 'u-seller7'),
    };
    const result = run(store, 'sendMail', 'u-admin', {
      toUserIds: ['u-seller0'],
      title: '补偿',
      body: '补偿通知',
      compensation: 5000,
    });
    assert.equal(result.ok, true, result.error);
    assert.equal(balance(store, 'u-seller0'), before.seller0 + 5000, '被选中者应收到补偿');
    assert.equal(balance(store, 'u-buyer'), before.buyer, '未选中者余额不得变动');
    assert.equal(balance(store, 'u-seller7'), before.seller7, '未选中者余额不得变动');

    const mail = store.readState().mails.find((item) => item.toUserId === 'u-seller0' && item.title === '补偿');
    assert.ok(mail);
    assert.equal(mail.compensation, 5000);
    assert.match(mail.body, /TB补偿/);
  } finally {
    cleanup();
  }
});

test('sendMail：toUserIds 去重且忽略空串', () => {
  const { store, cleanup } = createTempStore();
  try {
    const result = run(store, 'sendMail', 'u-admin', {
      toUserIds: ['u-buyer', 'u-buyer', '', 'u-buyer'],
      title: '去重',
      body: 'x',
    });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.result.recipients, 1);
    assert.equal(mailsTo(store, 'u-buyer', '去重').length, 1, '同一用户只应收到一封');
  } finally {
    cleanup();
  }
});

// ── 旧行为保持不变 ──────────────────────────────────────────────

test('sendMail：toUserId=all 仍发给全体用户', () => {
  const { store, cleanup } = createTempStore();
  try {
    const total = store.readState().users.length;
    const result = run(store, 'sendMail', 'u-admin', { toUserId: 'all', title: '全员', body: 'x' });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.result.recipients, total);
    store.readState().users.forEach((user) => {
      assert.equal(mailsTo(store, user.id, '全员').length, 1, `${user.username} 应收到全员邮件`);
    });
  } finally {
    cleanup();
  }
});

test('sendMail：单个 toUserId 仍只发给那一个人', () => {
  const { store, cleanup } = createTempStore();
  try {
    const result = run(store, 'sendMail', 'u-admin', { toUserId: 'u-buyer', title: '单人', body: 'x' });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.result.recipients, 1);
    assert.equal(mailsTo(store, 'u-buyer', '单人').length, 1);
    assert.equal(mailsTo(store, 'u-seller0', '单人').length, 0);
  } finally {
    cleanup();
  }
});

// ── 边界 ────────────────────────────────────────────────────────

test('sendMail：空收件人集合被拒绝', () => {
  const { store, cleanup } = createTempStore();
  try {
    const empty = run(store, 'sendMail', 'u-admin', { toUserIds: [], title: 'x', body: 'y' });
    assert.equal(empty.ok, false);
    assert.match(empty.error, /请至少选择一位收件人/);

    const blanks = run(store, 'sendMail', 'u-admin', { toUserIds: ['', ''], title: 'x', body: 'y' });
    assert.equal(blanks.ok, false);
    assert.match(blanks.error, /请至少选择一位收件人/);
  } finally {
    cleanup();
  }
});

test('sendMail：不存在的用户 ID 被拒绝', () => {
  const { store, cleanup } = createTempStore();
  try {
    const result = run(store, 'sendMail', 'u-admin', { toUserIds: ['u-not-exist'], title: 'x', body: 'y' });
    assert.equal(result.ok, false);
    assert.match(result.error, /收件人不存在/);
  } finally {
    cleanup();
  }
});

test('sendMail：标题与正文都为空被拒绝', () => {
  const { store, cleanup } = createTempStore();
  try {
    const result = run(store, 'sendMail', 'u-admin', { toUserIds: ['u-buyer'], title: '  ', body: '  ' });
    assert.equal(result.ok, false);
    assert.match(result.error, /标题或正文/);
  } finally {
    cleanup();
  }
});

test('sendMail：负数补偿被拒绝', () => {
  const { store, cleanup } = createTempStore();
  try {
    const result = run(store, 'sendMail', 'u-admin', { toUserIds: ['u-buyer'], title: 'x', body: 'y', compensation: -1 });
    assert.equal(result.ok, false);
    assert.match(result.error, /补偿金额不能为负数/);
    assert.equal(balance(store, 'u-buyer'), 500000, '余额不得变动');
  } finally {
    cleanup();
  }
});

// ── 权限 ────────────────────────────────────────────────────────

test('sendMail：非管理员用 toUserIds 依然被拒绝', () => {
  const { store, cleanup } = createTempStore();
  try {
    const result = run(store, 'sendMail', 'u-buyer', {
      toUserIds: ['u-buyer', 'u-seller0'],
      title: 'x',
      body: 'x',
      compensation: 1000000,
    });
    assert.equal(result.ok, false);
    assert.match(result.error, /管理员/);
    assert.equal(balance(store, 'u-buyer'), 500000, '不得凭邮件铸币');
    assert.equal(mailsTo(store, 'u-buyer', 'x').length, 0);
  } finally {
    cleanup();
  }
});
