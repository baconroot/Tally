import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Check,
  Close,
  Edit,
  Plus,
  PreviewClose,
  PreviewOpen,
} from '@icon-park/react';
import { CURRENCIES } from '@shared/currencies';
import { ACCOUNT_TYPE_META } from '@shared/defaults';
import type {
  Account,
  AccountType,
  MemberClearingSummary,
  SettlementTransfer,
  Transaction,
} from '@shared/types';
import { api } from '@client/lib/api';
import { formatDayGroupLabel, formatMoney, formatShortTime, getRateToBase } from '@client/lib/format';
import { DynamicIcon } from '@client/lib/icons';
import { useOrg } from '@client/contexts/OrgContext';
import { UserAvatar } from '@client/components/GroupAvatar';
import { ICostSelect } from '@client/components/ICostPickers';
import { TransactionDetail } from '@client/components/TransactionDetail';
import { useToast } from '@client/components/Toast';

export type AssetsTab = 'accounts' | 'reimburse' | 'split';

interface AssetsPageProps {
  subTab: AssetsTab;
  onSubTabChange: (tab: AssetsTab) => void;
  onQuickAdd: () => void;
  onEditTx: (tx: Transaction) => void;
  onRefundTx: (tx: Transaction) => void;
}

export function AssetsPage({
  subTab,
  onSubTabChange,
  onQuickAdd,
  onEditTx,
  onRefundTx,
}: AssetsPageProps) {
  const {
    org,
    isPersonal,
    activeOrgId,
    accounts,
    hideBalances,
    ledgers,
    categories,
    members,
    exchangeRates,
    displayCurrency,
    toDisplayCents,
    refetchOrg,
  } = useOrg();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [maskBalances, setMaskBalances] = useState(false);
  const [showAddAccount, setShowAddAccount] = useState(false);
  const [calibrateAccount, setCalibrateAccount] = useState<Account | null>(null);
  const [calibrateValue, setCalibrateValue] = useState('');
  const [calibrateNote, setCalibrateNote] = useState('');
  const [detailTx, setDetailTx] = useState<Transaction | null>(null);

  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<AccountType>('bank');
  const [accCurrency, setAccCurrency] = useState(org?.base_currency || 'CNY');
  const [accBalance, setAccBalance] = useState('0');
  const [savingAcc, setSavingAcc] = useState(false);

  const [selectedReimburseIds, setSelectedReimburseIds] = useState<string[]>([]);
  const [payoutAccountId, setPayoutAccountId] = useState('');
  const [reimbursing, setReimbursing] = useState(false);

  const isAdmin = org?.role === 'owner' || org?.role === 'admin';
  const canWrite = org?.role !== 'viewer';
  const baseCurrency = org?.base_currency || 'CNY';

  useEffect(() => {
    if (isPersonal && subTab === 'split') {
      onSubTabChange('accounts');
    }
  }, [isPersonal, subTab, onSubTabChange]);

  const activeAccounts = useMemo(() => accounts.filter((a) => !a.is_archived), [accounts]);

  useEffect(() => {
    if (activeAccounts.length === 0) {
      setSelectedAccountId('');
      return;
    }
    if (!activeAccounts.some((a) => a.id === selectedAccountId)) {
      setSelectedAccountId(activeAccounts[0].id);
    }
  }, [activeAccounts, selectedAccountId]);

  const selectedAccount = useMemo(
    () => activeAccounts.find((a) => a.id === selectedAccountId) || activeAccounts[0] || null,
    [activeAccounts, selectedAccountId]
  );

  const { data: clearingData } = useQuery<{
    members: MemberClearingSummary[];
    transfers: SettlementTransfer[];
    pendingReimbursements: Transaction[];
  }>({
    queryKey: ['clearing', activeOrgId],
    queryFn: () => api.get(`/api/orgs/${activeOrgId}/clearing`),
    enabled: Boolean(activeOrgId),
  });

  const { data: accountTxData, isLoading: loadingAccTx } = useQuery<{ transactions: Transaction[] }>({
    queryKey: ['transactions', activeOrgId, 'account', selectedAccount?.id],
    queryFn: () =>
      api.get(
        `/api/orgs/${activeOrgId}/transactions?accountId=${encodeURIComponent(selectedAccount!.id)}&limit=100`
      ),
    enabled: Boolean(activeOrgId && selectedAccount?.id && subTab === 'accounts'),
  });

  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const memMap = useMemo(() => new Map(members.map((m) => [m.user_id, m])), [members]);

  const totals = useMemo(() => {
    let totalAssetsBase = 0;
    let totalLiabilitiesBase = 0;
    for (const acc of activeAccounts) {
      if (!acc.include_in_net_worth) continue;
      const rate = getRateToBase(acc.currency, baseCurrency, exchangeRates);
      const baseCents = Math.round(acc.balance_cents * rate);
      const isLiability = acc.type === 'credit' || acc.type === 'payable';
      if (isLiability || baseCents < 0) {
        totalLiabilitiesBase += Math.abs(baseCents);
      } else {
        totalAssetsBase += baseCents;
      }
    }
    return {
      assets: toDisplayCents(totalAssetsBase),
      liabilities: toDisplayCents(totalLiabilitiesBase),
      net: toDisplayCents(totalAssetsBase - totalLiabilitiesBase),
    };
  }, [activeAccounts, baseCurrency, exchangeRates, toDisplayCents]);

  const groupedAccounts = useMemo(() => {
    const assetList = activeAccounts.filter((a) => ACCOUNT_TYPE_META[a.type]?.group === 'asset');
    const otherList = activeAccounts.filter((a) => ACCOUNT_TYPE_META[a.type]?.group !== 'asset');
    return { assetList, otherList };
  }, [activeAccounts]);

  const pendingList = clearingData?.pendingReimbursements ?? [];
  const clearingMembers = clearingData?.members ?? [];
  const transfers = clearingData?.transfers ?? [];

  const totalPendingReimburseBase = useMemo(
    () => clearingMembers.reduce((sum, m) => sum + (m.pending_reimbursement_base_cents || 0), 0),
    [clearingMembers]
  );
  const totalSplitTransferBase = useMemo(
    () => transfers.reduce((sum, tr) => sum + tr.amount_base_cents, 0),
    [transfers]
  );

  const accountMonthGroups = useMemo(() => {
    const list = accountTxData?.transactions ?? [];
    const monthMap = new Map<
      string,
      {
        month: string;
        outflow: number;
        inflow: number;
        days: Map<string, { date: string; outflow: number; inflow: number; items: Transaction[] }>;
      }
    >();

    for (const tx of list) {
      const mKey = tx.occurred_at.slice(0, 7);
      const dKey = tx.occurred_at.slice(0, 10);
      if (!monthMap.has(mKey)) {
        monthMap.set(mKey, { month: mKey, outflow: 0, inflow: 0, days: new Map() });
      }
      const mg = monthMap.get(mKey)!;
      if (!mg.days.has(dKey)) {
        mg.days.set(dKey, { date: dKey, outflow: 0, inflow: 0, items: [] });
      }
      const dg = mg.days.get(dKey)!;
      dg.items.push(tx);

      const isOutflow =
        tx.type === 'expense' ||
        tx.type === 'reimbursement_payout' ||
        (tx.type === 'transfer' && tx.account_id === selectedAccount?.id);
      const isInflow =
        tx.type === 'income' ||
        tx.type === 'refund' ||
        (tx.type === 'transfer' && tx.to_account_id === selectedAccount?.id);

      if (isOutflow) {
        mg.outflow += tx.amount_cents;
        dg.outflow += tx.amount_cents;
      } else if (isInflow) {
        mg.inflow += tx.amount_cents;
        dg.inflow += tx.amount_cents;
      }
    }

    return Array.from(monthMap.values())
      .sort((a, b) => b.month.localeCompare(a.month))
      .map((m) => ({
        ...m,
        dayList: Array.from(m.days.values()).sort((a, b) => b.date.localeCompare(a.date)),
      }));
  }, [accountTxData?.transactions, selectedAccount?.id]);

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrgId || !accName.trim()) return;
    setSavingAcc(true);
    try {
      const meta = ACCOUNT_TYPE_META[accType];
      await api.post(`/api/orgs/${activeOrgId}/accounts`, {
        name: accName.trim(),
        type: accType,
        currency: accCurrency,
        balance_cents: Math.round((Number(accBalance) || 0) * 100),
        icon: meta.icon,
        color: meta.defaultColor,
      });
      await refetchOrg();
      setAccName('');
      setAccBalance('0');
      setShowAddAccount(false);
      toast('已添加账户', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSavingAcc(false);
    }
  };

  const handleCalibrate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrgId || !calibrateAccount) return;
    try {
      await api.post(`/api/orgs/${activeOrgId}/accounts/${calibrateAccount.id}/calibrate`, {
        target_balance_cents: Math.round((Number(calibrateValue) || 0) * 100),
        note: calibrateNote.trim(),
      });
      await refetchOrg();
      setCalibrateAccount(null);
      setCalibrateNote('');
      toast('余额已校准', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const handleReimburse = async () => {
    if (!activeOrgId || selectedReimburseIds.length === 0) return;
    const accId = payoutAccountId || activeAccounts[0]?.id;
    if (!accId) {
      toast('请先创建付款账户', 'error');
      return;
    }
    setReimbursing(true);
    try {
      await api.post(`/api/orgs/${activeOrgId}/reimburse`, {
        transaction_ids: selectedReimburseIds,
        account_id: accId,
      });
      setSelectedReimburseIds([]);
      queryClient.invalidateQueries({ queryKey: ['clearing', activeOrgId] });
      queryClient.invalidateQueries({ queryKey: ['transactions', activeOrgId] });
      queryClient.invalidateQueries({ queryKey: ['bootstrap', activeOrgId] });
      toast('报销核销完成', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setReimbursing(false);
    }
  };

  const handleSettle = async (transfer: SettlementTransfer) => {
    if (!activeOrgId) return;
    const defaultLedger = ledgers.find((l) => l.is_default && !l.is_archived) || ledgers[0];
    if (!defaultLedger) return;
    try {
      await api.post(`/api/orgs/${activeOrgId}/settle-debt`, {
        from_user_id: transfer.from_user_id,
        to_user_id: transfer.to_user_id,
        ledger_id: defaultLedger.id,
        amount_base_cents: transfer.amount_base_cents,
        note: `${transfer.from_name} → ${transfer.to_name} 平账`,
      });
      queryClient.invalidateQueries({ queryKey: ['clearing', activeOrgId] });
      queryClient.invalidateQueries({ queryKey: ['transactions', activeOrgId] });
      toast('已平账', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const selectedReimburseSumBase = useMemo(() => {
    const set = new Set(selectedReimburseIds);
    return pendingList
      .filter((t) => set.has(t.id))
      .reduce((acc, t) => acc + Math.max(0, t.base_amount_cents - (t.refunded_base_cents || 0)), 0);
  }, [selectedReimburseIds, pendingList]);

  const hidden = hideBalances || maskBalances;

  const tabs: Array<{ id: AssetsTab; label: string }> = isPersonal
    ? [
        { id: 'accounts', label: '账户' },
        { id: 'reimburse', label: pendingList.length > 0 ? `报销 ${pendingList.length}` : '报销' },
      ]
    : [
        { id: 'accounts', label: '账户' },
        { id: 'reimburse', label: pendingList.length > 0 ? `报销 ${pendingList.length}` : '报销' },
        { id: 'split', label: transfers.length > 0 ? `分摊 ${transfers.length}` : '分摊' },
      ];

  return (
    <div className="flex min-h-full w-full flex-col md:h-full md:overflow-hidden">
      {/* Desktop Exact iCost Full-Bleed Pure-White Top Bar */}
      <header className="hidden h-[46px] shrink-0 items-center justify-between border-b border-[var(--border)] bg-[var(--surface)] px-4 md:grid md:grid-cols-[1fr_auto_1fr]">
        <div className="flex items-center gap-3">
          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                setAccCurrency(baseCurrency);
                setShowAddAccount(true);
              }}
              aria-label="添加账户"
              title="添加账户"
              className="pressable flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent-circle)] text-white"
            >
              <Plus theme="outline" size="14" strokeWidth={4} />
            </button>
          )}
          <div className="icost-seg inline-flex text-[12.5px]">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onSubTabChange(t.id)}
                className={`pressable num px-3 py-1 ${
                  subTab === t.id ? 'icost-seg-active' : 'text-[var(--ink-2)]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <h1 className="text-[15.5px] font-semibold tracking-tight text-[var(--ink)]">资产</h1>

        <div className="flex justify-end">
          {canWrite && (
            <button
              type="button"
              onClick={onQuickAdd}
              className="pressable text-[13.5px] font-medium text-[var(--accent)] hover:opacity-80"
            >
              记一笔
            </button>
          )}
        </div>
      </header>

      {/* Mobile Segmented Switch + Add */}
      <div className="flex items-center justify-between gap-2 px-3.5 pt-3.5 md:hidden">
        <div
          className={`icost-seg grid max-w-[270px] flex-1 text-[12.5px] ${
            tabs.length === 2 ? 'grid-cols-2' : 'grid-cols-3'
          }`}
        >
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onSubTabChange(t.id)}
              className={`pressable num py-1.5 ${
                subTab === t.id ? 'icost-seg-active' : 'text-[var(--ink-2)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {subTab === 'accounts' && isAdmin && (
          <button
            type="button"
            onClick={() => {
              setAccCurrency(baseCurrency);
              setShowAddAccount(true);
            }}
            className="pressable flex h-8 w-8 items-center justify-center rounded-full bg-[var(--accent-circle)] text-white"
            aria-label="添加账户"
          >
            <Plus theme="outline" size="16" strokeWidth={4} />
          </button>
        )}
      </div>

      {/* TAB 1: ACCOUNTS (Exact iCost Full-Bleed Independent 2-Pane Split!) */}
      {subTab === 'accounts' && (
        <div className="flex-1 md:min-h-0 md:overflow-y-auto lg:grid lg:grid-cols-[46%_54%] lg:overflow-hidden">
          {/* LEFT PANE: Net Worth + Mini Cards + Account Groups */}
          <div className="space-y-3.5 px-3.5 pt-3.5 pb-4 lg:h-full lg:overflow-y-auto lg:overscroll-contain lg:border-r lg:border-[var(--border)] lg:px-5 lg:py-4 lg:pb-10">
              {/* Hero Net Worth White Card */}
              <div className="icost-card p-5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--ink-2)]">
                    <span>净资产</span>
                    <button
                      type="button"
                      onClick={() => setMaskBalances((v) => !v)}
                      className="text-[var(--ink-3)] hover:text-[var(--ink)]"
                      aria-label="隐藏或显示余额"
                    >
                      {hidden ? (
                        <PreviewClose theme="outline" size="15" strokeWidth={3.4} />
                      ) : (
                        <PreviewOpen theme="outline" size="15" strokeWidth={3.4} />
                      )}
                    </button>
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        setAccCurrency(baseCurrency);
                        setShowAddAccount(true);
                      }}
                      className="pressable rounded-md bg-[var(--surface-2)] px-2.5 py-1 text-[12px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
                    >
                      添加账户
                    </button>
                  )}
                </div>

                <div className="num mt-1.5 text-[32px] font-bold tracking-tight text-[var(--ink)]">
                  {hidden ? '••••••' : formatMoney(totals.net, displayCurrency)}
                </div>

                <div className="num mt-3 flex flex-wrap items-center gap-5 text-[13px] text-[var(--ink-2)]">
                  <span>
                    总资产{' '}
                    <strong className="font-semibold text-[var(--ink)]">
                      {hidden ? '••••' : formatMoney(totals.assets, displayCurrency)}
                    </strong>
                  </span>
                  <span>
                    总负债{' '}
                    <strong className="font-semibold text-[var(--ink)]">
                      {hidden ? '••••' : formatMoney(totals.liabilities, displayCurrency)}
                    </strong>
                  </span>
                </div>
              </div>

              {/* 2 Mini Cards Side-by-Side */}
              <div className={`grid gap-3 ${isPersonal ? 'grid-cols-1' : 'grid-cols-2'}`}>
                <button
                  type="button"
                  onClick={() => onSubTabChange('reimburse')}
                  className="icost-card pressable flex items-center gap-3 p-3.5 text-left"
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#3A3A40] text-white">
                    <ArrowDown theme="outline" size="14" strokeWidth={3.8} />
                  </span>
                  <div className="min-w-0">
                    <div className="text-[12px] text-[var(--ink-2)]">待报销</div>
                    <div className="num truncate text-[15px] font-bold text-[var(--ink)]">
                      {formatMoney(toDisplayCents(totalPendingReimburseBase), displayCurrency)}
                    </div>
                  </div>
                </button>

                {!isPersonal && (
                  <button
                    type="button"
                    onClick={() => onSubTabChange('split')}
                    className="icost-card pressable flex items-center gap-3 p-3.5 text-left"
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--icost-green)] text-white">
                      <ArrowUp theme="outline" size="14" strokeWidth={3.8} />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[12px] text-[var(--ink-2)]">AA待结</div>
                      <div className="num truncate text-[15px] font-bold text-[var(--ink)]">
                        {formatMoney(toDisplayCents(totalSplitTransferBase), displayCurrency)}
                      </div>
                    </div>
                  </button>
                )}
              </div>

              {/* 资金账户 */}
              <AccountGroupSection
                title={`资金账户 (${groupedAccounts.assetList.length})`}
                rightHint={
                  hidden
                    ? ''
                    : `余额: ${formatMoney(totals.assets, displayCurrency)}  欠款: ${formatMoney(totals.liabilities, displayCurrency)}`
                }
                items={groupedAccounts.assetList}
                selectedId={selectedAccount?.id || ''}
                hidden={hidden}
                onSelect={(acc) => setSelectedAccountId(acc.id)}
              />

              {groupedAccounts.otherList.length > 0 && (
                <AccountGroupSection
                  title={`信用与往来 (${groupedAccounts.otherList.length})`}
                  items={groupedAccounts.otherList}
                  selectedId={selectedAccount?.id || ''}
                  hidden={hidden}
                  onSelect={(acc) => setSelectedAccountId(acc.id)}
                />
              )}
            </div>

          {/* RIGHT PANE: Selected Account Detail & Stream (Independent Scroll!) */}
          <div className="space-y-3.5 px-3.5 pb-6 lg:h-full lg:overflow-y-auto lg:overscroll-contain lg:px-5 lg:py-4 lg:pb-10">
              {selectedAccount ? (
                <>
                  <div className="icost-card p-5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--icost-amber)] text-white">
                          <DynamicIcon name={selectedAccount.icon} className="h-[17px] w-[17px]" />
                        </span>
                        <span className="text-[15px] font-semibold text-[var(--ink)]">
                          {selectedAccount.name}
                        </span>
                      </div>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => {
                            setCalibrateAccount(selectedAccount);
                            setCalibrateValue(String(selectedAccount.balance_cents / 100));
                          }}
                          className="pressable rounded-md bg-[var(--surface-2)] px-2.5 py-1 text-[12px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)]"
                        >
                          校准余额
                        </button>
                      )}
                    </div>

                    <div className="mt-3 text-[12.5px] font-medium text-[var(--ink-3)]">
                      账户余额 ({selectedAccount.currency})
                    </div>
                    <div className="mt-1 flex items-baseline gap-2">
                      <span className="num text-[32px] font-bold tracking-tight text-[var(--ink)]">
                        {hidden
                          ? '••••••'
                          : formatMoney(selectedAccount.balance_cents, selectedAccount.currency)}
                      </span>
                      {isAdmin && (
                        <button
                          type="button"
                          title="校准余额"
                          onClick={() => {
                            setCalibrateAccount(selectedAccount);
                            setCalibrateValue(String(selectedAccount.balance_cents / 100));
                          }}
                          className="pressable text-[var(--ink-3)] hover:text-[var(--accent)]"
                        >
                          <Edit theme="outline" size="16" strokeWidth={3.2} />
                        </button>
                      )}
                    </div>
                  </div>

                  {loadingAccTx ? (
                    <div className="icost-card h-56 animate-pulse" />
                  ) : accountMonthGroups.length === 0 ? (
                    <div className="icost-card py-16 text-center text-[13.5px] text-[var(--ink-3)]">
                      该账户暂无流水记录
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {accountMonthGroups.map((mg) => {
                        const [y, m] = mg.month.split('-').map(Number);
                        const lastDay = new Date(y, m, 0).getDate();
                        const mmStr = String(m).padStart(2, '0');
                        return (
                          <div key={mg.month} className="icost-card overflow-hidden">
                            <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
                              <div>
                                <div className="num text-[16px] font-bold text-[var(--ink)]">
                                  {y}年 {mmStr}月
                                </div>
                                <div className="num mt-0.5 inline-block rounded bg-[var(--surface-2)] px-1.5 py-0.5 text-[11px] text-[var(--ink-3)]">
                                  {mmStr}月01日 - {mmStr}月{String(lastDay).padStart(2, '0')}日
                                </div>
                              </div>
                              <div className="num text-right text-[12px] font-medium">
                                <div className="text-[var(--icost-coral)]">
                                  流出: {formatMoney(mg.outflow, selectedAccount.currency)}
                                </div>
                                <div className="mt-0.5 text-[var(--icost-green)]">
                                  流入: {formatMoney(mg.inflow, selectedAccount.currency)}
                                </div>
                              </div>
                            </div>

                            {mg.dayList.map((dg) => (
                              <div key={dg.date}>
                                <div className="flex items-center justify-between bg-[var(--surface-2)]/65 px-4 py-1.5 text-[11.5px] text-[var(--ink-3)]">
                                  <span className="num">{formatDayGroupLabel(dg.date)}</span>
                                  <div className="num flex items-center gap-2.5">
                                    {dg.outflow > 0 && (
                                      <span>流出: {formatMoney(dg.outflow, selectedAccount.currency)}</span>
                                    )}
                                    {dg.inflow > 0 && (
                                      <span>流入: {formatMoney(dg.inflow, selectedAccount.currency)}</span>
                                    )}
                                  </div>
                                </div>

                                <div className="icost-inset-list-avatar">
                                  {dg.items.map((tx) => {
                                    const cat = tx.category_id ? catMap.get(tx.category_id) : null;
                                    const parentCat = cat?.parent_id ? catMap.get(cat.parent_id) : null;
                                    const catDisplayName = cat
                                      ? parentCat
                                        ? `${parentCat.name}-${cat.name}`
                                        : cat.name
                                      : null;
                                    const payer = tx.payer_user_id ? memMap.get(tx.payer_user_id) : null;
                                    const isOut =
                                      tx.type === 'expense' ||
                                      tx.type === 'reimbursement_payout' ||
                                      (tx.type === 'transfer' && tx.account_id === selectedAccount.id);

                                    const title =
                                      tx.type === 'transfer'
                                        ? isOut
                                          ? '转出'
                                          : '转入'
                                        : tx.type === 'reimbursement_payout'
                                          ? '报销核销打款'
                                          : catDisplayName || (tx.type === 'refund' ? '退款' : '未分类');

                                    const iconBg =
                                      tx.type === 'income' || tx.type === 'refund'
                                        ? '#52BC6C'
                                        : tx.type === 'transfer'
                                          ? '#3B74F6'
                                          : cat?.color || '#DF6E5B';

                                    const subParts = [
                                      `${tx.occurred_at.slice(5, 10)} ${formatShortTime(tx.occurred_at)}`.trim(),
                                    ];
                                    if (!isPersonal && payer) subParts.push(payer.nickname || payer.name);
                                    if (tx.note) subParts.push(tx.note);

                                    return (
                                      <button
                                        key={tx.id}
                                        type="button"
                                        onClick={() => setDetailTx(tx)}
                                        className="hover-row pressable flex w-full items-center gap-3 px-4 py-2.5 text-left"
                                      >
                                        <span
                                          className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full text-white"
                                          style={{ backgroundColor: iconBg }}
                                        >
                                          <DynamicIcon
                                            name={cat?.icon || (tx.type === 'transfer' ? 'arrow-up-right' : 'wallet')}
                                            className="h-[17px] w-[17px]"
                                            strokeWidth={2.6}
                                          />
                                        </span>
                                        <div className="min-w-0 flex-1">
                                          <div className="truncate text-[14px] font-semibold text-[var(--ink)]">
                                            {title}
                                          </div>
                                          <div className="num mt-0.5 truncate text-[11.5px] text-[var(--ink-3)]">
                                            {subParts.join(' · ')}
                                          </div>
                                        </div>
                                        <div className="shrink-0 text-right">
                                          <div
                                            className={`num text-[14.5px] font-semibold ${
                                              isOut ? 'text-[var(--ink)]' : 'text-[var(--icost-green)]'
                                            }`}
                                          >
                                            {isOut ? '-' : '+'}
                                            {formatMoney(tx.amount_cents, tx.currency)}
                                          </div>
                                        </div>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              ) : (
                <div className="icost-card py-16 text-center text-[13.5px] text-[var(--ink-3)]">
                  请先添加一个资产账户
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: REIMBURSEMENTS (Full-Bleed Desktop Layout) */}
        {subTab === 'reimburse' && (
          <div className="flex-1 px-3.5 py-3.5 md:min-h-0 md:overflow-y-auto md:overscroll-contain md:px-5 md:py-4 md:pb-10">
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[40%_60%]">
            <div className="icost-card overflow-hidden">
              <div className="border-b border-[var(--border)] px-4 py-3 text-[13.5px] font-semibold text-[var(--ink)]">
                待报销汇总
              </div>
              <div className="icost-inset-list-avatar">
                {clearingMembers.filter((m) => m.pending_reimbursement_base_cents > 0).length === 0 ? (
                  <div className="py-12 text-center text-[13.5px] text-[var(--ink-3)]">无待报销项</div>
                ) : (
                  clearingMembers
                    .filter((m) => m.pending_reimbursement_base_cents > 0)
                    .map((m) => (
                      <div key={m.user_id} className="flex items-center justify-between px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <UserAvatar
                            name={m.name}
                            avatarColor={m.avatar_color}
                            avatarUrl={m.avatar_url}
                            size="md"
                          />
                          <div>
                            <div className="text-[14px] font-semibold">{m.name}</div>
                            <div className="num text-[12px] text-[var(--ink-3)]">
                              {m.pending_reimbursement_count} 笔待核销
                            </div>
                          </div>
                        </div>
                        <div className="num text-[15px] font-bold text-[var(--accent)]">
                          {formatMoney(toDisplayCents(m.pending_reimbursement_base_cents), displayCurrency)}
                        </div>
                      </div>
                    ))
                )}
              </div>
            </div>

            <div className="icost-card overflow-hidden">
              <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
                <span className="text-[13px] font-semibold text-[var(--ink)]">
                  待核销明细 ({pendingList.length})
                </span>
                {isAdmin && pendingList.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedReimburseIds((prev) =>
                        prev.length === pendingList.length ? [] : pendingList.map((t) => t.id)
                      )
                    }
                    className="text-[12.5px] font-medium text-[var(--accent)]"
                  >
                    {selectedReimburseIds.length === pendingList.length ? '取消全选' : '全选'}
                  </button>
                )}
              </div>

              {pendingList.length === 0 ? (
                <div className="py-12 text-center text-[13.5px] text-[var(--ink-3)]">
                  所有垫付均已结清
                </div>
              ) : (
                <>
                  <div className="icost-inset-list-avatar">
                    {pendingList.map((tx) => {
                      const cat = tx.category_id ? catMap.get(tx.category_id) : null;
                      const payer = tx.payer_user_id ? memMap.get(tx.payer_user_id) : null;
                      const checked = selectedReimburseIds.includes(tx.id);
                      const netBase = Math.max(0, tx.base_amount_cents - (tx.refunded_base_cents || 0));

                      return (
                        <button
                          key={tx.id}
                          type="button"
                          disabled={!isAdmin}
                          onClick={() =>
                            setSelectedReimburseIds((prev) =>
                              prev.includes(tx.id)
                                ? prev.filter((id) => id !== tx.id)
                                : [...prev, tx.id]
                            )
                          }
                          className="hover-row flex w-full items-center gap-3 px-4 py-3 text-left"
                        >
                          {isAdmin && (
                            <span
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                                checked
                                  ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                                  : 'border-[var(--border-strong)]'
                              }`}
                            >
                              {checked && <Check theme="outline" size="12" strokeWidth={4} />}
                            </span>
                          )}
                          <span
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white"
                            style={{ backgroundColor: cat?.color || '#DF6E5B' }}
                          >
                            <DynamicIcon name={cat?.icon || 'bill'} className="h-[16px] w-[16px]" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[14px] font-semibold">
                              {cat?.name || '支出'}
                              {tx.note ? ` · ${tx.note}` : ''}
                            </div>
                            <div className="num text-[12px] text-[var(--ink-3)]">
                              {payer?.nickname || payer?.name || '成员'} · {tx.occurred_at.slice(0, 10)}
                            </div>
                          </div>
                          <div className="num text-right text-[14.5px] font-semibold text-[var(--ink)]">
                            {formatMoney(toDisplayCents(netBase), displayCurrency)}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {isAdmin && selectedReimburseIds.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--surface-2)] px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="text-[12.5px] text-[var(--ink-2)]">打款账户</span>
                        <ICostSelect
                          variant="pill"
                          value={payoutAccountId || activeAccounts[0]?.id || ''}
                          onChange={setPayoutAccountId}
                          className="bg-[var(--surface)]"
                          options={activeAccounts.map((a) => ({
                            value: a.id,
                            label: a.name,
                            badge: formatMoney(a.balance_cents, a.currency),
                          }))}
                        />
                      </div>
                      <button
                        type="button"
                        disabled={reimbursing}
                        onClick={handleReimburse}
                        className="pressable num rounded-[10px] bg-[var(--accent)] px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-45"
                      >
                        {reimbursing
                          ? '核销中…'
                          : `核销 ${formatMoney(toDisplayCents(selectedReimburseSumBase), displayCurrency)}`}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
          </div>
        )}

        {/* TAB 3: AA SPLIT SETTLEMENT (Full-Bleed Group Mode) */}
        {!isPersonal && subTab === 'split' && (
          <div className="flex-1 px-3.5 py-3.5 md:min-h-0 md:overflow-y-auto md:overscroll-contain md:px-5 md:py-4 md:pb-10">
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <div className="icost-card overflow-hidden">
              <div className="border-b border-[var(--border)] px-4 py-3 text-[13.5px] font-semibold text-[var(--ink)]">
                最少转账平账方案
              </div>
              {transfers.length === 0 ? (
                <div className="py-12 text-center text-[13.5px] text-[var(--ink-3)]">账目已平</div>
              ) : (
                <div className="icost-inset-list">
                  {transfers.map((tr) => (
                    <div
                      key={`${tr.from_user_id}-${tr.to_user_id}`}
                      className="flex items-center justify-between gap-2 px-4 py-3.5"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <UserAvatar
                          name={tr.from_name}
                          avatarColor={tr.from_avatar_color}
                          avatarUrl={tr.from_avatar_url}
                          size="sm"
                        />
                        <span className="truncate text-[14px] font-semibold">{tr.from_name}</span>
                        <ArrowRight theme="outline" size="14" fill="var(--ink-3)" strokeWidth={3.6} />
                        <UserAvatar
                          name={tr.to_name}
                          avatarColor={tr.to_avatar_color}
                          avatarUrl={tr.to_avatar_url}
                          size="sm"
                        />
                        <span className="truncate text-[14px] font-semibold">{tr.to_name}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-2.5">
                        <span className="num text-[14.5px] font-bold text-[var(--ink)]">
                          {formatMoney(toDisplayCents(tr.amount_base_cents), displayCurrency)}
                        </span>
                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => handleSettle(tr)}
                            className="pressable rounded-lg bg-[var(--accent)] px-3 py-1 text-[12px] font-semibold text-white"
                          >
                            平账
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="icost-card overflow-hidden">
              <div className="border-b border-[var(--border)] px-4 py-3 text-[13.5px] font-semibold text-[var(--ink)]">
                成员分摊净额
              </div>
              <div className="icost-inset-list-avatar">
                {clearingMembers.map((m) => (
                  <div key={m.user_id} className="flex items-center justify-between px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <UserAvatar
                        name={m.name}
                        avatarColor={m.avatar_color}
                        avatarUrl={m.avatar_url}
                        size="sm"
                      />
                      <div>
                        <div className="text-[14px] font-semibold">{m.name}</div>
                        <div className="num text-[12px] text-[var(--ink-3)]">
                          实付 {formatMoney(toDisplayCents(m.split_paid_base_cents), displayCurrency)} · 应付{' '}
                          {formatMoney(toDisplayCents(m.split_owed_base_cents), displayCurrency)}
                        </div>
                      </div>
                    </div>
                    <div
                      className={`num text-[14.5px] font-bold ${
                        m.split_net_base_cents > 1
                          ? 'text-[var(--icost-green)]'
                          : m.split_net_base_cents < -1
                            ? 'text-[var(--icost-coral)]'
                            : 'text-[var(--ink-3)]'
                      }`}
                    >
                      {Math.abs(m.split_net_base_cents) <= 1
                        ? '已平'
                        : formatMoney(toDisplayCents(m.split_net_base_cents), displayCurrency, {
                            showSign: true,
                          })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
          </div>
        )}

      {/* Add Account Modal (Portaled to document.body, proper padding!) */}
      {showAddAccount &&
        createPortal(
          <div
            className="fixed inset-0 z-[80] flex items-end justify-center bg-black/32 backdrop-blur-[2px] md:items-center md:p-4"
            onClick={() => setShowAddAccount(false)}
          >
            <div
              className="drawer-up md:modal-pop w-full max-w-sm rounded-t-[22px] bg-[var(--bg)] p-5 shadow-2xl md:rounded-[20px]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-3.5 flex items-center justify-between px-1">
                <span className="text-[16px] font-bold">添加账户</span>
                <button
                  type="button"
                  onClick={() => setShowAddAccount(false)}
                  className="pressable flex h-7 w-7 items-center justify-center rounded-full bg-[var(--surface)] text-[var(--ink-2)]"
                >
                  <Close theme="outline" size="14" strokeWidth={3.5} />
                </button>
              </div>
              <form onSubmit={handleCreateAccount} className="space-y-3.5">
                <div className="icost-card divide-y divide-[var(--border)] overflow-hidden text-[14px]">
                  <div className="flex items-center px-3.5 py-3">
                    <span className="w-16 text-[var(--ink-2)]">名称</span>
                    <input
                      autoFocus
                      required
                      value={accName}
                      onChange={(e) => setAccName(e.target.value)}
                      placeholder="如：招行储蓄卡 / 零钱通"
                      className="flex-1 bg-transparent outline-none"
                    />
                  </div>
                  <div className="flex items-center justify-between px-3.5 py-2.5">
                    <span className="w-16 text-[var(--ink-2)]">类型</span>
                    <ICostSelect
                      variant="inline"
                      align="right"
                      value={accType}
                      onChange={(v) => setAccType(v as AccountType)}
                      options={(Object.keys(ACCOUNT_TYPE_META) as AccountType[]).map((t) => ({
                        value: t,
                        label: ACCOUNT_TYPE_META[t].label,
                      }))}
                    />
                  </div>
                  <div className="flex items-center justify-between px-3.5 py-2.5">
                    <span className="w-16 text-[var(--ink-2)]">币种</span>
                    <ICostSelect
                      variant="inline"
                      align="right"
                      value={accCurrency}
                      onChange={setAccCurrency}
                      menuWidth={210}
                      options={CURRENCIES.map((c) => ({
                        value: c.code,
                        label: `${c.code} · ${c.name}`,
                        badge: c.symbol,
                      }))}
                    />
                  </div>
                  <div className="flex items-center px-3.5 py-3">
                    <span className="w-16 text-[var(--ink-2)]">余额</span>
                    <input
                      type="number"
                      step="any"
                      inputMode="decimal"
                      value={accBalance}
                      onChange={(e) => setAccBalance(e.target.value)}
                      className="num flex-1 bg-transparent text-right outline-none"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={savingAcc || !accName.trim()}
                  className="pressable w-full rounded-[12px] bg-[var(--accent)] py-2.5 text-[14px] font-semibold text-white disabled:opacity-45"
                >
                  {savingAcc ? '保存中…' : '保存'}
                </button>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* Calibrate Balance Modal (Portaled!) */}
      {calibrateAccount &&
        createPortal(
          <div
            className="fixed inset-0 z-[80] flex items-end justify-center bg-black/32 backdrop-blur-[2px] md:items-center md:p-4"
            onClick={() => setCalibrateAccount(null)}
          >
            <div
              className="drawer-up md:modal-pop w-full max-w-sm rounded-t-[22px] bg-[var(--bg)] p-5 shadow-2xl md:rounded-[20px]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-3.5 flex items-center justify-between px-1">
                <span className="text-[16px] font-bold">校准 · {calibrateAccount.name}</span>
                <button
                  type="button"
                  onClick={() => setCalibrateAccount(null)}
                  className="pressable flex h-7 w-7 items-center justify-center rounded-full bg-[var(--surface)] text-[var(--ink-2)]"
                >
                  <Close theme="outline" size="14" strokeWidth={3.5} />
                </button>
              </div>
              <form onSubmit={handleCalibrate} className="space-y-3.5">
                <div className="icost-card divide-y divide-[var(--border)] overflow-hidden text-[14px]">
                  <div className="flex items-center px-3.5 py-3">
                    <span className="w-20 text-[var(--ink-2)]">实际余额</span>
                    <input
                      autoFocus
                      type="number"
                      step="any"
                      inputMode="decimal"
                      value={calibrateValue}
                      onChange={(e) => setCalibrateValue(e.target.value)}
                      className="num flex-1 bg-transparent text-right text-[16px] font-bold outline-none"
                    />
                    <span className="num ml-1.5 text-[12px] text-[var(--ink-3)]">
                      {calibrateAccount.currency}
                    </span>
                  </div>
                  <div className="flex items-center px-3.5 py-3">
                    <span className="w-20 text-[var(--ink-2)]">备注</span>
                    <input
                      value={calibrateNote}
                      onChange={(e) => setCalibrateNote(e.target.value)}
                      placeholder="选填"
                      className="flex-1 bg-transparent text-right outline-none"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className="pressable w-full rounded-[12px] bg-[var(--accent)] py-2.5 text-[14px] font-semibold text-white"
                >
                  确认校准
                </button>
              </form>
            </div>
          </div>,
          document.body
        )}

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

function AccountGroupSection({
  title,
  rightHint,
  items,
  selectedId,
  hidden,
  onSelect,
}: {
  title: string;
  rightHint?: string;
  items: Account[];
  selectedId: string;
  hidden: boolean;
  onSelect: (acc: Account) => void;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between px-1 text-[12px]">
        <span className="font-semibold text-[var(--ink)]">{title}</span>
        {rightHint && <span className="num text-[var(--ink-3)]">{rightHint}</span>}
      </div>
      <div className="icost-card icost-inset-list-avatar overflow-hidden">
        {items.map((acc) => {
          const active = acc.id === selectedId;
          return (
            <button
              key={acc.id}
              type="button"
              onClick={() => onSelect(acc)}
              className={`pressable flex w-full items-center justify-between px-4 py-3 text-left transition-colors ${
                active ? 'bg-[#F4F7FC] dark:bg-white/[0.06]' : 'hover-row'
              }`}
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--icost-amber)] text-white">
                  <DynamicIcon name={acc.icon} className="h-[18px] w-[18px]" />
                </span>
                <div className="min-w-0">
                  <div className="truncate text-[14.5px] font-semibold text-[var(--ink)]">
                    {acc.name}
                  </div>
                  <div className="num text-[12px] text-[var(--ink-3)]">
                    {ACCOUNT_TYPE_META[acc.type]?.label || acc.type} · {acc.currency}
                  </div>
                </div>
              </div>
              <span className="num shrink-0 text-[15px] font-semibold text-[var(--ink)]">
                {hidden ? '••••' : formatMoney(acc.balance_cents, acc.currency)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
