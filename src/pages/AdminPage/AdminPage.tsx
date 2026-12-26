import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { NumberField } from '@/components/NumberField';
import { QrCodeImage } from '@/components/QrCodeImage';
import { QrScannerDialog } from '@/components/QrScannerDialog';
import { useApp } from '@/state/AppContext';
import type { ICardSeries, IOrder, IShopItem, IUser, ShopLimitType, VipLevel } from '@/lib/types';
import { cardTitle, formatDateTime, formatTbUnit, readFileAsDataUrl, shopLimitText, AUCTION_STATUS_TEXT, ORDER_TYPE_TEXT } from '@/lib/twt';
import { DEFAULT_RECOGNITION_SETTINGS, getRecognitionProvider, loadRecognitionSettings, RECOGNITION_PROVIDERS, saveRecognitionSettings, testRecognitionConnection } from '@/lib/recognition';
import { getOrderVerifyState, normalizeYear, parseSeriesNames } from '@/lib/domain';
import { toast } from 'sonner';
import { Camera } from 'lucide-react';

/** 表单字段容器：标签 + 控件 + 可选的辅助说明，保证每个输入框都有明确的中文含义。 */
function Field({ label, hint, children, className = '' }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={`grid gap-1.5 ${className}`}>
      <Label className="text-xs font-medium text-muted-foreground">{label}</Label>
      {children}
      {hint ? <p className="text-[11px] leading-tight text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

/** 列表表头，让下面每一行不再需要靠猜。 */
function RowHead({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`px-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground ${className}`}>{children}</div>;
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return <div className="rounded-xl bg-muted p-4"><div className="text-xs text-muted-foreground">{label}</div><div className="mt-1 text-2xl font-bold text-gold-300">{value}</div></div>;
}

const selectClass = 'h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm';

const VERIFY_STATE_TEXT = {
  pending: '待核销',
  verified: '已核销',
  none: '无需核销',
} as const;

export default function AdminPage() {
  const app = useApp();
  const { state, currentUser } = app;
  const [adminPin, setAdminPin] = useState('');
  const [unlocked, setUnlocked] = useState(currentUser.role === 'admin');
  const [code, setCode] = useState('');
  const [verifyResult, setVerifyResult] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [categoryName, setCategoryName] = useState('');
  const [editingCategory, setEditingCategory] = useState<{ id: string; name: string; sortOrder: number } | null>(null);
  const [mailTitle, setMailTitle] = useState('');
  const [mailBody, setMailBody] = useState('');
  const [compensation, setCompensation] = useState(0);
  // 收件人范围：'all' 全体用户；'selected' 只发给手动勾选的部分用户。
  const [mailScope, setMailScope] = useState<'all' | 'selected'>('all');
  const [mailSelectedIds, setMailSelectedIds] = useState<string[]>([]);
  const [mailUserQuery, setMailUserQuery] = useState('');
  const [mailVipFilter, setMailVipFilter] = useState<'all' | VipLevel>('all');
  const [exportStart, setExportStart] = useState('');
  const [exportEnd, setExportEnd] = useState('');
  const [newUser, setNewUser] = useState<{ username: string; vip: VipLevel; tb: number; role: IUser['role']; loginPassword: string; paymentPin: string }>({ username: '', vip: 0, tb: 0, role: 'user', loginPassword: '', paymentPin: '' });
  const [recognition, setRecognition] = useState(DEFAULT_RECOGNITION_SETTINGS);
  const [testingRecognition, setTestingRecognition] = useState(false);
  const [itemForm, setItemForm] = useState<Omit<IShopItem, 'id' | 'createdAt'>>({
    categoryId: state.shopCategories[0]?.id ?? '',
    name: '',
    description: '',
    imageDataUrl: '',
    price: 10000,
    stock: 100,
    minVip: 0,
    needDeliveryCode: true,
    limitType: 'total',
    limitCount: 99,
    unlockItemId: '',
    unlockMinQuantity: 1,
    offShelfDate: '',
  });
  // 卡面系列：按年度分组管理
  const [seriesYear, setSeriesYear] = useState('2025');
  const [seriesNames, setSeriesNames] = useState('');
  const [seriesImage, setSeriesImage] = useState('');
  const [seriesImageName, setSeriesImageName] = useState('');
  // 清除默认卡面图时用它重置原生 file input（Input 未转发 ref，只能靠 key 重建）。
  const [seriesFileKey, setSeriesFileKey] = useState(0);
  const [seriesDialogOpen, setSeriesDialogOpen] = useState(false);
  const [editingSeries, setEditingSeries] = useState<{ id: string; name: string; year: string } | null>(null);
  // 订单详情弹窗
  const [detailOrder, setDetailOrder] = useState<IOrder | null>(null);

  // 识别配置存在后端数据库，加载完成后回填表单。
  useEffect(() => {
    let cancelled = false;
    loadRecognitionSettings().then((settings) => {
      if (!cancelled) setRecognition(settings);
    });
    return () => { cancelled = true; };
  }, []);

  // 分类列表按排序号排列，便于运营核对。
  const categories = useMemo(
    () => [...state.shopCategories].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [state.shopCategories],
  );

  // 卡面系列按年度分组。
  const seriesByYear = useMemo(() => {
    const groups = new Map<string, ICardSeries[]>();
    state.series.forEach((item) => {
      const year = item.year || '未归类';
      const list = groups.get(year) ?? [];
      list.push(item);
      groups.set(year, list);
    });
    return [...groups.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [state.series]);

  const knownYears = useMemo(() => {
    const years = new Set<string>(state.series.map((item) => item.year).filter(Boolean) as string[]);
    years.add('2025');
    // 当前年份也要能选：管理员常常是给新一年度批量建系列。
    years.add(String(new Date().getFullYear()));
    return [...years].sort((a, b) => b.localeCompare(a));
  }, [state.series]);

  /**
   * 目标年度：留空表示「不归年度」（新系列归入「未归类」分组）；
   * 填了内容却解析不出 4 位年份算手误，提交时拦下，不静默塞进未归类。
   */
  const seriesTargetYear = useMemo(() => {
    const raw = seriesYear.trim();
    const year = normalizeYear(raw);
    return { raw, year, valid: !raw || Boolean(year) };
  }, [seriesYear]);

  /**
   * 批量添加预览：把「这批名称里哪些会新建、哪些已存在会被跳过」提前算出来。
   * 解析规则与服务端共用 parseSeriesNames，预览数量和实际落库数量必然一致。
   */
  const seriesBatchPreview = useMemo(() => {
    const parsed = parseSeriesNames(seriesNames);
    const existing = new Set(state.series.map((item) => item.name));
    return {
      total: parsed.length,
      fresh: parsed.filter((name) => !existing.has(name)),
      duplicates: parsed.filter((name) => existing.has(name)),
    };
  }, [seriesNames, state.series]);

  // 邮件收件人候选：按用户名/邮箱/ID 搜索 + 按 VIP 等级筛选。
  // 注意必须放在 early return 之前 —— Hook 的调用顺序不能随分支变化。
  const mailCandidates = useMemo(() => {
    const keyword = mailUserQuery.trim().toLowerCase();
    return state.users.filter((user) => {
      if (mailVipFilter !== 'all' && user.vip !== mailVipFilter) return false;
      if (!keyword) return true;
      return user.username.toLowerCase().includes(keyword)
        || (user.email || '').toLowerCase().includes(keyword)
        || user.id.toLowerCase().includes(keyword);
    });
  }, [state.users, mailUserQuery, mailVipFilter]);

  /**
   * 扫码核销：打开弹窗，由 QrScannerDialog 负责摄像头与解码。
   * 识别到内容后走与手动输入完全一致的核销流程。
   */
  const confirmScanCode = useCallback(async (scanned: string) => {
    setCode(scanned);
    setScannerOpen(false);
    const result = await app.verifyCode(scanned);
    setVerifyResult(result.message);
    if (result.ok) toast.success(result.message);
    else toast.error(result.message);
  }, [app]);

  if (currentUser.role !== 'admin') return <Navigate to="/" replace />;
  if (!unlocked) {
    return (
      <div className="mx-auto max-w-md pt-20">
        <Card>
          <CardHeader><CardTitle>后台管理</CardTitle><CardDescription>请输入后台密码（本地演示为 admin）</CardDescription></CardHeader>
          <CardContent className="space-y-3">
            <Field label="后台密码"><Input type="password" value={adminPin} onChange={(event) => setAdminPin(event.target.value)} placeholder="请输入后台密码" /></Field>
            <Button className="w-full" onClick={() => { if (adminPin === 'admin') setUnlocked(true); else toast.error('后台密码错误'); }}>进入后台</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const verify = async () => {
    const result = await app.verifyCode(code.trim());
    setVerifyResult(result.message);
    if (result.ok) toast.success(result.message);
    else toast.error(result.message);
  };

  /** 管理操作的统一出口：失败 toast 错误，成功可选 toast 提示。 */
  const adminAction = async (fn: () => Promise<string | null>, successText?: string) => {
    const error = await fn();
    if (error) toast.error(error);
    else if (successText) toast.success(successText);
  };

  const createUser = async () => {
    if (!newUser.username.trim()) {
      toast.error('请先填写用户名');
      return;
    }
    const error = await app.adminCreateUser(
      newUser.username.trim(),
      newUser.vip,
      newUser.tb,
      newUser.role,
      newUser.loginPassword,
      newUser.paymentPin,
    );
    if (error) {
      toast.error(error);
      return;
    }
    setNewUser({ username: '', vip: 0, tb: 0, role: 'user', loginPassword: '', paymentPin: '' });
    toast.success(`用户 ${newUser.username.trim()} 已创建，请把初始密码告知用户并提醒尽快修改`);
  };

  const addItem = async () => {
    if (!itemForm.name.trim()) {
      toast.error('请先填写商品名');
      return;
    }
    const error = await app.createShopItem({ ...itemForm, categoryId: itemForm.categoryId || state.shopCategories[0]?.id || '', unlockItemId: itemForm.unlockItemId || undefined, offShelfDate: itemForm.offShelfDate || null });
    if (error) {
      toast.error(error);
      return;
    }
    toast.success('商品已创建');
    setItemForm({ ...itemForm, name: '', description: '', imageDataUrl: '' });
  };

  const sendMailToTargets = async () => {
    if (!mailTitle.trim() && !mailBody.trim()) {
      toast.error('请至少填写标题或正文');
      return;
    }
    if (mailScope === 'selected' && mailSelectedIds.length === 0) {
      toast.error('请至少选择一位收件人');
      return;
    }
    const targets = mailScope === 'all' ? 'all' : mailSelectedIds;
    const error = await app.sendMail(targets, mailTitle, mailBody, compensation);
    if (error) {
      toast.error(error);
      return;
    }
    const count = mailScope === 'all' ? state.users.length : mailSelectedIds.length;
    setMailTitle('');
    setMailBody('');
    setCompensation(0);
    setMailSelectedIds([]);
    toast.success(`已发送给 ${count} 位用户`);
  };

  const toggleMailUser = (userId: string) => {
    setMailSelectedIds((previous) => (
      previous.includes(userId) ? previous.filter((id) => id !== userId) : [...previous, userId]
    ));
  };

  const selectAllMailCandidates = () => {
    setMailSelectedIds((previous) => [...new Set([...previous, ...mailCandidates.map((user) => user.id)])]);
  };

  // 限购与前置商品是两个独立维度：
  //   - 不限购（none）时限购数量不生效；
  //   - 前置商品 ID 填了才需要激活，件数输入框才可编辑。
  const isUnlimited = itemForm.limitType === 'none';
  const hasUnlockItem = Boolean(itemForm.unlockItemId.trim());

  const exportTradesCsv = () => {
    const start = exportStart ? new Date(exportStart).getTime() : null;
    const end = exportEnd ? new Date(`${exportEnd}T23:59:59`).getTime() : null;
    const filtered = state.trades.filter((trade) => {
      const time = new Date(trade.createdAt).getTime();
      return (start === null || time >= start) && (end === null || time <= end);
    });
    const header = ['交易编号', '系列', '卡片代号', '卖家', '买家', '状态', '价格', '卡面价值', '发布时间', '成交时间'];
    const rows = filtered.map((trade) => [
      trade.id,
      // seriesName 很少被赋值，导出按 seriesId 反查系列名，保证列有值。
      trade.seriesName || state.series.find((series) => series.id === trade.seriesId)?.name || '',
      trade.cardCode,
      state.users.find((user) => user.id === trade.sellerId)?.username ?? '',
      state.users.find((user) => user.id === trade.buyerId)?.username ?? '',
      trade.status, trade.price, trade.faceValue, trade.createdAt, trade.soldAt ?? '',
    ]);
    if (!rows.length) {
      toast.error('所选时间段没有交易记录');
      return;
    }
    const csv = [header, ...rows].map((row) => row.map((value) => `"${String(value).replaceAll('"', '""')}"`).join(',')).join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `TWTcards交易记录-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border bg-card p-6">
        <h1 className="text-3xl font-black text-gold-300">后台管理</h1>
        <p className="mt-2 text-sm text-muted-foreground">独立管理后台：用户、商城、卡面系列、邮件、核销、拍卖结算与识别 API 配置。与用户端共享同一个后端数据库，无需用户端页面保持打开。</p>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="注册用户数（人）" value={state.users.length} />
        <Stat label="在售交易数（张）" value={state.trades.filter((item) => item.status === 'on_sale').length} />
        <Stat label="订单总数（笔）" value={state.orders.length} />
        <Stat label="拍卖总数（场）" value={state.auctions.length} />
        <Stat label="商城商品数（件）" value={state.shopItems.length} />
      </div>
      <Tabs defaultValue="users">
        <TabsList className="h-auto flex-wrap">
          <TabsTrigger value="users">用户</TabsTrigger>
          <TabsTrigger value="mail">邮件</TabsTrigger>
          <TabsTrigger value="shop">商城</TabsTrigger>
          <TabsTrigger value="series">系列</TabsTrigger>
          <TabsTrigger value="verify">核销</TabsTrigger>
          <TabsTrigger value="orders">订单/交易</TabsTrigger>
          <TabsTrigger value="api">识别 API</TabsTrigger>
        </TabsList>

        <TabsContent value="users" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">新建用户</CardTitle>
              <CardDescription>手动开户并直接设定初始 VIP 等级与 TB 余额，并指定登录密码与支付密码，用户无需注册即可登录。</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              <Field label="用户名（登录名）" hint="用于登录的唯一名称">
                <Input placeholder="例如 alice" value={newUser.username} onChange={(event) => setNewUser({ ...newUser, username: event.target.value })} />
              </Field>
              <Field label="VIP 等级（0-7）" hint="决定卖家到手比例，V7 最高 90%">
                <NumberField
                  aria-label="VIP 等级"
                  min={0}
                  max={7}
                  placeholder="VIP 等级"
                  value={newUser.vip}
                  onChange={(vip) => setNewUser({ ...newUser, vip: vip as VipLevel })}
                />
              </Field>
              <Field label="初始 TB 余额" hint="账户内可用的虚拟货币，单位 TB">
                <NumberField
                  aria-label="初始 TB 余额"
                  min={0}
                  placeholder="TB 余额"
                  value={newUser.tb}
                  onChange={(tb) => setNewUser({ ...newUser, tb })}
                />
              </Field>
              <Field label="登录密码" hint="至少 6 位；用户登录账号时使用">
                <Input
                  type="text"
                  placeholder="初始登录密码"
                  value={newUser.loginPassword}
                  onChange={(event) => setNewUser({ ...newUser, loginPassword: event.target.value })}
                />
              </Field>
              <Field label="支付密码" hint="6 位数字；用于付款、出价等二次验证">
                <Input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="初始支付密码"
                  value={newUser.paymentPin}
                  onChange={(event) => setNewUser({ ...newUser, paymentPin: event.target.value.replace(/\D/g, '').slice(0, 6) })}
                />
              </Field>
              <Field label="账户角色" hint="管理员可进入本后台并核销、退款">
                <select className={selectClass} value={newUser.role} onChange={(event) => setNewUser({ ...newUser, role: event.target.value as 'user' | 'admin' })}>
                  <option value="user">普通用户</option>
                  <option value="admin">管理员</option>
                </select>
              </Field>
              <Field label="操作">
                <Button onClick={createUser}>创建用户</Button>
              </Field>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">用户管理</CardTitle>
              <CardDescription>直接修改每个用户的 TB 余额与 VIP 等级，或执行封禁、解封、删除。修改即时生效并写入数据库。管理员账号不可被封禁或删除。</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <RowHead className="grid gap-2 md:grid-cols-[1.2fr_1fr_1fr_auto]">
                <span>用户信息</span><span>TB 余额</span><span>VIP 等级</span><span>操作</span>
              </RowHead>
              {state.users.map((user) => {
                const isAdmin = user.role === 'admin';
                return (
                <div key={user.id} className={`grid items-end gap-2 rounded-lg border p-3 md:grid-cols-[1.2fr_1fr_1fr_auto] ${isAdmin ? 'border-gold-500/40 bg-gold-500/5' : ''}`}>
                  <div>
                    <div className="flex items-center gap-2 font-bold">
                      {user.username}
                      <Badge variant={isAdmin ? 'default' : 'outline'}>{isAdmin ? '管理员' : '普通用户'}</Badge>
                      {user.banUntil ? <Badge className="bg-red-500/20 text-red-200">封禁至 {user.banUntil.slice(0, 10)}</Badge> : null}
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      邮箱 {user.email || '未填写'} · ID {user.id}
                      {isAdmin ? <span className="ml-2 text-gold-300">管理员账号受保护，不可封禁或删除</span> : null}
                    </div>
                  </div>
                  <Field label="TB 余额">
                    <NumberField
                      aria-label={`${user.username} 的 TB 余额`}
                      min={0}
                      value={user.tb}
                      onChange={(tb) => { void adminAction(() => app.adminUpdateUser(user.id, { tb })); }}
                    />
                  </Field>
                  <Field label="VIP 等级">
                    <select className={selectClass} value={user.vip} onChange={(event) => { void adminAction(() => app.adminUpdateUser(user.id, { vip: Number(event.target.value) as VipLevel })); }}>
                      {Array.from({ length: 8 }, (_, i) => <option key={i} value={i}>V{i}</option>)}
                    </select>
                  </Field>
                  <div className="flex flex-wrap gap-1">
                    <Button size="sm" variant="secondary" disabled={isAdmin} title={isAdmin ? '管理员账号不可被封禁' : undefined} onClick={() => void adminAction(() => app.adminBan(user.id, 7), '已封禁 7 天')}>封禁 7 天</Button>
                    <Button size="sm" variant="outline" disabled={isAdmin || !user.banUntil} title={isAdmin ? '管理员账号不受封禁约束' : undefined} onClick={() => void adminAction(() => app.adminUnban(user.id), '已解除封禁')}>解除封禁</Button>
                    <Button size="sm" variant="destructive" disabled={isAdmin} title={isAdmin ? '管理员账号不可被删除' : undefined} onClick={() => {
                      if (!window.confirm(`确定要删除用户 ${user.username} 吗？该操作不可撤销，有未完结交易/订单的用户会被拒绝。`)) return;
                      void adminAction(() => app.adminDeleteUser(user.id), '用户已删除');
                    }}>删除用户</Button>
                  </div>
                </div>
                );
              })}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="mail" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">发送系统邮件 / 补偿</CardTitle>
              <CardDescription>投递一封站内信，可发给全体用户，也可只发给勾选的少数用户；同时可给每位收件人发放一笔 TB 补偿（补偿金额会自动入账并写入邮件记录）。</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <Field label="收件范围" hint="「指定用户」模式下，未勾选的用户不会收到邮件，也不会拿到补偿">
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant={mailScope === 'all' ? 'default' : 'outline'}
                    onClick={() => setMailScope('all')}
                  >
                    全体用户（{state.users.length} 人）
                  </Button>
                  <Button
                    variant={mailScope === 'selected' ? 'default' : 'outline'}
                    onClick={() => setMailScope('selected')}
                  >
                    指定用户（已选 {mailSelectedIds.length} 人）
                  </Button>
                </div>
              </Field>

              {mailScope === 'selected' && (
                <div className="space-y-2 rounded-lg border p-3">
                  <div className="grid gap-2 md:grid-cols-[1fr_160px_auto]">
                    <Field label="搜索收件人" hint="按用户名、邮箱或用户 ID 过滤">
                      <Input
                        placeholder="输入用户名 / 邮箱 / ID"
                        value={mailUserQuery}
                        onChange={(event) => setMailUserQuery(event.target.value)}
                      />
                    </Field>
                    <Field label="VIP 等级">
                      <select
                        className={selectClass}
                        value={String(mailVipFilter)}
                        onChange={(event) => setMailVipFilter(event.target.value as 'all' | VipLevel)}
                      >
                        <option value="all">全部等级</option>
                        {Array.from({ length: 8 }, (_, i) => <option key={i} value={i}>V{i}</option>)}
                      </select>
                    </Field>
                    <div className="flex items-end gap-2">
                      <Button variant="outline" onClick={selectAllMailCandidates}>全选当前 {mailCandidates.length} 人</Button>
                      <Button variant="ghost" onClick={() => setMailSelectedIds([])}>清空选择</Button>
                    </div>
                  </div>
                  <div className="max-h-72 space-y-1 overflow-y-auto rounded-md border p-2">
                    {mailCandidates.map((user) => {
                      const checked = mailSelectedIds.includes(user.id);
                      return (
                        <label
                          key={user.id}
                          className={`flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-muted ${checked ? 'bg-gold-600/10' : ''}`}
                        >
                          <Checkbox
                            checked={checked}
                            onCheckedChange={() => toggleMailUser(user.id)}
                            aria-label={`选择 ${user.username}`}
                          />
                          <span className="font-medium">{user.username}</span>
                          <Badge variant="outline">V{user.vip}</Badge>
                          <span className="truncate text-xs text-muted-foreground">{user.email || '未填写邮箱'}</span>
                          {user.role === 'admin' ? <Badge className="bg-gold-600/15 text-gold-400">管理员</Badge> : null}
                        </label>
                      );
                    })}
                    {mailCandidates.length === 0 && (
                      <div className="p-4 text-center text-sm text-muted-foreground">没有匹配的用户</div>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    已选 {mailSelectedIds.length} 人
                    {mailSelectedIds.length > 0
                      ? `：${mailSelectedIds.map((id) => state.users.find((user) => user.id === id)?.username ?? id).join('、')}`
                      : '（请勾选至少一位收件人）'}
                  </p>
                </div>
              )}

              <Field label="邮件标题" hint="显示在收件箱第一行，留空时自动使用正文首句">
                <Input placeholder="例如：系统补偿发放" value={mailTitle} onChange={(event) => setMailTitle(event.target.value)} />
              </Field>
              <Field label="邮件正文" hint="支持换行，用户在「站内邮箱」查看">
                <Textarea rows={5} placeholder="请输入邮件正文内容" value={mailBody} onChange={(event) => setMailBody(event.target.value)} />
              </Field>
              <div className="grid gap-3 md:grid-cols-[280px_auto] md:items-end">
                <Field label="每人补偿金额（TB）" hint="填 0 表示只发通知不发钱；每位收件人都会单独入账">
                  <NumberField aria-label="每人补偿金额" min={0} placeholder="补偿 TB 金额" value={compensation} onChange={setCompensation} />
                </Field>
                <Button onClick={sendMailToTargets}>
                  {mailScope === 'all' ? '发送给全体用户' : `发送给选中的 ${mailSelectedIds.length} 人`}
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="shop" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">商品分类</CardTitle>
              <CardDescription>分类用于商城前端筛选，新建商品时需从已有分类中选择。可查看、重命名、调整排序与删除。</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 md:grid-cols-[1fr_auto] md:items-end">
                <Field label="分类名称" hint="例如：卡包、周边、代购服务">
                  <Input placeholder="请输入分类名称" value={categoryName} onChange={(event) => setCategoryName(event.target.value)} />
                </Field>
                <Button onClick={async () => {
                  if (!categoryName.trim()) { toast.error('请填写分类名称'); return; }
                  const error = await app.addCategory(categoryName.trim(), state.shopCategories.length + 1);
                  if (error) { toast.error(error); return; }
                  setCategoryName('');
                  toast.success('分类已新增');
                }}>新增分类</Button>
              </div>
              {categories.length > 0 && (
                <div className="space-y-2">
                  <RowHead className="grid gap-2 md:grid-cols-[1fr_120px_auto]">
                    <span>分类名称</span><span>排序</span><span>操作</span>
                  </RowHead>
                  {categories.map((category) => {
                    const isEditing = editingCategory?.id === category.id;
                    const itemCount = state.shopItems.filter((item) => item.categoryId === category.id).length;
                    return (
                      <div key={category.id} className="grid items-end gap-2 rounded-lg border p-3 md:grid-cols-[1fr_120px_auto]">
                        {isEditing ? (
                          <Field label="重命名">
                            <Input
                              value={editingCategory.name}
                              onChange={(event) => setEditingCategory({ ...editingCategory, name: event.target.value })}
                              placeholder="分类名称"
                            />
                          </Field>
                        ) : (
                          <div className="text-sm">
                            <div className="font-medium">{category.name}</div>
                            <div className="mt-0.5 text-xs text-muted-foreground">ID {category.id} · {itemCount} 件商品</div>
                          </div>
                        )}
                        {isEditing ? (
                          <NumberField
                            aria-label={`${category.name} 的排序`}
                            min={0}
                            value={editingCategory.sortOrder}
                            onChange={(sortOrder) => setEditingCategory({ ...editingCategory, sortOrder })}
                          />
                        ) : (
                          <div className="text-sm text-muted-foreground">{category.sortOrder}</div>
                        )}
                        <div className="flex flex-wrap gap-1">
                          {isEditing ? (
                            <>
                              <Button size="sm" onClick={async () => {
                                const error = await app.updateCategory(editingCategory.id, editingCategory.name.trim(), editingCategory.sortOrder);
                                if (error) { toast.error(error); return; }
                                setEditingCategory(null);
                                toast.success('分类已更新');
                              }}>保存</Button>
                              <Button size="sm" variant="outline" onClick={() => setEditingCategory(null)}>取消</Button>
                            </>
                          ) : (
                            <>
                              <Button size="sm" variant="secondary" onClick={() => setEditingCategory({ id: category.id, name: category.name, sortOrder: category.sortOrder })}>编辑</Button>
                              <Button size="sm" variant="destructive" onClick={async () => {
                                if (!window.confirm(`确定要删除分类「${category.name}」吗？`)) return;
                                const error = await app.deleteCategory(category.id);
                                if (error) toast.error(error);
                                else toast.success('分类已删除');
                              }}>删除</Button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              {categories.length === 0 && <div className="rounded-lg border border-dashed border-white/[0.12] p-6 text-center text-sm text-muted-foreground">暂无分类，请先在上方新增</div>}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">新建商品</CardTitle>
              <CardDescription>带单位与取值范围的完整表单。价格单位为 TB，限购数量单位为件，VIP 等级 0 表示所有人可购买。</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-2">
              <Field label="所属分类" hint="商品在商城中归属的分类">
                <select className={selectClass} value={itemForm.categoryId} onChange={(event) => setItemForm({ ...itemForm, categoryId: event.target.value })}>
                  {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
                </select>
              </Field>
              <Field label="商品名称" hint="展示在商品卡片标题">
                <Input placeholder="例如：2025 周年庆卡包" value={itemForm.name} onChange={(event) => setItemForm({ ...itemForm, name: event.target.value })} />
              </Field>
              <Field label="商品描述" hint="展示在商品卡片正文，留空则不显示">
                <Input placeholder="一句话说明商品内容" value={itemForm.description} onChange={(event) => setItemForm({ ...itemForm, description: event.target.value })} />
              </Field>
              <Field label="商品图片（可选）" hint="不选择则显示占位图 PACK">
                <div className="flex items-center gap-3">
                  <Input type="file" accept="image/*" className="flex-1" onChange={async (event) => { const file = event.target.files?.[0]; if (file) setItemForm({ ...itemForm, imageDataUrl: await readFileAsDataUrl(file) }); }} />
                  {itemForm.imageDataUrl && <img alt="商品预览" src={itemForm.imageDataUrl} className="h-14 w-14 rounded-lg border object-cover" />}
                </div>
              </Field>
              <Field label="售价（TB）" hint="用户购买单价，单位 TB">
                <NumberField aria-label="售价 TB" min={0} placeholder="售价 TB" value={itemForm.price} onChange={(price) => setItemForm({ ...itemForm, price })} />
              </Field>
              <Field label="库存（件）" hint="可售数量，售罄后购买按钮禁用">
                <NumberField aria-label="库存件数" min={0} placeholder="库存件数" value={itemForm.stock} onChange={(stock) => setItemForm({ ...itemForm, stock })} />
              </Field>
              <Field label="最低可购 VIP 等级（0-7）" hint="低于该等级的用户看不到购买按钮；填 0 表示不限">
                <NumberField aria-label="最低 VIP 等级" min={0} max={7} placeholder="最低 VIP 等级" value={itemForm.minVip} onChange={(vip) => setItemForm({ ...itemForm, minVip: vip as VipLevel })} />
              </Field>
              <Field label="限购方式" hint="按总量或周期限制同一用户的购买件数；不限购则只受单次 99 件与库存约束">
                <select className={selectClass} value={itemForm.limitType} onChange={(event) => setItemForm({ ...itemForm, limitType: event.target.value as ShopLimitType })}>
                  <option value="none">不限购</option>
                  <option value="total">总限购（累计）</option>
                  <option value="weekly">每周限购</option>
                  <option value="monthly">每月限购</option>
                  <option value="yearly">每年限购</option>
                </select>
              </Field>
              <Field label="限购数量（件 / 周期）" hint={isUnlimited ? '当前为不限购，此项不生效' : `当前规则：${shopLimitText(itemForm.limitType, itemForm.limitCount)}`}>
                <NumberField aria-label="限购件数" min={0} disabled={isUnlimited} placeholder="限购件数" value={itemForm.limitCount} onChange={(limitCount) => setItemForm({ ...itemForm, limitCount })} />
              </Field>
              <Field label="前置商品 ID" hint="留空表示不需要前置商品激活；填写则必须先买够指定件数的前置商品才能购买本商品">
                <Input placeholder="前置商品 ID（可从下方商品维护列表复制）" value={itemForm.unlockItemId} onChange={(event) => setItemForm({ ...itemForm, unlockItemId: event.target.value })} />
              </Field>
              <Field label="前置商品所需件数（件）" hint={hasUnlockItem ? '前置商品累计买够该件数才可购买本商品' : '仅在填写前置商品 ID 时生效'}>
                <NumberField aria-label="前置商品件数" min={0} disabled={!hasUnlockItem} placeholder="前置商品件数" value={itemForm.unlockMinQuantity} onChange={(unlockMinQuantity) => setItemForm({ ...itemForm, unlockMinQuantity })} />
              </Field>
              <Field label="下架日期（可选）" hint="到当天 00:00 自动下架；留空表示长期在售">
                <Input type="date" value={itemForm.offShelfDate ? itemForm.offShelfDate.slice(0, 10) : ''} onChange={(event) => setItemForm({ ...itemForm, offShelfDate: event.target.value ? new Date(event.target.value).toISOString() : '' })} />
              </Field>
              <Field label="交付方式">
                <label className="flex h-9 cursor-pointer items-center gap-2 rounded-md border border-input px-3 text-sm">
                  <Checkbox checked={itemForm.needDeliveryCode} onCheckedChange={(checked) => setItemForm({ ...itemForm, needDeliveryCode: Boolean(checked) })} />
                  购买后生成交付码（需在「核销」页核销）
                </label>
              </Field>
              <div className="flex items-end"><Button onClick={addItem}>创建商品</Button></div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">商品维护</CardTitle>
              <CardDescription>售价与库存可直接编辑（失焦后保存），图片需选择文件后才会更新。</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <RowHead className="grid gap-2 md:grid-cols-[1fr_120px_120px_160px_auto]">
                <span>商品（ID）</span><span>售价（TB）</span><span>库存（件）</span><span>更新图片</span><span>操作</span>
              </RowHead>
              {state.shopItems.map((item) => (
                <div key={item.id} className="grid items-end gap-2 rounded-lg border p-3 md:grid-cols-[1fr_120px_120px_160px_auto]">
                  <div className="text-sm">
                    <div className="font-medium">{item.name}</div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      ID {item.id} · {shopLimitText(item.limitType, item.limitCount)}
                      {item.unlockItemId
                        ? ` · 需先购「${state.shopItems.find((entry) => entry.id === item.unlockItemId)?.name ?? item.unlockItemId}」满 ${item.unlockMinQuantity ?? 1} 件`
                        : ''}
                    </div>
                  </div>
                  <Field label="售价 TB">
                    <NumberField aria-label={`${item.name} 售价`} min={0} value={item.price} onChange={(price) => { void adminAction(() => app.updateShopItem(item.id, { price })); }} />
                  </Field>
                  <Field label="库存 件">
                    <NumberField aria-label={`${item.name} 库存`} min={0} value={item.stock} onChange={(stock) => { void adminAction(() => app.updateShopItem(item.id, { stock })); }} />
                  </Field>
                  <Field label="替换图片"><Input type="file" accept="image/*" onChange={async (event) => { const file = event.target.files?.[0]; if (file) { await adminAction(async () => app.updateShopItem(item.id, { imageDataUrl: await readFileAsDataUrl(file) }), '商品图片已更新'); } }} /></Field>
                  <Button variant="destructive" onClick={() => {
                    if (!window.confirm(`确定要删除商品「${item.name}」吗？已产生的订单不受影响。`)) return;
                    void adminAction(() => app.deleteShopItem(item.id), '商品已删除');
                  }}>删除</Button>
                </div>
              ))}
            </CardContent>
          </Card>
        </TabsContent>

        {/* 卡面系列：按年度分组 + 批量添加 + 单个编辑/删除 */}
        <TabsContent value="series" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">卡面系列</CardTitle>
              <CardDescription>
                系列按年度分类归组，共 {state.series.length} 个系列。系列默认图会在用户发布交易但未上传卡面图片时作为兜底展示。
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex justify-end">
                <Button onClick={() => setSeriesDialogOpen(true)}>批量添加系列</Button>
              </div>
              {seriesByYear.map(([year, list]) => (
                <div key={year} className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="text-base font-bold text-gold-300">{year === '未归类' ? year : `${year}年度`}</span>
                    <span className="text-xs text-muted-foreground">（{list.length} 个）</span>
                  </div>
                  <RowHead className="grid gap-2 md:grid-cols-[1fr_120px_120px_200px_auto]">
                    <span>系列名称</span><span>默认卡面</span><span>年度</span><span>替换默认图</span><span>操作</span>
                  </RowHead>
                  {list.map((series) => (
                    <div key={series.id} className="grid items-end gap-2 rounded border p-3 md:grid-cols-[1fr_120px_120px_200px_auto]">
                      <div className="text-sm">
                        <div className="font-medium">{series.name}</div>
                        <div className="mt-0.5 text-xs text-muted-foreground">ID {series.id}</div>
                      </div>
                      <div className="h-16 w-16 overflow-hidden rounded-lg bg-muted">
                        {series.defaultImageDataUrl
                          ? <img src={series.defaultImageDataUrl} alt={series.name} className="h-full w-full object-cover" />
                          : <div className="flex h-full items-center justify-center text-xs text-muted-foreground">无图</div>}
                      </div>
                      <div className="text-sm text-muted-foreground">{series.year || '未归类'}</div>
                      <Field label="选择图片文件">
                        <Input type="file" accept="image/*" onChange={async (event) => { const file = event.target.files?.[0]; if (file) { await app.updateSeries(series.id, { defaultImageDataUrl: await readFileAsDataUrl(file) }); toast.success('系列默认图已更新'); } }} />
                      </Field>
                      <div className="flex flex-wrap gap-1">
                        <Button size="sm" variant="secondary" onClick={() => setEditingSeries({ id: series.id, name: series.name, year: series.year || '' })}>编辑</Button>
                        <Button size="sm" variant="destructive" onClick={async () => {
                          if (!window.confirm(`确定要删除系列「${series.name}」吗？被交易或拍卖引用的系列会被拒绝。`)) return;
                          const error = await app.deleteSeries(series.id);
                          if (error) toast.error(error);
                          else toast.success('系列已删除');
                        }}>删除</Button>
                      </div>
                    </div>
                  ))}
                </div>
              ))}
              {state.series.length === 0 && <div className="rounded-lg border border-dashed border-white/[0.12] p-8 text-center text-sm text-muted-foreground">暂无系列，点击「批量添加系列」创建</div>}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="verify">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">卡片 / 商城交付码核销</CardTitle>
              <CardDescription>
                支持 CARD-xxxx-xxxx、SHOP-xxxx-xxxx 交付码，以及 ORD- 开头的订单号；摄像头扫码在画面上自行解码，不依赖特定浏览器接口。
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid gap-3 md:grid-cols-[1fr_auto_auto] md:items-end">
                <Field label="交付码或订单号" hint="格式：CARD-XXXX-XXXX（卡片）、SHOP-XXXX-XXXX（商城）或 ORD-日期-编码（订单号）">
                  <Input value={code} onChange={(event) => setCode(event.target.value)} placeholder="输入或扫码得到的交付码 / 订单号" />
                </Field>
                <Button onClick={verify}>手动核销</Button>
                <Button variant="secondary" onClick={() => setScannerOpen(true)}>
                  <Camera className="mr-1 h-4 w-4" />扫码核销
                </Button>
              </div>
              {verifyResult && <div className="rounded-lg bg-muted p-3">核销结果：{verifyResult}</div>}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="orders" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">交易记录导出</CardTitle>
              <CardDescription>按发布时间筛选交易，导出 CSV（含千分位与 BOM，Excel 可直接打开）。留空任一端表示不限。</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                <Field label="导出开始日期（含当天）"><Input type="date" value={exportStart} onChange={(event) => setExportStart(event.target.value)} /></Field>
                <Field label="导出结束日期（含当天）"><Input type="date" value={exportEnd} onChange={(event) => setExportEnd(event.target.value)} /></Field>
                <Button variant="secondary" onClick={exportTradesCsv}>导出时间段交易 CSV</Button>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">订单管理</CardTitle>
              <CardDescription>金额单位为 TB。点击订单可查看完整详情；已交付（已核销）与已退款的订单不可再次退款。</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <RowHead className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
                <span>订单号 / 名称 / 买家</span><span>核销情况</span><span>金额（TB）</span><span>操作</span>
              </RowHead>
              {/* 按下单时间倒序：增量补丁会把新订单追加到数组尾部，不排序会沉底。 */}
              {[...state.orders].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).map((order) => {
                const buyer = state.users.find((user) => user.id === order.buyerId);
                const verifyState = getOrderVerifyState(order);
                return (
                  <div key={order.id} className="grid items-center gap-2 rounded border p-3 sm:grid-cols-[1fr_auto_auto_auto]">
                    <button type="button" className="text-left text-sm" onClick={() => setDetailOrder(order)}>
                      <div className="font-medium hover:text-gold-300">订单号 {order.code} · {order.name} · 数量 {order.quantity} 件</div>
                      <div className="mt-0.5 text-xs text-muted-foreground">类型 {order.type} · 状态 {order.status} · 买家 {buyer?.username ?? '—'}</div>
                    </button>
                    <div>
                      <Badge variant={verifyState === 'verified' ? 'outline' : verifyState === 'pending' ? 'default' : 'secondary'}>
                        {VERIFY_STATE_TEXT[verifyState]}
                      </Badge>
                    </div>
                    <div className="font-bold text-gold-300">{formatTbUnit(order.amount)}</div>
                    <div className="flex gap-1">
                      <Button size="sm" variant="outline" onClick={() => setDetailOrder(order)}>详情</Button>
                      <Button size="sm" variant="destructive" disabled={order.status === 'refunded' || order.status === 'delivered'} onClick={async () => {
                        if (!window.confirm(`确定要退款订单 ${order.code}（${formatTbUnit(order.amount)}）吗？已付款金额将退回买家，不可撤销。`)) return;
                        const error = await app.refundOrder(order.id);
                        if (error) toast.error(error);
                        else toast.success('订单已退款');
                      }}>退款</Button>
                    </div>
                  </div>
                );
              })}
              {state.orders.length === 0 && <div className="text-muted-foreground">暂无订单</div>}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">拍卖结算</CardTitle>
              <CardDescription>拍卖结束后由管理员点击「结算」，成交价划转给卖家并退还保证金。已结算或已取消的拍卖不可操作。</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <RowHead className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
                <span>卡牌 / 拍卖 ID</span><span>状态</span><span>操作</span>
              </RowHead>
              {[...state.auctions].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).map((auction) => {
                const status = app.getAuctionStatus(auction);
                return (
                  <div key={auction.id} className="grid items-center gap-2 rounded border p-3 sm:grid-cols-[1fr_auto_auto]">
                    <div className="text-sm">
                      <div className="font-medium">{cardTitle(auction, state.series)}</div>
                      <div className="mt-0.5 text-xs text-muted-foreground">拍卖 ID {auction.id} · 起拍价 {formatTbUnit(auction.startPrice)}</div>
                    </div>
                    <div><Badge variant={status === 'active' ? 'default' : 'outline'}>{AUCTION_STATUS_TEXT[status]}</Badge></div>
                    <div className="flex gap-2">
                      <Button size="sm" disabled={status !== 'ended' || Boolean(auction.winnerId)} onClick={async () => { const error = await app.settleAuction(auction.id); if (error) toast.error(error); else toast.success('已结算'); }}>结算</Button>
                      <Button size="sm" variant="destructive" disabled={status === 'cancelled'} onClick={async () => {
                        if (!window.confirm(`确定要取消拍卖「${cardTitle(auction, state.series)}」吗？卖家将被罚款，所有参与者的保证金退回。`)) return;
                        const error = await app.cancelAuction(auction.id);
                        if (error) toast.error(error);
                        else toast.success('拍卖已取消');
                      }}>取消</Button>
                    </div>
                  </div>
                );
              })}
              {state.auctions.length === 0 && <div className="text-muted-foreground">暂无拍卖</div>}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="api" className="space-y-4">
          {/* 重置演示数据属于破坏性运维操作，只在后台提供，用户端不再暴露（#12） */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">演示数据</CardTitle>
              <CardDescription>重置会把数据库恢复为初始演示状态（用户、交易、订单、拍卖等全部清空重灌），此操作不可撤销。</CardDescription>
            </CardHeader>
            <CardContent>
              <Button variant="destructive" onClick={async () => {
                const confirmed = window.confirm('确定要重置为初始演示数据吗？当前所有业务数据都会被清空，且不可撤销。');
                if (!confirmed) return;
                await app.resetDemo();
                toast.success('已重置为初始演示数据，初始凭证已打印在服务端控制台，请重新登录');
              }}>重置演示数据</Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">卡片识别模型</CardTitle>
              <CardDescription>选择支持图片输入的视觉模型。以下厂商名称、价格来自各自官方文档；实际单张成本取决于图片分辨率与重试次数，请用真实卡牌测试后再定稿。</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                {RECOGNITION_PROVIDERS.map((provider) => (
                  <button
                    key={provider.id}
                    type="button"
                    onClick={async () => {
                      const firstModel = provider.models[0].id;
                      const next = {
                        provider: provider.id,
                        baseUrl: provider.baseUrl || recognition.baseUrl,
                        apiKey: provider.id === recognition.provider ? recognition.apiKey : '',
                        model: provider.models.some((item) => item.id === recognition.model) ? recognition.model : firstModel,
                        enabled: recognition.enabled,
                      };
                      setRecognition(next);
                      try {
                        await saveRecognitionSettings(next);
                        toast.success(`已切换到${provider.name}`);
                      } catch (error) {
                        toast.error(error instanceof Error ? error.message : '保存失败');
                      }
                    }}
                    className={`rounded-xl border p-4 text-left transition ${recognition.provider === provider.id ? 'border-gold-400 bg-gold-500/10' : 'hover:border-gold-400/60'}`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold">{provider.name}</span>
                      {recognition.provider === provider.id && <Badge>当前使用</Badge>}
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">服务商：{provider.vendor}</div>
                    <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
                      {provider.models.map((model) => <li key={model.id}>{model.id} · {model.note}</li>)}
                    </ul>
                  </button>
                ))}
              </div>
              <p className="rounded-lg border border-gold-400/30 bg-gold-600/10 p-3 text-xs text-muted-foreground">识别说明：{getRecognitionProvider(recognition.provider).visionNote}</p>
              <div className="rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground">
                <div className="mb-1 font-medium text-foreground">卡面识别规则（按 TWT 卡面版式）</div>
                <ul className="space-y-0.5">
                  <li>· 卡面由 4 条（部分 5 条）横线分隔，共 5～6 行。</li>
                  <li>· 第一行＝卡面系列：纯绿横线为「经典（绿）」，荧光黄为「经典（金）」，其余系列在卡面上有文字标注，识别后按文字做模糊检索匹配库内系列。</li>
                  <li>· 倒数第二行＝属性：裸数字是能力值，（+X）是强化，红色空心三角内数字是进阶，绿色空心圆内数字是突破（部分卡面印作「特训」，同一数值位）。</li>
                  <li>· 最后一行＝人员代号，它就是交易时填写的「卡片代号」（纯数字，1-9999）。</li>
                  <li>· 卡面角落印着「Only1」等附加项标记时会自动勾选对应附加项；识别只做加法，不会清掉已手工勾选的项目。</li>
                  <li>· 识别使用高清原图，存档图为缩略图；关键字段缺失时会针对缺失项再复识别一次。</li>
                </ul>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">连接参数</CardTitle>
              <CardDescription>配置保存在本机数据库中；云端 Key 只由 api-server 代为调用，浏览器不再持有明文。修改后需点击「保存配置」生效。</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4">
              <Field label="启用卡片识别" hint="关闭后「调用识别 API」按钮将不可用，不影响手动填写卡牌属性">
                <label className="flex h-9 cursor-pointer items-center gap-2 rounded-md border border-input px-3 text-sm">
                  <Checkbox checked={recognition.enabled} onCheckedChange={(checked) => setRecognition({ ...recognition, enabled: Boolean(checked) })} />
                  {recognition.enabled ? '已启用' : '已停用'}
                </label>
              </Field>
              <Field label="服务地址（Base URL）" hint="云端服务商接口根地址（百炼/DeepSeek 为固定地址）；识别请求经 api-server 转发，浏览器不直连厂商。">
                <Input placeholder="https://api.example.com/v1" value={recognition.baseUrl} onChange={(event) => setRecognition({ ...recognition, baseUrl: event.target.value })} />
              </Field>
              <Field label="视觉模型（Model）" hint="决定由哪个模型解析卡面，建议与上方厂商卡片保持一致">
                <select
                  className={selectClass}
                  value={recognition.model}
                  onChange={(event) => setRecognition({ ...recognition, model: event.target.value })}
                >
                  {getRecognitionProvider(recognition.provider).models.map((model) => (
                    <option key={model.id} value={model.id}>{model.label} · {model.note}</option>
                  ))}
                  {!getRecognitionProvider(recognition.provider).models.some((model) => model.id === recognition.model) && (
                    <option value={recognition.model}>{recognition.model} · 自定义名称</option>
                  )}
                </select>
              </Field>
              <Field label="API Key" hint="只保存在本机数据库；保存后界面仅显示尾 4 位（****开头），不修改则沿用已保存的 Key">
                <Input type="password" placeholder="sk-..." value={recognition.apiKey} onChange={(event) => setRecognition({ ...recognition, apiKey: event.target.value })} />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button onClick={async () => { try { await saveRecognitionSettings(recognition); toast.success('识别模型配置已保存到数据库'); } catch (error) { toast.error(error instanceof Error ? error.message : '保存失败'); } }}>保存配置</Button>
                <Button
                  variant="outline"
                  disabled={testingRecognition}
                  onClick={async () => {
                    setTestingRecognition(true);
                    try {
                      const result = await testRecognitionConnection(recognition);
                      toast.success(`${result.message}${result.latencyMs !== undefined ? `（${result.latencyMs}ms）` : ''}`);
                    } catch (error) {
                      toast.error(error instanceof Error ? error.message : '连接测试失败');
                    } finally {
                      setTestingRecognition(false);
                    }
                  }}
                >{testingRecognition ? '测试中…' : '连接测试'}</Button>
                <Button variant="outline" onClick={() => {
                  const provider = getRecognitionProvider(recognition.provider);
                  setRecognition({
                    ...recognition,
                    model: provider.models.some((model) => model.id === recognition.model) ? recognition.model : provider.models[0].id,
                    baseUrl: provider.baseUrl || recognition.baseUrl,
                  });
                  toast.success('已按该厂商的推荐参数填充（仍需点击保存）');
                }}>用推荐参数填充</Button>
              </div>
            </CardContent>
          </Card>

        </TabsContent>
      </Tabs>

      {/* 扫码核销：弹窗内显示摄像头实时画面 */}
      <QrScannerDialog open={scannerOpen} onOpenChange={setScannerOpen} onDetected={confirmScanCode} />

      {/* 批量添加卡面系列 */}
      <Dialog open={seriesDialogOpen} onOpenChange={setSeriesDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>批量添加卡面系列</DialogTitle>
            <DialogDescription>一次添加多个系列：填好年度分类，把系列名称整段粘进来，所有新系列共用同一张默认卡面图。</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Field label="年度分类（可留空）" hint="例如 2026；留空表示不归年度，新系列会归入「未归类」分组">
              <Input list="series-year-options" value={seriesYear} onChange={(event) => setSeriesYear(event.target.value)} placeholder="留空 = 不归年度" />
              <datalist id="series-year-options">
                {knownYears.map((year) => <option key={year} value={year} />)}
              </datalist>
            </Field>
            <Field label="系列名称（每行一个，也支持逗号、顿号、分号分隔）" hint="例如：TWT创始系列 / TWT限定系列 / TWT典藏系列">
              <Textarea rows={6} placeholder={'TWT创始系列\nTWT限定系列，TWT典藏系列'} value={seriesNames} onChange={(event) => setSeriesNames(event.target.value)} />
            </Field>
            <div className="rounded border border-white/[0.12] bg-muted/40 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
              {seriesBatchPreview.total === 0 ? (
                <span>粘贴系列名称后，这里会显示本次将新建多少个。</span>
              ) : (
                <span>
                  识别到 <span className="font-semibold text-gold-300">{seriesBatchPreview.total}</span> 个名称：将新建{' '}
                  <span className="font-semibold text-gold-300">{seriesBatchPreview.fresh.length}</span> 个
                  {seriesBatchPreview.duplicates.length > 0 ? (
                    <>，已存在会跳过 {seriesBatchPreview.duplicates.length} 个（{seriesBatchPreview.duplicates.slice(0, 3).join('、')}
                      {seriesBatchPreview.duplicates.length > 3 ? ' 等' : ''}）</>
                  ) : null}
                  <br />
                  归入：{seriesTargetYear.year ? `${seriesTargetYear.year}年度` : '未归类'}
                  {seriesTargetYear.valid ? null : <span className="text-destructive">（年度识别不出年份，提交前请修正或留空）</span>}
                </span>
              )}
            </div>
            <Field label="默认卡面图片（可选，所有系列共用）" hint="用户发布交易但未上传卡图时会使用该图">
              <Input
                key={seriesFileKey}
                type="file"
                accept="image/*"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  setSeriesImageName(file.name);
                  setSeriesImage(await readFileAsDataUrl(file));
                }}
              />
              {seriesImageName ? (
                <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                  <span className="truncate">已选择：{seriesImageName}</span>
                  <button
                    type="button"
                    className="underline underline-offset-2 hover:text-foreground"
                    onClick={() => {
                      setSeriesImage('');
                      setSeriesImageName('');
                      setSeriesFileKey((key) => key + 1);
                    }}
                  >清除</button>
                </div>
              ) : null}
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSeriesDialogOpen(false)}>取消</Button>
            <Button
              disabled={!seriesBatchPreview.fresh.length}
              onClick={async () => {
                if (!seriesTargetYear.valid) {
                  toast.error('年度分类请填 4 位年份（如 2026）；若不归年度，把该项留空即可');
                  return;
                }
                const year = seriesTargetYear.year;
                const names = parseSeriesNames(seriesNames);
                const outcome = await app.createSeriesBatch(names, year, seriesImage || undefined);
                if (!outcome.ok) { toast.error(outcome.message); return; }
                setSeriesNames('');
                setSeriesImage('');
                setSeriesImageName('');
                setSeriesFileKey((key) => key + 1);
                setSeriesDialogOpen(false);
                // 只把真正新建的算进成功数，跳过的重名单独说明。
                const target = year ? `到 ${year}年度` : '（未归年度）';
                if (outcome.skipped.length) {
                  const shown = outcome.skipped.slice(0, 3).join('、');
                  toast.success(`已添加 ${outcome.created.length} 个系列${target}，跳过 ${outcome.skipped.length} 个已存在：${shown}${outcome.skipped.length > 3 ? ' 等' : ''}`);
                } else {
                  toast.success(`已添加 ${outcome.created.length} 个系列${target}`);
                }
              }}
            >{seriesBatchPreview.fresh.length ? `创建 ${seriesBatchPreview.fresh.length} 个系列` : '创建系列'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 编辑单个系列 */}
      <Dialog open={Boolean(editingSeries)} onOpenChange={(open) => { if (!open) setEditingSeries(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>编辑系列</DialogTitle>
            <DialogDescription>修改系列名称与所属年度分类。</DialogDescription>
          </DialogHeader>
          {editingSeries && (
            <div className="space-y-3">
              <Field label="系列名称">
                <Input value={editingSeries.name} onChange={(event) => setEditingSeries({ ...editingSeries, name: event.target.value })} placeholder="系列名称" />
              </Field>
              <Field label="年度分类" hint="留空表示不归入任何年度">
                <Input value={editingSeries.year} onChange={(event) => setEditingSeries({ ...editingSeries, year: event.target.value })} placeholder="例如 2025" />
              </Field>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingSeries(null)}>取消</Button>
            <Button onClick={async () => {
              if (!editingSeries) return;
              const error = await app.updateSeries(editingSeries.id, { name: editingSeries.name.trim(), year: editingSeries.year.trim() });
              if (error) { toast.error(error); return; }
              setEditingSeries(null);
              toast.success('系列已更新');
            }}>保存</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 订单详情 */}
      <Dialog open={Boolean(detailOrder)} onOpenChange={(open) => { if (!open) setDetailOrder(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>订单详情</DialogTitle>
            <DialogDescription>订单号 {detailOrder?.code}</DialogDescription>
          </DialogHeader>
          {detailOrder && <OrderDetail order={detailOrder} />}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDetailOrder(null)}>关闭</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** 订单完整信息：卡面信息、价格、时间线、买卖双方与核销情况。 */
function OrderDetail({ order }: { order: IOrder }) {
  const { state } = useApp();
  const buyer = state.users.find((user) => user.id === order.buyerId);
  const seller = state.users.find((user) => user.id === order.sellerId);
  const trade = state.trades.find((item) => item.id === order.tradeId);
  const auction = state.auctions.find((item) => item.id === order.auctionId);
  const item = state.shopItems.find((entry) => entry.id === order.itemId);
  const card = trade ?? auction;
  const verifyState = getOrderVerifyState(order);

  const rows: Array<[string, ReactNode]> = [
    ['订单类型', `${ORDER_TYPE_TEXT[order.type]}（${order.status}）`],
    ['商品 / 卡面', order.name],
    ['核销情况', VERIFY_STATE_TEXT[verifyState]],
    ['订单金额', formatTbUnit(order.amount)],
    ['数量', `${order.quantity} 件`],
    ['买家', buyer ? `${buyer.username}（${buyer.email}）` : '—'],
    ['卖家', seller ? `${seller.username}（${seller.email}）` : '—'],
    ['下单时间', formatDateTime(order.createdAt)],
    ['付款时间', formatDateTime(order.paidAt)],
    ['付款截止', formatDateTime(order.dueAt)],
    ['核销时间', formatDateTime(order.deliveredAt)],
    ['交付码', order.deliveryCode || '—'],
  ];

  return (
    <div className="space-y-4">
      {order.deliveryCode && !order.deliveryCode.endsWith('USED') && (
        <div className="flex items-center gap-4 rounded-lg bg-muted/40 p-3">
          <QrCodeImage value={order.deliveryCode} size={96} />
          <div className="text-xs text-muted-foreground">交付码可直接在「核销」页输入核销</div>
        </div>
      )}
      {card && (
        <div className="rounded-lg border p-3 text-sm">
          <div className="mb-2 font-medium">卡面信息</div>
          <div className="grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
            <span>系列：{card.seriesName || '—'}</span>
            <span>卡片代号：{card.cardCode}</span>
            <span>能力值：{card.ability}</span>
            <span>进阶 / 强化 / 突破：{card.advance} / {card.enhance} / {card.breakLevel}</span>
            <span>卡面价值：{formatTbUnit(card.faceValue)}</span>
            <span>上架时间：{formatDateTime(card.createdAt)}</span>
            {trade && <span>成交时间：{formatDateTime(trade.paidAt ?? trade.soldAt)}</span>}
            {auction && <span>起拍价：{formatTbUnit(auction.startPrice)}</span>}
            {trade && <span>售价：{formatTbUnit(trade.price)}</span>}
          </div>
        </div>
      )}
      {item && (
        <div className="rounded-lg border p-3 text-sm">
          <div className="mb-2 font-medium">商品信息</div>
          <div className="grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
            <span>单价：{formatTbUnit(item.price)}</span>
            <span>交付码：{item.needDeliveryCode ? '需要' : '不需要'}</span>
          </div>
        </div>
      )}
      <div className="rounded-lg border p-3 text-sm">
        <div className="mb-2 font-medium">订单信息</div>
        <div className="grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
          {rows.map(([label, value]) => (
            <span key={label}><span className="text-foreground/70">{label}：</span>{value}</span>
          ))}
        </div>
      </div>
    </div>
  );
}
