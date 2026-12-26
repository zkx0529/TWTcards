import { useState } from 'react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Maximize2, Minimize2, X, ZoomIn } from 'lucide-react';

type ZoomableImageProps = {
  src: string;
  alt: string;
  /** 缩略图样式；放大查看器里的样式由组件自己控制。 */
  className?: string;
  title?: string;
};

/**
 * 可点击放大的卡面预览图。
 *
 * 卡面属性行的小字在 144px 缩略图里根本看不清，识别后核对必须能放大。
 * 用嵌套 Dialog 而不是自造 fixed 浮层：Radix 会自己维护弹层栈，
 * 按 Esc 只会关掉最上层的大图，不会把外面的计算器 / 发布表单一起关掉。
 */
export function ZoomableImage({
  src,
  alt,
  className = 'h-36 max-w-full rounded-lg border object-contain',
  title = '卡面大图',
}: ZoomableImageProps) {
  const [open, setOpen] = useState(false);
  // true = 原始尺寸（可滚动看小字），false = 适应窗口。
  const [actualSize, setActualSize] = useState(false);

  return (
    <>
      <button
        type="button"
        className="group relative mt-3 inline-block cursor-zoom-in rounded-lg"
        aria-label="放大查看卡面大图"
        title="点击放大查看"
        onClick={() => { setActualSize(false); setOpen(true); }}
      >
        <img src={src} alt={alt} className={className} />
        <span className="pointer-events-none absolute bottom-1.5 right-1.5 flex items-center gap-1 rounded bg-black/65 px-1.5 py-1 text-[10px] text-white opacity-80 transition-opacity group-hover:opacity-100">
          <ZoomIn className="h-3 w-3" />点击放大
        </span>
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent showCloseButton={false} className="w-fit max-w-[94vw] gap-3 border-gold-600/30 bg-background p-4 shadow-2xl sm:max-w-[94vw]">
          <div className="flex items-center justify-between gap-6">
            <DialogTitle className="text-sm font-semibold text-gold-300">{title}</DialogTitle>
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => { setActualSize((prev) => !prev); }}>
                {actualSize ? <Minimize2 className="mr-1 h-4 w-4" /> : <Maximize2 className="mr-1 h-4 w-4" />}
                {actualSize ? '适应窗口' : '原始尺寸查看'}
              </Button>
              <Button type="button" size="icon" variant="ghost" aria-label="关闭大图" onClick={() => { setOpen(false); }}>
                <X className="h-4 w-4" />
              </Button>
            </div>
          </div>
          <div className="max-h-[76vh] w-[80vw] max-w-[760px] overflow-auto rounded-lg border bg-black/40 p-2">
            <img
              src={src}
              alt={alt}
              className={actualSize
                ? 'max-w-none cursor-zoom-out'
                : 'mx-auto max-h-[72vh] w-full cursor-zoom-in object-contain'}
              onClick={() => { setActualSize((prev) => !prev); }}
            />
          </div>
          <p className="max-w-[760px] text-[11px] text-muted-foreground">
            点击图片可在「适应窗口 / 原始尺寸」间切换；原始尺寸下可滚动查看属性行小字。按 Esc 或右上角按钮关闭。
          </p>
        </DialogContent>
      </Dialog>
    </>
  );
}
