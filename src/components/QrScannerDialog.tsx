import { useEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { AlertTriangle, Loader2, ScanLine } from 'lucide-react';

type QrScannerDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 识别到二维码内容时回调（内容已 trim）。 */
  onDetected: (code: string) => void;
};

/** 解码画面的最大宽度：jsQR 在 1080p 上逐帧解码开销很大，降采样后既够用又不吃满 CPU。 */
const DECODE_WIDTH = 640;
/** 相邻两次解码的最小间隔（毫秒），避免高帧率设备下重复计算。 */
const DECODE_INTERVAL = 120;

/**
 * 摄像头扫码弹窗。
 *
 * 关键点：<video> 必须真正挂载在 DOM 里，用户才能看到实时画面。
 * 旧实现用 document.createElement('video') 创建游离元素并直接播放，
 * 画面不渲染到任何地方 —— 用户只看到一句「摄像头已开启」的文字提示。
 */
export function QrScannerDialog({ open, onOpenChange, onDetected }: QrScannerDialogProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<'starting' | 'scanning' | 'error'>('starting');
  const [errorText, setErrorText] = useState('');
  const [lastFrame, setLastFrame] = useState('');
  // 回调经 ref 转发：父组件每次渲染产生新函数（context 值对象会随 SSE 补丁重建）
  // 也不应重启摄像头，否则其他端一有操作，扫码画面就被打断重来。
  const onDetectedRef = useRef(onDetected);
  useEffect(() => {
    onDetectedRef.current = onDetected;
  }, [onDetected]);

  useEffect(() => {
    if (!open) return undefined;

    let cancelled = false;
    let stream: MediaStream | null = null;
    let rafId = 0;
    let lastDecodeAt = 0;
    let torchOn = false;

    const releaseStream = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
      const video = videoRef.current;
      if (video) video.srcObject = null;
    };

    const start = async () => {
      setStatus('starting');
      setErrorText('');
      setLastFrame('');

      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus('error');
        setErrorText(window.isSecureContext
          ? '当前浏览器不支持摄像头调用，请改用手动输入交付码或订单号。'
          : '摄像头需要安全上下文：手机端请改用 https 访问，或在电脑端打开本页面后扫码。');
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
      } catch (error) {
        const name = error instanceof DOMException ? error.name : '';
        setStatus('error');
        if (name === 'NotAllowedError') setErrorText('摄像头权限被拒绝，请在浏览器地址栏的权限设置中允许摄像头后重试。');
        else if (name === 'NotFoundError') setErrorText('未检测到摄像头设备，请确认设备已连接。');
        else if (name === 'NotReadableError') setErrorText('摄像头被其它程序占用，请关闭占用程序后重试。');
        else setErrorText(`无法启动摄像头：${error instanceof Error ? error.message : '未知错误'}`);
        return;
      }

      if (cancelled) {
        releaseStream();
        return;
      }

      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas) {
        releaseStream();
        setStatus('error');
        setErrorText('页面未就绪，请关闭弹窗后重试。');
        return;
      }

      video.srcObject = stream;
      try {
        await video.play();
      } catch {
        // 某些浏览器在无用户手势时会拒绝自动播放，交给下面的画面轮询兜底。
      }
      if (cancelled) {
        releaseStream();
        return;
      }

      // 手机端暗光扫码需要补光：能力检测通过才尝试开启。
      // torch 不在标准 MediaTrackConstraints 里，需经 unknown 转换。
      const track = stream.getVideoTracks()[0];
      const capabilities = track?.getCapabilities?.() as (MediaTrackCapabilities & { torch?: boolean }) | undefined;
      if (capabilities?.torch) {
        try {
          const constraints = { advanced: [{ torch: true }] } as unknown as MediaTrackConstraints;
          await track.applyConstraints(constraints);
          torchOn = true;
        } catch {
          torchOn = false;
        }
      }

      const { default: jsQR } = await import('jsqr');
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) {
        releaseStream();
        setStatus('error');
        setErrorText('当前浏览器不支持画面解码，请改用手动输入。');
        return;
      }

      setStatus('scanning');

      const decodeLoop = () => {
        rafId = requestAnimationFrame(decodeLoop);
        const now = Date.now();
        if (now - lastDecodeAt < DECODE_INTERVAL) return;
        if (video.readyState !== video.HAVE_ENOUGH_DATA || !video.videoWidth) return;
        lastDecodeAt = now;

        const scale = Math.min(1, DECODE_WIDTH / video.videoWidth);
        const width = Math.round(video.videoWidth * scale);
        const height = Math.round(video.videoHeight * scale);
        canvas.width = width;
        canvas.height = height;
        context.drawImage(video, 0, 0, width, height);
        const imageData = context.getImageData(0, 0, width, height);
        const decoded = jsQR(imageData.data, width, height, { inversionAttempts: 'dontInvert' });
        const text = decoded?.data?.trim();
        if (!text) return;

        // 命中即停：先释放摄像头，再把结果交给上层，避免重复触发与镜头常亮。
        releaseStream();
        if (torchOn) torchOn = false;
        onDetectedRef.current(text);
      };

      rafId = requestAnimationFrame(decodeLoop);
    };

    void start();

    // 关闭弹窗或组件卸载时必须释放摄像头，否则设备指示灯会一直亮。
    return () => {
      cancelled = true;
      releaseStream();
    };
  }, [open]);

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setStatus('starting');
      setErrorText('');
      setLastFrame('');
    }
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>扫码核销</DialogTitle>
          <DialogDescription>将交付二维码对准取景框，识别成功后会自动完成核销。</DialogDescription>
        </DialogHeader>

        <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-white/[0.1] bg-black">
          {/* 实时画面：video 必须挂在 DOM 中才会渲染出来 */}
          <video
            ref={videoRef}
            className="h-full w-full object-cover"
            playsInline
            muted
            autoPlay
          />

          {status === 'starting' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/70 text-sm text-white">
              <Loader2 className="h-6 w-6 animate-spin" />
              <span>正在启动摄像头……</span>
            </div>
          )}

          {status === 'error' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/80 px-6 text-center text-sm text-red-200">
              <AlertTriangle className="h-7 w-7" />
              <span>{errorText}</span>
              <span className="text-xs text-muted-foreground">也可以关闭弹窗后手动输入交付码或订单号完成核销。</span>
            </div>
          )}

          {status === 'scanning' && (
            // 取景框：给用户一个明确的对准目标
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="relative h-2/3 w-2/3 rounded-lg border-2 border-gold-400/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]">
                <span className="absolute -top-7 left-0 text-xs font-medium text-gold-300">请将二维码放入框内</span>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {status === 'scanning' && <ScanLine className="h-4 w-4 animate-pulse text-gold-400" />}
          <span>
            {status === 'scanning'
              ? (lastFrame ? `已识别：${lastFrame}` : '正在识别二维码……')
              : status === 'starting' ? '准备中' : '摄像头未就绪'}
          </span>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => handleOpenChange(false)}>取消</Button>
        </DialogFooter>

        {/* 解码用的离屏画布：只作为图像缓冲区，不需要显示 */}
        <canvas ref={canvasRef} className="hidden" />
      </DialogContent>
    </Dialog>
  );
}