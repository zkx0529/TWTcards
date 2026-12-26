// 服务端凭证哈希实现（Node 专属，不进浏览器 bundle）。
//
// 为什么不直接写在 src/lib/credentials.ts 里：
//   那个文件是共享规则层的依赖，会被打进前端 bundle，
//   在里面 import 'node:crypto' 会让浏览器构建失败。
//   所以共享层只定义策略接口，由本文件在服务端启动时注入。
//
// 为什么不用 simpleHash（FNV-1a）：
//   FNV-1a 输出仅 32 位，且无盐、无迭代，穷举成本几乎为零。
//   支付密码只有 6 位数字（10^6 种组合），彩虹表秒破 —— 属于真实可利用的弱点，
//   而不仅仅是「理论上不够强」。因此登录密码与支付密码统一改用 scrypt。
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { simpleHash } from '../src/lib/twt.ts';

/** scrypt 参数：N/r/p 取 OWASP 推荐的交互式登录档位。 */
const SCRYPT_COST = 16384;
const SCRYPT_BLOCK_SIZE = 8;
const SCRYPT_PARALLELISM = 1;
const KEY_LENGTH = 32;
const SALT_LENGTH = 16;

/** 存储格式：scrypt$N$r$p$salt$hash —— 自描述，便于日后调参而不破坏存量数据。 */
const PREFIX = 'scrypt';

function serialize(salt, hash) {
  return [
    PREFIX,
    SCRYPT_COST,
    SCRYPT_BLOCK_SIZE,
    SCRYPT_PARALLELISM,
    salt.toString('base64'),
    hash.toString('base64'),
  ].join('$');
}

function derive(password, salt, cost, blockSize, parallelism) {
  return scryptSync(password, salt, KEY_LENGTH, {
    N: cost,
    r: blockSize,
    p: parallelism,
    maxmem: 256 * 1024 * 1024,
  });
}

/** 判断是否为新版 scrypt 哈希；否则视为 legacy 的 8 位十六进制 FNV-1a。 */
function isScryptFormat(stored) {
  return stored.startsWith(`${PREFIX}$`);
}

/** 计算凭证哈希（每个账号独立随机盐）。 */
export function hashSecret(password) {
  const salt = randomBytes(SALT_LENGTH);
  return serialize(salt, derive(password, salt, SCRYPT_COST, SCRYPT_BLOCK_SIZE, SCRYPT_PARALLELISM));
}

/** 校验凭证：兼容 legacy FNV-1a，便于存量数据库平滑过渡。 */
export function verifySecret(password, stored) {
  if (!stored) return false;
  if (!isScryptFormat(stored)) {
    // 存量数据仍是 simpleHash。补齐到等长字节串才能用 timingSafeEqual。
    const legacy = Buffer.from(simpleHash(password).padEnd(KEY_LENGTH, '\0').slice(0, KEY_LENGTH));
    const expected = Buffer.from(String(stored).padEnd(KEY_LENGTH, '\0').slice(0, KEY_LENGTH));
    return legacy.length === expected.length && timingSafeEqual(legacy, expected);
  }
  const parts = stored.split('$');
  if (parts.length !== 6) return false;
  const [, costText, blockText, parallelText, saltText, hashText] = parts;
  const cost = Number(costText);
  const blockSize = Number(blockText);
  const parallelism = Number(parallelText);
  if (!Number.isInteger(cost) || !Number.isInteger(blockSize) || !Number.isInteger(parallelism)) return false;
  try {
    const salt = Buffer.from(saltText, 'base64');
    const expected = Buffer.from(hashText, 'base64');
    const actual = derive(password, salt, cost, blockSize, parallelism);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    // 参数非法或内存不足：判定为校验不通过，不让异常冒泡打断请求。
    return false;
  }
}

/**
 * 是否需要升级哈希格式。
 * legacy 账号登录成功后应重算为 scrypt，避免弱哈希长期留存。
 */
export function needsRehash(stored) {
  if (!stored) return false;
  return !isScryptFormat(stored);
}