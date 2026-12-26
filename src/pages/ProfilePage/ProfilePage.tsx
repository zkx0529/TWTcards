import { useState } from 'react';
import { motion } from 'framer-motion';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useApp } from '@/state/AppContext';
import { formatTbUnit, VIP_LABELS } from '@/lib/twt';
import { fadeUp, staggerContainer } from '@/lib/motion';
import { toast } from 'sonner';

export default function ProfilePage() {
  const { currentUser, updateProfile, setPaymentPin, updateLoginPassword, exportData } = useApp();
  const [avatarText, setAvatarText] = useState(currentUser.avatarText);
  const [contact, setContact] = useState(currentUser.contact);
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [oldLogin, setOldLogin] = useState('');
  const [newLogin, setNewLogin] = useState('');
  const [newLoginConfirm, setNewLoginConfirm] = useState('');

  return (
    <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-5">
      <motion.div variants={fadeUp} className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[radial-gradient(ellipse_50%_60%_at_15%_0%,hsl(43_55%_47%/0.08),transparent)] p-6">
        <h1 className="text-2xl font-black text-white">个人设置</h1>
        <p className="mt-1 text-sm text-muted-foreground">管理个人资料、支付密码与登录密码；资料保存在本机数据库中。</p>
      </motion.div>
      <div className="grid gap-5 lg:grid-cols-2">
        <motion.div variants={fadeUp}>
          <Card className="h-full">
            <CardHeader><CardTitle>个人资料</CardTitle><CardDescription>资料保存在本机数据库中。</CardDescription></CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center gap-4">
                <Avatar className="h-16 w-16 ring-2 ring-gold-500/40"><AvatarImage src={currentUser.avatarDataUrl} /><AvatarFallback className="bg-gold-600/25 font-bold text-gold-300">{currentUser.avatarText}</AvatarFallback></Avatar>
                <div>
                  <div className="flex items-center gap-2 text-lg font-bold">{currentUser.username}<Badge className="border-gold-500/30 bg-gold-600/15 font-semibold text-gold-400">{VIP_LABELS[currentUser.vip]}</Badge></div>
                  <div className="mt-0.5 text-sm text-muted-foreground">TB 余额 <span className="text-gold-gradient font-bold">{formatTbUnit(currentUser.tb)}</span></div>
                </div>
              </div>
              <div className="grid gap-2"><Label htmlFor="profile-avatar">头像文字（最多 2 个字符）</Label><Input id="profile-avatar" maxLength={2} placeholder="例如 T" value={avatarText} onChange={(event) => setAvatarText(event.target.value)} /></div>
              <div className="grid gap-2"><Label htmlFor="profile-contact">对外联系方式</Label><Textarea id="profile-contact" value={contact} onChange={(event) => setContact(event.target.value)} placeholder="QQ / 微信 / 邮箱等；选择「卖家交付」发布交易时会公开展示给买家" /></div>
                <Button onClick={async () => {
                  const error = await updateProfile({ avatarText: avatarText || 'T', contact });
                  if (error) toast.error(error);
                  else toast.success('资料已保存');
                }}>保存资料</Button>
              <div className="flex flex-wrap gap-2 pt-2">
                <Button variant="outline" onClick={exportData}>导出数据库数据 JSON</Button>
              </div>
            </CardContent>
          </Card>
        </motion.div>
        <motion.div variants={fadeUp}>
          <Card className="h-full">
            <CardHeader><CardTitle>登录密码与支付密码</CardTitle><CardDescription>两套密码相互独立，均可在此修改。</CardDescription></CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2 rounded-lg border border-white/[0.08] bg-muted/20 p-3">
                <div className="font-medium text-sm">修改登录密码<span className="ml-2 font-normal text-muted-foreground">用于登录 TWTcards，不是支付密码</span></div>
                <div className="grid gap-2 md:grid-cols-3">
                  <div className="grid gap-1.5"><Label htmlFor="old-login" className="text-xs text-muted-foreground">原登录密码</Label><Input id="old-login" type="password" placeholder="请输入当前登录密码" value={oldLogin} onChange={(event) => setOldLogin(event.target.value)} /></div>
                  <div className="grid gap-1.5"><Label htmlFor="new-login" className="text-xs text-muted-foreground">新登录密码（至少 6 位）</Label><Input id="new-login" type="password" placeholder="至少 6 位" value={newLogin} onChange={(event) => setNewLogin(event.target.value)} /></div>
                  <div className="grid gap-1.5"><Label htmlFor="confirm-login" className="text-xs text-muted-foreground">确认新登录密码</Label><Input id="confirm-login" type="password" placeholder="再次输入新密码" value={newLoginConfirm} onChange={(event) => setNewLoginConfirm(event.target.value)} /></div>
                </div>
                <Button variant="secondary" onClick={async () => { const error = await updateLoginPassword(oldLogin, newLogin, newLoginConfirm); if (error) toast.error(error); else { toast.success('登录密码已修改'); setOldLogin(''); setNewLogin(''); setNewLoginConfirm(''); } }}>保存登录密码</Button>
              </div>
              <div className="grid gap-2 md:grid-cols-2">
                <div className="grid gap-1.5"><Label htmlFor="pay-pin">新支付密码（6 位数字）</Label><Input id="pay-pin" type="password" inputMode="numeric" placeholder="6 位数字" maxLength={6} value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 6))} /></div>
                <div className="grid gap-1.5"><Label htmlFor="pay-pin-confirm">确认支付密码（6 位数字）</Label><Input id="pay-pin-confirm" type="password" inputMode="numeric" placeholder="再次输入 6 位数字" maxLength={6} value={confirm} onChange={(event) => setConfirm(event.target.value.replace(/\D/g, '').slice(0, 6))} /></div>
              </div>
              <p className="-mt-2 text-xs text-muted-foreground">支付密码仅用于付款、出价等操作的二次验证，只接受数字；与上方登录密码是两套独立密码。</p>
              <Button onClick={async () => { const error = await setPaymentPin(pin, confirm); if (error) toast.error(error); else toast.success('支付密码已设置'); }}>设置支付密码</Button>
            </CardContent>
          </Card>
        </motion.div>
      </div>
    </motion.div>
  );
}