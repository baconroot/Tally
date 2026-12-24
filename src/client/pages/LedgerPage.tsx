import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  Bank,
  Bill,
  CalendarDot,
  ChartPie,
  Check,
  Close,
  Download,
  Expenses,
  NotebookOne,
  Paperclip,
  Plus,
  PreviewClose,
  PreviewOpen,
  Right,
  Search,
  Switch,
} from '@icon-park/react';
import { CURRENCIES } from '@shared/currencies';
import type { Transaction } from '@shared/types';
import { api } from '@client/lib/api';
import {
  currentMonthStr,
  formatDayGroupLabel,
  formatMoney,
  formatMonthLabel,
  formatShortTime,
  getRateToBase,
  shiftMonth,
} from '@client/lib/format';
import { DynamicIcon } from '@client/lib/icons';
import { useReimbursePrefs } from '@client/lib/prefs';
import { useOrg } from '@client/contexts/OrgContext';
import { CalendarView } from '@client/components/CalendarView';
import { ICostSelect } from '@client/components/ICostPickers';
import {
  type CategorySlice,
  ICostBarChartCard,
  ICostDonutCard,
  ICostNetWorthCard,
  type NetWorthPoint,
  type TrendPoint,
} from '@client/components/ICostCharts';
import type { NavTab } from '@client/components/Layout';
import { TransactionDetail } from '@client/components/TransactionDetail';
import { useToast } from '@client/components/Toast';
import type { AssetsTab } from './AssetsPage';

interface LedgerPageProps {
  onEditTx: (tx: Transaction) => void;
  onRefundTx: (tx: Transaction) => void;
  onQuickAddWithDate: (date?: string) => void;
  onNavigate: (tab: NavTab, sub?: AssetsTab | string) => void;
}

interface LedgerStatsResponse {
  summary: {
    expense_base_cents: number;
    income_base_cents: number;
    net_base_cents: number;
    budget_base_cents: number;
    reimburse_pending_base_cents?: number;
    reimburse_done_base_cents?: number;
    reimburse_payout_base_cents?: number;
  };
  trend: TrendPoint[];
  netWorthTrend?: NetWorthPoint[];
  byCategoryExpense?: CategorySlice[];
  byCategoryIncome?: CategorySlice[];
  byCategory: CategorySlice[];
  calendar: Record<string, { expense_base_cents: number; income_base_cents: number; count: number }>;
}

export function LedgerPage({
  onEditTx,
  onRefundTx,
  onQuickAddWithDate,
  onNavigate,
}: LedgerPageProps) {
  const {
    org,
    isPersonal,
    activeOrgId,
    activeLedgerId,
    setActiveLedgerId,
    ledgers,
    categories,
    accounts,
    members,
    exchangeRates,
    hideBalances,
    displayCurrency,
    toDisplayCents,
    refetchOrg,
  } = useOrg();
  const { toast } = useToast();
  const { prefs: reimbursePrefs } = useReimbursePrefs();

  const [month, setMonthState] = useState(() => {
    try {
      const saved = sessionStorage.getItem('tally_ledger_month');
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
        sessionStorage.setItem('tally_ledger_month', val);
      } catch {
        // ignore
      }
      return val;
    });
  };
  const [showMobileCalendar, setShowMobileCalendar] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [filterMember, setFilterMember] = useState('');
  const [filterFunding, setFilterFunding] = useState('');
  const [filterCurrency, setFilterCurrency] = useState('');
  const [detailTx, setDetailTx] = useState<Transaction | null>(null);
  const [maskAssets, setMaskAssets] = useState(false);

  // Clean custom Ledger Switcher Popover (replaces native <select> so no double arrows!)
  const [ledgerMenuOpen, setLedgerMenuOpen] = useState(false);
  const [addingLedger, setAddingLedger] = useState(false);
  const [newLedgerName, setNewLedgerName] = useState('');
  const ledgerMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ledgerMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (ledgerMenuRef.current && !ledgerMenuRef.current.contains(e.target as Node)) {
        setLedgerMenuOpen(false);
        setAddingLedger(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [ledgerMenuOpen]);

  const activeLedgers = useMemo(() => ledgers.filter((l) => !l.is_archived), [ledgers]);
  const activeAccounts = useMemo(() => accounts.filter((a) => !a.is_archived), [accounts]);
  const baseCurrency = org?.base_currency || 'CNY';

  const currentLedgerLabel = useMemo(() => {
    if (!activeLedgerId) return activeLedgers.length > 1 ? '全部账本' : activeLedgers[0]?.name || '默认账本';
    return activeLedgers.find((l) => l.id === activeLedgerId)?.name || '默认账本';
  }, [activeLedgerId, activeLedgers]);

  const handleQuickCreateLedger = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrgId || !newLedgerName.trim()) return;
    try {
      const res = await api.post<{ ledger: { id: string } }>(`/api/orgs/${activeOrgId}/ledgers`, {
        name: newLedgerName.trim(),
        monthly_budget_cents: 0,
      });
      await refetchOrg();
      if (res.ledger?.id) setActiveLedgerId(res.ledger.id);
      setNewLedgerName('');
      setAddingLedger(false);
      setLedgerMenuOpen(false);
      toast('已新建账本', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const txParams = useMemo(() => {
    const p = new URLSearchParams();
    p.set('month', month);
    if (activeLedgerId) p.set('ledgerId', activeLedgerId);
    if (filterMember) p.set('payerUserId', filterMember);
    if (filterFunding) p.set('fundingSource', filterFunding);
    if (filterCurrency) p.set('currency', filterCurrency);
    if (keyword.trim()) p.set('q', keyword.trim());
    return p.toString();
  }, [month, activeLedgerId, filterMember, filterFunding, filterCurrency, keyword]);

  const { data: txData, isLoading } = useQuery<{ transactions: Transaction[] }>({
    queryKey: ['transactions', activeOrgId, txParams],
    queryFn: () => api.get(`/api/orgs/${activeOrgId}/transactions?${txParams}`),
    enabled: Boolean(activeOrgId),
  });

  const { data: statsData } = useQuery<LedgerStatsResponse>({
    queryKey: ['stats', activeOrgId, 'month', month, activeLedgerId, reimbursePrefs.allBooks ? 'all' : 'cur'],
    queryFn: () => {
      const p = new URLSearchParams({ mode: 'month', month });
      if (activeLedgerId) p.set('ledgerId', activeLedgerId);
      if (reimbursePrefs.allBooks) p.set('reimburseAllBooks', '1');
      return api.get(`/api/orgs/${activeOrgId}/stats?${p.toString()}`);
    },
    enabled: Boolean(activeOrgId),
  });

  const netWorth = useMemo(() => {
    let totalAssetsBase = 0;
    let totalLiabilitiesBase = 0;
    for (const acc of activeAccounts) {
      if (!acc.include_in_net_worth) continue;
      const rate = getRateToBase(acc.currency, baseCurrency, exchangeRates);
      const baseCents = Math.round(acc.balance_cents * rate);
      const isLiability = acc.type === 'credit' || acc.type === 'payable';
      if (isLiability || baseCents < 0) totalLiabilitiesBase += Math.abs(baseCents);
      else totalAssetsBase += baseCents;
    }
    return {
      assets: toDisplayCents(totalAssetsBase),
      liabilities: toDisplayCents(totalLiabilitiesBase),
      net: toDisplayCents(totalAssetsBase - totalLiabilitiesBase),
    };
  }, [activeAccounts, baseCurrency, exchangeRates, toDisplayCents]);

  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const accMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const memMap = useMemo(() => new Map(members.map((m) => [m.user_id, m])), [members]);

  const transactions = txData?.transactions ?? [];
  const filteredTransactions = useMemo(() => {
    if (!selectedDate) return transactions;
    return transactions.filter((t) => t.occurred_at.startsWith(selectedDate));
  }, [transactions, selectedDate]);

  const dayGroups = useMemo(() => {
    const map = new Map<
      string,
      { date: string; expenseBase: number; incomeBase: number; items: Transaction[] }
    >();
    for (const tx of filteredTransactions) {
      const date = tx.occurred_at.slice(0, 10);
      if (!map.has(date)) {
        map.set(date, { date, expenseBase: 0, incomeBase: 0, items: [] });
      }
      const g = map.get(date)!;
      g.items.push(tx);
      if (tx.type === 'expense') g.expenseBase += tx.base_amount_cents;
      else if (tx.type === 'refund') g.expenseBase -= tx.base_amount_cents;
      else if (tx.type === 'income') g.incomeBase += tx.base_amount_cents;
    }
    return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
  }, [filteredTransactions]);

  const summary = statsData?.summary;
  const expenseBase = summary?.expense_base_cents ?? 0;
  const expenseDisplay = toDisplayCents(expenseBase);
  const incomeDisplay = toDisplayCents(summary?.income_base_cents ?? 0);
  const netDisplay = toDisplayCents(summary?.net_base_cents ?? 0);
  const budgetBase = summary?.budget_base_cents ?? 0;
  // Match real iCost screenshot: remaining budget = budget - expense (can be negative when over budget or budget=0)
  const remainingBudgetBase = budgetBase - expenseBase;
  const [yr, mo] = month.split('-').map(Number);
  const totalDays = new Date(yr, mo, 0).getDate();
  const todayObj = new Date();
  const remainingDays =
    todayObj.getFullYear() === yr && todayObj.getMonth() + 1 === mo
      ? Math.max(1, totalDays - todayObj.getDate() + 1)
      : totalDays;
  const remainingDailyBudget =
    budgetBase > 0 ? Math.max(0, Math.round(remainingBudgetBase / remainingDays)) : 0;

  const reimbursePendingDisplay = toDisplayCents(summary?.reimburse_pending_base_cents ?? 0);
  const reimburseDoneDisplay = toDisplayCents(summary?.reimburse_done_base_cents ?? 0);
  const reimbursePayoutDisplay = toDisplayCents(summary?.reimburse_payout_base_cents ?? 0);

  const hasFilters = Boolean(keyword || filterMember || filterFunding || filterCurrency);
  const hideAssetNumbers = hideBalances || maskAssets;
  const canManageLedgers = org?.role === 'owner' || org?.role === 'admin';

  const handleExportCsv = () => {
    if (!activeOrgId) return;
    const p = new URLSearchParams({ month });
    if (activeLedgerId) p.set('ledgerId', activeLedgerId);
    window.location.href = `/api/orgs/${activeOrgId}/export.csv?${p.toString()}`;
  };

  return (
    <div className="flex min-h-full w-full flex-col md:h-full md:overflow-hidden">
      {/* Desktop Exact iCost Full-Bleed Pure-White Top Bar */}
      <header className="hidden h-[46px] shrink-0 items-center justify-between border-b border-[var(--border)] bg-[var(--surface)] px-4 md:grid md:grid-cols-[1fr_auto_1fr]">
        {/* Left: Exact iCost Custom Ledger Switcher Popover */}
        <div className="relative flex items-center" ref={ledgerMenuRef}>
          <button
            type="button"
            onClick={() => setLedgerMenuOpen((v) => !v)}
            className="pressable inline-flex items-center gap-2 rounded-[9px] px-2 py-1 text-[13.5px] font-medium text-[var(--accent)] hover:bg-[var(--surface-2)]"
          >
            <span
              className="flex h-[22px] w-[22px] items-center justify-center rounded-[6px] text-white"
              style={{ backgroundColor: isPersonal ? 'var(--brand)' : '#5D7DF2' }}
            >
              <NotebookOne theme="outline" size="13" strokeWidth={3.5} />
            </span>
            <span className="max-w-[160px] truncate font-medium">{currentLedgerLabel}</span>
            <Switch theme="outline" size="13" fill="var(--accent)" strokeWidth={3.5} />
          </button>

          {ledgerMenuOpen && (
            <div className="modal-pop absolute top-10 left-0 z-40 w-[260px] overflow-hidden rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-2 shadow-[0_14px_38px_rgba(0,0,0,0.14)]">
              <div className="mb-1 flex items-center justify-between px-2 py-1 text-[11.5px] text-[var(--ink-3)]">
                <span>{org?.name} · 切换账本</span>
                <span className="num">{activeLedgers.length} 个</span>
              </div>

              <div className="max-h-[240px] space-y-0.5 overflow-y-auto">
                {activeLedgers.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveLedgerId('');
                      setLedgerMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-[9px] px-2.5 py-2 text-left text-[13.5px] ${
                      activeLedgerId === ''
                        ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                        : 'hover-row text-[var(--ink)]'
                    }`}
                  >
                    <span>全部账本汇总</span>
                    {activeLedgerId === '' && <Check theme="outline" size="14" strokeWidth={4} />}
                  </button>
                )}

                {activeLedgers.map((l) => {
                  const selected =
                    activeLedgerId === l.id || (activeLedgerId === '' && activeLedgers.length === 1);
                  return (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => {
                        setActiveLedgerId(l.id);
                        setLedgerMenuOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded-[9px] px-2.5 py-2 text-left ${
                        selected
                          ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                          : 'hover-row text-[var(--ink)]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[13.5px]">{l.name}</div>
                        {l.monthly_budget_cents > 0 && (
                          <div className="num text-[11px] text-[var(--ink-3)]">
                            预算 {formatMoney(l.monthly_budget_cents, baseCurrency)}
                          </div>
                        )}
                      </div>
                      {selected && <Check theme="outline" size="14" strokeWidth={4} />}
                    </button>
                  );
                })}
              </div>

              {canManageLedgers && (
                <div className="mt-1.5 border-t border-[var(--border)] pt-1.5">
                  {!addingLedger ? (
                    <button
                      type="button"
                      onClick={() => setAddingLedger(true)}
                      className="flex w-full items-center gap-1.5 rounded-[9px] px-2.5 py-2 text-[13px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                    >
                      <Plus theme="outline" size="14" strokeWidth={3.6} />
                      新建账本
                    </button>
                  ) : (
                    <form onSubmit={handleQuickCreateLedger} className="flex gap-1.5 p-1">
                      <input
                        autoFocus
                        value={newLedgerName}
                        onChange={(e) => setNewLedgerName(e.target.value)}
                        placeholder="如：旅行账本"
                        className="min-w-0 flex-1 rounded-[8px] bg-[var(--surface-2)] px-2.5 py-1.5 text-[13px] text-[var(--ink)] outline-none"
                      />
                      <button
                        type="submit"
                        className="rounded-[8px] bg-[var(--accent)] px-2.5 py-1.5 text-[12px] font-semibold text-white"
                      >
                        添加
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Center Title */}
        <h1 className="text-[15px] font-semibold text-[var(--ink)]">账本</h1>

        {/* Right: Exact iCost Blue Pill Buttons */}
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="pressable inline-flex items-center gap-1 rounded-[8px] bg-[var(--surface-2)] px-2.5 py-1 text-[12.5px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
          >
            <Download theme="outline" size="13" strokeWidth={3.4} />
            导出账单
          </button>
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className={`pressable inline-flex items-center gap-1.5 rounded-[8px] px-2.5 py-1 text-[12.5px] font-medium transition-colors ${
              showFilters || hasFilters
                ? 'bg-[var(--accent)] text-white'
                : 'bg-[var(--surface-2)] text-[var(--accent)] hover:bg-[var(--accent-soft)]'
            }`}
          >
            <span
              className={`flex h-4 w-4 items-center justify-center rounded-full ${
                showFilters || hasFilters ? 'bg-white/25 text-white' : 'bg-[var(--accent)] text-white'
              }`}
            >
              <Search theme="outline" size="10" strokeWidth={3.8} />
            </span>
            搜索账单
          </button>
          <button
            type="button"
            onClick={() => onNavigate('stats')}
            className="pressable rounded-[8px] bg-[var(--surface-2)] px-2.5 py-1 text-[12.5px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
          >
            按月统计
          </button>
        </div>
      </header>

      {/* Main Full-Bleed Fluid Content Container (ZERO max-w dead voids!) */}
      <div className="w-full flex-1 space-y-3.5 p-3.5 md:min-h-0 md:overflow-y-auto md:overscroll-contain md:p-4 md:pb-10">
        {/* Mobile Controls Strip */}
        <div className="flex items-center justify-between gap-2 md:hidden">
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 rounded-full bg-[var(--surface)] px-1.5 py-1">
              <button
                type="button"
                aria-label="上个月"
                onClick={() => {
                  setMonth((m) => shiftMonth(m, -1));
                  setSelectedDate(null);
                }}
                className="pressable flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent-circle)] text-white"
              >
                <ArrowLeft theme="outline" size="13" strokeWidth={3.8} />
              </button>
              <span className="num px-2 text-[13.5px] font-semibold">
                {formatMonthLabel(month)}
              </span>
              <button
                type="button"
                aria-label="下个月"
                onClick={() => {
                  setMonth((m) => shiftMonth(m, 1));
                  setSelectedDate(null);
                }}
                className="pressable flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent-circle)] text-white"
              >
                <ArrowRight theme="outline" size="13" strokeWidth={3.8} />
              </button>
            </div>
            {activeLedgers.length > 1 && (
              <ICostSelect
                variant="pill"
                value={activeLedgerId}
                onChange={setActiveLedgerId}
                className="rounded-full bg-[var(--surface)] text-[var(--accent)]"
                options={[
                  { value: '', label: '全部账本' },
                  ...activeLedgers.map((l) => ({ value: l.id, label: l.name })),
                ]}
              />
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowMobileCalendar((v) => !v)}
              className={`pressable flex h-8 w-8 items-center justify-center rounded-full ${
                showMobileCalendar
                  ? 'bg-[var(--accent)] text-white'
                  : 'bg-[var(--surface)] text-[var(--ink-2)]'
              }`}
              aria-label="日历"
            >
              <CalendarDot theme="outline" size="16" strokeWidth={3.2} />
            </button>
            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              className={`pressable flex h-8 w-8 items-center justify-center rounded-full ${
                showFilters || hasFilters
                  ? 'bg-[var(--accent)] text-white'
                  : 'bg-[var(--surface)] text-[var(--ink-2)]'
              }`}
              aria-label="搜索筛选"
            >
              <Search theme="outline" size="16" strokeWidth={3.2} />
            </button>
          </div>
        </div>

        {/* Collapsible Filter / Search Bar */}
        {showFilters && (
          <div className="icost-card flex flex-wrap items-center gap-2 p-3">
            <div className="flex min-w-[200px] flex-1 items-center gap-2 rounded-[10px] bg-[var(--surface-2)] px-3 py-1.5">
              <Search theme="outline" size="15" fill="var(--ink-3)" strokeWidth={3.2} />
              <input
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜索备注关键词"
                className="w-full bg-transparent text-[13.5px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
              />
              {keyword && (
                <button type="button" onClick={() => setKeyword('')} className="text-[var(--ink-3)]">
                  <Close theme="outline" size="13" strokeWidth={3.6} />
                </button>
              )}
            </div>
            {!isPersonal && (
              <ICostSelect
                variant="pill"
                value={filterMember}
                onChange={setFilterMember}
                options={[
                  { value: '', label: '全部成员' },
                  ...members.map((m) => ({ value: m.user_id, label: m.nickname || m.name })),
                ]}
              />
            )}
            <ICostSelect
              variant="pill"
              value={filterFunding}
              onChange={setFilterFunding}
              options={[
                { value: '', label: '全部方式' },
                { value: 'org_account', label: isPersonal ? '普通账户' : '公账' },
                { value: 'member_advance', label: '报销 / 垫付' },
                ...(!isPersonal ? [{ value: 'member_split', label: '多人分摊' }] : []),
              ]}
            />
            <ICostSelect
              variant="pill"
              value={filterCurrency}
              onChange={setFilterCurrency}
              menuWidth={190}
              options={[
                { value: '', label: '全部币种' },
                ...CURRENCIES.map((c) => ({
                  value: c.code,
                  label: c.code,
                  sublabel: c.name,
                  badge: c.symbol,
                })),
              ]}
            />
            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setKeyword('');
                  setFilterMember('');
                  setFilterFunding('');
                  setFilterCurrency('');
                }}
                className="px-2 text-[12.5px] font-medium text-[var(--accent)]"
              >
                重置
              </button>
            )}
          </div>
        )}

        {/* Exact iCost Full-Bleed Desktop Split Bento (68% Left / 32% Right scaling smoothly across any monitor width!) */}
        <div className="grid grid-cols-1 items-start gap-3.5 xl:grid-cols-[minmax(0,2.15fr)_minmax(340px,1fr)]">
          {/* LEFT REGION */}
          <div className="space-y-3.5">
            {/* Exact iCost 4 KPI Cards Row */}
            <div
              className={`grid grid-cols-2 gap-3 ${
                reimbursePrefs.enabled ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
              }`}
            >
              {/* 1. 总支出 (Coral) */}
              <div className="icost-card flex flex-col justify-between p-4">
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[var(--icost-coral-bright)] text-white">
                      <Expenses theme="outline" size="11" strokeWidth={3.6} />
                    </span>
                    <span className="text-[13px] font-semibold text-[var(--icost-coral-bright)]">
                      总支出
                    </span>
                  </div>
                  <div className="num mt-2 truncate text-[22px] font-bold tracking-tight text-[var(--ink)]">
                    {formatMoney(expenseDisplay, displayCurrency)}
                  </div>
                </div>
                <div className="num mt-3 space-y-0.5 text-[12px] text-[var(--ink-2)]">
                  <div className="flex items-center gap-2">
                    <span className="text-[var(--ink-3)]">总收入</span>
                    <span className="font-medium text-[var(--ink)]">
                      {formatMoney(incomeDisplay, displayCurrency)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[var(--ink-3)]">结余</span>
                    <span className="font-medium text-[var(--ink)]">
                      {formatMoney(netDisplay, displayCurrency)}
                    </span>
                  </div>
                </div>
              </div>

              {/* 2. 剩余预算 (Green) */}
              <div
                onClick={() => onNavigate('settings', 'budget')}
                role="button"
                tabIndex={0}
                className="icost-card pressable flex cursor-pointer flex-col justify-between p-4"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[var(--icost-green-bright)] text-white">
                        <ChartPie theme="outline" size="11" strokeWidth={3.6} />
                      </span>
                      <span className="text-[13px] font-semibold text-[var(--icost-green-bright)]">
                        剩余预算
                      </span>
                    </div>
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[var(--icost-green-bright)] text-white">
                      <Right theme="outline" size="11" strokeWidth={4} />
                    </span>
                  </div>
                  <div className="num mt-2 truncate text-[22px] font-bold tracking-tight text-[var(--ink)]">
                    {formatMoney(toDisplayCents(remainingBudgetBase), displayCurrency)}
                  </div>
                </div>
                <div className="num mt-3 space-y-0.5 text-[12px] text-[var(--ink-2)]">
                  <div className="flex items-center gap-2">
                    <span className="text-[var(--ink-3)]">总预算</span>
                    <span className="font-medium text-[var(--ink)]">
                      {formatMoney(toDisplayCents(budgetBase), displayCurrency)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[var(--ink-3)]">剩余日均</span>
                    <span className="font-medium text-[var(--ink)]">
                      {formatMoney(toDisplayCents(remainingDailyBudget), displayCurrency)}
                    </span>
                  </div>
                </div>
              </div>

              {/* 3. 待报销 (Blue) */}
              {reimbursePrefs.enabled && (
                <div
                  onClick={() => onNavigate('assets', 'reimburse')}
                  role="button"
                  tabIndex={0}
                  className="icost-card pressable flex cursor-pointer flex-col justify-between p-4"
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[var(--accent)] text-white">
                          <Bill theme="outline" size="11" strokeWidth={3.6} />
                        </span>
                        <span className="text-[13px] font-semibold text-[var(--accent)]">待报销</span>
                      </div>
                      <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[var(--accent)] text-white">
                        <Right theme="outline" size="11" strokeWidth={4} />
                      </span>
                    </div>
                    <div className="num mt-2 truncate text-[22px] font-bold tracking-tight text-[var(--ink)]">
                      {formatMoney(reimbursePendingDisplay, displayCurrency)}
                    </div>
                  </div>
                  <div className="num mt-3 space-y-0.5 text-[12px] text-[var(--ink-2)]">
                    <div className="flex items-center gap-2">
                      <span className="text-[var(--ink-3)]">已报销</span>
                      <span className="font-medium text-[var(--ink)]">
                        {formatMoney(reimburseDoneDisplay, displayCurrency)}
                      </span>
                    </div>
                    {reimbursePrefs.showPayout && (
                      <div className="flex items-center gap-2">
                        <span className="text-[var(--ink-3)]">报销入账</span>
                        <span className="font-medium text-[var(--ink)]">
                          {formatMoney(reimbursePayoutDisplay, displayCurrency)}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* 4. 净资产 (Amber) */}
              <div
                onClick={() => onNavigate('assets', 'accounts')}
                role="button"
                tabIndex={0}
                className="icost-card pressable flex cursor-pointer flex-col justify-between p-4"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[var(--icost-amber)] text-white">
                        <Bank theme="outline" size="11" strokeWidth={3.6} />
                      </span>
                      <span className="text-[13px] font-semibold text-[var(--icost-amber)]">净资产</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setMaskAssets((v) => !v);
                        }}
                        aria-label="隐藏或显示余额"
                        className="ml-0.5 text-[var(--icost-amber)] hover:opacity-75"
                      >
                        {hideAssetNumbers ? (
                          <PreviewClose theme="outline" size="14" strokeWidth={3.4} />
                        ) : (
                          <PreviewOpen theme="outline" size="14" strokeWidth={3.4} />
                        )}
                      </button>
                    </div>
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[var(--icost-amber)] text-white">
                      <Right theme="outline" size="11" strokeWidth={4} />
                    </span>
                  </div>
                  <div className="num mt-2 truncate text-[22px] font-bold tracking-tight text-[var(--ink)]">
                    {hideAssetNumbers ? '••••••' : formatMoney(netWorth.net, displayCurrency)}
                  </div>
                </div>
                <div className="num mt-3 space-y-0.5 text-[12px] text-[var(--ink-2)]">
                  <div className="flex items-center gap-2">
                    <span className="text-[var(--ink-3)]">总资产</span>
                    <span className="font-medium text-[var(--ink)]">
                      {hideAssetNumbers ? '••••' : formatMoney(netWorth.assets, displayCurrency)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[var(--ink-3)]">总负债</span>
                    <span className="font-medium text-[var(--ink)]">
                      {hideAssetNumbers ? '••••' : formatMoney(netWorth.liabilities, displayCurrency)}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Desktop Charts Bento */}
            <div className="hidden grid-cols-1 gap-3.5 md:grid lg:grid-cols-2">
              <div className="space-y-3.5">
                <ICostBarChartCard
                  trend={statsData?.trend ?? []}
                  displayCurrency={displayCurrency}
                  toDisplayCents={toDisplayCents}
                  height={165}
                />
                <ICostNetWorthCard
                  points={statsData?.netWorthTrend ?? []}
                  displayCurrency={displayCurrency}
                  toDisplayCents={toDisplayCents}
                  height={155}
                />
              </div>

              <ICostDonutCard
                expenseCategories={statsData?.byCategoryExpense ?? statsData?.byCategory ?? []}
                incomeCategories={statsData?.byCategoryIncome ?? []}
                expenseTotalBase={expenseBase}
                incomeTotalBase={summary?.income_base_cents ?? 0}
                displayCurrency={displayCurrency}
                toDisplayCents={toDisplayCents}
                showList={true}
                maxListItems={6}
              />
            </div>
          </div>

          {/* RIGHT REGION: Month Selector + Calendar + Separate White Day Cards (Exact match to Screenshot 1!) */}
          <div className="space-y-3">
            {/* Desktop Month Bar with Solid Blue Circle Arrows */}
            <div className="icost-card hidden h-[44px] items-center justify-between px-3 md:flex">
              <button
                type="button"
                aria-label="上个月"
                onClick={() => {
                  setMonth((m) => shiftMonth(m, -1));
                  setSelectedDate(null);
                }}
                className="pressable flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent-circle)] text-white"
              >
                <ArrowLeft theme="outline" size="13" strokeWidth={3.8} />
              </button>
              <span className="num text-[14px] font-semibold text-[var(--ink)]">
                {formatMonthLabel(month)}
              </span>
              <button
                type="button"
                aria-label="下个月"
                onClick={() => {
                  setMonth((m) => shiftMonth(m, 1));
                  setSelectedDate(null);
                }}
                className="pressable flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent-circle)] text-white"
              >
                <ArrowRight theme="outline" size="13" strokeWidth={3.8} />
              </button>
            </div>

            {/* Inline Calendar */}
            <div className={showMobileCalendar ? 'block' : 'hidden md:block'}>
              <CalendarView
                month={month}
                calendarData={statsData?.calendar || {}}
                selectedDate={selectedDate}
                onSelectDate={setSelectedDate}
              />
            </div>

            {selectedDate && (
              <div className="flex items-center justify-between px-1 text-[12.5px]">
                <span className="num font-medium text-[var(--ink-2)]">
                  {formatDayGroupLabel(selectedDate)}
                </span>
                <div className="flex items-center gap-3">
                  {org?.role !== 'viewer' && (
                    <button
                      type="button"
                      onClick={() => onQuickAddWithDate(selectedDate)}
                      className="font-medium text-[var(--accent)]"
                    >
                      补记一笔
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedDate(null)}
                    className="text-[var(--ink-3)] hover:text-[var(--ink)]"
                  >
                    查看整月
                  </button>
                </div>
              </div>
            )}

            {/* Daily Transaction Feed: Day header sits OUTSIDE on #F4F4F4, each day in its own clean white card! */}
            {isLoading ? (
              <div className="icost-card h-44 animate-pulse" />
            ) : dayGroups.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-14 text-center">
                <span className="text-[14px] font-medium text-[var(--ink-3)]">暂无数据</span>
                {org?.role !== 'viewer' && (
                  <button
                    type="button"
                    onClick={() => onQuickAddWithDate(selectedDate || undefined)}
                    className="pressable mt-3 rounded-full bg-[var(--surface)] px-4 py-1.5 text-[12.5px] font-medium text-[var(--accent)] shadow-xs"
                  >
                    + 记一笔
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {dayGroups.map((group) => (
                  <div key={group.date}>
                    {/* Day header outside card on #F4F4F4 matching real iCost screenshot! */}
                    <div className="mb-1.5 flex items-center justify-between px-1 text-[12px] text-[var(--ink-3)]">
                      <span className="num font-medium">
                        {group.date.slice(5).replace('-', '/')} {formatDayGroupLabel(group.date).split(' ').pop()}
                      </span>
                      <div className="num flex items-center gap-2.5">
                        {group.expenseBase > 0 && (
                          <span>
                            支出: {formatMoney(toDisplayCents(group.expenseBase), displayCurrency)}
                          </span>
                        )}
                        {group.incomeBase > 0 && (
                          <span>
                            收入: {formatMoney(toDisplayCents(group.incomeBase), displayCurrency)}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="icost-card icost-inset-list-avatar overflow-hidden">
                      {group.items.map((tx) => {
                        const cat = tx.category_id ? catMap.get(tx.category_id) : null;
                        const parentCat = cat?.parent_id ? catMap.get(cat.parent_id) : null;
                        const catDisplayName = cat
                          ? parentCat
                            ? `${parentCat.name}-${cat.name}`
                            : cat.name
                          : null;
                        const acc = tx.account_id ? accMap.get(tx.account_id) : null;
                        const toAcc = tx.to_account_id ? accMap.get(tx.to_account_id) : null;
                        const payer = tx.payer_user_id ? memMap.get(tx.payer_user_id) : null;

                        const mainTitle =
                          tx.type === 'transfer'
                            ? `${acc?.name || '账户'} → ${toAcc?.name || '账户'}`
                            : tx.type === 'reimbursement_payout'
                              ? '报销核销'
                              : tx.type === 'debt_settlement'
                                ? 'AA 平账'
                                : catDisplayName || (tx.type === 'refund' ? '退款' : '未分类');

                        const timePart = formatShortTime(tx.occurred_at);
                        const subParts: string[] = [];
                        if (timePart) subParts.push(timePart);
                        if (!isPersonal && payer) subParts.push(payer.nickname || payer.name);
                        if (tx.note) subParts.push(tx.note);

                        const isForeign = tx.currency !== displayCurrency;
                        const primaryAmount =
                          tx.currency === displayCurrency
                            ? tx.amount_cents
                            : toDisplayCents(tx.base_amount_cents);

                        const signPrefix =
                          tx.type === 'expense'
                            ? '-'
                            : tx.type === 'income' || tx.type === 'refund'
                              ? '+'
                              : '';

                        const iconBg =
                          tx.type === 'income' || tx.type === 'refund'
                            ? '#52BC6C'
                            : tx.type === 'transfer'
                              ? '#3B74F6'
                              : tx.type === 'reimbursement_payout'
                                ? '#F5B427'
                                : cat?.color || '#DF6E5B';

                        const amtClass =
                          tx.type === 'income' || tx.type === 'refund'
                            ? 'text-[var(--icost-green)]'
                            : 'text-[var(--ink)]';

                        return (
                          <button
                            key={tx.id}
                            type="button"
                            onClick={() => setDetailTx(tx)}
                            className="hover-row pressable flex w-full items-center gap-3 px-3.5 py-2.5 text-left"
                          >
                            <span
                              className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full text-white"
                              style={{ backgroundColor: iconBg }}
                            >
                              <DynamicIcon
                                name={
                                  cat?.icon ||
                                  (tx.type === 'transfer'
                                    ? 'arrow-up-right'
                                    : tx.type === 'refund'
                                      ? 'arrow-down-left'
                                      : 'wallet')
                                }
                                className="h-[17px] w-[17px]"
                                strokeWidth={2.6}
                              />
                            </span>

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-[14px] font-semibold text-[var(--ink)]">
                                  {mainTitle}
                                </span>
                                {tx.funding_source === 'member_advance' && (
                                  <span
                                    className={`shrink-0 rounded px-1.5 py-[1px] text-[10px] font-medium ${
                                      tx.reimbursement_status === 'reimbursed'
                                        ? 'bg-[#52BC6C]/15 text-[#38A352]'
                                        : 'bg-[var(--accent-soft)] text-[var(--accent)]'
                                    }`}
                                  >
                                    {tx.reimbursement_status === 'reimbursed' ? '已报销' : '待报销'}
                                  </span>
                                )}
                                {tx.funding_source === 'member_split' && tx.type === 'expense' && (
                                  <span className="shrink-0 rounded bg-[var(--brand-soft)] px-1.5 py-[1px] text-[10px] font-medium text-[var(--brand)]">
                                    分摊
                                  </span>
                                )}
                                {tx.type === 'refund' && (
                                  <span className="shrink-0 rounded bg-[#52BC6C]/15 px-1.5 py-[1px] text-[10px] font-medium text-[#38A352]">
                                    退款
                                  </span>
                                )}
                                {tx.attachments && tx.attachments.length > 0 && (
                                  <Paperclip theme="outline" size="12" fill="var(--ink-3)" strokeWidth={3.2} />
                                )}
                              </div>
                              <div className="num mt-0.5 truncate text-[11.5px] text-[var(--ink-3)]">
                                {subParts.join(' · ') || ' '}
                              </div>
                            </div>

                            <div className="shrink-0 text-right">
                              <div className={`num text-[14.5px] font-semibold ${amtClass}`}>
                                {signPrefix}
                                {formatMoney(primaryAmount, displayCurrency)}
                              </div>
                              <div className="num mt-0.5 text-[11px] text-[var(--ink-3)]">
                                {isForeign
                                  ? formatMoney(tx.amount_cents, tx.currency)
                                  : acc?.name || (tx.funding_source === 'member_advance' ? '个人垫付' : '')}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <TransactionDetail
        tx={detailTx}
        onClose={() => setDetailTx(null)}
        onEdit={(tx) => {
          setDetailTx(null);
          onEditTx(tx);
        }}
        onRefund={(tx) => {
          setDetailTx(null);
          onRefundTx(tx);
        }}
      />
    </div>
  );
}
