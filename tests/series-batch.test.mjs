// 后台「批量添加卡面系列」的回归测试。
//
// 覆盖：
//   · 名称解析：换行 / 中英文逗号 / 顿号 / 中英文分号 / 制表符都能分隔，
//     自动去空白、去空项、批内去重
//   · 一次提交多个系列：全部落库、共用年度与默认卡面图
//   · 重名处理：库里已有的跳过并如实计数，批内重名只建一个
//   · 越权与超限：非管理员拒绝，一次最多 100 个
//
// 运行：npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Store } from '../api-server/db.mjs';
import { createSeedState } from '../src/lib/seedData.ts';
import { applyCommand, parseSeriesNames } from '../src/lib/domain.ts';

function createTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twt-series-batch-'));
  const store = new Store(path.join(dir, 'test.db'));
  store.writeState(createSeedState({ adminPassword: 'test-admin-password', demoPassword: 'test-demo-password', paymentPin: '123456' }));
  return { store, cleanup: () => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

function run(store, type, actorId, payload = {}) {
  return store.runCommand((state) => applyCommand(state, { type, actorId, payload }));
}

// ── 名称解析规则（前后端共用） ──────────────────────────────────

test('名称解析支持多种分隔符', () => {
  const names = parseSeriesNames('TWT创始系列\nTWT限定系列，TWT典藏系列、TWT经典系列;TWT远古系列；TWT未来系列\tTWT新生系列');
  assert.deepEqual(names, [
    'TWT创始系列',
    'TWT限定系列',
    'TWT典藏系列',
    'TWT经典系列',
    'TWT远古系列',
    'TWT未来系列',
    'TWT新生系列',
  ]);
});

test('名称解析去空白、去空项、批内去重', () => {
  assert.deepEqual(parseSeriesNames('  经典系列  \n\n   \n限定系列'), ['经典系列', '限定系列']);
  // 同一个名字写两遍只留一个，避免管理员以为漏建而反复提交
  assert.deepEqual(parseSeriesNames('经典系列\n经典系列'), ['经典系列']);
  assert.deepEqual(parseSeriesNames(['经典系列', '限定系列']), ['经典系列', '限定系列']);
  assert.deepEqual(parseSeriesNames(''), []);
  assert.deepEqual(parseSeriesNames(null), []);
});

// ── 批量添加落库 ────────────────────────────────────────────────

test('一次批量添加多个系列并归入同一年度', () => {
  const { store, cleanup } = createTempStore();
  try {
    const added = run(store, 'createSeriesBatch', 'u-admin', {
      names: ['TWT新锐系列\nTWT限定系列，TWT典藏系列'],
      year: '2026年度',
    });
    assert.equal(added.ok, true, added.error);
    assert.equal(added.result.created.length, 3);
    assert.equal(added.result.skipped.length, 0);
    assert.equal(added.result.total, 3);
    // 年度归一化成 4 位年份
    assert.equal(added.result.year, '2026');

    const created = store.readState().series.filter((item) => item.name.startsWith('TWT新') || item.name.startsWith('TWT限') || item.name.startsWith('TWT典'));
    assert.equal(created.length, 3);
    created.forEach((item) => assert.equal(item.year, '2026'));
  } finally {
    cleanup();
  }
});

test('批量添加的系列共用同一张默认卡面图', () => {  const { store, cleanup } = createTempStore();
  try {
    const image = 'data:image/png;base64,iVBORw0KGgo=';
    const added = run(store, 'createSeriesBatch', 'u-admin', {
      names: ['共用图系列甲', '共用图系列乙'],
      year: '2026',
      defaultImageDataUrl: image,
    });
    assert.equal(added.ok, true, added.error);
    const list = store.readState().series.filter((item) => item.name.startsWith('共用图系列'));
    assert.equal(list.length, 2);
    list.forEach((item) => assert.equal(item.defaultImageDataUrl, image));
  } finally {
    cleanup();
  }
});

// ── 年度可以留空（不归年度） ────────────────────────────────────

test('年度留空则不归类，解析不出年份时同样不归类', () => {
  const { store, cleanup } = createTempStore();
  try {
    const added = run(store, 'createSeriesBatch', 'u-admin', { names: ['无年度系列甲', '无年度系列乙'], year: '' });
    assert.equal(added.ok, true, added.error);
    assert.equal(added.result.created.length, 2);
    assert.equal(added.result.year, '');

    const list = store.readState().series.filter((item) => item.name.startsWith('无年度系列'));
    assert.equal(list.length, 2);
    // 年度为空：界面归入「未归类」分组
    list.forEach((item) => assert.equal(item.year, ''));
  } finally {
    cleanup();
  }
});

test('不传年度字段等价于不归类', () => {
  const { store, cleanup } = createTempStore();
  try {
    const added = run(store, 'createSeriesBatch', 'u-admin', { names: ['缺省年度系列'] });
    assert.equal(added.ok, true, added.error);
    const item = store.readState().series.find((entry) => entry.name === '缺省年度系列');
    assert.equal(item.year, '');
  } finally {
    cleanup();
  }
});

// ── 重名处理 ────────────────────────────────────────────────────

test('已存在的系列被跳过并如实计数', () => {
  const { store, cleanup } = createTempStore();
  try {
    // 404 是种子数据里已有的系列名
    const added = run(store, 'createSeriesBatch', 'u-admin', { names: ['404', '全新系列X'], year: '2025' });
    assert.equal(added.ok, true, added.error);
    assert.equal(added.result.created.length, 1);
    assert.deepEqual(added.result.skipped, ['404']);
    assert.equal(added.result.total, 2);
  } finally {
    cleanup();
  }
});

test('批内重名只创建一个', () => {
  const { store, cleanup } = createTempStore();
  try {
    const added = run(store, 'createSeriesBatch', 'u-admin', { names: ['重复系列', '重复系列'], year: '2025' });
    assert.equal(added.ok, true, added.error);
    assert.equal(added.result.created.length, 1);
    assert.equal(store.readState().series.filter((item) => item.name === '重复系列').length, 1);
  } finally {
    cleanup();
  }
});

test('全部系列都已存在时整批失败', () => {
  const { store, cleanup } = createTempStore();
  try {
    const added = run(store, 'createSeriesBatch', 'u-admin', { names: ['404', 'TWT创始系列'], year: '2025' });
    assert.equal(added.ok, false);
    assert.match(added.error, /均已存在/);
  } finally {
    cleanup();
  }
});

// ── 边界与权限 ──────────────────────────────────────────────────

test('空输入与超量输入都被拒绝', () => {
  const { store, cleanup } = createTempStore();
  try {
    const empty = run(store, 'createSeriesBatch', 'u-admin', { names: '   \n  ', year: '2025' });
    assert.equal(empty.ok, false);
    assert.match(empty.error, /至少填写一个/);

    const tooMany = run(store, 'createSeriesBatch', 'u-admin', {
      names: Array.from({ length: 101 }, (_, index) => `系列${index}`),
      year: '2025',
    });
    assert.equal(tooMany.ok, false);
    assert.match(tooMany.error, /最多添加 100/);
  } finally {
    cleanup();
  }
});

test('非管理员不能批量添加系列', () => {
  const { store, cleanup } = createTempStore();
  try {
    const denied = run(store, 'createSeriesBatch', 'u-test', { names: ['越权系列'], year: '2025' });
    assert.equal(denied.ok, false);
    assert.match(denied.error, /管理员权限/);
    assert.equal(store.readState().series.some((item) => item.name === '越权系列'), false);
  } finally {
    cleanup();
  }
});
