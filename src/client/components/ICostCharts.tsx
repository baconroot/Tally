import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChartHistogram, ChartPie, Right, TrendTwo } from '@icon-park/react';
import { formatMoney } from '@client/lib/format';
import { DynamicIcon } from '@client/lib/icons';

export interface TrendPoint {
  key: string;
  label: string;
  expense_base_cents: number;
  income_base_cents: number;
  net_base_cents: number;
}

export interface CategorySlice {
  category_id: string;
  name: string;
  icon: string;
  color: string;
  amount_base_cents: number;
  count: number;
  percent: number;
}

export interface NetWorthPoint {
  key: string;
  label: string;
  net_base_cents: number;
  assets_base_cents: number;
  liabilities_base_cents: number;
}

/**
 * Warm golden-yellow rounded badge matching iCost's signature section headers
 */
export function SectionBadge({
  children,
  color = 'var(--icost-amber)',
  rounded = 'rounded-[6px]',
}: {
  children: React.ReactNode;
  color?: string;
  rounded?: string;
}) {
  return (
    <span
      className={`inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center text-white ${rounded}`}
      style={{ backgroundColor: color }}
    >
      {children}
    </span>
  );
}

/**
 * Exact iCost vertical pill-track bar chart ("支出统计图" / "收入统计图" / "结余统计图")
 * In 结余 mode, renders true bidirectional positive-up emerald green bars & negative-down coral red bars!
 */
export function ICostBarChartCard({
  trend,
  displayCurrency,
  toDisplayCents,
  height = 176,
  mode = 'month',
}: {
  trend: TrendPoint[];
  displayCurrency: string;
  toDisplayCents: (baseCents: number) => number;
  height?: number;
  mode?: 'month' | 'year';
}) {
  const [series, setSeries] = useState<'expense' | 'income' | 'net'>('expense');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const items = useMemo(() => {
    return trend.map((t) => {
      const raw =
        series === 'expense'
          ? t.expense_base_cents
          : series === 'income'
            ? t.income_base_cents
            : t.net_base_cents;
      return {
        key: t.key,
        label: t.label,
        displayCents: toDisplayCents(raw),
      };
    });
  }, [trend, series, toDisplayCents]);

  const { maxPos, maxNeg } = useMemo(() => {
    let pos = 0;
    let neg = 0;
    for (const it of items) {
      if (it.displayCents > pos) pos = it.displayCents;
      if (it.displayCents < 0 && Math.abs(it.displayCents) > neg) neg = Math.abs(it.displayCents);
    }
    return { maxPos: pos, maxNeg: neg };
  }, [items]);

  const hasBidirectional = series === 'net' && maxNeg > 0;
  const maxAbs = Math.max(maxPos, maxNeg);

  const avgCents = useMemo(() => {
    if (items.length === 0) return 0;
    const sum = items.reduce((a, b) => a + b.displayCents, 0);
    return Math.round(sum / items.length);
  }, [items]);

  const peakIdx = useMemo(() => {
    let best = -1;
    let bestVal = 0;
    items.forEach((it, idx) => {
      if (Math.abs(it.displayCents) > bestVal) {
        bestVal = Math.abs(it.displayCents);
        best = idx;
      }
    });
    return best;
  }, [items]);

  const activeIdx = hoveredIdx !== null ? hoveredIdx : peakIdx;
  const activeItem = activeIdx >= 0 ? items[activeIdx] : null;

  // Baseline split ratio for bidirectional Net chart (matching iCost screenshot!)
  const zeroLineBottomPct = useMemo(() => {
    if (!hasBidirectional) return 0;
    if (maxPos === 0) return 85;
    const totalSpan = maxPos + maxNeg;
    return Math.min(45, Math.max(16, (maxNeg / totalSpan) * 100));
  }, [hasBidirectional, maxPos, maxNeg]);

  const avgPct = maxAbs > 0 ? Math.min(92, Math.max(6, (Math.abs(avgCents) / maxAbs) * 100)) : 0;

  const titleLabel =
    series === 'expense' ? '支出统计图' : series === 'income' ? '收入统计图' : '结余统计图';

  const firstLabel = items[0]?.label || '';
  const midLabel = items[Math.floor(items.length / 2)]?.label || '';
  const lastLabel = items[items.length - 1]?.label || '';

  return (
    <div className="icost-card flex flex-col p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <SectionBadge>
            <ChartHistogram theme="outline" size="11" strokeWidth={3.6} />
          </SectionBadge>
          <span className="text-[14px] font-semibold text-[var(--ink)]">{titleLabel}</span>
          <span className="num truncate text-[12px] text-[var(--ink-3)]">
            平均值: {formatMoney(avgCents, displayCurrency)}
          </span>
        </div>
        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[var(--surface-2)] text-[var(--ink-2)]">
          <ChartHistogram theme="outline" size="13" strokeWidth={3.4} />
        </span>
      </div>

      {/* Floating pill callout matching iCost */}
      <div className="mb-2 flex h-6 items-center">
        {activeItem && activeItem.displayCents !== 0 ? (
          <div className="num inline-flex items-center gap-1 rounded-full bg-[var(--surface-2)] px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--ink)]">
            <span>
              {mode === 'year' ? activeItem.label : activeItem.label.replace('-', '月') + '日'}
            </span>
            <span className="font-semibold">
              {formatMoney(activeItem.displayCents, displayCurrency)}
            </span>
            <Right theme="outline" size="11" fill="var(--ink-3)" strokeWidth={3.5} />
          </div>
        ) : (
          <span className="text-[11px] text-transparent">.</span>
        )}
      </div>

      {/* Vertical Pill-Track Columns */}
      <div
        className="relative flex w-full items-stretch gap-[3px] sm:gap-[4px]"
        style={{ height }}
        onMouseLeave={() => setHoveredIdx(null)}
      >
        {/* Dashed baseline / average line */}
        {hasBidirectional ? (
          <div
            className="pointer-events-none absolute inset-x-0 z-10 border-t border-dashed border-[#52BC6C]/60"
            style={{ bottom: `${zeroLineBottomPct}%` }}
          />
        ) : (
          maxAbs > 0 &&
          avgCents !== 0 && (
            <div
              className="pointer-events-none absolute inset-x-0 z-10 border-t border-dashed"
              style={{
                bottom: `${avgPct}%`,
                borderColor:
                  series === 'expense'
                    ? 'rgba(223, 110, 91, 0.55)'
                    : 'rgba(82, 188, 108, 0.55)',
              }}
            />
          )
        )}

        {items.map((it, idx) => {
          const isHovered = hoveredIdx === idx;
          const dim = hoveredIdx !== null && !isHovered ? 0.52 : 1;

          if (hasBidirectional) {
            const topSpacePct = 100 - zeroLineBottomPct;
            const posBarPct =
              it.displayCents > 0 && maxPos > 0
                ? Math.max(4, Math.min(topSpacePct, (it.displayCents / maxPos) * topSpacePct))
                : 0;
            const negBarPct =
              it.displayCents < 0 && maxNeg > 0
                ? Math.max(
                    4,
                    Math.min(zeroLineBottomPct, (Math.abs(it.displayCents) / maxNeg) * zeroLineBottomPct)
                  )
                : 0;

            return (
              <div
                key={it.key}
                onMouseEnter={() => setHoveredIdx(idx)}
                onClick={() => setHoveredIdx(idx)}
                className="relative flex h-full flex-1 cursor-pointer justify-center"
              >
                <div className="relative h-full w-full max-w-[9px] overflow-hidden rounded-full bg-[var(--surface-3)]/80">
                  {posBarPct > 0 && (
                    <div
                      className="absolute inset-x-0 rounded-t-full bg-[var(--icost-green)] transition-all duration-300"
                      style={{
                        bottom: `${zeroLineBottomPct}%`,
                        height: `${posBarPct}%`,
                        opacity: dim,
                      }}
                    />
                  )}
                  {negBarPct > 0 && (
                    <div
                      className="absolute inset-x-0 rounded-b-full bg-[var(--icost-coral)] transition-all duration-300"
                      style={{
                        top: `${100 - zeroLineBottomPct}%`,
                        height: `${negBarPct}%`,
                        opacity: dim,
                      }}
                    />
                  )}
                </div>
              </div>
            );
          }

          const pct =
            maxAbs > 0 && it.displayCents !== 0
              ? Math.max(4, Math.min(100, (Math.abs(it.displayCents) / maxAbs) * 100))
              : 0;
          const color =
            series === 'expense'
              ? 'var(--icost-coral)'
              : it.displayCents >= 0
                ? 'var(--icost-green)'
                : 'var(--icost-coral)';

          return (
            <div
              key={it.key}
              onMouseEnter={() => setHoveredIdx(idx)}
              onClick={() => setHoveredIdx(idx)}
              className="relative flex h-full flex-1 cursor-pointer items-end justify-center"
            >
              <div className="relative flex h-full w-full max-w-[9px] items-end overflow-hidden rounded-full bg-[var(--surface-3)]/80">
                {pct > 0 && (
                  <div
                    className="w-full rounded-full transition-all duration-300"
                    style={{
                      height: `${pct}%`,
                      backgroundColor: color,
                      opacity: dim,
                    }}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* X-Axis 3 Labels matching iCost */}
      <div className="num mt-1.5 flex items-center justify-between text-[11px] text-[var(--ink-3)]">
        <span>{firstLabel}</span>
        <span>{midLabel}</span>
        <span>{lastLabel}</span>
      </div>

      {/* Bottom centered segmented control */}
      <div className="mt-3 flex justify-center">
        <div className="icost-seg inline-flex text-[12px]">
          {(
            [
              { id: 'expense', label: '支出' },
              { id: 'income', label: '收入' },
              { id: 'net', label: '结余' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setSeries(tab.id);
                setHoveredIdx(null);
              }}
              className={`pressable px-3 py-1 transition-all ${
                series === tab.id ? 'icost-seg-active' : 'text-[var(--ink-2)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Exact iCost Donut Category Breakdown Card ("支出分类详情")
 */
export function ICostDonutCard({
  expenseCategories,
  incomeCategories,
  expenseTotalBase,
  incomeTotalBase,
  displayCurrency,
  toDisplayCents,
  showList = true,
  maxListItems = 8,
  onSelectCategory,
}: {
  expenseCategories: CategorySlice[];
  incomeCategories: CategorySlice[];
  expenseTotalBase: number;
  incomeTotalBase: number;
  displayCurrency: string;
  toDisplayCents: (baseCents: number) => number;
  showList?: boolean;
  maxListItems?: number;
  onSelectCategory?: (categoryId: string) => void;
}) {
  const [tab, setTab] = useState<'expense' | 'income'>('expense');
  const list = tab === 'expense' ? expenseCategories : incomeCategories;
  const totalDisplay = toDisplayCents(tab === 'expense' ? expenseTotalBase : incomeTotalBase);
  const hasData = list.length > 0 && totalDisplay > 0;

  const chartData = hasData
    ? list
    : [{ category_id: '__empty__', name: '暂无', icon: 'tag', color: '#E5E5E7', amount_base_cents: 1, count: 0, percent: 100 }];

  return (
    <div className="icost-card flex flex-col p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <SectionBadge rounded="rounded-full">
            <ChartPie theme="outline" size="11" strokeWidth={3.6} />
          </SectionBadge>
          <span className="text-[14px] font-semibold text-[var(--ink)]">
            {tab === 'expense' ? '支出分类详情' : '收入分类详情'}
          </span>
        </div>
        <span className="rounded-md bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)]">
          一级分类
        </span>
      </div>

      <div className="relative mx-auto my-2 h-[184px] w-[184px]">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={chartData}
              dataKey="amount_base_cents"
              nameKey="name"
              cx="50%"
              cy="50%"
              innerRadius={56}
              outerRadius={84}
              paddingAngle={hasData && list.length > 1 ? 1.5 : 0}
              stroke="none"
              isAnimationActive={false}
            >
              {chartData.map((entry, idx) => (
                <Cell
                  key={entry.category_id}
                  fill={
                    hasData
                      ? idx === 0 && list.length === 1
                        ? tab === 'expense'
                          ? '#DF6E5B'
                          : '#52BC6C'
                        : entry.color
                      : 'var(--surface-3)'
                  }
                />
              ))}
            </Pie>
            {hasData && (
              <Tooltip
                contentStyle={{
                  backgroundColor: 'var(--surface)',
                  border: '1px solid var(--border)',
                  borderRadius: '10px',
                  fontSize: '12px',
                  color: 'var(--ink)',
                  boxShadow: '0 4px 14px rgba(0,0,0,0.08)',
                }}
                formatter={(v: number) => [formatMoney(toDisplayCents(v), displayCurrency), '金额']}
              />
            )}
          </PieChart>
        </ResponsiveContainer>
        <button
          type="button"
          onClick={() => setTab((t) => (t === 'expense' ? 'income' : 'expense'))}
          className="absolute inset-0 flex flex-col items-center justify-center text-center"
        >
          <span className="text-[11px] text-[var(--ink-3)]">
            {tab === 'expense' ? '总支出' : '总收入'}
          </span>
          <span className="num mt-0.5 max-w-[104px] truncate text-[15px] font-bold text-[var(--ink)]">
            {formatMoney(totalDisplay, displayCurrency)}
          </span>
        </button>
      </div>

      <div className="mt-1 flex justify-center">
        <div className="icost-seg inline-flex text-[12px]">
          <button
            type="button"
            onClick={() => setTab('expense')}
            className={`pressable px-3.5 py-1 ${
              tab === 'expense' ? 'icost-seg-active' : 'text-[var(--ink-2)]'
            }`}
          >
            支出
          </button>
          <button
            type="button"
            onClick={() => setTab('income')}
            className={`pressable px-3.5 py-1 ${
              tab === 'income' ? 'icost-seg-active' : 'text-[var(--ink-2)]'
            }`}
          >
            收入
          </button>
        </div>
      </div>

      {showList && list.length > 0 && (
        <div className="mt-4 space-y-3 border-t border-[var(--border)] pt-3">
          {list.slice(0, maxListItems).map((cat, idx) => {
            const dotColor =
              idx === 0 && list.length === 1
                ? tab === 'expense'
                  ? '#DF6E5B'
                  : '#52BC6C'
                : cat.color;
            return (
              <button
                key={cat.category_id}
                type="button"
                onClick={() => onSelectCategory?.(cat.category_id)}
                className="group flex w-full items-center gap-2.5 text-left"
              >
                <span
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white"
                  style={{ backgroundColor: dotColor }}
                >
                  <DynamicIcon name={cat.icon} className="h-[17px] w-[17px]" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex items-baseline justify-between gap-2">
                    <div className="flex items-baseline gap-1.5 truncate">
                      <span className="truncate text-[13px] font-semibold text-[var(--ink)]">
                        {cat.name}
                      </span>
                      <span className="num text-[11.5px] text-[var(--ink-3)]">
                        {cat.percent.toFixed(1)}%
                      </span>
                    </div>
                    <span className="num shrink-0 text-[13.5px] font-semibold text-[var(--ink)]">
                      {formatMoney(toDisplayCents(cat.amount_base_cents), displayCurrency)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="h-[5px] flex-1 overflow-hidden rounded-full bg-[var(--surface-3)]">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.max(3, cat.percent)}%`,
                          backgroundColor: dotColor,
                        }}
                      />
                    </div>
                    <span className="num shrink-0 text-[11px] text-[var(--ink-3)]">
                      {cat.count} 笔
                    </span>
                  </div>
                </div>
                {onSelectCategory && (
                  <Right theme="outline" size="13" fill="var(--ink-3)" strokeWidth={3.2} />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * Exact iCost Golden-Amber Net Worth Area Chart ("净资产趋势图")
 */
export function ICostNetWorthCard({
  points,
  displayCurrency,
  toDisplayCents,
  height = 164,
}: {
  points: NetWorthPoint[];
  displayCurrency: string;
  toDisplayCents: (baseCents: number) => number;
  height?: number;
}) {
  const [series, setSeries] = useState<'net' | 'assets' | 'liabilities'>('net');

  const chartData = useMemo(() => {
    return points.map((p) => {
      const raw =
        series === 'net'
          ? p.net_base_cents
          : series === 'assets'
            ? p.assets_base_cents
            : p.liabilities_base_cents;
      return {
        label: p.label,
        key: p.key,
        value: Number((toDisplayCents(raw) / 100).toFixed(2)),
        cents: toDisplayCents(raw),
      };
    });
  }, [points, series, toDisplayCents]);

  const latest = chartData[chartData.length - 1];
  const strokeColor =
    series === 'net' ? '#F5B427' : series === 'assets' ? '#52BC6C' : '#DF6E5B';
  const gradId = `icost-nw-${series}`;

  const formatYAxis = (v: number) => {
    if (Math.abs(v) >= 10000) return `${(v / 10000).toFixed(2)}w`;
    if (Math.abs(v) >= 1000) return `${(v / 1000).toFixed(1)}k`;
    return `${v}`;
  };

  return (
    <div className="icost-card flex flex-col p-4">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <SectionBadge>
            <TrendTwo theme="outline" size="11" strokeWidth={3.6} />
          </SectionBadge>
          <span className="text-[14px] font-semibold text-[var(--ink)]">净资产趋势图</span>
        </div>
      </div>

      <div className="mb-1.5 flex justify-end">
        {latest && (
          <span className="num rounded-full bg-[var(--surface-2)] px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--ink)]">
            {latest.label.includes('-') ? latest.label.replace('-', '月') + '日' : latest.label}{' '}
            {formatMoney(latest.cents, displayCurrency)}
          </span>
        )}
      </div>

      <div className="w-full" style={{ height }}>
        {chartData.length === 0 ? (
          <div className="flex h-full items-center justify-center text-[13px] text-[var(--ink-3)]">
            暂无趋势数据
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 6, right: 6, left: -14, bottom: 0 }}>
              <defs>
                <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={strokeColor} stopOpacity={0.34} />
                  <stop offset="95%" stopColor={strokeColor} stopOpacity={0.06} />
                </linearGradient>
              </defs>
              <CartesianGrid
                strokeDasharray="3 3"
                vertical={true}
                horizontal={true}
                stroke="var(--border)"
              />
              <XAxis
                dataKey="label"
                axisLine={false}
                tickLine={false}
                interval="preserveStartEnd"
                minTickGap={42}
                tick={{ fill: '#9999A0', fontSize: 11 }}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                tickFormatter={formatYAxis}
                tick={{ fill: '#9999A0', fontSize: 11 }}
                width={52}
                domain={['auto', 'auto']}
              />
              <ReferenceLine y={0} stroke="var(--border-strong)" strokeDasharray="3 3" />
              <Tooltip
                contentStyle={{
                  backgroundColor: 'var(--surface)',
                  border: '1px solid var(--border)',
                  borderRadius: '10px',
                  fontSize: '12px',
                  color: 'var(--ink)',
                  boxShadow: '0 4px 14px rgba(0,0,0,0.08)',
                }}
                formatter={(v: number) => [
                  formatMoney(Math.round(v * 100), displayCurrency),
                  series === 'net' ? '净资产' : series === 'assets' ? '总资产' : '总负债',
                ]}
              />
              <Area
                type="monotone"
                dataKey="value"
                stroke={strokeColor}
                strokeWidth={2}
                fillOpacity={1}
                fill={`url(#${gradId})`}
                activeDot={{ r: 4, fill: '#FFFFFF', stroke: strokeColor, strokeWidth: 2 }}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>

      <div className="mt-3 flex justify-center">
        <div className="icost-seg inline-flex text-[12px]">
          {(
            [
              { id: 'net', label: '净资产' },
              { id: 'assets', label: '总资产' },
              { id: 'liabilities', label: '总负债' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSeries(tab.id)}
              className={`pressable px-3 py-1 ${
                series === tab.id ? 'icost-seg-active' : 'text-[var(--ink-2)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
