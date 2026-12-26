import { useEffect, useRef, useState } from 'react';
import { Input } from '@/components/ui/input';

type NumberFieldProps = {
  id?: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
};

/**
 * 受限数字输入框。
 *
 * 为什么不直接用 <Input type="number">：
 *   1. 浏览器 number 输入框在清空时给出空串，Number('') === 0，
 *      于是「删掉最后一个数字」会被立刻补成 0 —— 这就是「末尾总有一个 0 删不掉」；
 *   2. 如果在 onChange 里立刻做 min/max 钳制，用户输入「12」时先被截成「1」再变成「12」，
 *      中间态与最终值都可能失真（例如输入 3 却显示 7）。
 *
 * 本组件内部保存字符串草稿，用户可以随意输入（含空串、含中间态），
 * 只有在失焦或外部值真正变化时才做范围钳制并回写。
 */
export function NumberField({
  id,
  value,
  onChange,
  min,
  max,
  step,
  placeholder,
  disabled,
  className,
  'aria-label': ariaLabel,
}: NumberFieldProps) {
  const [draft, setDraft] = useState(() => String(value));
  // 外部值变化（例如服务端回写）时同步草稿，除非用户正在编辑这个框。
  const editing = useRef(false);

  useEffect(() => {
    if (editing.current) return;
    setDraft(String(value));
  }, [value]);

  const clamp = (raw: number) => {
    let next = raw;
    if (min !== undefined && Number.isFinite(min) && next < min) next = min;
    if (max !== undefined && Number.isFinite(max) && next > max) next = max;
    return next;
  };

  const commit = () => {
    editing.current = false;
    const trimmed = draft.trim();
    if (!trimmed) {
      // 空串按最小值处理（若没有最小值则按 0），并回写给上层，避免出现 NaN。
      const fallback = clamp(0);
      setDraft(String(fallback));
      if (fallback !== value) onChange(fallback);
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const next = clamp(parsed);
    setDraft(String(next));
    if (next !== value) onChange(next);
  };

  return (
    <Input
      id={id}
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      step={step}
      placeholder={placeholder}
      disabled={disabled}
      className={className}
      aria-label={ariaLabel}
      value={draft}
      onFocus={() => { editing.current = true; }}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          commit();
        }
      }}
    />
  );
}
