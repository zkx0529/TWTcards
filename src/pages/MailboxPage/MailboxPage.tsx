import { motion } from 'framer-motion';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useApp } from '@/state/AppContext';
import { formatDateTime, formatTbUnit } from '@/lib/twt';
import { fadeUp, staggerContainer, staggerItem } from '@/lib/motion';

export default function MailboxPage() {
  const { state, currentUser, markAllMailRead, markMailRead } = useApp();
  const mails = state.mails
    .filter((mail) => mail.toUserId === currentUser.id)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return (
    <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-5">
      <motion.div variants={fadeUp} className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[radial-gradient(ellipse_50%_60%_at_15%_0%,hsl(43_55%_47%/0.08),transparent)] p-6">
        <h1 className="text-2xl font-black text-white">站内邮箱</h1>
        <p className="mt-1 text-sm text-muted-foreground">系统通知、签到奖励发放与交易动态都会送达这里。</p>
      </motion.div>
      <motion.div variants={fadeUp}>
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>邮件列表</CardTitle>
            <Button variant="outline" onClick={markAllMailRead}>全部已读</Button>
          </CardHeader>
          <CardContent>
            <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-3">
              {mails.map((mail) => (
                <motion.div
                  key={mail.id}
                  variants={staggerItem}
                  // 点击即视为已读：此前读完邮件未读角标一直不消失，只能「全部已读」。
                  onClick={() => { if (!mail.read) void markMailRead(mail.id); }}
                  className={`cursor-pointer rounded-xl border p-4 transition-opacity duration-300 ${mail.read ? 'border-white/[0.08] opacity-70' : 'border-gold-500/30 bg-gold-500/[0.06]'}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-bold">
                      {!mail.read && <span aria-label="未读" className="h-2 w-2 shrink-0 rounded-full bg-gold-500" />}
                      <span>{mail.title}</span>
                      {mail.compensation ? <Badge className="border-gold-500/30 bg-gold-600/15 font-semibold text-gold-400">已发放补偿 {formatTbUnit(mail.compensation)}</Badge> : null}
                    </div>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">{mail.body}</p>
                  <div className="mt-2 text-xs text-muted-foreground">发件人：{mail.from || '系统'} · 发送时间 {formatDateTime(mail.createdAt)}</div>
                </motion.div>
              ))}
              {mails.length === 0 && <div className="rounded-lg border border-dashed border-white/[0.12] p-8 text-center text-muted-foreground">暂无站内邮件</div>}
            </motion.div>
          </CardContent>
        </Card>
      </motion.div>
    </motion.div>
  );
}
