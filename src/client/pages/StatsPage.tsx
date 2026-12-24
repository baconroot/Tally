import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  Bill,
  Expenses,
  Filter,
  List,
  Peoples,
  Right,
  Switch,
  World,
} from '@icon-park/react';
import { api } from '@client/lib/api';
import {
  currentMonthStr,
  formatMoney,
  formatMonthLabel,
  shiftMonth,
} from '@client/lib/format';
import { useOrg } from '@client/contexts/OrgContext';
import { UserAvatar } from '@client/components/GroupAvatar';
import { ICostSelect } from '@client/components/ICostPickers';
import {
  type CategorySlice,
  ICostBarChartCard,
  ICostDonutCard,
  ICostNetWorthCard,
  type NetWorthPoint,
  SectionBadge,
  type TrendPoint,
} from '@client/components/ICostCharts';

interface StatsResponse {
  summary: {
    expense_base_cents: number;
    income_base_cents: number;
    net_base_cents: number;
    refund_base_cents?: number;
    tx_count: number;
    daily_avg_expense_base_cents: number;
    budget_base_cents: number;
    reimburse_pending_base_cents?: number;
    reimburse_done_base_cents?: number;
    reimburse_payout_base_cents?: number;
    transfer_base_cents?: number;
    split_base_cents?: number;
    settlement_base_cents?: number;
  };
  trend: TrendPoint[];
  netWorthTrend?: NetWorthPoint[];
  byCategory: CategorySlice[];
  byCategoryExpense?: CategorySlice[];
  byCategoryIncome?: CategorySlice[];
  byMember: Array<{
    user_id: string;
    name: string;
    avatar_color: string;
    avatar_url?: string | null;
    paid_base_cents: number;
    split_consumed_base_cents: number;
    advance_pending_base_cents: number;
    count: number;
  }>;
  byCurrency: Array<{
    currency: string;
    expense_cents: number;
    income_cents: number;
    expense_base_cents: number;
    income_base_cents: number;
    count: number;
  }>;
}

export function StatsPage() {
  const {
    isPersonal,
    activeOrgId,
    activeLedgerId,
    setActiveLedgerId,
    ledgers,
    displayCurrency,
    toDisplayCents,
  } = useOrg();

  const [mode, setModeState] = useState<'month' | 'year'>(() => {
    try {
      return sessionStorage.getItem('tally_stats_mode') === 'year' ? 'year' : 'month';
    } catch {
      return 'month';
    }
  });
  const setMode = (next: 'month' | 'year' | ((prev: 'month' | 'year') => 'month' | 'year')) => {
    setModeState((prev) => {
      const val = typeof next === 'function' ? next(prev) : next;
      try {
        sessionStorage.setItem('tally_stats_mode', val);
      } catch {
        // ignore
      }
      return val;
    });
  };
  const [month, setMonthState] = useState(() => {
    try {
      const saved = sessionStorage.getItem('tally_stats_month');
      if (saved && /^\d{4}-\d{2}$/.test(saved)) return saved;
    } catch {
      // ignore
    }
    return currentMonthStr();
  });
  const setMonth = (next: string | ((prev: string) => string)) => {
    setMonthState((prev) => {
      const val = typeof next === 'function' ? next(prev) : next;
      try {
        sessionStorage.setItem('tally_stats_month', val);
      } catch {
        // ignore
      }
      return val;
    });
  };
  const [year, setYearState] = useState(() => {
    try {
      const saved = sessionStorage.getItem('tally_stats_year');
      if (saved && /^\d{4}$/.test(saved)) return saved;
    } catch {
      // ignore
    }
    return currentMonthStr().slice(0, 4);
  });
  const setYear = (next: string | ((prev: string) => string)) => {
    setYearState((prev) => {
      const val = typeof next === 'function' ? next(prev) : next;
      try {
        sessionStorage.setItem('tally_stats_year', val);
      } catch {
        // ignore
      }
      return val;
    });
  };
  const [showColorNet, setShowColorNet] = useState(true);
  const [orgBreakdownTab, setOrgBreakdownTab] = useState<'member' | 'currency'>(
    isPersonal ? 'currency' : 'member'
  );

  const activeLedgers = useMemo(() => ledgers.filter((l) => !l.is_archived), [ledgers]);

  const { data } = useQuery<StatsResponse>({
    queryKey: ['stats', activeOrgId, mode, month, year, activeLedgerId],
    queryFn: () => {
      const p = new URLSearchParams({ mode });
      if (mode === 'month') p.set('month', month);
      else p.set('year', year);
      if (activeLedgerId) p.set('ledgerId', activeLedgerId);
      return api.get<StatsResponse>(`/api/orgs/${activeOrgId}/stats?${p.toString()}`);
    },
    enabled: Boolean(activeOrgId),
  });

  const summary = data?.summary;
  const trend = data?.trend ?? [];
  const netWorthTrend = data?.netWorthTrend ?? [];
  const expCats = data?.byCategoryExpense ?? data?.byCategory ?? [];
  const incCats = data?.byCategoryIncome ?? [];
  const byMember = data?.byMember ?? [];
  const byCurrency = data?.byCurrency ?? [];

  const activeSummaryRows = useMemo(() => {
    return trend
      .filter((t) => t.expense_base_cents > 0 || t.income_base_cents > 0)
      .slice()
      .reverse();
  }, [trend]);

  const activeDaysCount = Math.max(1, activeSummaryRows.length);

  return (
    <div className="flex min-h-full w-full flex-col md:h-full md:overflow-hidden">
      <header className="hidden h-[46px] shrink-0 items-center justify-center border-b border-[var(--border)] bg-[var(--surface)] px-4 md:flex">
        <h1 className="text-[15.5px] font-semibold tracking-tight text-[var(--ink)]">统计</h1>
      </header>

      <div className="w-full flex-1 space-y-3.5 p-3.5 md:min-h-0 md:overflow-y-auto md:overscroll-contain md:p-4 md:pb-10">
        {/* Exact iCost Full-Width White Period Filter Strip */}
        <div className="icost-card flex items-center justify-between gap-2 px-3.5 py-2.5">
          <button
            type="button"
            onClick={() => setMode((m) => (m === 'month' ? 'year' : 'month'))}
            className="pressable rounded-[8px] bg-[var(--accent-soft)] px-3 py-1 text-[13px] font-medium text-[var(--accent)]"
          >
            {mode === 'month' ? '按月统计' : '按年统计'}
          </button>

          <div className="flex items-center gap-6 sm:gap-12">
            <button
              type="button"
              aria-label="上一周期"
              onClick={() =>
                mode === 'month'
                  ? setMonth((m) => shiftMonth(m, -1))
                  : setYear((y) => String(Number(y) - 1))
              }
              className="pressable flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent-circle)] text-white"
            >
              <ArrowLeft theme="outline" size="13" strokeWidth={3.8} />
            </button>
            <span className="num min-w-[84px] text-center text-[14.5px] font-semibold text-[var(--ink)]">
              {mode === 'month' ? formatMonthLabel(month) : `${year}年`}
            </span>
            <button
              type="button"
              aria-label="下一周期"
              onClick={() =>
                mode === 'month'
                  ? setMonth((m) => shiftMonth(m, 1))
                  : setYear((y) => String(Number(y) + 1))
              }
              className="pressable flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent-circle)] text-white"
            >
              <ArrowRight theme="outline" size="13" strokeWidth={3.8} />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {activeLedgers.length > 1 ? (
              <ICostSelect
                variant="pill"
                align="right"
                value={activeLedgerId}
                onChange={setActiveLedgerId}
                leadingIcon={<Filter theme="outline" size="13" fill="var(--ink-3)" strokeWidth={3.4} />}
                options={[
                  { value: '', label: '全部账本' },
                  ...activeLedgers.map((l) => ({ value: l.id, label: l.name })),
                ]}
              />
            ) : (
              <span className="flex h-7 w-7 items-center justify-center rounded-[8px] bg-[var(--surface-2)] text-[var(--ink-3)]">
                <Filter theme="outline" size="14" strokeWidth={3.4} />
              </span>
            )}
          </div>
        </div>

        {/* Exact iCost 3-Column Bento Grid */}
        <div className="grid grid-cols-1 items-start gap-3.5 md:grid-cols-2 xl:grid-cols-3">
          {/* COLUMN 1: 收支统计 + 支出分类详情 */}
          <div className="space-y-3.5">
            <div className="icost-card p-4">
              <div className="mb-3 flex items-center gap-2">
                <SectionBadge rounded="rounded-full">
                  <Expenses theme="outline" size="11" strokeWidth={3.6} />
                </SectionBadge>
                <span className="text-[14px] font-semibold text-[var(--ink)]">收支统计</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <KpiTile
                  label="支出"
                  value={formatMoney(toDisplayCents(summary?.expense_base_cents ?? 0), displayCurrency)}
                />
                <KpiTile
                  label="收入"
                  value={formatMoney(toDisplayCents(summary?.income_base_cents ?? 0), displayCurrency)}
                />
                <KpiTile
                  label="结余"
                  value={formatMoney(toDisplayCents(summary?.net_base_cents ?? 0), displayCurrency)}
                />
                <KpiTile
                  label="日均支出"
                  value={formatMoney(
                    toDisplayCents(summary?.daily_avg_expense_base_cents ?? 0),
                    displayCurrency
                  )}
                />
                <KpiTile
                  label="退款冲抵"
                  value={formatMoney(toDisplayCents(summary?.refund_base_cents ?? 0), displayCurrency)}
                />
                <KpiTile label="记账笔数" value={`${summary?.tx_count ?? 0} 笔`} />
              </div>
            </div>

            <ICostDonutCard
              expenseCategories={expCats}
              incomeCategories={incCats}
              expenseTotalBase={summary?.expense_base_cents ?? 0}
              incomeTotalBase={summary?.income_base_cents ?? 0}
              displayCurrency={displayCurrency}
              toDisplayCents={toDisplayCents}
              showList={true}
              maxListItems={10}
            />
          </div>

          {/* COLUMN 2: 报销统计 + 支出统计图 + 月账单汇总 */}
          <div className="space-y-3.5">
            <div className="icost-card p-4">
              <div className="mb-3 flex items-center gap-2">
                <SectionBadge rounded="rounded-full">
                  <Bill theme="outline" size="11" strokeWidth={3.6} />
                </SectionBadge>
                <span className="text-[14px] font-semibold text-[var(--ink)]">报销统计</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <KpiTile
                  label="待报销"
                  value={formatMoney(
                    toDisplayCents(summary?.reimburse_pending_base_cents ?? 0),
                    displayCurrency
                  )}
                />
                <KpiTile
                  label="已报销"
                  value={formatMoney(
                    toDisplayCents(summary?.reimburse_done_base_cents ?? 0),
                    displayCurrency
                  )}
                />
                <KpiTile
                  label="报销入账"
                  value={formatMoney(
                    toDisplayCents(summary?.reimburse_payout_base_cents ?? 0),
                    displayCurrency
                  )}
                />
                <KpiTile
                  label={isPersonal ? '月预算' : 'AA 分摊'}
                  value={formatMoney(
                    toDisplayCents(
                      isPersonal ? summary?.budget_base_cents ?? 0 : summary?.split_base_cents ?? 0
                    ),
                    displayCurrency
                  )}
                />
              </div>
            </div>

            <ICostBarChartCard
              trend={trend}
              displayCurrency={displayCurrency}
              toDisplayCents={toDisplayCents}
              height={176}
              mode={mode}
            />

            <div className="icost-card p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <SectionBadge rounded="rounded-full">
                    <List theme="outline" size="11" strokeWidth={3.6} />
                  </SectionBadge>
                  <span className="text-[14px] font-semibold text-[var(--ink)]">
                    {mode === 'month' ? '月账单汇总' : '年账单汇总'} ({displayCurrency})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowColorNet((v) => !v)}
                  className="rounded-md bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)]"
                >
                  {showColorNet ? '显示结余颜色' : '纯色显示'}
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-center text-[12.5px]">
                  <thead>
                    <tr className="bg-[var(--surface-2)] text-[var(--ink)]">
                      <th className="rounded-l-[8px] py-2 font-semibold">日期</th>
                      <th className="py-2 font-semibold">支出</th>
                      <th className="py-2 font-semibold">收入</th>
                      <th className="rounded-r-[8px] py-2 font-semibold">结余</th>
                    </tr>
                  </thead>
                  <tbody className="num divide-y divide-[var(--border)]/70">
                    <tr>
                      <td className="py-2.5 font-medium text-[var(--ink)]">总计</td>
                      <td className="py-2.5 font-medium text-[var(--ink)]">
                        {formatMoney(toDisplayCents(summary?.expense_base_cents ?? 0), displayCurrency)}
                      </td>
                      <td className="py-2.5 font-medium text-[var(--ink)]">
                        {formatMoney(toDisplayCents(summary?.income_base_cents ?? 0), displayCurrency)}
                      </td>
                      <td
                        className={`py-2.5 font-semibold ${
                          showColorNet
                            ? (summary?.net_base_cents ?? 0) >= 0
                              ? 'text-[var(--icost-green)]'
                              : 'text-[var(--icost-coral)]'
                            : 'text-[var(--ink)]'
                        }`}
                      >
                        {formatMoney(toDisplayCents(summary?.net_base_cents ?? 0), displayCurrency)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2.5 text-[var(--ink-2)]">日均</td>
                      <td className="py-2.5 text-[var(--ink-2)]">
                        {formatMoney(
                          toDisplayCents(Math.round((summary?.expense_base_cents ?? 0) / activeDaysCount)),
                          displayCurrency
                        )}
                      </td>
                      <td className="py-2.5 text-[var(--ink-2)]">
                        {formatMoney(
                          toDisplayCents(Math.round((summary?.income_base_cents ?? 0) / activeDaysCount)),
                          displayCurrency
                        )}
                      </td>
                      <td
                        className={`py-2.5 font-medium ${
                          showColorNet
                            ? (summary?.net_base_cents ?? 0) >= 0
                              ? 'text-[var(--icost-green)]'
                              : 'text-[var(--icost-coral)]'
                            : 'text-[var(--ink-2)]'
                        }`}
                      >
                        {formatMoney(
                          toDisplayCents(Math.round((summary?.net_base_cents ?? 0) / activeDaysCount)),
                          displayCurrency
                        )}
                      </td>
                    </tr>
                    {activeSummaryRows.slice(0, 12).map((row) => {
                      const net = row.income_base_cents - row.expense_base_cents;
                      return (
                        <tr key={row.key}>
                          <td className="py-2 text-[var(--ink-2)]">{row.label}</td>
                          <td className="py-2 text-[var(--ink)]">
                            {formatMoney(toDisplayCents(row.expense_base_cents), displayCurrency)}
                          </td>
                          <td className="py-2 text-[var(--ink)]">
                            {formatMoney(toDisplayCents(row.income_base_cents), displayCurrency)}
                          </td>
                          <td
                            className={`py-2 font-medium ${
                              showColorNet
                                ? net >= 0
                                  ? 'text-[var(--icost-green)]'
                                  : 'text-[var(--icost-coral)]'
                                : 'text-[var(--ink)]'
                            }`}
                          >
                            {net < 0 ? '-' : ''}
                            {formatMoney(Math.abs(toDisplayCents(net)), displayCurrency)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* COLUMN 3: 流转统计 + 净资产趋势图 + 成员/多币种明细 */}
          <div className="space-y-3.5 md:col-span-2 xl:col-span-1">
            <div className="icost-card p-4">
              <div className="mb-3 flex items-center gap-2">
                <SectionBadge>
                  <Switch theme="outline" size="11" strokeWidth={3.6} />
                </SectionBadge>
                <span className="text-[14px] font-semibold text-[var(--ink)]">流转统计</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <KpiTile
                  label="内部转账"
                  value={formatMoney(toDisplayCents(summary?.transfer_base_cents ?? 0), displayCurrency)}
                />
                <KpiTile
                  label="AA 平账"
                  value={formatMoney(toDisplayCents(summary?.settlement_base_cents ?? 0), displayCurrency)}
                />
                <KpiTile label="活跃成员" value={`${byMember.filter((m) => m.count > 0).length} 人`} />
                <KpiTile label="涉及币种" value={`${byCurrency.length || 1} 种`} />
              </div>
            </div>

            <ICostNetWorthCard
              points={netWorthTrend}
              displayCurrency={displayCurrency}
              toDisplayCents={toDisplayCents}
              height={164}
            />

            <div className="icost-card p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <SectionBadge rounded="rounded-full">
                    {!isPersonal && orgBreakdownTab === 'member' ? (
                      <Peoples theme="outline" size="11" strokeWidth={3.6} />
                    ) : (
                      <World theme="outline" size="11" strokeWidth={3.6} />
                    )}
                  </SectionBadge>
                  <span className="text-[14px] font-semibold text-[var(--ink)]">
                    {!isPersonal && orgBreakdownTab === 'member' ? '成员统计' : '多币种汇总'}
                  </span>
                </div>
                {!isPersonal && (
                  <div className="icost-seg inline-flex text-[11.5px]">
                    <button
                      type="button"
                      onClick={() => setOrgBreakdownTab('member')}
                      className={`px-2.5 py-0.5 ${
                        orgBreakdownTab === 'member' ? 'icost-seg-active' : 'text-[var(--ink-2)]'
                      }`}
                    >
                      成员
                    </button>
                    <button
                      type="button"
                      onClick={() => setOrgBreakdownTab('currency')}
                      className={`px-2.5 py-0.5 ${
                        orgBreakdownTab === 'currency' ? 'icost-seg-active' : 'text-[var(--ink-2)]'
                      }`}
                    >
                      币种
                    </button>
                  </div>
                )}
              </div>

              {!isPersonal && orgBreakdownTab === 'member' ? (
                byMember.length === 0 ? (
                  <div className="py-8 text-center text-[13px] text-[var(--ink-3)]">暂无数据</div>
                ) : (
                  <div className="space-y-2.5">
                    {byMember.map((m) => (
                      <div
                        key={m.user_id}
                        className="icost-tile flex items-center justify-between px-3 py-2.5"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <UserAvatar
                            name={m.name}
                            avatarColor={m.avatar_color}
                            avatarUrl={m.avatar_url}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <div className="truncate text-[13.5px] font-semibold text-[var(--ink)]">
                              {m.name}
                            </div>
                            <div className="num truncate text-[11.5px] text-[var(--ink-3)]">
                              {m.count} 笔
                              {m.split_consumed_base_cents > 0 &&
                                ` · AA ${formatMoney(toDisplayCents(m.split_consumed_base_cents), displayCurrency)}`}
                              {m.advance_pending_base_cents > 0 &&
                                ` · 待报 ${formatMoney(toDisplayCents(m.advance_pending_base_cents), displayCurrency)}`}
                            </div>
                          </div>
                        </div>
                        <div className="num shrink-0 text-[14px] font-bold text-[var(--ink)]">
                          {formatMoney(toDisplayCents(m.paid_base_cents), displayCurrency)}
                        </div>
                      </div>
                    ))}
                  </div>
                )
              ) : byCurrency.length === 0 ? (
                <div className="py-8 text-center text-[13px] text-[var(--ink-3)]">暂无数据</div>
              ) : (
                <div className="space-y-2.5">
                  {byCurrency.map((cur) => (
                    <div
                      key={cur.currency}
                      className="icost-tile flex items-center justify-between px-3 py-2.5"
                    >
                      <div>
                        <div className="num text-[14px] font-bold text-[var(--ink)]">
                          {cur.currency}
                        </div>
                        <div className="num text-[11.5px] text-[var(--ink-3)]">{cur.count} 笔</div>
                      </div>
                      <div className="num text-right text-[12.5px]">
                        {cur.expense_cents > 0 && (
                          <div className="font-semibold text-[var(--ink)]">
                            支 {formatMoney(cur.expense_cents, cur.currency)}
                          </div>
                        )}
                        {cur.income_cents > 0 && (
                          <div className="font-medium text-[var(--icost-green)]">
                            收 {formatMoney(cur.income_cents, cur.currency)}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function KpiTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="icost-tile px-3 py-2.5">
      <div className="flex items-center gap-0.5 text-[11.5px] text-[var(--ink-3)]">
        <span>{label}</span>
        <Right theme="outline" size="11" strokeWidth={3.5} className="opacity-60" />
      </div>
      <div className="num mt-1 truncate text-[15.5px] font-bold text-[var(--ink)]">{value}</div>
    </div>
  );
}
