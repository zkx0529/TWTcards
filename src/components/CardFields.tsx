import { useRef, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { NumberField } from '@/components/NumberField';
import { ZoomableImage } from '@/components/ZoomableImage';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { useApp } from '@/state/AppContext';
import type { AddonType, ICardBase, SpecialType } from '@/lib/types';
import { ADDON_HINTS, ADDON_LABELS, calculateCardParts, calculateCardValue, readCardImageForRecognition, readFileAsDataUrl, SPECIAL_HINTS, SPECIAL_LABELS } from '@/lib/twt';
import { buildCardCode, loadRecognitionSettings, resolveSeries } from '@/lib/recognition';
import { recognizeCardWithRetry } from '@/lib/recognitionFlow';
import { fillValuationFromRecognition, mergeSpecials } from '@/lib/recognitionMap';
import { toast } from 'sonner';

export type CardFormValue = Omit<ICardBase, 'seriesId' | 'seriesName' | 'faceValue'> & {
  seriesId: string;
  faceValue?: number;
  /** 属性是否由 AI 识别填入，用于详情页的「AI验真」标签。 */
  aiVerified?: boolean;
};

type CardFieldsProps = {
  value: CardFormValue;
  onChange: (patch: Partial<CardFormValue>) => void;
};

const numberFields = [
  { key: 'ability' as const, label: '基础能力值', min: 1, max: 149 },
  { key: 'advance' as const, label: '进阶等级', min: 0, max: 15 },
  { key: 'enhance' as const, label: '强化等级', min: 0, max: 20 },
  { key: 'breakLevel' as const, label: '突破等级', min: 0, max: 8 },
];

const numberFieldUnits: Record<string, string> = {
  ability: '数值越高卡面价值越高',
  advance: '进阶加成，0-15 级',
  enhance: '强化加成，0-20 级',
  breakLevel: '突破加成，0-8 级',
};

/** 识别结果里各字段的中文名，用于回执展示。 */
const FIELD_LABELS: Record<string, string> = {
  seriesName: '系列',
  personCode: '卡片代号',
  ability: '能力值',
  advance: '进阶',
  enhance: '强化',
  breakLevel: '突破',
  addons: '附加项',
};

export function CardFields({ value, onChange }: CardFieldsProps) {
  const { state } = useApp();
  const [recognizing, setRecognizing] = useState(false);
  // 保留原始 File：识别需要高清图，存档图（900px）看不清属性行里的小数字。
  const sourceFileRef = useRef<File | null>(null);
  // 系列没自动匹配上时，把候选系列摆出来供一键选择。
  const [seriesCandidates, setSeriesCandidates] = useState<Array<{ id: string; name: string; score: number }>>([]);
  const [recognizedSeries, setRecognizedSeries] = useState('');
  const isSpecial = value.specials.length > 0;
  const autoValue = calculateCardValue(value);
  const parts = calculateCardParts(value);

  const toggleArray = <T extends string>(key: 'specials' | 'addons', item: T) => {
    const current = value[key] as T[];
    const next = current.includes(item) ? current.filter((entry) => entry !== item) : [...current, item];
    onChange({ [key]: next } as Partial<CardFormValue>);
  };

  const uploadImage = async (file: File | undefined) => {
    if (!file) return;
    try {
      const dataUrl = await readFileAsDataUrl(file);
      sourceFileRef.current = file;
      onChange({ imageDataUrl: dataUrl });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '图片上传失败');
    }
  };

  const recognize = async () => {
    if (!value.imageDataUrl) {
      toast.error('请先上传卡面图片');
      return;
    }
    setRecognizing(true);
    try {
      const settings = await loadRecognitionSettings();
      const seriesNames = state.series.map((series) => series.name);
      // 优先用高清原图识别；没有原文件时退回存档图。
      const image = sourceFileRef.current
        ? await readCardImageForRecognition(sourceFileRef.current)
        : value.imageDataUrl;
      // 首轮 + 缺项针对性复识别：与用户端「识别卡面计算」共用同一套编排。
      const result = await recognizeCardWithRetry(image, { settings, seriesNames });

      const patch: Partial<CardFormValue> = {};
      const filled: string[] = [];

      // 系列：纯绿/荧光黄横线按颜色判定，其余按卡面文字做模糊检索。
      const seriesMatch = resolveSeries(result, state.series.map((series) => ({ id: series.id, name: series.name })));
      if (seriesMatch.seriesId) {
        patch.seriesId = seriesMatch.seriesId;
        filled.push('seriesName');
      }

      if (result.personCode !== undefined) {
        filled.push('personCode');
        // 卡片代号 = 卡面最后一行那个数字，纯数字；系列由上面的下拉单独记录。
        const code = buildCardCode(result.personCode);
        if (code) patch.cardCode = code;
      }

      // 属性与附加项的回填规则和用户端计算器共用：
      // 越界值不静默钳制、未识别字段不覆盖、附加项只做加法。
      const valuation = fillValuationFromRecognition(result, value.addons);
      Object.assign(patch, valuation.patch);
      valuation.filled.forEach((key) => filled.push(key));
      if (valuation.newAddons.length) {
        patch.addons = valuation.addons;
        filled.push('addons');
      }
      // 特殊卡类型：识别只做加法，不清空用户手工勾选项。
      const mergedSpecials = mergeSpecials(result.specials, value.specials);
      if (mergedSpecials.length) patch.specials = mergedSpecials;

      // 标记这些字段来自 AI 识别，详情页据此展示「AI验真」标签（#13）。
      // 只要确实回填了字段就标记，避免用户误以为仍是手工核对过的数据。
      const hasPatch = Object.keys(patch).length > 0;
      if (hasPatch) patch.aiVerified = true;
      onChange(patch);
      if (!hasPatch) {
        toast.error('未识别出可填入的字段，请手工填写');
        return;
      }
      // 系列没匹配上时把候选摆出来，让用户一键选，而不是自己回忆系列名。
      setSeriesCandidates(seriesMatch.seriesId ? [] : seriesMatch.candidates);
      setRecognizedSeries(seriesMatch.label ?? '');

      const labelOf = (key: string) => FIELD_LABELS[key] ?? key;
      const detail = filled.length ? filled.map(labelOf).join('、') : '部分字段';
      const confidence = result.confidence ? `，置信度 ${Math.round(result.confidence * 100)}%` : '';
      const seriesHint = seriesMatch.seriesId
        ? ''
        : seriesMatch.label
          ? `；未能匹配到「${seriesMatch.label}」，请手工选择系列`
          : '；未能识别系列，请手工选择';
      // 自动勾上的附加项要单独点出来，用户才知道是识别带来的。
      const addonHint = valuation.newAddons.length
        ? `；已自动勾选附加项 ${valuation.newAddons.map((item) => ADDON_LABELS[item]).join('、')}`
        : '';
      // 越界值不静默钳到边界：明确告诉用户哪个字段没采信，避免拿错值去发布。
      const rejectedHint = valuation.rejected.length
        ? `；${valuation.rejected.map(labelOf).join('、')}超出取值范围已忽略，请核对`
        : '';
      toast.success(`识别完成，已填入${detail}${confidence}${addonHint}${rejectedHint}${seriesHint}；该卡将标记为「AI验真」，请核对后再发布`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '识别失败');
    } finally {
      setRecognizing(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid gap-2">
        <Label htmlFor="card-series">卡面系列</Label>
        <NativeSelect id="card-series" className="w-full" value={value.seriesId} onChange={(event) => onChange({ seriesId: event.target.value })}>
          <NativeSelectOption value="">请选择系列</NativeSelectOption>
          {state.series.map((series) => <NativeSelectOption key={series.id} value={series.id}>{series.name}</NativeSelectOption>)}
        </NativeSelect>
        {seriesCandidates.length > 0 && (
          <div className="rounded-lg border border-gold-600/25 bg-gold-600/10 p-2 text-xs">
            <div className="mb-1 text-muted-foreground">
              识别到「{recognizedSeries || '未知系列'}」，未能在库内精确匹配，请选择：
            </div>
            <div className="flex flex-wrap gap-1.5">
              {seriesCandidates.map((candidate) => (
                <button
                  key={candidate.id}
                  type="button"
                  className="rounded border border-gold-600/30 bg-card px-2 py-1 text-xs hover:border-gold-400"
                  onClick={() => { onChange({ seriesId: candidate.id }); setSeriesCandidates([]); }}
                >
                  {candidate.name}
                  <span className="ml-1 text-[10px] text-muted-foreground">{Math.round(candidate.score * 100)}%</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <div className="grid gap-2">
        <Label htmlFor="card-code">卡片代号</Label>
        <Input
          id="card-code"
          inputMode="numeric"
          value={value.cardCode}
          onChange={(event) => onChange({ cardCode: event.target.value.replace(/\D/g, '') })}
          placeholder="例如 29"
        />
        <p className="text-[11px] leading-tight text-muted-foreground">卡面最下面方框里的数字，只有数字（1-9999）。</p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {numberFields.map((field) => (
          <div key={field.key} className="grid gap-1.5">
            <Label htmlFor={`card-${field.key}`}>{field.label}（{field.min}-{field.max}）</Label>
            <NumberField
              id={`card-${field.key}`}
              aria-label={field.label}
              min={field.min}
              max={field.max}
              value={value[field.key]}
              onChange={(next) => onChange({ [field.key]: next } as Partial<CardFormValue>)}
            />
            <p className="text-[11px] leading-tight text-muted-foreground">{numberFieldUnits[field.key]}</p>
          </div>
        ))}
      </div>
      <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
        <div>
          <div className="font-medium text-sm">特殊卡类型</div>
          <p className="mb-2 text-[11px] text-muted-foreground">勾选任意一项后不再自动估价，需在下方手填卡面价值。</p>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {(Object.keys(SPECIAL_LABELS) as SpecialType[]).map((key) => (
            <label key={key} title={SPECIAL_HINTS[key]} className="flex cursor-pointer items-center gap-2 rounded border bg-card px-3 py-2 text-sm">
              <Checkbox checked={value.specials.includes(key)} onCheckedChange={() => toggleArray('specials', key)} />
              {SPECIAL_LABELS[key]}
            </label>
          ))}
        </div>
        <div>
          <div className="font-medium text-sm">附加项</div>
          <p className="mb-2 text-[11px] text-muted-foreground">附加项会按规则放大卡面价值。</p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {(Object.keys(ADDON_LABELS) as AddonType[]).map((key) => (
            <label key={key} title={ADDON_HINTS[key]} className="flex cursor-pointer items-center gap-2 rounded border bg-card px-3 py-2 text-sm">
              <Checkbox checked={value.addons.includes(key)} onCheckedChange={() => toggleArray('addons', key)} />
              {ADDON_LABELS[key]}
              <span className="ml-auto text-[10px] text-muted-foreground">{ADDON_HINTS[key]}</span>
            </label>
          ))}
        </div>
      </div>
      <div className="rounded-lg border border-gold-600/25 bg-gold-600/10 p-3 text-sm">
        {isSpecial ? (
          <div className="grid gap-2">
            <Label htmlFor="card-face-value">卡面价值（TB，需手动填写）</Label>
            <Input id="card-face-value" type="number" min={1} aria-label="卡面价值" value={value.faceValue ?? ''} onChange={(event) => onChange({ faceValue: Number(event.target.value) })} placeholder="请输入卡面价值 TB" />
            <p className="text-[11px] text-muted-foreground">特殊卡不支持自动估价，该值决定出售价上限（面值 × 6）。</p>
          </div>
        ) : (
          <div className="space-y-1">
            <div className="flex items-center justify-between font-semibold"><span>自动计算卡面价值（TB）</span><span className="text-gold-gradient">{autoValue.toLocaleString('zh-CN')} TB</span></div>
            <div className="text-xs text-muted-foreground">基础 {parts.base.toLocaleString()} ＋ 进阶 {parts.advanceValue.toLocaleString()} ＋ 强化 {parts.enhanceValue.toLocaleString()} ＋ 突破 {parts.breakValue.toLocaleString()}，附加项按规则乘算/加值。</div>
          </div>
        )}
      </div>
      <div className="space-y-2">
        <Label htmlFor="card-image">卡面图片（可选，不填将使用所属系列的默认图）</Label>
        <div className="flex flex-wrap items-center gap-3">
          <Input id="card-image" type="file" accept="image/*" onChange={(event) => void uploadImage(event.target.files?.[0])} />
          <Button type="button" variant="secondary" disabled={recognizing} onClick={() => void recognize()}>{recognizing ? '识别中…' : '调用识别 API'}</Button>
        </div>
        <p className="text-[11px] text-muted-foreground">上传后可点「调用识别 API」自动填写上方系列与属性字段，识别结果仍需人工核对。</p>
        {value.imageDataUrl && <ZoomableImage src={value.imageDataUrl} alt="卡面预览" className="h-44 max-w-full rounded-lg border object-contain" title="卡面大图（发布前请核对）" />}
      </div>
    </div>
  );
}
