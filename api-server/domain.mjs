// 后端领域适配层：把 HTTP 请求里的命令，接到共享业务规则上。
//
// 关键点：这里不重写任何业务规则，而是直接调用 src/lib/domain.ts ——
// 前后端共用同一份实现，避免「前端校验通过、后端却拒绝」这类不一致。
import { applyCommand, getAuctionStatus } from '../src/lib/domain.ts';

export { getAuctionStatus };

/**
 * 执行业务命令。规则校验全部在 domain.ts 内完成，
 * 服务端只负责提供权威状态、落库、并保证事务原子性。
 */
export function runBusinessCommand(state, command) {
  const result = applyCommand(state, command);
  return result;
}

export function validateCommand(payload) {
  if (!payload || typeof payload !== 'object') {
    return { error: '请求体必须是命令对象' };
  }
  const type = payload.type;
  if (typeof type !== 'string' || !type.length) {
    return { error: '缺少命令类型' };
  }
  const actorId = typeof payload.actorId === 'string' ? payload.actorId : '';
  // login / register 是仅有的两个不需要会话的命令：
  // 调用者此时还没有身份（登录）或正要创建身份（注册）。
  // 此前只豁免了 login，导致用户端注册恒定失败「缺少会话用户」。
  const ANONYMOUS_COMMANDS = new Set(['login', 'register']);
  if (!actorId && !ANONYMOUS_COMMANDS.has(type)) {
    return { error: '缺少会话用户' };
  }
  return { command: { type, actorId, payload: payload.payload ?? {} } };
}
