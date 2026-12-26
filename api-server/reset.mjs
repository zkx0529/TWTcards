// 重置数据库为初始演示数据。
//
// 用法：npm run db:reset            # 交互确认后重置
//       npm run db:reset -- --force # 跳过确认（非交互环境用）
// 数据库文件默认在 api-server/data/twtcards.db，可用 TWT_DB_PATH 覆盖。
//
// 安全措施：
//   1. 覆盖前自动备份到 api-server/data/backups/（由 Store.writeState 负责）
//   2. 库非空时要求交互确认，避免手滑清空正在用的数据
//   3. 删库重建的兜底分支也会先备份
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { Store, DEFAULT_DB_PATH } from './db.mjs';
import { createSeedStateWithCredentials } from '../src/lib/seedData.ts';

const dbPath = path.resolve(process.env.TWT_DB_PATH || DEFAULT_DB_PATH);
const force = process.argv.includes('--force');

/** 统计库里已有多少业务数据（用于判断是否需要确认）。 */
function countRows(file) {
  try {
    const store = new Store(file);
    const state = store.readState();
    store.close();
    return Object.entries(state)
      .filter(([key, value]) => Array.isArray(value))
      .reduce((sum, [key, value]) => sum + value.length, 0);
  } catch {
    return 0;
  }
}

async function confirm(question) {
  if (force) return true;
  if (!process.stdin.isTTY) {
    console.error('非交互环境下需显式加 --force 才会执行重置。');
    return false;
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise((resolve) => rl.question(question, resolve));
  rl.close();
  return answer.trim().toLowerCase() === 'y' || answer.trim() === 'yes';
}


function seedAndPrint(store) {
  const { state, credentials } = createSeedStateWithCredentials({
    adminPassword: process.env.TWT_SEED_ADMIN_PASSWORD || undefined,
    demoPassword: process.env.TWT_SEED_DEMO_PASSWORD || undefined,
    paymentPin: process.env.TWT_SEED_PAYMENT_PIN || undefined,
  });
  store.writeState(state);
  console.log('初始账号凭证（仅打印这一次，请妥善保存并尽快改密）：');
  credentials.forEach((item) => {
    console.log(`  ${item.username}  登录密码=${item.password}  支付密码=${item.paymentPin}`);
  });
}

if (fs.existsSync(dbPath)) {
  const rows = countRows(dbPath);
  if (rows > 0) {
    console.log(`目标库：${dbPath}`);
    console.log(`当前含 ${rows} 行业务数据，重置后将被演示数据替换。`);
    if (!await confirm('确认重置？输入 y 继续：')) {
      console.log('已取消。');
      process.exit(0);
    }
  }

  try {
    const store = new Store(dbPath);
    seedAndPrint(store);
    store.close();
    console.log(`已重置演示数据：${dbPath}`);
    process.exit(0);
  } catch (error) {
    console.error('重置失败，删除数据库文件后重建：', error.message);
  }

  // 兜底删库重建：先把原库备份下来，避免删完就找不回来。
  try {
    const backupDir = path.join(path.dirname(dbPath), 'backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.copyFileSync(dbPath, path.join(backupDir, `twtcards-${stamp}.db`));
    console.log(`原库已备份到 ${backupDir}`);
  } catch (error) {
    console.warn('备份失败，仍继续重建：', error.message);
  }
  try {
    fs.rmSync(dbPath, { force: true });
    fs.rmSync(`${dbPath}-wal`, { force: true });
    fs.rmSync(`${dbPath}-shm`, { force: true });
  } catch {
    // 忽略删除失败。
  }
}

const store = new Store(dbPath);
seedAndPrint(store);
store.close();
console.log(`已重建演示数据：${dbPath}`);
