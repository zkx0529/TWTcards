import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AlertTriangle } from 'lucide-react';

type PaymentDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmText?: string;
  /** 该操作是否涉及「确认付款」。为 true 时展示不可退款的醒目提示（#14）。 */
  warnNoRefund?: boolean;
  onConfirm: (pin: string) => void;
};

export function PaymentDialog({ open, onOpenChange, title, description, confirmText = '确认支付', warnNoRefund = true, onConfirm }: PaymentDialogProps) {
  const [pin, setPin] = useState('');
  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) setPin('');
    onOpenChange(nextOpen);
  };
  const handleConfirm = () => {
    onConfirm(pin);
    setPin('');
  };
  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="payment-pin">6 位支付密码</Label>
          <Input
            id="payment-pin"
            inputMode="numeric"
            maxLength={6}
            type="password"
            value={pin}
            onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="6 位数字"
            autoComplete="off"
          />
          <p className="text-xs text-muted-foreground">
            仅接受数字，需 6 位。这是付款/出价的验证密码，与登录密码相互独立；可在「个人设置」中自行修改。
          </p>
          {warnNoRefund && (
            // 退款前唯一的提示时机就在付款确认这一步，因此必须醒目而非脚注（#14）。
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                <strong className="font-bold">购买后不能退款。</strong>
                确认付款即视为完成交易，平台不支持任何形式的退款或撤销，请谨慎核对卡面信息与价格。
              </span>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => handleOpenChange(false)}>取消</Button>
          <Button disabled={pin.length !== 6} onClick={handleConfirm}>{confirmText}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}