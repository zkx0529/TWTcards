import { useState, type FormEvent } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { LogOut, Shield } from 'lucide-react';
import { AppProvider } from '@/state/AppProvider';
import { useApp } from '@/state/AppContext';
import AdminPage from '@/pages/AdminPage/AdminPage';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

function AdminWorkspace() {
  const { currentUser, login, logout, connectionError } = useApp();
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const storefrontUrl = `http://${window.location.hostname}:28887/`;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError((await login(account, password)) ?? '');
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-4">
          <div className="flex items-center gap-3">
            <Shield className="h-7 w-7 text-primary" />
            <div><div className="text-lg font-bold">TWTcards 管理后台</div><div className="text-xs text-muted-foreground">独立管理端 · 28888</div></div>
          </div>
          <div className="flex items-center gap-3">
            <Button variant="outline" asChild><a href={storefrontUrl} target="_blank" rel="noreferrer">打开用户端</a></Button>
            {currentUser.role === 'admin' && <><span className="text-sm">{currentUser.username}</span><Button variant="outline" onClick={logout}><LogOut className="mr-2 h-4 w-4" />退出后台</Button></>}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6">
        {connectionError && <div role="alert" className="mb-4 rounded-lg border border-destructive p-4 text-destructive">{connectionError} 请确认后端数据库服务已启动后刷新页面。</div>}
        {currentUser.role === 'admin' ? <AdminPage /> : (
          <Card className="mx-auto mt-12 w-full max-w-md">
            <CardHeader><CardTitle>管理员登录</CardTitle><CardDescription>使用管理员账号进入独立后台。此处登录不会切换用户端账号。</CardDescription></CardHeader>
            <CardContent>
              <form onSubmit={submit} className="space-y-4">
                <div className="grid gap-2"><Label htmlFor="admin-account">管理员账号</Label><Input id="admin-account" autoComplete="username" value={account} onChange={(event) => setAccount(event.target.value)} required /></div>
                <div className="grid gap-2"><Label htmlFor="admin-password">密码</Label><Input id="admin-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required /></div>
                {(error || (account && currentUser.username === account)) && <p role="alert" className="text-sm text-destructive">{error || '该账号不是管理员，无法进入管理后台。'}</p>}
                <Button type="submit" className="w-full">登录管理后台</Button>
              </form>
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  );
}

export default function AdminApp() {
  return <AppProvider><Routes><Route path="/" element={<AdminWorkspace />} /><Route path="*" element={<Navigate to="/" replace />} /></Routes></AppProvider>;
}
