// SSE 广播中心：把服务端产生的增量补丁实时推给所有已连接的客户端。
//
// 为什么需要它：命令总线返回的补丁只回给「发起命令的那一个客户端」。
// 在此之前，A 浏览器下单后 B 浏览器的页面毫不知情（只能手动刷新），
// 这套「增量同步」实际退化成了单端回显。加上广播后，
// 任意端的写操作都会让其他端在同一秒内看到一致的余额与库存。
//
// 设计取舍：
//   - 选SSE 而非 WebSocket：本项目是纯 HTTP + JSON，无需双向通道；
//     SSE 基于普通 HTTP，浏览器自带断线重连，零依赖实现。
//   - 只广播补丁不广播全量：带宽与 diffState 的语义保持一致。
//   - 保留 HTTP 响应里的补丁：发起端不必等 SSE 也能立刻更新，手感更直接。

/** 心跳间隔：穿过反向代理时防止空闲连接被回收。 */
const HEARTBEAT_MS = 25000;

let nextId = 1;
/** @type {Set<{id: number, write: (event: string, data: unknown) => void, close: () => void}>} */
const subscribers = new Set();
/** @type {NodeJS.Timeout | null} */
let heartbeat = null;

function ensureHeartbeat() {
  if (heartbeat) return;
  heartbeat = setInterval(() => {
    // 用真正的 SSE 注释行做心跳：以冒号开头，浏览器不会把它派发给事件处理器。
    subscribers.forEach((subscriber) => {
      try {
        if (subscriber.comment) subscriber.comment('ping');
        else subscriber.write(':ping', Date.now());
      } catch {
        subscribers.delete(subscriber);
      }
    });
  }, HEARTBEAT_MS);
  // 心跳不应拖住进程退出。
  heartbeat.unref?.();
}

function stopHeartbeatIfIdle() {
  if (subscribers.size > 0 || !heartbeat) return;
  clearInterval(heartbeat);
  heartbeat = null;
}

/** 新增一个订阅者，返回取消订阅函数。 */
export function addSubscriber(subscriber) {
  const entry = { id: nextId++, write: subscriber.write, comment: subscriber.comment, close: subscriber.close };
  subscribers.add(entry);
  ensureHeartbeat();
  return () => {
    subscribers.delete(entry);
    stopHeartbeatIfIdle();
  };
}

/** 当前在线连接数（/health 与测试用）。 */
export function subscriberCount() {
  return subscribers.size;
}

/**
 * 广播一次增量补丁。
 * 单个连接写失败只摘除该连接，不影响其他订阅者。
 */
export function broadcastPatches(patches, meta) {
  if (subscribers.size === 0) return;
  const payload = { patches, origin: meta?.origin ?? '' };
  subscribers.forEach((subscriber) => {
    try {
      subscriber.write('patches', payload);
    } catch {
      subscribers.delete(subscriber);
    }
  });
}

/** 广播一条全量重置通知：客户端需要整体替换本地状态。 */
export function broadcastReset() {
  subscribers.forEach((subscriber) => {
    try {
      subscriber.write('reset', { at: Date.now() });
    } catch {
      subscribers.delete(subscriber);
    }
  });
}

/** 测试用：清空所有订阅者。 */
export function clearSubscribers() {
  subscribers.clear();
  stopHeartbeatIfIdle();
}