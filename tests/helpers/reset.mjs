// 统一的「重置演示数据」调用封装。
//
// 为什么需要它：
//   /api/reset 会 DELETE 全部业务表再灌种子数据 —— 对正在用的开发库执行等于清空数据。
//   历史事故：2026-10-30 跑 e2e 脚本时默认打 8787（开发库），把真实数据全清了。
//
// 现在服务端有两道保险（见 api-server/server.mjs）：
//   1. 必须以 TWT_ALLOW_RESET=1 启动，否则 /api/reset 直接 403；
//   2. 必须带管理员会话与 X-TWT-Reset-Token 请求头。
//
// 所以测试必须：
//   - 指向隔离实例（TWT_API_VERIFY 指向测试专用 api-server），且
//   - 该实例以 TWT_ALLOW_RESET=1 启动，且
//   - 带上正确的 token。
//
// 本模块把这三点收拢到一处，避免每个脚本各写一遍、各漏一遍。

export const RESET_TOKEN = process.env.TWT_RESET_TOKEN || 'twt-reset';

/** 目标 API 地址。 */
export const API = process.env.TWT_API_VERIFY || 'http://127.0.0.1:8787';

/**
 * 重置演示数据。
 * @returns {Promise<{ok: boolean, error?: string}>}
 */
export async function resetDemoData(api = API) {
  const loginResponse = await fetch(`${api}/api/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'login',
      actorId: '',
      payload: { account: 'admin', password: process.env.TWT_SEED_ADMIN_PASSWORD || 'test-admin-password' },
    }),
  });
  const loginPayload = await loginResponse.json().catch(() => ({}));
  const sessionToken = loginPayload.data?.result?.sessionToken || '';
  const response = await fetch(`${api}/api/reset`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionToken}`,
      'X-TWT-Reset-Token': RESET_TOKEN,
    },
    body: '{}',
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.ok === false) {
    const error = payload.error || `HTTP ${response.status}`;
    throw new Error(
      `重置演示数据失败：${error}\n`
      + `提示：目标实例 ${api} 需要以 TWT_ALLOW_RESET=1 启动，`
      + `且须指向隔离库（不要对开发库 api-server/data/twtcards.db 执行）。`,
    );
  }
  return payload;
}
