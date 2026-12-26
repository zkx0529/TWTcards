import { cn } from '@/lib/utils';

const SIZES = {
  sm: { mark: 'h-7 w-7 text-sm', title: 'text-sm', sub: 'text-[8px]' },
  md: { mark: 'h-9 w-9 text-lg', title: 'text-base', sub: 'text-[10px]' },
  lg: { mark: 'h-14 w-14 text-2xl', title: 'text-2xl', sub: 'text-xs' },
} as const;

export function Logo({ size = 'md', withWordmark = true, className }: { size?: keyof typeof SIZES; withWordmark?: boolean; className?: string }) {
  const s = SIZES[size];
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <div className={cn('flex shrink-0 items-center justify-center rounded-lg bg-gold font-black text-primary-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.18)] gold-glow-sm', s.mark)}>
        T
      </div>
      {withWordmark && (
        <div>
          <div className={cn('font-black leading-none tracking-wide text-gold-gradient', s.title)}>TWTcards</div>
          <div className={cn('mt-1 uppercase tracking-[0.28em] text-muted-foreground', s.sub)}>Local Edition</div>
        </div>
      )}
    </div>
  );
}
