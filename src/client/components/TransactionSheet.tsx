import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  BankCard,
  Check,
  Close,
  Paperclip,
  Peoples,
  Picture,
  SettingTwo,
  TagOne,
  Time,
  User,
  World,
} from '@icon-park/react';
import { getCurrencyInfo } from '@shared/currencies';
import type {
  AttachmentMeta,
  FundingSource,
  SplitShareMode,
  Transaction,
  TransactionType,
} from '@shared/types';
import { api, ApiError } from '@client/lib/api';
import {
  formatMoney,
  getRateToBase,
  nowLocalDateTimeStr,
} from '@client/lib/format';
import { DynamicIcon } from '@client/lib/icons';
import { compressReceiptImage } from '@client/lib/image';
import { useReimbursePrefs } from '@client/lib/prefs';
import { useAuth } from '@client/contexts/AuthContext';
import { type TxTemplate, useOrg } from '@client/contexts/OrgContext';
import { CalculatorKeypad, evaluateExpression } from './CalculatorKeypad';
import { CategoryManagerModal } from './CategoryManagerModal';
import { UserAvatar } from './GroupAvatar';
import {
  AccountPickerModal,
  CurrencyPickerModal,
  DateTimePickerModal,
  LedgerPickerModal,
  MemberPickerModal,
  TagPickerModal,
} from './ICostPickers';
import { useToast } from './Toast';

interface TransactionSheetProps {
  open: boolean;
  onClose: () => void;
  editingTx?: Transaction | null;
  refundTargetTx?: Transaction | null;
  defaultDate?: string;
  template?: TxTemplate | null;
}

export function TransactionSheet({
  open,
  onClose,
  editingTx,
  refundTargetTx,
  defaultDate,
  template,
}: TransactionSheetProps) {
  const { user } = useAuth();
  const {
    org,
    isPersonal,
    activeOrgId,
    activeLedgerId,
    ledgers,
    accounts,
    hideBalances,
    categories,
    members,
    exchangeRates,
    tags: orgTags,
    templates,
    refetchOrg,
  } = useOrg();
  const { toast } = useToast();
  const { prefs: reimbursePrefs } = useReimbursePrefs();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeLedgers = useMemo(() => ledgers.filter((l) => !l.is_archived), [ledgers]);
  const activeAccounts = useMemo(() => accounts.filter((a) => !a.is_archived), [accounts]);
  const baseCurrency = org?.base_currency || 'CNY';
  const isAdmin = org?.role === 'owner' || org?.role === 'admin';

  const [txType, setTxType] = useState<'expense' | 'income' | 'transfer' | 'refund'>('expense');
  const [ledgerId, setLedgerId] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [toAccountId, setToAccountId] = useState<string | null>(null);
  const [fundingSource, setFundingSource] = useState<FundingSource>('org_account');
  const [payerUserId, setPayerUserId] = useState<string>('');
  const [currency, setCurrency] = useState<string>('CNY');
  const [exchangeRate, setExchangeRate] = useState<string>('1');
  const [expression, setExpression] = useState<string>('');
  const [occurredAt, setOccurredAt] = useState<string>(nowLocalDateTimeStr());
  const [note, setNote] = useState<string>('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [attachments, setAttachments] = useState<AttachmentMeta[]>([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Custom sub-modals (ZERO native selects or native date pickers!)
  const [accountModalTarget, setAccountModalTarget] = useState<'from' | 'to' | null>(null);
  const [currencyModalOpen, setCurrencyModalOpen] = useState(false);
  const [ledgerModalOpen, setLedgerModalOpen] = useState(false);
  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [tagModalOpen, setTagModalOpen] = useState(false);
  const [dateModalOpen, setDateModalOpen] = useState(false);
  const [catManagerOpen, setCatManagerOpen] = useState(false);

  // Split state
  const [splitMode, setSplitMode] = useState<SplitShareMode>('equal');
  const [splitUserIds, setSplitUserIds] = useState<string[]>([]);
  const [splitCustomValues, setSplitCustomValues] = useState<Record<string, string>>({});
  const [showSplitDrawer, setShowSplitDrawer] = useState(false);

  useEffect(() => {
    if (!open || !org) return;

    setAccountModalTarget(null);
    setCurrencyModalOpen(false);
    setLedgerModalOpen(false);
    setMemberModalOpen(false);
    setTagModalOpen(false);
    setDateModalOpen(false);

    if (editingTx) {
      const normalizedType: 'expense' | 'income' | 'transfer' | 'refund' =
        editingTx.type === 'income' || editingTx.type === 'transfer' || editingTx.type === 'refund'
          ? editingTx.type
          : 'expense';
      setTxType(normalizedType);
      setLedgerId(editingTx.ledger_id);
      setCategoryId(editingTx.category_id);
      setAccountId(editingTx.account_id);
      setToAccountId(editingTx.to_account_id);
      setFundingSource(editingTx.funding_source);
      setPayerUserId(editingTx.payer_user_id || user?.id || '');
      setCurrency(editingTx.currency);
      setExchangeRate(String(editingTx.exchange_rate));
      setExpression(String(editingTx.amount_cents / 100));
      setOccurredAt(editingTx.occurred_at.slice(0, 16));
      setNote(editingTx.note || '');
      setSelectedTags(editingTx.tags || []);
      setAttachments(editingTx.attachments || []);
      if (editingTx.splits && editingTx.splits.length > 0) {
        setSplitMode(editingTx.splits[0].share_mode);
        setSplitUserIds(editingTx.splits.map((s) => s.user_id));
        const customMap: Record<string, string> = {};
        for (const s of editingTx.splits) {
          customMap[s.user_id] =
            s.share_mode === 'exact'
              ? String(s.amount_cents / 100)
              : String(s.share_value);
        }
        setSplitCustomValues(customMap);
      } else {
        setSplitUserIds(members.map((m) => m.user_id));
        setSplitCustomValues({});
      }
      setShowSplitDrawer(false);
      return;
    }

    if (refundTargetTx) {
      setTxType('refund');
      setLedgerId(refundTargetTx.ledger_id);
      setCategoryId(refundTargetTx.category_id);
      setAccountId(refundTargetTx.account_id);
      setToAccountId(null);
      setFundingSource(refundTargetTx.funding_source);
      setPayerUserId(refundTargetTx.payer_user_id || user?.id || '');
      setCurrency(refundTargetTx.currency);
      setExchangeRate(String(refundTargetTx.exchange_rate));
      const remaining = Math.max(
        0,
        refundTargetTx.amount_cents -
          Math.round((refundTargetTx.refunded_base_cents || 0) / (refundTargetTx.exchange_rate || 1))
      );
      setExpression(remaining > 0 ? String(remaining / 100) : '');
      setOccurredAt(nowLocalDateTimeStr().slice(0, 16));
      setNote(`退款 · ${refundTargetTx.note || ''}`.trim());
      setSelectedTags([]);
      setAttachments([]);
      setShowSplitDrawer(false);
      return;
    }

    const defaultLedger =
      activeLedgers.find((l) => l.id === activeLedgerId) ||
      activeLedgers.find((l) => l.is_default) ||
      activeLedgers[0];
    const expCats = categories.filter((c) => c.type === 'expense' && !c.is_archived);

    if (template) {
      setTxType(template.type === 'income' ? 'income' : 'expense');
      setLedgerId(template.ledger_id || defaultLedger?.id || '');
      setCategoryId(template.category_id || expCats[0]?.id || null);
      setAccountId(template.account_id || activeAccounts[0]?.id || null);
      setToAccountId(activeAccounts[1]?.id || activeAccounts[0]?.id || null);
      setFundingSource((template.funding_source as FundingSource) || 'org_account');
      setPayerUserId(user?.id || members[0]?.user_id || '');
      setCurrency(template.currency || baseCurrency);
      setExchangeRate(String(getRateToBase(template.currency || baseCurrency, baseCurrency, exchangeRates)));
      setExpression(template.amount_cents > 0 ? String(template.amount_cents / 100) : '');
      setOccurredAt(nowLocalDateTimeStr().slice(0, 16));
      setNote(template.note || template.name);
      setSelectedTags([]);
      setAttachments([]);
      setShowSplitDrawer(false);
      return;
    }

    setTxType('expense');
    setLedgerId(defaultLedger?.id || '');
    setCategoryId(expCats[0]?.id || null);
    setAccountId(activeAccounts[0]?.id || null);
    setToAccountId(activeAccounts[1]?.id || activeAccounts[0]?.id || null);
    setFundingSource('org_account');
    setPayerUserId(user?.id || members[0]?.user_id || '');
    const initCur = defaultLedger?.currency || baseCurrency;
    setCurrency(initCur);
    setExchangeRate(String(getRateToBase(initCur, baseCurrency, exchangeRates)));
    setExpression('');
    setOccurredAt(
      defaultDate ? `${defaultDate}T12:00` : nowLocalDateTimeStr().slice(0, 16)
    );
    setNote('');
    setSelectedTags([]);
    setAttachments([]);
    setSplitMode('equal');
    setSplitUserIds(members.map((m) => m.user_id));
    setSplitCustomValues({});
    setShowSplitDrawer(false);
  }, [
    open,
    editingTx,
    refundTargetTx,
    template,
    defaultDate,
    org,
    activeLedgerId,
    activeLedgers,
    activeAccounts,
    categories,
    members,
    user,
    baseCurrency,
    exchangeRates,
  ]);

  const filteredCategories = useMemo(() => {
    const targetType = txType === 'income' ? 'income' : 'expense';
    return categories.filter((c) => c.type === targetType && !c.is_archived);
  }, [categories, txType]);

  const topLevelCategories = useMemo(
    () => filteredCategories.filter((c) => !c.parent_id),
    [filteredCategories]
  );

  const selectedCatObj = useMemo(
    () => filteredCategories.find((c) => c.id === categoryId) || null,
    [filteredCategories, categoryId]
  );

  const activeParentId = selectedCatObj?.parent_id || selectedCatObj?.id || null;

  const activeSubCategories = useMemo(
    () => (activeParentId ? filteredCategories.filter((c) => c.parent_id === activeParentId) : []),
    [filteredCategories, activeParentId]
  );

  useEffect(() => {
    if (!open || editingTx || refundTargetTx) return;
    if (txType === 'expense' || txType === 'income') {
      const stillValid = filteredCategories.some((c) => c.id === categoryId);
      if (!stillValid) {
        setCategoryId(topLevelCategories[0]?.id || filteredCategories[0]?.id || null);
      }
    }
  }, [txType, filteredCategories, topLevelCategories, categoryId, open, editingTx, refundTargetTx]);

  const handleCurrencyChange = (nextCur: string) => {
    setCurrency(nextCur);
    const rate = getRateToBase(nextCur, baseCurrency, exchangeRates);
    setExchangeRate(String(rate));
  };

  const applyInlineTemplate = (tpl: TxTemplate) => {
    setTxType(tpl.type === 'income' ? 'income' : 'expense');
    if (tpl.category_id) setCategoryId(tpl.category_id);
    if (tpl.account_id) setAccountId(tpl.account_id);
    if (tpl.amount_cents > 0) setExpression(String(tpl.amount_cents / 100));
    if (tpl.note || tpl.name) setNote(tpl.note || tpl.name);
    if (tpl.currency) handleCurrencyChange(tpl.currency);
  };

  const numericAmount = useMemo(() => evaluateExpression(expression), [expression]);
  const amountCents = Math.round(numericAmount * 100);
  const rateNum = Math.max(0.000001, Number(exchangeRate) || 1);
  const baseAmountCents = Math.round(amountCents * rateNum);

  const computedSplits = useMemo(() => {
    if (txType !== 'expense' || fundingSource !== 'member_split' || splitUserIds.length === 0) {
      return [];
    }
    if (splitMode === 'equal') {
      const n = splitUserIds.length;
      const baseEach = Math.floor(amountCents / n);
      let rem = amountCents - baseEach * n;
      return splitUserIds.map((uid) => {
        const extra = rem > 0 ? 1 : 0;
        if (rem > 0) rem--;
        return {
          user_id: uid,
          share_mode: 'equal' as SplitShareMode,
          share_value: 1,
          amount_cents: baseEach + extra,
        };
      });
    }
    if (splitMode === 'percent') {
      let allocated = 0;
      return splitUserIds.map((uid, idx) => {
        const pct = Math.max(0, Number(splitCustomValues[uid] ?? (100 / splitUserIds.length).toFixed(1)));
        const cents =
          idx === splitUserIds.length - 1
            ? Math.max(0, amountCents - allocated)
            : Math.round((amountCents * pct) / 100);
        allocated += cents;
        return {
          user_id: uid,
          share_mode: 'percent' as SplitShareMode,
          share_value: pct,
          amount_cents: cents,
        };
      });
    }
    return splitUserIds.map((uid) => {
      const val = Math.max(0, Number(splitCustomValues[uid] || 0));
      return {
        user_id: uid,
        share_mode: 'exact' as SplitShareMode,
        share_value: val,
        amount_cents: Math.round(val * 100),
      };
    });
  }, [txType, fundingSource, splitUserIds, splitMode, amountCents, splitCustomValues]);

  const anySubModalOpen = Boolean(
    accountModalTarget ||
      currencyModalOpen ||
      ledgerModalOpen ||
      memberModalOpen ||
      tagModalOpen ||
      dateModalOpen
  );

  useEffect(() => {
    if (!open || anySubModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (/^[0-9.+-]$/.test(e.key)) {
        e.preventDefault();
        setExpression((prev) => prev + e.key);
      } else if (e.key === '*') {
        e.preventDefault();
        setExpression((prev) => prev + '×');
      } else if (e.key === '/') {
        e.preventDefault();
        setExpression((prev) => prev + '÷');
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        setExpression((prev) => prev.slice(0, -1));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        handleSubmit(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length || !activeOrgId) return;
    setUploading(true);
    try {
      for (const file of files.slice(0, 6 - attachments.length)) {
        const processed = await compressReceiptImage(file);
        const fd = new FormData();
        fd.append('file', processed);
        const res = await api.post<{ attachment: AttachmentMeta }>(
          `/api/orgs/${activeOrgId}/attachments`,
          fd
        );
        setAttachments((prev) => [...prev, res.attachment]);
      }
      toast('票据已上传', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSubmit = async (keepOpen = false) => {
    if (!activeOrgId || !ledgerId) return;
    if (amountCents <= 0) {
      toast('请输入金额', 'error');
      return;
    }
    if (txType === 'transfer' && (!accountId || !toAccountId || accountId === toAccountId)) {
      toast('请选择不同的转出和转入账户', 'error');
      return;
    }
    if (txType === 'expense' && fundingSource === 'member_split') {
      if (computedSplits.length === 0) {
        toast('请选择分摊成员', 'error');
        return;
      }
      const splitSum = computedSplits.reduce((acc, s) => acc + s.amount_cents, 0);
      if (Math.abs(splitSum - amountCents) > 2) {
        toast('分摊合计需等于总金额', 'error');
        return;
      }
    }

    setSubmitting(true);
    try {
      const payload = {
        ledger_id: ledgerId,
        type: txType as TransactionType,
        category_id: txType === 'transfer' ? null : categoryId,
        // Note: in group mode, member_advance/member_split don't deduct org account; in personal mode, allow account if chosen
        account_id:
          !isPersonal && txType === 'expense' && fundingSource !== 'org_account'
            ? null
            : accountId,
        to_account_id: txType === 'transfer' ? toAccountId : null,
        currency,
        amount_cents: amountCents,
        exchange_rate: currency === baseCurrency ? 1 : rateNum,
        occurred_at: occurredAt.length === 16 ? `${occurredAt}:00` : occurredAt,
        note: note.trim(),
        tags: selectedTags,
        payer_user_id: payerUserId || user?.id || null,
        funding_source: txType === 'expense' || txType === 'refund' ? fundingSource : 'org_account',
        parent_tx_id: refundTargetTx?.id ?? editingTx?.parent_tx_id ?? null,
        attachments,
        splits: computedSplits,
      };

      if (editingTx) {
        await api.patch(`/api/orgs/${activeOrgId}/transactions/${editingTx.id}`, {
          ...payload,
          version: editingTx.version,
        });
        toast('已更新', 'success');
      } else {
        await api.post(`/api/orgs/${activeOrgId}/transactions`, payload);
        toast(txType === 'refund' ? '已记退款' : '已记一笔', 'success');
      }

      queryClient.invalidateQueries({ queryKey: ['transactions', activeOrgId] });
      queryClient.invalidateQueries({ queryKey: ['stats', activeOrgId] });
      queryClient.invalidateQueries({ queryKey: ['clearing', activeOrgId] });
      queryClient.invalidateQueries({ queryKey: ['bootstrap', activeOrgId] });

      if (keepOpen && !editingTx && !refundTargetTx) {
        setExpression('');
        setNote('');
        setSelectedTags([]);
        setAttachments([]);
        setOccurredAt(nowLocalDateTimeStr().slice(0, 16));
      } else {
        onClose();
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        toast('该记录刚被其他成员更新，已为您刷新', 'error');
        queryClient.invalidateQueries({ queryKey: ['transactions', activeOrgId] });
        onClose();
      } else {
        toast((err as Error).message, 'error');
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  const curInfo = getCurrencyInfo(currency);
  const themeColor =
    txType === 'income' || txType === 'refund'
      ? '#52BC6C'
      : txType === 'transfer'
        ? '#007DFF'
        : '#DF6E5B';

  const selectedLedger = activeLedgers.find((l) => l.id === ledgerId);
  const selectedAccount = activeAccounts.find((a) => a.id === accountId);
  const selectedToAccount = activeAccounts.find((a) => a.id === toAccountId);
  const selectedPayer = members.find((m) => m.user_id === payerUserId);

  const datePart = occurredAt.slice(5, 10).replace('-', '/');
  const timePart = occurredAt.slice(11, 16) || '12:00';
  const displayDateTag = `${datePart} ${timePart}`;

  return (
    <>
      {createPortal(
        <div
          className="fixed inset-0 z-[80] flex items-end justify-center bg-black/32 backdrop-blur-[2px] md:items-center md:p-4"
          onClick={onClose}
        >
          {/* Outer shell uses iCost soft #F6F6F6 surface so floating white pills & amount card pop crisply! */}
          <div
            className="drawer-up md:modal-pop flex max-h-[94dvh] w-full max-w-[600px] flex-col overflow-hidden rounded-t-[24px] bg-[var(--bg)] shadow-[0_24px_64px_rgba(0,0,0,0.22)] md:rounded-[20px]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Top Bar: Left × | Center [支出 | 收入 | 转账] | Right Blue Ledger Button */}
            <div className="grid grid-cols-[1fr_auto_1fr] items-center px-4 pt-3.5 pb-2.5">
              <div className="flex justify-start">
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="关闭"
                  className="pressable flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink)] hover:bg-[var(--surface)]"
                >
                  <Close theme="outline" size="18" strokeWidth={3.2} />
                </button>
              </div>

              {refundTargetTx ? (
                <span className="text-[15px] font-semibold text-[var(--ink)]">记退款</span>
              ) : (
                <div className="icost-seg flex items-center text-[13px]">
                  {(
                    [
                      { id: 'expense', label: '支出' },
                      { id: 'income', label: '收入' },
                      { id: 'transfer', label: '转账' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setTxType(tab.id)}
                      className={`pressable px-4 py-1 transition-all ${
                        txType === tab.id ? 'icost-seg-active' : 'text-[var(--ink-2)]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setLedgerModalOpen(true)}
                  className="pressable max-w-[140px] truncate text-[13.5px] font-medium text-[var(--accent)] hover:opacity-80"
                >
                  {selectedLedger?.name || '默认账本'}
                </button>
              </div>
            </div>

            {/* Optional Templates Quick Strip */}
            {!editingTx && !refundTargetTx && templates.length > 0 && (
              <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto px-4 pb-2">
                <span className="shrink-0 text-[11px] text-[var(--ink-3)]">模板:</span>
                {templates.slice(0, 8).map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => applyInlineTemplate(tpl)}
                    className="pressable shrink-0 rounded-full bg-[var(--surface)] px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--ink-2)] shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:text-[var(--accent)]"
                  >
                    {tpl.name}
                  </button>
                ))}
              </div>
            )}

            {/* Category Grid (7 cols desktop, 5 cols mobile + trailing "设置" gear tile matching Image 3!) */}
            <div className="sheet-scroll max-h-[268px] flex-1 px-4 pt-1 pb-2">
              {txType === 'transfer' ? (
                <div className="flex items-center gap-2.5 py-6">
                  <button
                    type="button"
                    onClick={() => setAccountModalTarget('from')}
                    className="pressable flex-1 rounded-[14px] bg-[var(--surface)] p-3.5 text-left shadow-[0_1px_3px_rgba(0,0,0,0.04)]"
                  >
                    <div className="mb-1 text-[11.5px] text-[var(--ink-3)]">转出账户</div>
                    <div className="truncate text-[15px] font-semibold text-[var(--ink)]">
                      {selectedAccount ? `${selectedAccount.name} (${selectedAccount.currency})` : '请选择账户'}
                    </div>
                  </button>
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                    <ArrowRight theme="outline" size="16" strokeWidth={3.6} />
                  </span>
                  <button
                    type="button"
                    onClick={() => setAccountModalTarget('to')}
                    className="pressable flex-1 rounded-[14px] bg-[var(--surface)] p-3.5 text-left shadow-[0_1px_3px_rgba(0,0,0,0.04)]"
                  >
                    <div className="mb-1 text-[11.5px] text-[var(--ink-3)]">转入账户</div>
                    <div className="truncate text-[15px] font-semibold text-[var(--ink)]">
                      {selectedToAccount
                        ? `${selectedToAccount.name} (${selectedToAccount.currency})`
                        : '请选择账户'}
                    </div>
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5 py-1">
                  <div className="grid grid-cols-5 gap-x-1 gap-y-4 sm:grid-cols-7">
                    {topLevelCategories.map((cat) => {
                      const selected = cat.id === activeParentId;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setCategoryId(cat.id)}
                          className="pressable flex flex-col items-center gap-1.5"
                        >
                          <span
                            className="flex h-[38px] w-[38px] items-center justify-center rounded-full transition-colors duration-150"
                            style={{
                              backgroundColor: selected ? (cat.color || themeColor) : 'var(--surface-3)',
                              color: selected ? '#ffffff' : '#48484D',
                            }}
                          >
                            <DynamicIcon
                              name={cat.icon}
                              className="h-[19px] w-[19px]"
                              strokeWidth={selected ? 2.6 : 2.1}
                              colorAccent={selected ? '#ffffff' : cat.color}
                            />
                          </span>
                          <span
                            className={`max-w-full truncate text-[11.5px] ${
                              selected ? 'font-medium text-[var(--ink)]' : 'text-[var(--ink-2)]'
                            }`}
                          >
                            {cat.name}
                          </span>
                        </button>
                      );
                    })}

                    {/* Trailing "设置" tile matching iCost Image 3 — opens floating 分类管理 modal in place! */}
                    <button
                      type="button"
                      onClick={() => setCatManagerOpen(true)}
                      className="pressable flex flex-col items-center gap-1.5"
                    >
                      <span className="flex h-[38px] w-[38px] items-center justify-center rounded-full bg-[var(--surface-3)] text-[var(--ink-2)] hover:text-[var(--ink)]">
                        <SettingTwo theme="outline" size="19" strokeWidth={2.2} />
                      </span>
                      <span className="text-[11.5px] text-[var(--ink-2)]">设置</span>
                    </button>
                  </div>

                  {/* Subcategory Quick Selector Strip (appears cleanly whenever selected parent has 二级分类) */}
                  {activeSubCategories.length > 0 && activeParentId && (
                    <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto rounded-[12px] bg-[var(--surface)] px-2.5 py-2">
                      <button
                        type="button"
                        onClick={() => setCategoryId(activeParentId)}
                        className={`pressable shrink-0 rounded-full px-2.5 py-1 text-[12px] transition-colors ${
                          categoryId === activeParentId
                            ? 'font-semibold text-white'
                            : 'bg-[var(--surface-2)] text-[var(--ink-2)]'
                        }`}
                        style={
                          categoryId === activeParentId
                            ? { backgroundColor: themeColor }
                            : undefined
                        }
                      >
                        默认
                      </button>
                      {activeSubCategories.map((sub) => {
                        const isSubSelected = categoryId === sub.id;
                        return (
                          <button
                            key={sub.id}
                            type="button"
                            onClick={() => setCategoryId(sub.id)}
                            className={`pressable inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[12px] transition-colors ${
                              isSubSelected
                                ? 'font-semibold text-white'
                                : 'bg-[var(--surface-2)] text-[var(--ink)]'
                            }`}
                            style={
                              isSubSelected
                                ? { backgroundColor: sub.color || themeColor }
                                : undefined
                            }
                          >
                            <DynamicIcon
                              name={sub.icon}
                              className="h-[13px] w-[13px]"
                              strokeWidth={2.4}
                              colorAccent={isSubSelected ? '#ffffff' : sub.color}
                            />
                            {sub.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Inline AA Split panel (Group mode) */}
              {!isPersonal && txType === 'expense' && fundingSource === 'member_split' && showSplitDrawer && (
                <div className="mt-3 rounded-[14px] bg-[var(--surface)] p-3">
                  <div className="mb-2.5 flex items-center justify-between">
                    <div className="icost-seg flex text-[11.5px]">
                      {(
                        [
                          { id: 'equal', label: '均摊' },
                          { id: 'exact', label: '按额' },
                          { id: 'percent', label: '按%' },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setSplitMode(m.id)}
                          className={`px-2.5 py-0.5 ${
                            splitMode === m.id ? 'icost-seg-active' : 'text-[var(--ink-2)]'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowSplitDrawer(false)}
                      className="text-[12px] font-medium text-[var(--accent)]"
                    >
                      收起
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    {members.map((m) => {
                      const checked = splitUserIds.includes(m.user_id);
                      const alloc = computedSplits.find((s) => s.user_id === m.user_id);
                      return (
                        <div
                          key={m.user_id}
                          className="flex items-center justify-between rounded-[10px] bg-[var(--surface-2)] px-2.5 py-2"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setSplitUserIds((prev) =>
                                prev.includes(m.user_id)
                                  ? prev.filter((id) => id !== m.user_id)
                                  : [...prev, m.user_id]
                              )
                            }
                            className="flex items-center gap-2"
                          >
                            <span
                              className={`flex h-4 w-4 items-center justify-center rounded-full border ${
                                checked
                                  ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                                  : 'border-[var(--border-strong)]'
                              }`}
                            >
                              {checked && <Check theme="outline" size="10" strokeWidth={4} />}
                            </span>
                            <UserAvatar
                              name={m.nickname || m.name}
                              avatarColor={m.avatar_color}
                              avatarUrl={m.avatar_url}
                              size="xs"
                              className="h-6 w-6 text-[11px]"
                            />
                            <span className="text-[13px] font-medium">{m.nickname || m.name}</span>
                          </button>

                          {checked && splitMode === 'equal' && (
                            <span className="num text-[13px] text-[var(--ink-2)]">
                              {formatMoney(alloc?.amount_cents || 0, currency)}
                            </span>
                          )}

                          {checked && splitMode !== 'equal' && (
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                inputMode="decimal"
                                step="any"
                                value={splitCustomValues[m.user_id] ?? ''}
                                onChange={(e) =>
                                  setSplitCustomValues((prev) => ({
                                    ...prev,
                                    [m.user_id]: e.target.value,
                                  }))
                                }
                                placeholder={splitMode === 'percent' ? '50' : '0.00'}
                                className="num w-20 rounded-lg bg-[var(--surface)] px-2 py-1 text-right text-[13px] outline-none"
                              />
                              <span className="text-[12px] text-[var(--ink-3)]">
                                {splitMode === 'percent' ? '%' : curInfo.symbol}
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Uploaded receipt chips */}
              {attachments.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {attachments.map((att) => (
                    <div
                      key={att.key}
                      className="flex items-center gap-1.5 rounded-full bg-[var(--surface)] px-2.5 py-1 text-[12px] text-[var(--ink-2)]"
                    >
                      <Paperclip theme="outline" size="12" strokeWidth={3.2} />
                      <span className="max-w-[110px] truncate">{att.name}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setAttachments((prev) => prev.filter((a) => a.key !== att.key))
                        }
                        className="text-[var(--ink-3)]"
                      >
                        <Close theme="outline" size="11" strokeWidth={3.6} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Floating White Action Pill Row (with py-2 breathing room — ZERO border clipping!) */}
            <div className="no-scrollbar flex items-center gap-2 overflow-x-auto px-3.5 py-2">
              {/* 1. 选择账户 (Opens EXACT Image 2 Custom Account Picker Modal!) */}
              {txType !== 'transfer' && (
                <button
                  type="button"
                  onClick={() => setAccountModalTarget('from')}
                  className={`pressable flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
                    selectedAccount
                      ? 'border-transparent bg-[var(--surface)] text-[var(--ink)] shadow-[0_1px_2px_rgba(0,0,0,0.04)]'
                      : 'border-transparent bg-[var(--surface)] text-[var(--ink-2)] shadow-[0_1px_2px_rgba(0,0,0,0.04)]'
                  }`}
                >
                  <BankCard theme="filled" size="14" fill="var(--icost-amber)" />
                  <span className="max-w-[110px] truncate">
                    {selectedAccount ? selectedAccount.name : '选择账户'}
                  </span>
                </button>
              )}

              {/* 2. ○ 报销 (Exact Image 3 circular radio indicator, never clipped!) */}
              {txType === 'expense' && (reimbursePrefs.enabled || fundingSource === 'member_advance') && (
                <button
                  type="button"
                  onClick={() => {
                    const next = fundingSource === 'member_advance' ? 'org_account' : 'member_advance';
                    setFundingSource(next);
                    setShowSplitDrawer(false);
                  }}
                  className={`pressable flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
                    fundingSource === 'member_advance'
                      ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-transparent bg-[var(--surface)] text-[var(--ink)] shadow-[0_1px_2px_rgba(0,0,0,0.04)]'
                  }`}
                >
                  <span
                    className={`flex h-3.5 w-3.5 items-center justify-center rounded-full border ${
                      fundingSource === 'member_advance'
                        ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                        : 'border-[var(--ink-2)]'
                    }`}
                  >
                    {fundingSource === 'member_advance' && (
                      <Check theme="outline" size="9" strokeWidth={4.5} />
                    )}
                  </span>
                  报销
                </button>
              )}

              {/* 3. 分摊 (Group mode) */}
              {!isPersonal && txType === 'expense' && (
                <button
                  type="button"
                  onClick={() => {
                    if (fundingSource === 'member_split') {
                      setShowSplitDrawer((v) => !v);
                    } else {
                      setFundingSource('member_split');
                      setShowSplitDrawer(true);
                    }
                  }}
                  className={`pressable flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
                    fundingSource === 'member_split'
                      ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-transparent bg-[var(--surface)] text-[var(--ink)] shadow-[0_1px_2px_rgba(0,0,0,0.04)]'
                  }`}
                >
                  <Peoples theme="outline" size="13" fill="#2EC04F" strokeWidth={3.5} />
                  {fundingSource === 'member_split'
                    ? `${splitUserIds.length}人${splitMode === 'equal' ? '均摊' : splitMode === 'percent' ? '按%' : '按额'}`
                    : '分摊'}
                </button>
              )}

              {/* 4. 经手人 (Group mode -> Custom MemberPickerModal) */}
              {!isPersonal && txType !== 'transfer' && members.length > 0 && (
                <button
                  type="button"
                  onClick={() => setMemberModalOpen(true)}
                  className="pressable flex shrink-0 items-center gap-1.5 rounded-full border border-transparent bg-[var(--surface)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--ink)] shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                >
                  <User theme="outline" size="13" fill="var(--accent)" strokeWidth={3.5} />
                  <span className="max-w-[90px] truncate">
                    {selectedPayer?.nickname || selectedPayer?.name || '经手人'}
                  </span>
                </button>
              )}

              {/* 5. 图片 (Orange icon matching Image 3) */}
              <button
                type="button"
                disabled={uploading || attachments.length >= 6}
                onClick={() => fileInputRef.current?.click()}
                className="pressable flex shrink-0 items-center gap-1.5 rounded-full border border-transparent bg-[var(--surface)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--ink)] shadow-[0_1px_2px_rgba(0,0,0,0.04)] disabled:opacity-40"
              >
                <Picture theme="filled" size="14" fill="#F59E0B" />
                {uploading ? '上传中' : attachments.length > 0 ? `图片 ${attachments.length}` : '图片'}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,application/pdf"
                multiple
                onChange={handleFileUpload}
                className="hidden"
              />

              {/* 6. 标签 (Cyan icon -> Custom TagPickerModal with inline tag creation!) */}
              <button
                type="button"
                onClick={() => setTagModalOpen(true)}
                className={`pressable flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
                  selectedTags.length > 0
                    ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-transparent bg-[var(--surface)] text-[var(--ink)] shadow-[0_1px_2px_rgba(0,0,0,0.04)]'
                }`}
              >
                <TagOne theme="filled" size="13" fill="#0EA5E9" />
                {selectedTags.length > 0 ? `标签 ${selectedTags.length}` : '标签'}
              </button>

              {/* 7. 币种 & 汇率 (-> Custom CurrencyPickerModal!) */}
              <button
                type="button"
                onClick={() => setCurrencyModalOpen(true)}
                className={`pressable num flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12.5px] font-semibold transition-colors ${
                  currency !== baseCurrency
                    ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-transparent bg-[var(--surface)] text-[var(--ink)] shadow-[0_1px_2px_rgba(0,0,0,0.04)]'
                }`}
              >
                <World theme="outline" size="13" fill="#0EA5E9" strokeWidth={3.5} />
                {currency}
                {currency !== baseCurrency && (
                  <span className="text-[11px] font-normal opacity-80">×{exchangeRate}</span>
                )}
              </button>
            </div>

            {/* Pure White Amount + Remark Strip (Exact match to Image 3!) */}
            <div className="mx-2.5 mb-0.5 rounded-[14px] bg-[var(--surface)] px-3.5 py-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <div className="flex items-baseline justify-between gap-2">
                <div
                  className="num flex items-baseline gap-1 text-[30px] leading-none font-bold tracking-tight"
                  style={{ color: themeColor }}
                >
                  <span className="text-[22px] font-semibold">{curInfo.symbol}</span>
                  <span>{expression || '0.00'}</span>
                </div>
                {currency !== baseCurrency && amountCents > 0 && (
                  <span className="num text-[12px] text-[var(--ink-3)]">
                    ≈ {formatMoney(baseAmountCents, baseCurrency)}
                  </span>
                )}
              </div>

              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDateModalOpen(true)}
                  className="pressable num flex shrink-0 items-center gap-1 rounded-full bg-[var(--surface-2)] px-2.5 py-1 text-[12px] font-medium text-[var(--ink-2)] hover:bg-[var(--surface-3)]"
                >
                  <Time theme="outline" size="13" fill="var(--ink-3)" strokeWidth={3.4} />
                  {displayDateTag}
                </button>
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="点击填写备注"
                  className="min-w-0 flex-1 bg-transparent text-[13.5px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
                />
              </div>
            </div>

            {/* Exact iCost Calculator Keypad */}
            <CalculatorKeypad
              expression={expression}
              onChange={setExpression}
              onSubmit={() => handleSubmit(false)}
              onSubmitAndContinue={!editingTx && !refundTargetTx ? () => handleSubmit(true) : undefined}
              submitting={submitting}
              submitLabel={editingTx ? '保存' : '完成'}
              accentColor={themeColor}
            />
          </div>
        </div>,
        document.body
      )}

      {/* All Custom Sub-Modals (Exact iCost style, ZERO native selects/pickers!) */}
      <AccountPickerModal
        open={accountModalTarget !== null}
        onClose={() => setAccountModalTarget(null)}
        title={accountModalTarget === 'to' ? '选择转入账户' : '选择账户'}
        accounts={activeAccounts}
        selectedId={accountModalTarget === 'to' ? toAccountId : accountId}
        allowNone={txType !== 'transfer'}
        hideBalances={hideBalances}
        canAdd={isAdmin}
        orgId={activeOrgId}
        baseCurrency={baseCurrency}
        onSelect={(id) => {
          if (accountModalTarget === 'to') setToAccountId(id);
          else setAccountId(id);
        }}
        onAccountCreated={async () => {
          await refetchOrg();
        }}
      />

      <CurrencyPickerModal
        open={currencyModalOpen}
        onClose={() => setCurrencyModalOpen(false)}
        currency={currency}
        baseCurrency={baseCurrency}
        exchangeRate={exchangeRate}
        exchangeRates={exchangeRates}
        onChangeCurrency={handleCurrencyChange}
        onChangeRate={setExchangeRate}
        onRatesRefreshed={() => {
          refetchOrg().catch(() => undefined);
        }}
      />

      <LedgerPickerModal
        open={ledgerModalOpen}
        onClose={() => setLedgerModalOpen(false)}
        ledgers={activeLedgers}
        selectedId={ledgerId}
        baseCurrency={baseCurrency}
        onSelect={setLedgerId}
      />

      <MemberPickerModal
        open={memberModalOpen}
        onClose={() => setMemberModalOpen(false)}
        title={fundingSource === 'member_advance' ? '选择垫付人' : '选择经手人'}
        members={members}
        selectedId={payerUserId}
        onSelect={setPayerUserId}
      />

      <TagPickerModal
        open={tagModalOpen}
        onClose={() => setTagModalOpen(false)}
        tags={orgTags}
        selectedTags={selectedTags}
        orgId={activeOrgId}
        onChange={setSelectedTags}
        onTagCreated={async () => {
          await refetchOrg();
        }}
      />

      <DateTimePickerModal
        open={dateModalOpen}
        onClose={() => setDateModalOpen(false)}
        value={occurredAt}
        includeTime={true}
        onChange={setOccurredAt}
      />

      <CategoryManagerModal
        open={catManagerOpen}
        initialType={txType === 'income' ? 'income' : 'expense'}
        onClose={() => setCatManagerOpen(false)}
      />
    </>
  );
}
