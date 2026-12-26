// SQLite 持久层：把业务状态落到真正的关系表里。
//
// 设计要点：
//   - 每个业务集合一张表，字段与 src/lib/types.ts 一一对应，主键即业务 id。
//   - JSON 字段（specials / addons / avatarDataUrl 等）以 TEXT 存 JSON 字符串。
//   - 所有写入走事务，避免半截数据；命令在事务内「读—改—写」，天然防并发覆盖。
//   - 零 npm 依赖：Node 22 内置 node:sqlite。
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyOverdueBans, diffState, STATE_COLLECTIONS } from '../src/lib/domain.ts';
import { hashSecret, needsRehash, verifySecret } from './credentials.mjs';
import { createOpaqueToken, hashToken, SESSION_TTL_MS } from './security.mjs';
import { installCredentialHasher } from '../src/lib/credentials.ts';

// 服务端是唯一做凭证哈希的地方：在此把 scrypt 实现注入共享规则层。
// 共享层（src/lib/credentials.ts）保持浏览器可加载，不含任何 Node 专属依赖。
installCredentialHasher({ hash: hashSecret, verify: verifySecret, needsUpgrade: needsRehash });

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_DB_PATH = path.join(HERE, 'data', 'twtcards.db');

// 覆盖前自动备份保留份数。
const BACKUP_KEEP = 10;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  role TEXT NOT NULL,
  vip INTEGER NOT NULL,
  tb REAL NOT NULL,
  avatarText TEXT NOT NULL DEFAULT '',
  avatarDataUrl TEXT,
  loginPasswordHash TEXT,
  paymentPinHash TEXT,
  banUntil TEXT,
  lastCheckinDate TEXT,
  contact TEXT,
  createdAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS series (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  year TEXT,
  defaultImageDataUrl TEXT
);
CREATE TABLE IF NOT EXISTS trades (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  seriesId TEXT NOT NULL,
  seriesName TEXT,
  cardCode TEXT NOT NULL DEFAULT '',
  ability INTEGER NOT NULL,
  advance INTEGER NOT NULL,
  enhance INTEGER NOT NULL,
  breakLevel INTEGER NOT NULL,
  specials TEXT NOT NULL DEFAULT '[]',
  addons TEXT NOT NULL DEFAULT '[]',
  faceValue REAL NOT NULL,
  imageDataUrl TEXT,
  aiVerified INTEGER NOT NULL DEFAULT 0,
  sellerId TEXT NOT NULL,
  buyerId TEXT,
  price REAL NOT NULL,
  expectedReceive REAL NOT NULL,
  delivery TEXT NOT NULL,
  contact TEXT,
  deliveryCode TEXT,
  status TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  paidAt TEXT,
  soldAt TEXT
);
CREATE TABLE IF NOT EXISTS shop_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sortOrder INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS shop_items (
  id TEXT PRIMARY KEY,
  categoryId TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price REAL NOT NULL,
  stock INTEGER NOT NULL,
  minVip INTEGER NOT NULL DEFAULT 0,
  needDeliveryCode INTEGER NOT NULL DEFAULT 0,
  limitType TEXT NOT NULL,
  limitCount INTEGER NOT NULL DEFAULT 0,
  unlockItemId TEXT,
  unlockMinQuantity INTEGER,
  offShelfDate TEXT,
  imageDataUrl TEXT,
  createdAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  type TEXT NOT NULL,
  buyerId TEXT NOT NULL,
  sellerId TEXT,
  itemId TEXT,
  tradeId TEXT,
  auctionId TEXT,
  name TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  amount REAL NOT NULL,
  status TEXT NOT NULL,
  deliveryCode TEXT,
  dueAt TEXT,
  createdAt TEXT NOT NULL,
  paidAt TEXT,
  deliveredAt TEXT
);
CREATE TABLE IF NOT EXISTS auctions (
  id TEXT PRIMARY KEY,
  seriesId TEXT NOT NULL,
  seriesName TEXT,
  cardCode TEXT NOT NULL DEFAULT '',
  ability INTEGER NOT NULL,
  advance INTEGER NOT NULL,
  enhance INTEGER NOT NULL,
  breakLevel INTEGER NOT NULL,
  specials TEXT NOT NULL DEFAULT '[]',
  addons TEXT NOT NULL DEFAULT '[]',
  faceValue REAL NOT NULL,
  imageDataUrl TEXT,
  aiVerified INTEGER NOT NULL DEFAULT 0,
  sellerId TEXT NOT NULL,
  startPrice REAL NOT NULL,
  minIncrement REAL NOT NULL,
  startAt TEXT NOT NULL,
  endAt TEXT NOT NULL,
  status TEXT NOT NULL,
  winnerId TEXT,
  createdAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS bids (
  id TEXT PRIMARY KEY,
  auctionId TEXT NOT NULL,
  userId TEXT NOT NULL,
  amount REAL NOT NULL,
  deposit REAL NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS mails (
  id TEXT PRIMARY KEY,
  toUserId TEXT NOT NULL,
  "from" TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  compensation REAL,
  read INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  tokenHash TEXT PRIMARY KEY,
  userId TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  expiresAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(userId);
CREATE INDEX IF NOT EXISTS idx_trades_seller ON trades(sellerId);
CREATE INDEX IF NOT EXISTS idx_trades_status ON trades(status);
CREATE INDEX IF NOT EXISTS idx_orders_buyer ON orders(buyerId);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_trade ON orders(tradeId);
CREATE INDEX IF NOT EXISTS idx_orders_auction ON orders(auctionId);
CREATE INDEX IF NOT EXISTS idx_bids_auction ON bids(auctionId);
CREATE INDEX IF NOT EXISTS idx_bids_user ON bids(userId);
CREATE INDEX IF NOT EXISTS idx_mails_to ON mails(toUserId);
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
`;

// JSON 字段：数组/对象存字符串，读取时还原。
// 键为 IAppState 的集合名（与 TABLE_BY_COLLECTION 的键一致）。
const JSON_FIELDS = {
  users: ['avatarDataUrl'],
  series: ['defaultImageDataUrl'],
  trades: ['specials', 'addons', 'imageDataUrl'],
  shopItems: ['imageDataUrl'],
  auctions: ['specials', 'addons', 'imageDataUrl'],
};

// 布尔字段：SQLite 没有布尔类型，用 0/1 存。
const BOOL_FIELDS = {
  shopItems: ['needDeliveryCode'],
  mails: ['read'],
  trades: ['aiVerified'],
  auctions: ['aiVerified'],
};

/**
 * 轻量迁移：为已存在的库补齐新版本新增的列。
 * CREATE TABLE IF NOT EXISTS 不会给旧表加列，因此必须显式 ALTER。
 * 每次启动都执行一次，已存在的列会被 SQLite 忽略。
 */
const MIGRATIONS = [
  { table: 'series', column: 'year', ddl: 'ALTER TABLE series ADD COLUMN year TEXT' },
  { table: 'trades', column: 'aiVerified', ddl: 'ALTER TABLE trades ADD COLUMN aiVerified INTEGER NOT NULL DEFAULT 0' },
  { table: 'auctions', column: 'aiVerified', ddl: 'ALTER TABLE auctions ADD COLUMN aiVerified INTEGER NOT NULL DEFAULT 0' },
  // 卡片代号：先补列，随后由 migrateCardCode 从旧编号里回填并删掉 codeName 列。
  { table: 'trades', column: 'cardCode', ddl: "ALTER TABLE trades ADD COLUMN cardCode TEXT NOT NULL DEFAULT ''" },
  { table: 'auctions', column: 'cardCode', ddl: "ALTER TABLE auctions ADD COLUMN cardCode TEXT NOT NULL DEFAULT ''" },
];

function runMigrations(db) {
  MIGRATIONS.forEach(({ table, column, ddl }) => {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!columns.length) return;
    if (columns.some((item) => item.name === column)) return;
    db.exec(ddl);
  });
}

/**
 * 卡片编号 → 卡片代号 的列迁移。
 *
 * 旧模型把「系列名-人员代号」（如 "2025周年庆-1"）整串存进 codeName 列；
 * 新模型拆成两个字段：seriesId（系列）+ cardCode（纯数字代号）。
 *
 * 存量库的 codeName 里后缀就是人员代号，所以按「取末尾一段数字」把它还原成代号，
 * 再把 codeName 列删掉 —— 留着它会让前端拿到一个语义已废弃的字段，
 * 也让「编号与系列对不上」的老问题继续藏着。
 *
 * 幂等：已迁移过的库既没有 codeName 列，也不会再执行任何语句。
 */
function migrateCardCode(db) {
  const tables = ['trades', 'auctions'];
  tables.forEach((table) => {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!columns.length) return;
    const names = columns.map((item) => item.name);
    if (!names.includes('codeName')) return;
    // 1) 从旧编号里提取末尾数字作为代号；提不出数字的留空，由用户补填。
    const rows = db.prepare(`SELECT id, codeName FROM ${table}`).all();
    const update = db.prepare(`UPDATE ${table} SET cardCode = ? WHERE id = ?`);
    rows.forEach((row) => {
      const code = String(row.codeName ?? '');
      const matched = code.match(/(\d+)\s*$/);
      update.run(matched ? matched[1] : '', row.id);
    });
    // 2) 删掉废弃列（SQLite 3.35+ 支持 DROP COLUMN，本机 3.51）。
    db.exec(`ALTER TABLE ${table} DROP COLUMN codeName`);
  });
}

// 表名与 IAppState 集合名的对应。
const TABLE_BY_COLLECTION = {
  users: 'users',
  series: 'series',
  trades: 'trades',
  shopCategories: 'shop_categories',
  shopItems: 'shop_items',
  orders: 'orders',
  auctions: 'auctions',
  bids: 'bids',
  mails: 'mails',
};


// 每张表允许写入的列（与 SCHEMA 一一对应）。
// insert/upsert 只写白名单内的列，实体里混入的额外字段不会拼进 SQL 列名。
const COLUMNS_BY_COLLECTION = {
  users: ['id', 'username', 'email', 'phone', 'role', 'vip', 'tb', 'avatarText', 'avatarDataUrl', 'loginPasswordHash', 'paymentPinHash', 'banUntil', 'lastCheckinDate', 'contact', 'createdAt'],
  series: ['id', 'name', 'year', 'defaultImageDataUrl'],
  trades: ['id', 'code', 'seriesId', 'seriesName', 'cardCode', 'ability', 'advance', 'enhance', 'breakLevel', 'specials', 'addons', 'faceValue', 'imageDataUrl', 'aiVerified', 'sellerId', 'buyerId', 'price', 'expectedReceive', 'delivery', 'contact', 'deliveryCode', 'status', 'createdAt', 'paidAt', 'soldAt'],
  shopCategories: ['id', 'name', 'sortOrder', 'createdAt'],
  shopItems: ['id', 'categoryId', 'name', 'description', 'price', 'stock', 'minVip', 'needDeliveryCode', 'limitType', 'limitCount', 'unlockItemId', 'unlockMinQuantity', 'offShelfDate', 'imageDataUrl', 'createdAt'],
  orders: ['id', 'code', 'type', 'buyerId', 'sellerId', 'itemId', 'tradeId', 'auctionId', 'name', 'quantity', 'amount', 'status', 'deliveryCode', 'dueAt', 'createdAt', 'paidAt', 'deliveredAt'],
  auctions: ['id', 'seriesId', 'seriesName', 'cardCode', 'ability', 'advance', 'enhance', 'breakLevel', 'specials', 'addons', 'faceValue', 'imageDataUrl', 'aiVerified', 'sellerId', 'startPrice', 'minIncrement', 'startAt', 'endAt', 'status', 'winnerId', 'createdAt'],
  bids: ['id', 'auctionId', 'userId', 'amount', 'deposit', 'createdAt'],
  mails: ['id', 'toUserId', 'from', 'title', 'body', 'compensation', 'read', 'createdAt'],
};

const COLLECTION_BY_TABLE = Object.fromEntries(
  Object.entries(TABLE_BY_COLLECTION).map(([collection, table]) => [table, collection]),
);

function encodeRow(collection, entity) {
  const row = {};
  const jsonFields = JSON_FIELDS[collection] ?? [];
  const boolFields = BOOL_FIELDS[collection] ?? [];
  const allowedColumns = COLUMNS_BY_COLLECTION[collection];
  Object.entries(entity).forEach(([key, value]) => {
    if (allowedColumns && !allowedColumns.includes(key)) return;
    if (value === undefined) {
      row[key] = null;
      return;
    }
    if (jsonFields.includes(key)) {
      row[key] = typeof value === 'string' ? value : JSON.stringify(value);
      return;
    }
    if (boolFields.includes(key)) {
      row[key] = value ? 1 : 0;
      return;
    }
    row[key] = value;
  });
  return row;
}

function decodeRow(collection, row) {
  const jsonFields = JSON_FIELDS[collection] ?? [];
  const boolFields = BOOL_FIELDS[collection] ?? [];
  const entity = {};
  Object.entries(row).forEach(([key, value]) => {
    if (jsonFields.includes(key)) {
      if (value === null || value === undefined) {
        entity[key] = undefined;
        return;
      }
      try {
        entity[key] = JSON.parse(String(value));
      } catch {
        entity[key] = value;
      }
      return;
    }
    if (boolFields.includes(key)) {
      entity[key] = Boolean(value);
      return;
    }
    entity[key] = value === null && key !== 'id' ? undefined : value;
  });
  return entity;
}

/**
 * 商城限购方式迁移。
 *
 * 旧模型把「前置商品解锁」当成一种限购方式（limitType='unlock_required'），
 * 但那会导致 limitCount 完全不参与校验（解锁分支会整段跳过限购判断）。
 * 新模型把两者拆开：
 *   - limitType 只描述数量口径：none(不限购) / total / weekly / monthly / yearly；
 *   - unlockItemId 单独表示前置商品，填了才需要激活。
 *
 * 因此存量 'unlock_required' 商品统一迁到 'total'（保留原 limitCount 作为累计限购），
 * 并保留 unlockItemId / unlockMinQuantity —— 前置激活语义不变。
 * 幂等：只处理仍等于 'unlock_required' 的行。
 */
function migrateShopLimitTypes(db) {
  db.prepare(
    "UPDATE shop_items SET limitType = 'total' WHERE limitType = 'unlock_required'",
  ).run();
}

export class Store {
  constructor(dbPath = process.env.TWT_DB_PATH || DEFAULT_DB_PATH) {
    const resolved = path.resolve(dbPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    this.dbPath = resolved;
    this.db = new DatabaseSync(resolved);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec(SCHEMA);
    // 旧库补列：保证新版本新增的字段在存量数据上也可用。
    runMigrations(this.db);
    // 卡片编号拆分为「系列 + 代号」：回填 cardCode 并删除废弃的 codeName 列。
    migrateCardCode(this.db);
    // 注：不再把演示账号密码迁移为任何已知口令；存量库若仍在使用旧演示口令，
    // 需由管理员登录后在个人设置中修改（见同步说明）。
    // 限购方式拆分为「数量口径 + 前置商品」，迁移存量 unlock_required 行。
    migrateShopLimitTypes(this.db);
  }

  get path() {
    return this.dbPath;
  }

  close() {
    this.db.close();
  }

  /** 数据库是否已有业务数据（用于决定是否灌入种子数据）。 */
  isEmpty() {
    const row = this.db.prepare('SELECT COUNT(*) AS total FROM users').get();
    return Number(row.total) === 0;
  }

  /** 读取一项设置（识别 API 配置等）。 */
  readSetting(key) {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    if (!row) return null;
    try {
      return JSON.parse(row.value);
    } catch {
      return row.value;
    }
  }

  /** 写入一项设置。 */
  writeSetting(key, value) {
    this.db.prepare(
      'INSERT INTO settings (key, value, updatedAt) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt',
    ).run(key, JSON.stringify(value), new Date().toISOString());
  }

  /** 读取所有设置。 */
  readSettings() {
    const rows = this.db.prepare('SELECT key, value FROM settings').all();
    const settings = {};
    rows.forEach((row) => {
      try {
        settings[row.key] = JSON.parse(row.value);
      } catch {
        settings[row.key] = row.value;
      }
    });
    return settings;
  }

  /** 读取完整业务状态（不含会话态 currentUserId）。 */
  readState() {
    const state = { version: 1, currentUserId: '' };
    STATE_COLLECTIONS.forEach((collection) => {
      const table = TABLE_BY_COLLECTION[collection];
      const rows = this.db.prepare(`SELECT * FROM ${table}`).all();
      state[collection] = rows.map((row) => decodeRow(collection, row));
    });
    return applyOverdueBans(state);
  }

  /**
   * 用整份状态覆盖数据库（事务内完成）。
   *
   * 覆盖前先自动备份 —— 整表 DELETE 是不可逆的，
   * 万一重置的是正在用的库，事后能靠备份捞回数据。
   */
  writeState(state) {
    this.backupBeforeOverwrite();
    this.transaction(() => {
      // 整库覆盖（重置）后旧会话全部失效，避免旧 token 指向新库用户。
      this.db.prepare('DELETE FROM sessions').run();
      STATE_COLLECTIONS.forEach((collection) => {
        const table = TABLE_BY_COLLECTION[collection];
        this.db.prepare(`DELETE FROM ${table}`).run();
        const entities = state[collection] ?? [];
        entities.forEach((entity) => {
          this.insertRow(collection, table, entity);
        });
      });
    });
  }

  /**
   * 覆盖前把当前库快照到 api-server/data/backups/。
   * 保留最近 BACKUP_KEEP 份，超出的自动清理。
   */
  backupBeforeOverwrite() {
    try {
      const dir = path.join(path.dirname(this.dbPath), 'backups');
      fs.mkdirSync(dir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const target = path.join(dir, `twtcards-${stamp}.db`);
      // 先把 WAL 内容合并进主库，保证备份是自洽快照。
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      fs.copyFileSync(this.dbPath, target);
      const files = fs.readdirSync(dir)
        .filter((f) => f.startsWith('twtcards-') && f.endsWith('.db'))
        .sort()
        .reverse();
      files.slice(BACKUP_KEEP).forEach((f) => {
        try { fs.unlinkSync(path.join(dir, f)); } catch { /* 忽略清理失败 */ }
      });
      console.log(`[db] 覆盖前已备份：${target}`);
    } catch (error) {
      // 备份失败不能阻断主流程，但要留下痕迹。
      console.warn('[db] 覆盖前备份失败：', error.message);
    }
  }

  /** 应用增量补丁（自开事务）。 */
  applyPatches(patches) {
    this.transaction(() => this.applyPatchesInline(patches));
  }

  /** 应用增量补丁（不另开事务，供外层事务复用）。 */
  applyPatchesInline(patches) {
    Object.entries(patches).forEach(([collection, patch]) => {
      if (!patch) return;
      const table = TABLE_BY_COLLECTION[collection];
      if (!table) return;
      patch.remove.forEach((id) => {
        this.db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
      });
      patch.upsert.forEach((entity) => {
        this.upsertRow(collection, table, entity);
      });
    });
  }

  insertRow(collection, table, entity) {
    const row = encodeRow(collection, entity);
    const columns = Object.keys(row);
    if (!columns.length) return;
    const sql = `INSERT INTO ${table} (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`;
    this.db.prepare(sql).run(...columns.map((c) => normalizeValue(row[c])));
  }

  upsertRow(collection, table, entity) {
    const row = encodeRow(collection, entity);
    const columns = Object.keys(row);
    if (!columns.length) return;
    const sql = `INSERT INTO ${table} (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${columns.map(() => '?').join(', ')}) `
      + `ON CONFLICT(id) DO UPDATE SET ${columns.filter((c) => c !== 'id').map((c) => `"${c}" = excluded."${c}"`).join(', ')}`;
    this.db.prepare(sql).run(...columns.map((c) => normalizeValue(row[c])));
  }

  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // 回滚失败时保留原始错误。
      }
      throw error;
    }
  }


  /** 签发会话：只把 token 的 SHA-256 哈希落库，明文只返回给登录者一次。 */
  createSession(userId) {
    const token = createOpaqueToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
    this.db.prepare('DELETE FROM sessions WHERE expiresAt <= ?').run(now.toISOString());
    this.db.prepare('INSERT INTO sessions (tokenHash, userId, createdAt, expiresAt) VALUES (?, ?, ?, ?)')
      .run(hashToken(token), userId, now.toISOString(), expiresAt.toISOString());
    return { token, expiresAt: expiresAt.toISOString() };
  }

  /** 按 token 查会话用户 id；过期会话顺手删除。 */
  getSessionUserId(token) {
    if (!token) return null;
    const tokenHash = hashToken(token);
    const row = this.db.prepare('SELECT userId, expiresAt FROM sessions WHERE tokenHash = ?').get(tokenHash);
    if (!row) return null;
    if (new Date(row.expiresAt).getTime() <= Date.now()) {
      this.db.prepare('DELETE FROM sessions WHERE tokenHash = ?').run(tokenHash);
      return null;
    }
    return row.userId;
  }

  deleteSession(token) {
    if (!token) return;
    this.db.prepare('DELETE FROM sessions WHERE tokenHash = ?').run(hashToken(token));
  }

  /** 改密码/删号/封号后吊销该用户全部会话（可保留当前会话）。 */
  deleteUserSessions(userId, exceptToken = '') {
    if (exceptToken) {
      this.db.prepare('DELETE FROM sessions WHERE userId = ? AND tokenHash <> ?').run(userId, hashToken(exceptToken));
    } else {
      this.db.prepare('DELETE FROM sessions WHERE userId = ?').run(userId);
    }
  }

  /**
   * 在事务里执行一条业务命令：读当前状态 → 应用命令 → 写回 → 返回增量。
   * BEGIN IMMEDIATE 保证并发命令串行执行，不会出现「后写的覆盖先写的」。
   */
  runCommand(apply) {
    return this.transaction(() => {
      const before = this.readState();
      const outcome = apply(before);
      if (!outcome.ok) {
        return { ok: false, error: outcome.error, result: outcome.result, patches: {}, state: before };
      }
      const after = outcome.state;
      const patches = diffState(before, after);
      this.applyPatchesInline(patches);
      return { ok: true, result: outcome.result, patches, state: after };
    });
  }
}

function normalizeValue(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') return value;
  if (typeof value === 'bigint') return value;
  if (value instanceof Uint8Array) return value;
  return JSON.stringify(value);
}

export { TABLE_BY_COLLECTION, COLLECTION_BY_TABLE };
