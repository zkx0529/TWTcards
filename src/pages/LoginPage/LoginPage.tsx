import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Logo } from '@/components/Logo';
import { useApp } from '@/state/AppContext';
import { EASE } from '@/lib/motion';
import { toast } from 'sonner';

export default function LoginPage() {
  const navigate = useNavigate();
  const { login, register } = useApp();
  // 登录框不预填演示账号；种子账号初始凭证只在服务端首次启动时打印一次。
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  // 提交中标记：防止重复点击发出多次登录请求，同时给用户明确的进行中反馈（#21）。
  const [submitting, setSubmitting] = useState<'login' | 'register' | null>(null);

  const doLogin = async () => {
    if (submitting) return;
    if (!account.trim()) {
      toast.error('请输入用户名或邮箱');
      return;
    }
    if (!password) {
      toast.error('请输入密码');
      return;
    }
    setSubmitting('login');
    const error = await login(account, password);
    setSubmitting(null);
    if (error) {
      toast.error(error);
      return;
    }
    toast.success('登录成功');
    navigate('/');
  };

  const doRegister = async () => {
    if (submitting) return;
    setSubmitting('register');
    const error = await register(username, email, regPassword);
    setSubmitting(null);
    if (error) {
      toast.error(error);
      return;
    }
    // 新用户初始余额为 0，不再发放启动资金。
    toast.success('注册成功，新用户初始余额为 0');
    navigate('/');
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-background px-4">
      {/* 顶部极淡的金色氛围光，营造黑金质感 */}
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_55%_38%_at_50%_-8%,hsl(43_55%_47%/0.13),transparent)]" />
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_40%_30%_at_85%_110%,hsl(43_55%_47%/0.06),transparent)]" />

      <motion.div
        initial={{ opacity: 0, y: 24, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.55, ease: EASE }}
        className="relative w-full max-w-md"
      >
        <Card className="border-white/[0.09] bg-card/90 shadow-2xl shadow-black/60 backdrop-blur-sm">
          <CardHeader className="items-center pb-2 text-center">
            <Logo size="lg" withWordmark={false} className="mb-3" />
            <CardTitle className="text-xl">TWTcards 本地版</CardTitle>
            <CardDescription>请使用你的账号登录</CardDescription>
          </CardHeader>
          <CardContent>
            <Tabs defaultValue="login">
              <TabsList className="grid w-full grid-cols-2"><TabsTrigger value="login">登录</TabsTrigger><TabsTrigger value="register">注册</TabsTrigger></TabsList>
              <TabsContent value="login" className="mt-4 space-y-3">
                <div className="grid gap-2">
                  <Label htmlFor="login-account">用户名或邮箱</Label>
                  <Input id="login-account" autoComplete="username" value={account} onChange={(event) => setAccount(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void doLogin(); }} placeholder="请输入用户名或邮箱" />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="login-password">登录密码</Label>
                  <Input id="login-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void doLogin(); }} placeholder="请输入登录密码" />
                </div>
                <Button className="w-full" disabled={submitting !== null} onClick={doLogin}>
                  {submitting === 'login' ? '登录中…' : '登录'}
                </Button>
              </TabsContent>
              <TabsContent value="register" className="mt-4 space-y-3">
                <div className="grid gap-2">
                  <Label htmlFor="reg-username">用户名</Label>
                  <Input id="reg-username" value={username} onChange={(event) => setUsername(event.target.value)} placeholder="3-20 位字母、数字或下划线" />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="reg-email">邮箱</Label>
                  <Input id="reg-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="用于找回账号" />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="reg-password">登录密码</Label>
                  <Input id="reg-password" type="password" autoComplete="new-password" value={regPassword} onChange={(event) => setRegPassword(event.target.value)} placeholder="至少 6 位" />
                </div>
                <Button className="w-full" disabled={submitting !== null} onClick={doRegister}>
                  {submitting === 'register' ? '注册中…' : '注册并进入'}
                </Button>
                <p className="text-xs text-muted-foreground">新用户初始余额为 0，可通过每日签到或交易获得 TB。</p>
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </motion.div>
    </div>
  );
}