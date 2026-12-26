// 手动备份数据库。
//
// 用法：node scripts/backup-db.mjs [dbPath]
// 输出：api-server/data/backups/twtcards-<时间戳>.db
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dbPath = path.resolve(process.argv[2] || 'api-server/data/twtcards.db');
if (!fs.existsSync(dbPath)) {
  console.error(`数据库不存在：${dbPath}`);
  process.exit(1);
}

const dir = path.join(path.dirname(dbPath), 'backups');
fs.mkdirSync(dir, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const target = path.join(dir, `twtcards-${stamp}.db`);

// 先做 checkpoint，保证备份是自洽的完整快照。
const db = new DatabaseSync(dbPath);
try {
  db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
} catch (error) {
  console.warn('[backup] checkpoint 失败（继续，可能包含未合并的 WAL）：', error.message);
}
db.close();

fs.copyFileSync(dbPath, target);

const size = fs.statSync(target).size;
console.log(`已备份：${target}（${(size / 1024).toFixed(1)} KB）`);

// 列出现有备份，方便回滚时挑选。
const backups = fs.readdirSync(dir)
  .filter((f) => f.startsWith('twtcards-') && f.endsWith('.db'))
  .sort()
  .reverse();
console.log(`\n现有备份 ${backups.length} 份（最新在前）：`);
backups.slice(0, 10).forEach((f) => {
  const size = fs.statSync(path.join(dir, f)).size;
  console.log(`  ${f}  ${(size / 1024).toFixed(1)} KB`);
});
