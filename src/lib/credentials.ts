// 凭证哈希策略（共享层）。
//
// 背景：本文件属于 src/lib/domain.ts 的依赖链，会被打进浏览器 bundle，
// 因此绝不能直接 import 'node:crypto'。但密码哈希又必须在服务端用
// scrypt 这类慢哈希，否则 FNV-1a 的 32 位输出可被瞬间穷举（支付密码只有
// 6 位数字，100 万种组合，彩虹表秒破）。
//
// 解法：这里只定义「策略接口 + 一份可运行的兜底实现」，
// 服务端启动时通过 installCredentialHasher() 注入 scrypt 实现，
// 前端则永远用兜底的 simpleHash —— 前端根本不需要算哈希，
// 因为登录校验已整体移到服务端（见 domain.ts 的 verifyLogin）。

import { simpleHash } from './twt.ts';

export type ICredentialHasher = (plain: string) => string;
export type ICredentialVerifier = (plain: string, stored?: string | null) => boolean;
/** 该存量哈希是否需要升级为当前算法（legacy 弱哈希返回 true）。 */
export type ICredentialUpgradeCheck = (stored?: string | null) => boolean;

interface ICredentialStrategy {
  hash: ICredentialHasher;
  verify: ICredentialVerifier;
  needsUpgrade: ICredentialUpgradeCheck;
}

/**
 * 兜底策略：与历史数据保持一致（8位十六进制 FNV-1a）。
 * 存在的意义有二：
 *   1. 浏览器侧 import 本文件时不会崩；
 *   2. 老库里已存的哈希仍能被服务端 verifier 的 legacy 分支识别。
 */
const FALLBACK: ICredentialStrategy = {
  hash: (plain) => simpleHash(plain),
  verify: (plain, stored) => Boolean(stored && simpleHash(plain) === stored),
  // 前端不使用该路径，返回 false 避免误触发重哈希。
  needsUpgrade: () => false,
};

let strategy: ICredentialStrategy = FALLBACK;

/** 服务端启动时注入真实的慢哈希实现。 */
export function installCredentialHasher(next: ICredentialStrategy): void {
  strategy = {
    hash: next.hash,
    // 服务端注入的 verifier 需自行兼容 legacy 哈希，否则存量账号会集体登不上。
    verify: next.verify,
    needsUpgrade: next.needsUpgrade,
  };
}

/** 当前使用的哈希策略（测试与诊断用）。 */
export function getCredentialStrategy(): ICredentialStrategy {
  return strategy;
}

/** 计算凭证哈希。服务端走 scrypt，前端走 simpleHash。 */
export function hashSecret(plain: string): string {
  return strategy.hash(plain);
}

/** 校验凭证。 */
export function verifySecret(plain: string, stored?: string | null): boolean {
  return strategy.verify(plain, stored);
}

/** 存量哈希是否需要升级（登录成功后调用，实现无感迁移）。 */
export function secretNeedsUpgrade(stored?: string | null): boolean {
  return strategy.needsUpgrade(stored);
}