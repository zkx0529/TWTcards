import { useEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Button } from '@/components/ui/button';
import { NumberField } from '@/components/NumberField';
import { ZoomableImage } from '@/components/ZoomableImage';
import { Camera, ImagePlus, Loader2, ScanLine, Sparkles, Trash2 } from 'lucide-react';
import type { AddonType } from '@/lib/types';
import {
  ADDON_HINTS,
  ADDON_LABELS,
  calculateCardParts,
  calculateCardValue,
  readCardImageForRecognition,
  readFileAsDataUrl,
  SPECIAL_LABELS,
} from '@/lib/twt';
import { loadRecognitionSettings, type IRecognitionSettings } from '@/lib/recognition';
import { recognizeCardWithRetry } from '@/lib/recognitionFlow';
import { fillValuationFromRecognition } from '@/lib/recognitionMap';

type NumericField = 'ability' | 'advance' | 'enhance' | 'breakLevel';

type CalcForm = Record<NumericField, number> & { addons: AddonType[] };

type ValueSource = 'manual' | 'ai' | 'adjusted';

type Receipt = { tone: 'success' | 'warning' | 'error'; text: string };

const numberFields: Array<{ key: NumericField; label: string; min: number; max: number }> = [
  { key: 'ability', label: '基础能力值', min: 1, max: 149 },
  { key: 'advance', label: '进阶等级', min: 0, max: 15 },
  { key: 'enhance', label: '强化等级', min: 0, max: 20 },
  { key: 'breakLevel', label: '突破等级', min: 0, max: 8 },
];

const ATTRIBUTE_LABELS: Record<string, string> = {
  ability: '能力值',
  advance: '进阶',
  enhance: '强化',
  breakLevel: '突破',
};

const INITIAL_FORM: CalcForm = { ability: 143, advance: 1, enhance: 2, breakLevel: 1, addons: [] };

/**
 * 卡面价值计算器。
 *
 * 两种用法：手动填参数，或上传 / 拍摄卡面让视觉识别自动回填参数后计算。
 * 识别与发布表单共用 recognitionFlow（首轮 + 缺项复识别）和
 * fillValuationFromRecognition（属性范围 / 附加项并集），规则只写一遍。
 * 计算器不写库、不发命令 —— 识别结果只落在本地表单上，用户可随时改。
 */
export function CalculatorDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [form, setForm] = useState<CalcForm>(INITIAL_FORM);
  const [settings, setSettings] = useState<IRecognitionSettings | null>(null);
  const [recognizing, setRecognizing] = useState(false);
  const [imageDataUrl, setImageDataUrl] = useState('');
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [source, setSource] = useState<ValueSource>('manual');
  // 伪进度：视觉模型不回报真实进度，按耗时估算一个前快后慢、封顶 95% 的进度。
  const [progress, setProgress] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  const value = calculateCardValue(form);
  const parts = calculateCardParts(form);

  // 识别配置存服务端；后台停用识别时，这里只保留手动计算。
  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    loadRecognitionSettings().then((loaded) => {
      if (cancelled) return;
      setSettings(loaded);
      // 识别回执是一次性提示，不跨「关闭再打开」保留。
      // 放在异步回调里而不是 effect 同步体，避免多余的级联渲染。
      setReceipt(null);
    });
    return () => { cancelled = true; };
  }, [open]);

  // 识别通常要几秒到十几秒，没有反馈用户会以为卡死。
  // 进度由耗时估算：指数曲线前快后慢，封顶 95%（真正完成才收起），
  // 不会给「99% 卡住」的错觉；定时器随识别结束 / 组件卸载清理。
  useEffect(() => {
    if (!recognizing) return undefined;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      const elapsed = Date.now() - startedAt;
      const next = Math.min(95, Math.round(95 * (1 - Math.exp(-elapsed / 3800))));
      setProgress((prev) => (next > prev ? next : prev));
    }, 120);
    return () => { window.clearInterval(timer); };
  }, [recognizing]);

  /** 手动改动过参数后如实标注来源，避免把人工调整过的值当成 AI 的结论。 */
  const updateForm = (patch: Partial<CalcForm>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    setSource((prev) => (prev === 'manual' ? 'manual' : 'adjusted'));
  };

  const pickImage = async (file: File | undefined) => {
    if (!file) return;
    try {
      // 预览用压缩图，识别时再从原 File 读高清图（属性行小字才看得清）。
      setImageDataUrl(await readFileAsDataUrl(file));
      setSourceFile(file);
      setReceipt(null);
    } catch (error) {
      setReceipt({ tone: 'error', text: error instanceof Error ? error.message : '图片读取失败' });
    }
  };

  const clearImage = () => {
    setImageDataUrl('');
    setSourceFile(null);
    setReceipt(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
  };

  const runRecognition = async () => {
    if (!imageDataUrl) {
      setReceipt({ tone: 'error', text: '请先上传或拍摄卡面图片' });
      return;
    }
    if (!settings) {
      setReceipt({ tone: 'error', text: '识别配置尚未就绪，请稍后重试' });
      return;
    }
    if (!settings.enabled) {
      setReceipt({ tone: 'error', text: '管理员已停用卡片识别，请手动输入参数计算' });
      return;
    }
    setRecognizing(true);
    setReceipt(null);
    // 先给一个非零起点，点完按钮立刻能看到进度条在动。
    setProgress(3);
    try {
      const image = sourceFile ? await readCardImageForRecognition(sourceFile) : imageDataUrl;
      // 首轮全量识别（这样能顺带发现特殊卡），但复识别只补属性与附加项，
      // 计算器不需要系列和卡片代号，不必为它们多打一次模型。
      const result = await recognizeCardWithRetry(image, {
        settings,
        required: { attributes: true, addons: true, series: false, personCode: false },
      });
      const fill = fillValuationFromRecognition(result, form.addons);
      if (!Object.keys(fill.patch).length && !fill.newAddons.length) {
        setReceipt({
          tone: 'error',
          text: '未识别出可用于计算的属性或附加项，请换一张更清晰的卡面图，或手动输入参数',
        });
        return;
      }

      setForm((prev) => ({
        ...prev,
        ...fill.patch,
        ...(fill.newAddons.length ? { addons: fill.addons } : {}),
      }));
      setSource('ai');

      const filledLabels = [
        ...fill.filled.map((key) => ATTRIBUTE_LABELS[key] ?? key),
        ...(fill.newAddons.length ? [fill.newAddons.map((item) => ADDON_LABELS[item]).join('、')] : []),
      ];
      const confidence = result.confidence ? `，置信度 ${Math.round(result.confidence * 100)}%` : '';
      const rejectedHint = fill.rejected.length
        ? `；${fill.rejected.map((key) => ATTRIBUTE_LABELS[key] ?? key).join('、')}超出取值范围已忽略，请核对`
        : '';
      const specialLabels = (result.specials ?? []).map((item) => SPECIAL_LABELS[item]);
      const specialHint = specialLabels.length
        ? `；检测到特殊卡（${specialLabels.join('、')}），本结果仅按普通卡规则估算，不能作为定价依据`
        : '';
      const warning = Boolean(fill.rejected.length || specialLabels.length);
      setReceipt({
        tone: warning ? 'warning' : 'success',
        text: `识别完成：已填入${filledLabels.join('、') || '部分参数'}${confidence}${rejectedHint}${specialHint}；结果请人工核对后再使用`,
      });
    } catch (error) {
      setReceipt({ tone: 'error', text: error instanceof Error ? error.message : '识别失败' });
    } finally {
      setRecognizing(false);
      setProgress(0);
    }
  };

  const sourceText = source === 'ai' ? 'AI 识别' : source === 'adjusted' ? 'AI 识别 + 人工调整' : '手动输入';
  const recognitionDisabled = recognizing || !imageDataUrl || !settings?.enabled;
  const progressPhase = progress < 12
    ? '正在读取卡面高清图…'
    : progress < 40
      ? '视觉模型正在识别卡面…'
      : progress < 75
        ? '正在解析属性行与卡面标记…'
        : '正在核对字段并准备回填…';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* 内容区滚动，估值结果常驻底部：识别或改参数后不必往下翻就能看到价值。 */}
      <DialogContent className="flex max-h-[88vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto p-6">
          <DialogHeader>
            <DialogTitle>卡面价值计算器</DialogTitle>
            <DialogDescription>可手动填写参数，也可上传 / 拍摄卡面自动识别后计算；普通卡按官方规则计算，特殊卡不支持自动估价。</DialogDescription>
          </DialogHeader>

          <section className="rounded-lg border border-gold-600/25 bg-gold-600/[0.06] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-gold-300">
                <ScanLine className="h-4 w-4" />卡片识别计算
              </div>
              <span className="text-[11px] text-muted-foreground">上传或拍摄卡面，自动填入下方参数</span>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {/* 两个原生 file input：带 capture 的那个在手机端直接调后置摄像头，桌面端仍可选文件。 */}
              <input
                ref={fileInputRef}
                id="calc-image"
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(event) => { void pickImage(event.target.files?.[0]); }}
              />
              <input
                ref={cameraInputRef}
                id="calc-camera"
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(event) => { void pickImage(event.target.files?.[0]); }}
              />
              <Button type="button" size="sm" variant="outline" disabled={recognizing} onClick={() => fileInputRef.current?.click()}>
                <ImagePlus className="mr-1 h-4 w-4" />上传卡面图
              </Button>
              <Button type="button" size="sm" variant="outline" disabled={recognizing} onClick={() => cameraInputRef.current?.click()}>
                <Camera className="mr-1 h-4 w-4" />拍照识别
              </Button>
              <Button type="button" size="sm" disabled={recognitionDisabled} onClick={() => { void runRecognition(); }}>
                {recognizing ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1 h-4 w-4" />}
                {recognizing ? '识别中…' : '开始识别计算'}
              </Button>
              {imageDataUrl && (
                <Button type="button" size="sm" variant="ghost" disabled={recognizing} onClick={clearImage}>
                  <Trash2 className="mr-1 h-4 w-4" />清除图片
                </Button>
              )}
            </div>

            {imageDataUrl && (
              <ZoomableImage src={imageDataUrl} alt="待识别卡面预览" className="h-36 max-w-full rounded-lg border object-contain" />
            )}
            {recognizing && (
              <div className="mt-3 rounded-md border border-gold-600/30 bg-gold-600/10 p-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span id="calc-recognition-phase" className="flex items-center gap-1.5 text-gold-300">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />{progressPhase}
                  </span>
                  <span className="font-mono tabular-nums text-gold-300">{progress}%</span>
                </div>
                <div
                  role="progressbar"
                  aria-label="识别进度"
                  aria-describedby="calc-recognition-phase"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progress}
                  className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-gold-600/20"
                >
                  <div className="h-full rounded-full bg-gold-400 transition-[width] duration-300 ease-out" style={{ width: `${progress}%` }} />
                </div>
                <p className="mt-1.5 text-[11px] text-muted-foreground">识别通常需数秒，进度为阶段估算；请保持弹窗打开，识别结果出来后仍需人工核对。</p>
              </div>
            )}
            {!settings && <p className="mt-2 text-xs text-muted-foreground">正在读取识别配置……</p>}
            {settings && !settings.enabled && (
              <p className="mt-2 text-xs text-gold-300">管理员已停用卡片识别，当前只能手动输入参数计算。</p>
            )}
            {receipt && (
              <div
                role="status"
                className={`mt-3 rounded-md border px-3 py-2 text-xs leading-relaxed ${
                  receipt.tone === 'error'
                    ? 'border-destructive/40 bg-destructive/10 text-destructive'
                    : receipt.tone === 'warning'
                      ? 'border-gold-600/40 bg-gold-600/10 text-gold-300'
                      : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                }`}
              >
                {receipt.text}
              </div>
            )}
            <p className="mt-2 text-[11px] text-muted-foreground">识别只读取卡面属性与附加项，不会发布交易或修改你的卡片数据；结果请人工核对。</p>
          </section>

          <div className="grid grid-cols-2 gap-3">
            {numberFields.map(({ key, label, min, max }) => (
              <div key={key} className="grid gap-1.5">
                <Label htmlFor={`calc-${key}`}>{label}（{min}-{max}）</Label>
                <NumberField
                  id={`calc-${key}`}
                  aria-label={label}
                  min={min}
                  max={max}
                  disabled={recognizing}
                  value={form[key]}
                  onChange={(next) => updateForm({ [key]: next } as Partial<CalcForm>)}
                />
              </div>
            ))}
          </div>
          <div className="grid gap-2">
            <div className="text-sm font-medium">附加项（影响估值）</div>
            <div className="grid grid-cols-2 gap-2">
              {(Object.keys(ADDON_LABELS) as AddonType[]).map((key) => (
                <label key={key} title={ADDON_HINTS[key]} className="flex cursor-pointer items-center gap-2 rounded border bg-card px-3 py-2 text-sm">
                  <Checkbox
                    disabled={recognizing}
                    checked={form.addons.includes(key)}
                    onCheckedChange={(checked) => updateForm({
                      addons: checked ? [...form.addons, key] : form.addons.filter((item) => item !== key),
                    })}
                  />
                  {ADDON_LABELS[key]}
                  <span className="ml-auto text-[10px] text-muted-foreground">{ADDON_HINTS[key]}</span>
                </label>
              ))}
            </div>
          </div>
        </div>

        <div className="shrink-0 border-t bg-muted/40 p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 text-base font-bold">
            <span>卡面价值（TB）<span className="ml-2 align-middle text-[10px] font-normal text-muted-foreground">参数来源：{sourceText}</span></span>
            <span className="text-gold-gradient">{value.toLocaleString('zh-CN')} TB</span>
          </div>
          <div className="mt-2 space-y-1 text-xs text-muted-foreground">
            <div>基础能力加成：{parts.base.toLocaleString()} TB</div>
            <div>进阶加成：{parts.advanceValue.toLocaleString()} TB；强化加成：{parts.enhanceValue.toLocaleString()} TB；突破加成：{parts.breakValue.toLocaleString()} TB</div>
            <div>附加项乘区：×{parts.addonMultiplier.toFixed(3)}；卡背加值：{parts.cardBackValue.toLocaleString()} TB</div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
