import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppContext, type IAppContextValue, type ISeriesBatchPayload } from './AppContext';
import {
  applyPatches,
  fetchState,
  getSessionToken,
  loginRequest,
  logoutRequest,
  pingServer,
  resetServerState,
  sendCommand,
  subscribeEvents,
} from '@/lib/api';
import { getAuctionStatus } from '@/lib/domain';
import { loadSession, saveSession } from '@/lib/seed';
import { Toaster } from '@/components/ui/sonner';
import type { IAppState, IUser, IVerifyResult } from '@/lib/types';
import { todayLocalDate } from '@/lib/twt';
import { toast } from 'sonner';

const EMPTY_STATE: IAppState = {
  version: 1,
  currentUserId: '',
  users: [],
  series: [],
  trades: [],
  shopCategories: [],
  shopItems: [],
  orders: [],
  auctions: [],
  bids: [],
  mails: [],
};

/**
 * 全局业务状态容器。
 *
 * 与改造前最大的不同：所有写操作都通过服务端命令完成，
 * 余额扣减、库存扣减、出价校验都在后端事务里结算，
 * 因此多标签页、多浏览器同时操作也不会互相覆盖。
 */
export function AppProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<IAppState>(EMPTY_STATE);
  const [ready, setReady] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [liveSync, setLiveSync] = useState(false);
  const [sessionUserId, setSessionUserId] = useState<string>(() => loadSession().currentUserId);
  // 命令串行化：多个命令排队执行，避免补丁乱序覆盖。
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const online = await pingServer();
      if (!online) {
        if (!cancelled) {
          setConnectionError('无法连接后端服务（127.0.0.1:8787）。请先运行 npm run api 启动数据库服务。');
          setReady(true);
        }
        return;
      }
      try {
        // 业务状态需登录后拉取；无会话 token 时直接进入登录页。
        if (getSessionToken()) {
          const loaded = await fetchState();
          if (cancelled) return;
          setState(loaded);
        } else {
          setSessionUserId('');
          saveSession({ currentUserId: '', sessionToken: '' });
        }
        setConnectionError(null);
      } catch (error) {
        // 会话过期/被吊销：清掉本地会话，引导重新登录。
        setSessionUserId('');
        saveSession({ currentUserId: '', sessionToken: '' });
        if (!cancelled) setConnectionError(error instanceof Error ? error.message : '加载业务数据失败');
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // 实时同步：其他客户端的写操作通过服务端事件流推来。
  // 没有这一段时，A 端下单后 B 端只能手动刷新才知道库存变了。
  useEffect(() => {
    if (!ready || !sessionUserId || !getSessionToken()) return undefined;
    return subscribeEvents({
      onPatches: (patches) => {
        // applyPatches 是按 id 覆盖的幂等操作，重复应用不会出错，
        // 因此无需区分补丁是自己发起的还是他人发起的。
        setState((previous) => applyPatches(previous, patches));
      },
      onReset: () => {
        void (async () => {
          try {
            const fresh = await fetchState();
            setState(fresh);
          } catch (error) {
            setConnectionError(error instanceof Error ? error.message : '同步失败');
          }
        })();
      },
      onStatus: setLiveSync,
    });
  }, [ready, sessionUserId]);

  // 数据尚未从后端加载完成时，用占位用户占位，避免各页面读取 currentUser.xxx 时报错。
  //
  // 关键：这里绝不回退到「数据库里的第一个用户」。
  // 旧实现用 state.users[0] 兜底，而种子数据里第一个用户恰好是 admin（V7），
  // 于是会话失效时界面会显示成「admin / V7」，同时命令仍以失效的 actorId 发出，
  // 服务端找不到该用户便返回「请先登录」—— 表现为「新建用户只显示 V7」与「管理员买不了」。
  /**
 * 有效会话用户：登录态指向的用户必须仍存在于数据库中。
 *
 * 旧实现用 state.users[0] 兜底，而种子数据里第一个用户恰好是 admin（V7），
 * 于是会话失效时界面会显示成「admin / V7」，同时命令仍以失效的 actorId 发出，
 * 服务端找不到该用户便返回「请先登录」—— 表现为「新建用户只显示 V7」与「管理员买不了」。
 * 现在改为：会话无效即视为未登录，由 UI 统一引导到登录页。
 */
const effectiveUserId = useMemo(() => {
  if (!sessionUserId) return '';
  if (state.users.length === 0) return sessionUserId;
  return state.users.some((user) => user.id === sessionUserId) ? sessionUserId : '';
}, [sessionUserId, state.users]);

const currentUser = useMemo<IUser>(() => {
  const matched = state.users.find((user) => user.id === effectiveUserId);
  if (matched) return matched;
  return {
    id: effectiveUserId,
    username: '',
    email: '',
    role: 'user',
    vip: 0,
    tb: 0,
    avatarText: '',
    createdAt: new Date(0).toISOString(),
  };
}, [effectiveUserId, state.users]);

  /** 提交一条命令到服务端，并把返回的增量合并进本地状态。 */
  const runCommand = useCallback(async <T,>(
    type: string,
    payload: Record<string, unknown> = {},
  ): Promise<{ ok: boolean; error?: string; result?: T }> => {
    // 未登录时直接拒绝，不再把空身份发给服务端换取一句「请先登录」。
    if (!effectiveUserId) {
      return { ok: false, error: '请先登录后再操作' };
    }
    const task = queue.current.then(async () => {
      try {
        const response = await sendCommand<T>(type, effectiveUserId, payload);
        setState((previous) => applyPatches(previous, response.patches));
        setConnectionError(null);
        return { ok: true, result: response.result };
      } catch (error) {
        const message = error instanceof Error ? error.message : '操作失败';
        // 409 是业务校验拒绝（余额不足等），不是连接故障，不应覆盖连接状态。
        if (!/余额不足|不可购买|不能|需要|必须|已存在|不存在|错误|已签到|不够|请先|超出|没有/.test(message)) {
          setConnectionError(message);
        }
        return { ok: false, error: message };
      }
    });
    queue.current = task.catch(() => undefined);
    return task;
  }, [effectiveUserId]);
  // 登录：密码发往服务端校验，本地不再比对任何哈希。
  // 后端 /api/state 已脱敏，前端根本拿不到 loginPasswordHash。
  const login: IAppContextValue['login'] = async (account, password) => {
    if (!account.trim()) return '请输入账号';
    if (!password) return '请输入密码';
    try {
      const { userId, sessionToken } = await loginRequest(account, password);
      saveSession({ currentUserId: userId, sessionToken });
      setSessionUserId(userId);
      setState(await fetchState());
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : '登录失败';
    }
  };

  // 注册与登录一样属于「尚未有身份」的操作，必须绕过 runCommand 的登录态校验，
// 直接以空 actorId 发往服务端（服务端已放行 register）。
const register: IAppContextValue['register'] = async (username, email, password) => {
    try {
      const response = await sendCommand<{ userId: string; sessionToken: string }>('register', '', { username, email, password });
      if (response.result?.userId && response.result.sessionToken) {
        saveSession({ currentUserId: response.result.userId, sessionToken: response.result.sessionToken });
        setSessionUserId(response.result.userId);
        setState(await fetchState());
      }
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : '注册失败';
    }
  };

  const logout = () => {
    void logoutRequest();
    setSessionUserId('');
    saveSession({ currentUserId: '', sessionToken: '' });
    setState(EMPTY_STATE);
  };

  const setPaymentPin: IAppContextValue['setPaymentPin'] = async (pin, confirm) => {
    if (!/^\d{6}$/.test(pin)) return '支付密码必须是 6 位数字';
    if (pin !== confirm) return '两次输入的支付密码不一致';
    const response = await runCommand('setPaymentPin', { pin, confirm });
    return response.ok ? null : response.error ?? '设置失败';
  };

  // 原密码校验同样交给服务端：前端已拿不到哈希，无法本地比对。
  const updateLoginPassword: IAppContextValue['updateLoginPassword'] = async (oldPassword, newPassword, confirm) => {
    if (newPassword.length < 6) return '新登录密码至少 6 位';
    if (newPassword !== confirm) return '两次输入的新登录密码不一致';
    const response = await runCommand('updateLoginPassword', { oldPassword, newPassword, confirm });
    return response.ok ? null : response.error ?? '修改失败';
  };

  const updateProfile: IAppContextValue['updateProfile'] = async (patch) => {
    const response = await runCommand('updateProfile', { patch });
    return response.ok ? null : response.error ?? '保存失败';
  };

  const checkIn: IAppContextValue['checkIn'] = async () => {
    const response = await runCommand('checkIn');
    return response.ok ? null : response.error ?? '签到失败';
  };

  const createTrade: IAppContextValue['createTrade'] = async (input) => {
    const response = await runCommand('createTrade', { input });
    return response.ok ? null : response.error ?? '发布失败';
  };

  const updateTrade: IAppContextValue['updateTrade'] = async (id, patch) => {
    const response = await runCommand('updateTrade', { id, patch });
    return response.ok ? null : response.error ?? '修改失败';
  };

  const cancelTrade: IAppContextValue['cancelTrade'] = async (id) => {
    const response = await runCommand('cancelTrade', { id });
    return response.ok ? null : response.error ?? '取消失败';
  };

  const buyTrade: IAppContextValue['buyTrade'] = async (id, method, pin) => {
    const response = await runCommand('buyTrade', { id, method, pin });
    return response.ok ? null : response.error ?? '购买失败';
  };

  const payOrder: IAppContextValue['payOrder'] = async (id, pin) => {
    const response = await runCommand('payOrder', { id, pin });
    return response.ok ? null : response.error ?? '付款失败';
  };

  const createShopItem: IAppContextValue['createShopItem'] = async (input) => {
    const response = await runCommand('createShopItem', { input });
    return response.ok ? null : response.error ?? '创建失败';
  };

  const updateShopItem: IAppContextValue['updateShopItem'] = async (id, patch) => {
    const response = await runCommand('updateShopItem', { id, patch });
    return response.ok ? null : response.error ?? '更新失败';
  };

  const deleteShopItem: IAppContextValue['deleteShopItem'] = async (id) => {
    const response = await runCommand('deleteShopItem', { id });
    return response.ok ? null : response.error ?? '删除失败';
  };

  const addCategory: IAppContextValue['addCategory'] = async (name, sortOrder) => {
    const response = await runCommand('addCategory', { name, sortOrder });
    return response.ok ? null : response.error ?? '新增失败';
  };

  const updateCategory: IAppContextValue['updateCategory'] = async (id, name, sortOrder) => {
    const response = await runCommand('updateCategory', { id, name, sortOrder });
    return response.ok ? null : response.error ?? '更新失败';
  };

  const deleteCategory: IAppContextValue['deleteCategory'] = async (id) => {
    const response = await runCommand('deleteCategory', { id });
    return response.ok ? null : response.error ?? '删除失败';
  };

  const buyShopItem: IAppContextValue['buyShopItem'] = async (id, quantity) => {
    const response = await runCommand('buyShopItem', { id, quantity });
    return response.ok ? null : response.error ?? '购买失败';
  };

  const refundOrder: IAppContextValue['refundOrder'] = async (id) => {
    const response = await runCommand('refundOrder', { id });
    return response.ok ? null : response.error ?? '退款失败';
  };

  const createAuction: IAppContextValue['createAuction'] = async (input) => {
    const response = await runCommand('createAuction', { input });
    return response.ok ? null : response.error ?? '发起失败';
  };

  const placeBid: IAppContextValue['placeBid'] = async (auctionId, amount, pin) => {
    const response = await runCommand('placeBid', { auctionId, amount, pin });
    return response.ok ? null : response.error ?? '出价失败';
  };

  const settleAuction: IAppContextValue['settleAuction'] = async (id) => {
    const response = await runCommand('settleAuction', { id });
    return response.ok ? null : response.error ?? '结算失败';
  };

  const cancelAuction: IAppContextValue['cancelAuction'] = async (id) => {
    const response = await runCommand('cancelAuction', { id });
    return response.ok ? null : response.error ?? '取消失败';
  };

  const sendMail: IAppContextValue['sendMail'] = async (targets, title, body, compensation = 0) => {
    // 数组形式表示「只发给部分用户」：传 toUserIds 白名单；
    // 'all' 与单个用户 ID 沿用原来的 toUserId 字段，兼容旧调用。
    const payload = Array.isArray(targets)
      ? { toUserIds: targets, title, body, compensation }
      : { toUserId: targets, title, body, compensation };
    const response = await runCommand('sendMail', payload);
    return response.ok ? null : response.error ?? '发送失败';
  };

  const markAllMailRead: IAppContextValue['markAllMailRead'] = async () => {
    await runCommand('markAllMailRead');
  };

  const markMailRead: IAppContextValue['markMailRead'] = async (id) => {
    const response = await runCommand('markMailRead', { id });
    return response.ok ? null : response.error ?? '操作失败';
  };

  const adminUpdateUser: IAppContextValue['adminUpdateUser'] = async (id, patch) => {
    const response = await runCommand('adminUpdateUser', { id, patch });
    return response.ok ? null : response.error ?? '更新失败';
  };

  const adminCreateUser: IAppContextValue['adminCreateUser'] = async (username, vip, tb, role, loginPassword, paymentPin) => {
    const response = await runCommand('adminCreateUser', { username, vip, tb, role, loginPassword, paymentPin });
    return response.ok ? null : response.error ?? '创建失败';
  };

  const adminDeleteUser: IAppContextValue['adminDeleteUser'] = async (id) => {
    const response = await runCommand('adminDeleteUser', { id });
    return response.ok ? null : response.error ?? '删除失败';
  };

  const adminBan: IAppContextValue['adminBan'] = async (id, days) => {
    const response = await runCommand('adminBan', { id, days });
    return response.ok ? null : response.error ?? '封禁失败';
  };

  const adminUnban: IAppContextValue['adminUnban'] = async (id) => {
    const response = await runCommand('adminUnban', { id });
    return response.ok ? null : response.error ?? '解封失败';
  };

  const createSeries: IAppContextValue['createSeries'] = async (name, defaultImageDataUrl, year) => {
    const response = await runCommand('createSeries', { name, defaultImageDataUrl, year });
    if (!response.ok) toast.error(response.error ?? '新增失败');
  };

  const createSeriesBatch: IAppContextValue['createSeriesBatch'] = async (names, year, defaultImageDataUrl) => {
    const response = await runCommand<ISeriesBatchPayload>('createSeriesBatch', { names, year, defaultImageDataUrl });
    if (!response.ok) {
      return { ok: false, message: response.error ?? '批量添加失败', created: [], skipped: [], year: '', total: 0 };
    }
    // 服务端把「新建」与「重名跳过」分开返回，界面照实提示，不把跳过的算成新增。
    const data = response.result;
    const created = data?.created ?? [];
    return {
      ok: true,
      message: '',
      created,
      skipped: data?.skipped ?? [],
      year: data?.year ?? '',
      total: data?.total ?? created.length,
    };
  };

  const updateSeries: IAppContextValue['updateSeries'] = async (id, patch) => {
    const response = await runCommand('updateSeries', { id, patch });
    return response.ok ? null : response.error ?? '更新失败';
  };

  const deleteSeries: IAppContextValue['deleteSeries'] = async (id) => {
    const response = await runCommand('deleteSeries', { id });
    return response.ok ? null : response.error ?? '删除失败';
  };

  const verifyCode: IAppContextValue['verifyCode'] = async (code) => {
    const response = await runCommand<IVerifyResult>('verifyCode', { code });
    if (!response.ok) return { ok: false, message: response.error ?? '核销失败' };
    return response.result ?? { ok: false, message: '未找到有效交付码，或该码已被使用' };
  };

  const resetDemo: IAppContextValue['resetDemo'] = async () => {
    try {
      await resetServerState();
      // 重置后旧会话失效，初始凭证在服务端控制台打印，需重新登录。
      setSessionUserId('');
      saveSession({ currentUserId: '', sessionToken: '' });
      setState(EMPTY_STATE);
      setConnectionError(null);
    } catch (error) {
      setConnectionError(error instanceof Error ? error.message : '重置失败');
      throw error;
    }
  };

  const exportData: IAppContextValue['exportData'] = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `twtcards-backup-${todayLocalDate()}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const value: IAppContextValue = {
    state: { ...state, currentUserId: sessionUserId },
    currentUser,
    ready,
    connectionError,
    liveSync,
    login,
    register,
    logout,
    setPaymentPin,
    updateLoginPassword,
    updateProfile,
    checkIn,
    createTrade,
    updateTrade,
    cancelTrade,
    buyTrade,
    payOrder,
    createShopItem,
    updateShopItem,
    deleteShopItem,
    addCategory,
    updateCategory,
    deleteCategory,
    buyShopItem,
    refundOrder,
    createAuction,
    placeBid,
    settleAuction,
    cancelAuction,
    getAuctionStatus,
    sendMail,
    markAllMailRead,
    markMailRead,
    adminUpdateUser,
    adminCreateUser,
    adminDeleteUser,
    adminBan,
    adminUnban,
    createSeries,
    createSeriesBatch,
    updateSeries,
    deleteSeries,
    verifyCode,
    resetDemo,
    exportData,
  };

  return (
    <AppContext.Provider value={value}>
      {/*
        Toaster 挂在 Provider 上而不是各页面：
        登录页走的是 Layout 之外的路由，旧实现把 Toaster 放在 Layout 里，
        导致登录失败时 toast 被丢弃、界面毫无反馈，表现为「点击登录没反应」（#21）。
      */}
      <Toaster />
      {ready ? children : (
        <div className="flex min-h-screen items-center justify-center bg-background text-foreground">
          <div className="text-center">
            <div className="text-lg font-bold">正在从数据库加载业务数据……</div>
            <p className="mt-2 text-sm text-muted-foreground">若长时间无响应，请确认后端服务已启动（npm run api）。</p>
          </div>
        </div>
      )}
    </AppContext.Provider>
  );
}
