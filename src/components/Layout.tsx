import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { CalculatorDialog } from '@/components/CalculatorDialog';
import { Logo } from '@/components/Logo';
import { useApp } from '@/state/AppContext';
import { formatTbUnit, VIP_LABELS } from '@/lib/twt';
import { pageTransition } from '@/lib/motion';
import { Calculator, Gift, Info, Mail, Plus, Shield, ShoppingBag, Gavel, Receipt, CreditCard, LogOut, Settings } from 'lucide-react';
import { toast } from 'sonner';

const navItems = [
  { to: '/', label: '交易大厅', icon: CreditCard },
  { to: '/shop', label: 'TB 商城', icon: ShoppingBag },
  { to: '/auction', label: '拍卖中心', icon: Gavel },
];

export function Layout() {
  const { state, currentUser, checkIn, logout, connectionError } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const [calculatorOpen, setCalculatorOpen] = useState(false);
  const unread = state.mails.filter((mail) => mail.toUserId === currentUser.id && !mail.read).length;
  // 未登录（或会话已失效）时引导到登录页。
  // 旧实现用数据库第一个用户兜底，导致界面显示成 admin 而命令一律「请先登录」。
  const signedIn = Boolean(currentUser.username);
  useEffect(() => {
    if (!signedIn) navigate('/login', { replace: true, state: { from: location.pathname } });
  }, [signedIn, navigate, location.pathname]);

  if (!signedIn) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background text-foreground">
        <div className="text-center">
          <div className="text-lg font-bold">正在校验登录状态……</div>
          <p className="mt-2 text-sm text-muted-foreground">未登录时将自动跳转到登录页。</p>
        </div>
      </div>
    );
  }

  const doCheckIn = async () => {
    const result = await checkIn();
    if (result) toast.error(result);
    else toast.success('签到成功，奖励已通过站内邮箱通知并入账');
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      {connectionError && (
        <div role="alert" className="border-b border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {connectionError} 请先运行 <code className="rounded bg-destructive/15 px-1">npm run api</code> 启动数据库服务，然后刷新页面。
        </div>
      )}
      <motion.header
        initial={{ opacity: 0, y: -12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
        className="sticky top-0 z-40 border-b border-white/[0.07] bg-background/85 backdrop-blur-md"
      >
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3">
          <Link to="/" aria-label="返回交易大厅" className="rounded-lg transition-opacity hover:opacity-85">
            <Logo size="md" />
          </Link>
          <nav className="mx-2 hidden items-center gap-1 md:flex">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors duration-200 ${
                    isActive
                      ? 'bg-accent text-accent-foreground'
                      : 'text-muted-foreground hover:bg-white/[0.04] hover:text-foreground'
                  }`
                }
              >
                <item.icon className="h-4 w-4" />
                {item.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <Badge variant="outline" className="hidden border-gold-500/30 font-semibold text-gold-400 sm:inline-flex" title="你的 TB 余额">
              余额 {formatTbUnit(currentUser.tb)}
            </Badge>
            <Button size="sm" variant="outline" onClick={() => setCalculatorOpen(true)}><Calculator className="mr-1 h-4 w-4" />计算器</Button>
            <Button size="sm" variant="outline" onClick={doCheckIn}><Gift className="mr-1 h-4 w-4" />签到</Button>
            <Button size="sm" asChild><Link to="/trade/new"><Plus className="mr-1 h-4 w-4" />新建交易</Link></Button>
            <Button size="icon" variant="ghost" aria-label={`站内邮箱${unread > 0 ? `，${unread} 封未读` : ''}`} title={`站内邮箱${unread > 0 ? `（${unread} 封未读）` : ''}`} onClick={() => navigate('/mailbox')} className="relative">
              <Mail className="h-4 w-4" />
              {unread > 0 && (
                <motion.span
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={{ type: 'spring', stiffness: 500, damping: 20 }}
                  className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-gold-500 px-1 text-[10px] font-bold text-primary-foreground"
                >
                  {unread > 99 ? '99+' : unread}
                </motion.span>
              )}
            </Button>
          </div>
        </div>
      </motion.header>

      <AnimatePresence mode="wait" initial={false}>
        <motion.main
          key={location.pathname}
          variants={pageTransition}
          initial="initial"
          animate="animate"
          exit="exit"
          className="mx-auto max-w-7xl px-4 pb-32 pt-6"
        >
          <Outlet />
        </motion.main>
      </AnimatePresence>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.15, ease: [0.22, 1, 0.36, 1] }}
        className="fixed bottom-4 left-4 z-40 w-72 rounded-xl border border-white/[0.08] bg-card/95 p-3 shadow-2xl shadow-black/60 backdrop-blur-md"
      >
        <div className="flex items-center gap-3">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="group flex items-center gap-3 rounded-lg text-left outline-none transition-opacity hover:opacity-85 focus-visible:ring-1 focus-visible:ring-ring">
                <Avatar className="h-11 w-11 rounded-xl ring-1 ring-gold-500/40 transition-shadow duration-300 group-hover:ring-gold-400/60">
                  <AvatarImage src={currentUser.avatarDataUrl} />
                  <AvatarFallback className="bg-gold-600/25 font-bold text-gold-300">{currentUser.avatarText}</AvatarFallback>
                </Avatar>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold">{currentUser.username}</span>
                    <Badge className="border-gold-500/30 bg-gold-600/15 font-semibold text-gold-400">{VIP_LABELS[currentUser.vip]}</Badge>
                  </div>
                  <div className="text-xs font-semibold text-gold-400" title="你的 TB 余额">TB 余额 {formatTbUnit(currentUser.tb)}</div>
                </div>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              <DropdownMenuLabel>我的账户</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {/* 「我的交易」「我的拍卖」已并入「我的订单」标签页，此处只保留单一入口（#15 #6） */}
              <DropdownMenuItem onClick={() => navigate('/my-orders')}><Receipt className="mr-2 h-4 w-4" />我的订单</DropdownMenuItem>
              <DropdownMenuItem onClick={() => navigate('/mailbox')}><Mail className="mr-2 h-4 w-4" />站内邮箱</DropdownMenuItem>
              <DropdownMenuItem onClick={() => navigate('/public-rules')}><Info className="mr-2 h-4 w-4" />信息公示</DropdownMenuItem>
              <DropdownMenuItem onClick={() => navigate('/profile')}><Settings className="mr-2 h-4 w-4" />个人设置</DropdownMenuItem>
              {currentUser.role === 'admin' && <DropdownMenuItem onClick={() => window.open(`http://${window.location.hostname}:28888/`, '_blank', 'noopener,noreferrer')}><Shield className="mr-2 h-4 w-4" />后台管理</DropdownMenuItem>}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => { logout(); navigate('/login'); }}><LogOut className="mr-2 h-4 w-4" />切换账号</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </motion.div>

      <CalculatorDialog open={calculatorOpen} onOpenChange={setCalculatorOpen} />
    </div>
  );
}
