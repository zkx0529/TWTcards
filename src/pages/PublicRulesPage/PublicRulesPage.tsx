import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ADDON_HINTS, ADDON_LABELS, SPECIAL_LABELS, SPECIAL_HINTS, VIP_LABELS, VIP_RATES, calculateCardParts, formatTb } from '@/lib/twt';
import { fadeUp, staggerContainer } from '@/lib/motion';
import type { VipLevel } from '@/lib/types';

/** 公示页只陈述代码里真实生效的规则，所有数值与 lib/twt.ts、state/AppProvider.tsx 保持一致。 */

const CHECKIN_RULES: Array<{ range: string; entries: Array<{ rate: string; reward: number }> }> = [
  {
    range: 'V0 - V3（普通用户）',
    entries: [
      { rate: '90%', reward: 100 },
      { rate: '9%', reward: 1000 },
      { rate: '1%', reward: 10000 },
    ],
  },
  {
    range: 'V4 - V6（资深用户）',
    entries: [
      { rate: '90%', reward: 1000 },
      { rate: '9%', reward: 5000 },
      { rate: '1%', reward: 20000 },
    ],
  },
  {
    range: 'V7（顶级用户）',
    entries: [
      { rate: '60%', reward: 2000 },
      { rate: '39.9%', reward: 10000 },
      { rate: '0.1%', reward: 1000000 },
    ],
  },
];

const ABILITY_TABLE: Array<[number, number]> = [
  [141, 10000], [142, 12000], [143, 14000], [144, 16000], [145, 18000],
  [146, 20000], [147, 24000], [148, 26000], [149, 30000],
];

const TIER_TABLES: Array<{ title: string; max: number; rows: Array<{ range: string; unit: number }> }> = [
  {
    title: '进阶等级加成',
    max: 15,
    rows: [
      { range: '0 - 5 级', unit: 300 },
      { range: '6 - 10 级', unit: 450 },
      { range: '11 - 14 级', unit: 600 },
      { range: '第 15 级', unit: 800 },
    ],
  },
  {
    title: '强化等级加成',
    max: 20,
    rows: [
      { range: '0 - 5 级', unit: 100 },
      { range: '6 - 10 级', unit: 150 },
      { range: '11 - 15 级', unit: 200 },
      { range: '16 - 19 级', unit: 300 },
      { range: '第 20 级', unit: 450 },
    ],
  },
  {
    title: '突破等级加成',
    max: 8,
    rows: [
      { range: '0 - 3 级', unit: 500 },
      { range: '4 - 5 级', unit: 300 },
      { range: '6 - 7 级', unit: 300 },
      { range: '第 8 级', unit: 300 },
    ],
  },
];

const zebraRow = '[&:nth-child(even)]:bg-white/[0.02]';

function SectionCard({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader className="border-b border-white/[0.06]">
        <div className="flex items-center gap-2.5">
          <span aria-hidden className="h-4 w-0.5 shrink-0 rounded-full bg-gold-500/70" />
          <CardTitle className="text-lg">{title}</CardTitle>
        </div>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent className="space-y-4 pt-5">{children}</CardContent>
    </Card>
  );
}

/** 计算器示例：用于直观展示同一张卡在不同属性下的估价差异。 */
function WorkedExample() {
  const sample = calculateCardParts({ ability: 143, advance: 10, enhance: 20, breakLevel: 8, addons: [] });
  const withOnly1 = calculateCardParts({ ability: 143, advance: 10, enhance: 20, breakLevel: 8, addons: ['only1'] });
  const subtotal = sample.ordinarySubtotal;
  return (
    <div className="rounded-lg border border-white/[0.08] bg-muted/30 p-4 text-sm">
      <div className="font-medium">示例：能力值 143 / 进阶 10 / 强化 20 / 突破 8</div>
      <div className="mt-2 space-y-1 text-muted-foreground">
        <div>基础 {formatTb(sample.base)} TB ＋ 进阶 {formatTb(sample.advanceValue)} TB ＋ 强化 {formatTb(sample.enhanceValue)} TB ＋ 突破 {formatTb(sample.breakValue)} TB ＝ <span className="font-bold text-foreground">{formatTb(subtotal)} TB</span></div>
        <div>未勾选附加项时，卡面价值即为 <span className="font-bold text-gold-400">{formatTb(Math.round(subtotal))} TB</span>，出售价上限为其 6 倍，即 {formatTb(Math.round(subtotal) * 6)} TB</div>
        <div>若再勾选「Only1」（×1.4），卡面价值变为 <span className="font-bold text-gold-400">{formatTb(Math.round(withOnly1.ordinarySubtotal * withOnly1.addonMultiplier))} TB</span></div>
      </div>
    </div>
  );
}

export default function PublicRulesPage() {
  return (
    <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-5">
      <motion.div variants={fadeUp} className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[radial-gradient(ellipse_50%_60%_at_15%_0%,hsl(43_55%_47%/0.08),transparent)] p-6">
        <h1 className="text-2xl font-black text-white">信息公示</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          本页公示站内所有数值规则的计算办法，包括卡面价值估价、签到奖励概率、VIP 等级费率差距、拍卖与交付手续费等。
          所有规则均与程序实际执行逻辑一致，如有疑问请以本页为准。
        </p>
      </motion.div>

      <motion.div variants={fadeUp}>
        <SectionCard
          title="一、卡面价值计算办法"
          description="普通卡由程序按官方规则自动估价；特殊卡不支持自动估价，需由卖家手动填写卡面价值。卡面价值同时决定出售价上限（面值 × 6）。"
        >
          <div className="rounded-lg border border-white/[0.08] bg-muted/40 p-4 text-sm">
            <div className="font-medium">计算公式</div>
            <div className="mt-2 font-mono text-xs leading-relaxed text-muted-foreground">
              卡面价值 ＝（基础能力值 ＋ 进阶加成 ＋ 强化加成 ＋ 突破加成）× 附加项乘区 ＋ 卡背加值
            </div>
          </div>

          <div>
            <div className="mb-2 text-sm font-medium">1. 基础能力值（取值 1-149）</div>
            <p className="mb-2 text-xs text-muted-foreground">能力值 ≤ 141 时统一按 10,000 TB 计算；142 及以上按下表阶梯计算：</p>
            <Table>
              <TableHeader><TableRow><TableHead>基础能力值</TableHead><TableHead className="text-right">基础价值（TB）</TableHead></TableRow></TableHeader>
              <TableBody>
                {ABILITY_TABLE.map(([ability, value]) => (
                  <TableRow key={ability} className={zebraRow}><TableCell>{ability}{ability === 141 ? ' 及以下' : ''}</TableCell><TableCell className="text-right font-mono">{formatTb(value)}</TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            {TIER_TABLES.map((tier) => (
              <div key={tier.title}>
                <div className="mb-2 text-sm font-medium">{tier.title}（0 - {tier.max}）</div>
                <Table>
                  <TableHeader><TableRow><TableHead>区间</TableHead><TableHead className="text-right">每级加值（TB）</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {tier.rows.map((row) => (
                      <TableRow key={row.range} className={zebraRow}><TableCell className="text-xs">{row.range}</TableCell><TableCell className="text-right font-mono">{formatTb(row.unit)}</TableCell></TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">说明：各区间为阶梯累进计算，例如进阶 12 级 ＝ 5×300 ＋ 5×450 ＋ 2×600，而非按最高档统一单价计算。</p>

          <div>
            <div className="mb-2 text-sm font-medium">2. 附加项影响</div>
            <Table>
              <TableHeader><TableRow><TableHead>附加项</TableHead><TableHead>对卡面价值的影响</TableHead></TableRow></TableHeader>
              <TableBody>
                {(Object.keys(ADDON_LABELS) as Array<keyof typeof ADDON_LABELS>).map((key) => (
                  <TableRow key={key} className={zebraRow}><TableCell>{ADDON_LABELS[key]}</TableCell><TableCell>{ADDON_HINTS[key]}</TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <div>
            <div className="mb-2 text-sm font-medium">3. 特殊卡类型</div>
            <p className="mb-2 text-xs text-muted-foreground">勾选任意一项后不再自动估价，需卖家手填卡面价值：</p>
            <div className="flex flex-wrap gap-2">
              {(Object.keys(SPECIAL_LABELS) as Array<keyof typeof SPECIAL_LABELS>).map((key) => (
                <Badge key={key} variant="outline" title={SPECIAL_HINTS[key]}>{SPECIAL_LABELS[key]} · {SPECIAL_HINTS[key]}</Badge>
              ))}
            </div>
          </div>

          <WorkedExample />
        </SectionCard>
      </motion.div>

      <motion.div variants={fadeUp}>
        <SectionCard
          title="二、VIP 等级费率差距"
          description="VIP 等级决定卖家出售卡牌时的实际到手比例，等级越高扣费越少。等级可在「个人设置」与后台调整。"
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>VIP 等级</TableHead>
                <TableHead className="text-right">卖家到手比例</TableHead>
                <TableHead className="text-right">平台扣除</TableHead>
                <TableHead className="text-right">出售 10,000 TB 实收</TableHead>
                <TableHead>相对 V0 差距</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {VIP_LABELS.map((label, index) => {
                const rate = VIP_RATES[index as VipLevel];
                const gain = rate - VIP_RATES[0];
                return (
                  <TableRow key={label} className={zebraRow}>
                    <TableCell className="font-medium">{label}</TableCell>
                    <TableCell className="text-right font-mono">{Math.round(rate * 100)}%</TableCell>
                    <TableCell className="text-right font-mono">{Math.round((1 - rate) * 100)}%</TableCell>
                    <TableCell className="text-right font-mono text-gold-400">{formatTb(10000 * rate)} TB</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{index === 0 ? '基准' : `多收 ${formatTb(10000 * gain)} TB`}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <p className="text-xs text-muted-foreground">其他等级特权：V4 及以上可发起拍卖；商城商品可设置「最低可购 VIP 等级」限制。</p>
        </SectionCard>
      </motion.div>

      <motion.div variants={fadeUp}>
        <SectionCard
          title="三、每日签到奖励概率"
          description="每天可签到一次，奖励由程序随机产生并直接计入 TB 余额，同时通过站内邮箱通知。签到结果与公示概率完全一致。"
        >
          {CHECKIN_RULES.map((group) => (
            <div key={group.range}>
              <div className="mb-2 text-sm font-medium">{group.range}</div>
              <Table>
                <TableHeader><TableRow><TableHead>中奖概率</TableHead><TableHead className="text-right">奖励（TB）</TableHead><TableHead>说明</TableHead></TableRow></TableHeader>
                <TableBody>
                  {group.entries.map((entry) => (
                    <TableRow key={entry.reward} className={zebraRow}>
                      <TableCell className="font-mono">{entry.rate}</TableCell>
                      <TableCell className="text-right font-mono text-gold-400">{formatTb(entry.reward)} TB</TableCell>
                      <TableCell className="text-xs text-muted-foreground">随机判定，命中即入账</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ))}
          <p className="text-xs text-muted-foreground">说明：等级判定优先，V7 命中专属概率表，不与 V0-V3 / V4-V6 叠加；每个自然日仅可签到一次。</p>
        </SectionCard>
      </motion.div>

      <motion.div variants={fadeUp}>
        <SectionCard
          title="四、拍卖规则与手续费"
          description="拍卖涉及多方资金往来，以下为参与拍卖需要知晓的全部费用与违约成本。"
        >
          <Table>
            <TableHeader><TableRow><TableHead>项目</TableHead><TableHead className="text-right">金额 / 比例</TableHead><TableHead>说明</TableHead></TableRow></TableHeader>
            <TableBody>
              <TableRow className={zebraRow}><TableCell>参与门槛</TableCell><TableCell className="text-right font-mono">V4+</TableCell><TableCell className="text-xs text-muted-foreground">仅 V4 及以上用户可发起拍卖</TableCell></TableRow>
              <TableRow className={zebraRow}><TableCell>出价保证金</TableCell><TableCell className="text-right font-mono">10,000 TB</TableCell><TableCell className="text-xs text-muted-foreground">首次参与某场拍卖时冻结，后续加价不重复扣取；保证金不抵扣成交价</TableCell></TableRow>
              <TableRow className={zebraRow}><TableCell>成交手续费</TableCell><TableCell className="text-right font-mono">5%</TableCell><TableCell className="text-xs text-muted-foreground">成交后由平台从卖家货款中扣除</TableCell></TableRow>
              <TableRow className={zebraRow}><TableCell>最低加价幅度</TableCell><TableCell className="text-right font-mono">≥ 100 TB</TableCell><TableCell className="text-xs text-muted-foreground">每次出价至少在当前最高价基础上加价该幅度</TableCell></TableRow>
              <TableRow className={zebraRow}><TableCell>卖家取消罚金（已有人出价）</TableCell><TableCell className="text-right font-mono">当前最高价 × 50%</TableCell><TableCell className="text-xs text-muted-foreground">卖家中途取消拍卖需承担违约成本</TableCell></TableRow>
              <TableRow className={zebraRow}><TableCell>卖家取消罚金（无人出价）</TableCell><TableCell className="text-right font-mono">卡面价值 × 20%</TableCell><TableCell className="text-xs text-muted-foreground">无人出价时取消的违约成本</TableCell></TableRow>
              <TableRow className={zebraRow}><TableCell>未中标保证金</TableCell><TableCell className="text-right font-mono">全额退回</TableCell><TableCell className="text-xs text-muted-foreground">结算后自动退回，并通过站内邮箱通知</TableCell></TableRow>
              <TableRow className={zebraRow}><TableCell>成交付款期限</TableCell><TableCell className="text-right font-mono">7 日</TableCell><TableCell className="text-xs text-muted-foreground">中拍人需在「我的订单」中完成付款，逾期订单可由管理员退款</TableCell></TableRow>
              <TableRow className={zebraRow}><TableCell>无人出价</TableCell><TableCell className="text-right font-mono">自动作废</TableCell><TableCell className="text-xs text-muted-foreground">拍卖结束且无任何人出价时拍卖自动作废</TableCell></TableRow>
            </TableBody>
          </Table>
        </SectionCard>
      </motion.div>

      <motion.div variants={fadeUp}>
        <SectionCard
          title="五、交易与交付规则"
          description="卡牌交易支持两种交付方式，交付码由管理员在后台核销后交易才算完成。"
        >
          <Table>
            <TableHeader><TableRow><TableHead>项目</TableHead><TableHead>规则</TableHead></TableRow></TableHeader>
            <TableBody>
              <TableRow className={zebraRow}><TableCell>出售价上限</TableCell><TableCell className="text-xs">不高于卡面价值的 6 倍</TableCell></TableRow>
              <TableRow className={zebraRow}><TableCell>官方交付</TableCell><TableCell className="text-xs">系统生成 CARD-XXXX-XXXX 交付码，买家凭码由管理员核销</TableCell></TableRow>
              <TableRow className={zebraRow}><TableCell>卖家交付</TableCell><TableCell className="text-xs">卖家自行展示联系方式与买家线下核销，联系方式对买家可见</TableCell></TableRow>
              <TableRow className={zebraRow}><TableCell>商城购买</TableCell><TableCell className="text-xs">单次限购 1 - 99 件，支持不限购 / 总限购 / 每周 / 每月 / 每年限购；另可设置前置商品，需先买满指定件数才可购买</TableCell></TableRow>
              <TableRow className={zebraRow}><TableCell>商城下架</TableCell><TableCell className="text-xs">商品可设置下架日期，到期自动下架；库存售罄后购买按钮禁用</TableCell></TableRow>
              <TableRow className={zebraRow}><TableCell>退款规则</TableCell><TableCell className="text-xs">已核销（已交付）的订单不可退款；其余订单可由管理员退款并回补库存</TableCell></TableRow>
            </TableBody>
          </Table>
        </SectionCard>
      </motion.div>

      <motion.div variants={fadeUp}>
        <SectionCard
          title="六、VIP 等级与功能权限"
          description="部分功能对 VIP 等级有门槛要求，公示如下以便对照。"
        >
          <Table>
            <TableHeader><TableRow><TableHead>功能</TableHead><TableHead className="text-right">所需等级</TableHead><TableHead>说明</TableHead></TableRow></TableHeader>
            <TableBody>
              <TableRow className={zebraRow}><TableCell>发布卡牌交易</TableCell><TableCell className="text-right font-mono">V0+</TableCell><TableCell className="text-xs text-muted-foreground">无门槛</TableCell></TableRow>
              <TableRow className={zebraRow}><TableCell>商城购买</TableCell><TableCell className="text-right font-mono">V0+</TableCell><TableCell className="text-xs text-muted-foreground">部分商品可单独设置「最低可购 VIP 等级」</TableCell></TableRow>
              <TableRow className={zebraRow}><TableCell>参与拍卖出价</TableCell><TableCell className="text-right font-mono">V0+</TableCell><TableCell className="text-xs text-muted-foreground">参与需冻结 10,000 TB 保证金</TableCell></TableRow>
              <TableRow className={zebraRow}><TableCell>发起拍卖</TableCell><TableCell className="text-right font-mono">V4+</TableCell><TableCell className="text-xs text-muted-foreground">低于 V4 无法创建拍卖</TableCell></TableRow>
              <TableRow className={zebraRow}><TableCell>签到奖励加成</TableCell><TableCell className="text-right font-mono">V4+ / V7</TableCell><TableCell className="text-xs text-muted-foreground">V4-V6 使用资深概率表，V7 使用顶级概率表</TableCell></TableRow>
            </TableBody>
          </Table>
        </SectionCard>
      </motion.div>

      <motion.div variants={fadeUp}>
        <SectionCard
          title="七、其他费用"
        >
          <Table>
            <TableHeader><TableRow><TableHead>项目</TableHead><TableHead className="text-right">费用</TableHead><TableHead>说明</TableHead></TableRow></TableHeader>
            <TableBody>
              <TableRow className={zebraRow}><TableCell>卡片识别 API</TableCell><TableCell className="text-right font-mono">按服务商计费</TableCell><TableCell className="text-xs text-muted-foreground">由用户自行配置 API Key 并直接向所选服务商付费，平台不额外收费</TableCell></TableRow>
            </TableBody>
          </Table>
        </SectionCard>
      </motion.div>

      <motion.div variants={fadeUp} className="flex justify-end pb-4">
        <Button asChild variant="outline"><Link to="/">返回交易大厅</Link></Button>
      </motion.div>
    </motion.div>
  );
}
