// 启动一个隔离的 API 实例供 e2e 测试使用。
//
// 为什么需要它：
//   e2e 脚本需要 POST /api/reset 把库重置成种子数据。
//   这个动作会 DELETE 全部业务表 —— 如果目标是开发库，真实数据就没了
//   （2026-10-30 事故就是这么发生的）。
//
// 所以这里起一个「一次性」的实例：
//   - 独立端口（默认 8899，可用 PORT 覆盖）
//   - 独立数据库文件（默认 .tmp-e2e/api.db，可用 TWT_DB_PATH 覆盖）
//   - 开启 TWT_ALLOW_RESET=1，允许测试调 /api/reset
//   - 进程退出时自动删掉临时库
//
// 用法：
//   node scripts/start-test-api.mjs            # 前台跑，Ctrl+C 退出
//   node scripts/start-test-api.mjs --keep     # 保留临时库（调试用）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const keep = process.argv.includes('--keep');
const port = process.env.PORT || '8899';
const dbPath = path.resolve(process.env.TWT_DB_PATH || '.tmp-e2e/api.db');
const dbDir = path.dirname(dbPath);

fs.mkdirSync(dbDir, { recursive: true });

// 清掉上一轮的残留，保证每次都是干净的种子库。
for (const suffix of ['', '-wal', '-shm']) {
  fs.rmSync(`${dbPath}${suffix}`, { force: true });
}

const child = spawn(
  process.execPath,
  ['--experimental-strip-types', path.resolve('api-server/server.mjs')],
  {
    env: {
      ...process.env,
      PORT: port,
      TWT_DB_PATH: dbPath,
      TWT_ALLOW_RESET: '1',
      TWT_RESET_TOKEN: process.env.TWT_RESET_TOKEN || 'twt-test-reset-token',
      TWT_SEED_ADMIN_PASSWORD: process.env.TWT_SEED_ADMIN_PASSWORD || 'test-admin-password',
      TWT_SEED_DEMO_PASSWORD: process.env.TWT_SEED_DEMO_PASSWORD || 'test-demo-password',
      TWT_SEED_PAYMENT_PIN: process.env.TWT_SEED_PAYMENT_PIN || '654321',
    },
    stdio: 'inherit',
  },
);

const cleanup = () => {
  if (keep) {
    console.log(`[test-api] 保留测试库：${dbPath}`);
  } else {
    for (const suffix of ['', '-wal', '-shm']) {
      fs.rmSync(`${dbPath}${suffix}`, { force: true });
    }
    console.log('[test-api] 已清理临时库');
  }
};

child.on('exit', (code) => {
  cleanup();
  process.exit(code ?? 0);
});

process.on('SIGINT', () => child.kill('SIGINT'));
process.on('SIGTERM', () => child.kill('SIGTERM'));

console.log(`[test-api] 隔离实例启动中：端口 ${port}，库 ${dbPath}`);
console.log(`[test-api] 前端请用 TWT_API_TARGET=http://127.0.0.1:${port} 指向它`);
