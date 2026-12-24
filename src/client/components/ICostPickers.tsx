import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  ArrowRight,
  BankCard,
  CalendarDot,
  Check,
  Close,
  Down,
  NotebookOne,
  Plus,
  Refresh,
  Search,
  TagOne,
} from '@icon-park/react';
import { CURRENCIES } from '@shared/currencies';
import { ACCOUNT_TYPE_META } from '@shared/defaults';
import type { Account, AccountType, ExchangeRateItem, Ledger, OrgMember } from '@shared/types';
import { api } from '@client/lib/api';
import { formatMoney, getRateToBase } from '@client/lib/format';
import { DynamicIcon, PICKABLE_COLORS } from '@client/lib/icons';
import type { OrgTag } from '@client/contexts/OrgContext';
import { UserAvatar } from './GroupAvatar';

export interface SelectOption {
  value: string;
  label: string;
  sublabel?: string;
  badge?: string;
  icon?: React.ReactNode;
}

/**
 * Universal custom iCost popover select — completely replaces ugly native HTML <select> everywhere.
 */
export function ICostSelect({
  value,
  options,
  onChange,
  placeholder = '请选择',
  leadingIcon,
  variant = 'pill',
  align = 'left',
  disabled = false,
  searchable = false,
  className = '',
  menuWidth = 220,
}: {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  leadingIcon?: React.ReactNode;
  variant?: 'pill' | 'field' | 'rail' | 'ghost' | 'inline';
  align?: 'left' | 'right';
  disabled?: boolean;
  searchable?: boolean;
  className?: string;
  menuWidth?: number;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [pos, setPos] = useState<{ top: number; left: number; width: number; flipUp: boolean }>({
    top: 0,
    left: 0,
    width: menuWidth,
    flipUp: false,
  });
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.value === value);

  const computePos = () => {
    const rect = btnRef.current?.getBoundingClientRect();
    if (!rect) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = Math.max(menuWidth, rect.width);
    let left = align === 'right' ? rect.right - w : rect.left;
    if (left + w > vw - 12) left = vw - w - 12;
    if (left < 12) left = 12;
    const spaceBelow = vh - rect.bottom;
    const flipUp = spaceBelow < 240 && rect.top > spaceBelow;
    const top = flipUp ? rect.top - 6 : rect.bottom + 6;
    setPos({ top, left, width: w, flipUp });
  };

  useEffect(() => {
    if (!open) return;
    computePos();
    const onOutside = (e: MouseEvent) => {
      if (
        menuRef.current &&
        !menuRef.current.contains(e.target as Node) &&
        btnRef.current &&
        !btnRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
        setQuery('');
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setQuery('');
      }
    };
    const onReposition = () => computePos();
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [open]);

  const filtered = useMemo(() => {
    if (!query.trim()) return options;
    const q = query.trim().toLowerCase();
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.sublabel && o.sublabel.toLowerCase().includes(q)) ||
        o.value.toLowerCase().includes(q)
    );
  }, [options, query]);

  const triggerCls =
    variant === 'rail'
      ? 'pressable num inline-flex h-7 min-w-[40px] items-center justify-center rounded-[7px] px-1.5 text-[11px] font-semibold text-[var(--ink-3)] hover:bg-[var(--surface-2)] hover:text-[var(--ink)]'
      : variant === 'field'
        ? 'pressable flex w-full items-center justify-between gap-2 rounded-[10px] bg-[var(--surface-2)] px-3 py-2 text-[13.5px] font-medium text-[var(--ink)] hover:bg-[var(--surface-3)]/80'
        : variant === 'inline'
          ? 'pressable inline-flex items-center justify-end gap-1 text-[14px] font-medium text-[var(--ink)] hover:text-[var(--accent)]'
          : variant === 'ghost'
            ? 'pressable inline-flex items-center gap-1 rounded-[8px] px-2 py-1 text-[13px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]'
            : 'pressable inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--surface-2)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--ink)] hover:bg-[var(--surface-3)]/80';

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          setOpen((v) => !v);
        }}
        className={`${triggerCls} leading-none disabled:opacity-55 ${className}`}
      >
        {leadingIcon && <span className="inline-flex shrink-0 items-center">{leadingIcon}</span>}
        <span className="truncate leading-normal">{selected?.label ?? placeholder}</span>
        {variant !== 'rail' && (
          <span
            className={`inline-flex h-4 w-4 shrink-0 items-center justify-center transition-transform duration-150 ${
              open ? 'rotate-180' : ''
            }`}
          >
            <Down theme="outline" size="12" fill="var(--ink-3)" strokeWidth={3.4} />
          </span>
        )}
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            style={{
              position: 'fixed',
              left: pos.left,
              top: pos.flipUp ? undefined : pos.top,
              bottom: pos.flipUp ? window.innerHeight - pos.top : undefined,
              width: pos.width,
            }}
            className="modal-pop z-[120] overflow-hidden rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-[0_14px_40px_rgba(0,0,0,0.16)]"
          >
            {(searchable || options.length > 8) && (
              <div className="mb-1.5 flex items-center gap-1.5 rounded-[9px] bg-[var(--surface-2)] px-2.5 py-1.5">
                <Search theme="outline" size="13" fill="var(--ink-3)" strokeWidth={3.4} />
                <input
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索…"
                  className="w-full bg-transparent text-[12.5px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
                />
              </div>
            )}
            <div className="sheet-scroll max-h-[250px] space-y-0.5">
              {filtered.length === 0 ? (
                <div className="py-4 text-center text-[12px] text-[var(--ink-3)]">无匹配项</div>
              ) : (
                filtered.map((opt) => {
                  const active = opt.value === value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        onChange(opt.value);
                        setOpen(false);
                        setQuery('');
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-[9px] px-2.5 py-2 text-left text-[13px] transition-colors ${
                        active
                          ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                          : 'hover-row text-[var(--ink)]'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {opt.icon && <span className="shrink-0">{opt.icon}</span>}
                        <div className="min-w-0">
                          <div className="truncate">{opt.label}</div>
                          {opt.sublabel && (
                            <div className="num truncate text-[11px] font-normal text-[var(--ink-3)]">
                              {opt.sublabel}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {opt.badge && (
                          <span className="num text-[11.5px] text-[var(--ink-3)]">{opt.badge}</span>
                        )}
                        {active && <Check theme="outline" size="14" strokeWidth={4} />}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

/**
 * Exact 1-to-1 Replica of iCost's "选择账户" Custom Modal (with search, "不选择账户",
 * account balances, and inline "添加账户" right inside the modal!).
 */
export function AccountPickerModal({
  open,
  onClose,
  title = '选择账户',
  accounts,
  selectedId,
  allowNone = true,
  hideBalances = false,
  canAdd = false,
  orgId,
  baseCurrency = 'CNY',
  onSelect,
  onAccountCreated,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  accounts: Account[];
  selectedId: string | null;
  allowNone?: boolean;
  hideBalances?: boolean;
  canAdd?: boolean;
  orgId?: string | null;
  baseCurrency?: string;
  onSelect: (accountId: string | null) => void;
  onAccountCreated?: (newId?: string) => Promise<void> | void;
}) {
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [type, setType] = useState<AccountType>('bank');
  const [currency, setCurrency] = useState(baseCurrency);
  const [balance, setBalance] = useState('0');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setAdding(false);
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return accounts;
    return accounts.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.currency.toLowerCase().includes(q) ||
        (ACCOUNT_TYPE_META[a.type]?.label || '').toLowerCase().includes(q)
    );
  }, [accounts, query]);

  const handleQuickCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId || !name.trim()) return;
    setSaving(true);
    try {
      const meta = ACCOUNT_TYPE_META[type];
      const res = await api.post<{ account?: { id: string } }>(`/api/orgs/${orgId}/accounts`, {
        name: name.trim(),
        type,
        currency,
        balance_cents: Math.round((Number(balance) || 0) * 100),
        icon: meta.icon,
        color: meta.defaultColor,
      });
      await onAccountCreated?.(res.account?.id);
      if (res.account?.id) {
        onSelect(res.account.id);
        onClose();
      } else {
        setAdding(false);
      }
      setName('');
      setBalance('0');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-black/32 backdrop-blur-[2px] md:items-center md:p-4"
      onClick={onClose}
    >
      <div
        className="drawer-up md:modal-pop flex max-h-[82dvh] w-full max-w-[420px] flex-col overflow-hidden rounded-t-[22px] bg-[var(--surface)] shadow-[0_24px_64px_rgba(0,0,0,0.24)] md:rounded-[20px]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Bar matching iCost Image 2 exactly */}
        <div className="grid grid-cols-[1fr_auto_1fr] items-center px-4 pt-3.5 pb-2.5">
          <div className="flex justify-start">
            <button
              type="button"
              onClick={adding ? () => setAdding(false) : onClose}
              aria-label="关闭"
              className="pressable flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--surface-2)]"
            >
              <Close theme="outline" size="15" strokeWidth={3.5} />
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[15.5px] font-semibold text-[var(--ink)]">
              {adding ? '添加账户' : title}
            </span>
            {!adding && (
              <span className="rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                单选
              </span>
            )}
          </div>
          <div className="flex justify-end">
            {canAdd && !adding && (
              <button
                type="button"
                onClick={() => {
                  setCurrency(baseCurrency);
                  setAdding(true);
                }}
                className="pressable text-[13.5px] font-medium text-[var(--accent)] hover:opacity-80"
              >
                添加账户
              </button>
            )}
          </div>
        </div>

        {!adding ? (
          <>
            {/* Search Input matching iCost Image 2 */}
            <div className="px-4 pb-2.5">
              <div className="flex items-center gap-2 rounded-[10px] bg-[var(--surface-2)] px-3 py-2">
                <Search theme="outline" size="15" fill="var(--ink-3)" strokeWidth={3.4} />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="请输入账户名称"
                  className="w-full bg-transparent text-[13.5px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
                />
                {query && (
                  <button type="button" onClick={() => setQuery('')} className="text-[var(--ink-3)]">
                    <Close theme="outline" size="12" strokeWidth={3.5} />
                  </button>
                )}
              </div>
            </div>

            {/* Account List matching iCost inset hairlines */}
            <div className="sheet-scroll icost-inset-list-avatar flex-1 pb-4">
              {allowNone && !query.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    onSelect(null);
                    onClose();
                  }}
                  className={`pressable flex w-full items-center justify-between px-4 py-3 text-left transition-colors ${
                    selectedId === null ? 'bg-[#F4F7FC] dark:bg-white/[0.06]' : 'hover-row'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--icost-amber)] text-white">
                      <BankCard theme="outline" size="18" strokeWidth={3.2} />
                    </span>
                    <span className="text-[14.5px] font-medium text-[var(--ink)]">不选择账户</span>
                  </div>
                  {selectedId === null && (
                    <Check theme="outline" size="16" fill="var(--accent)" strokeWidth={4} />
                  )}
                </button>
              )}

              {filtered.map((acc) => {
                const active = acc.id === selectedId;
                return (
                  <button
                    key={acc.id}
                    type="button"
                    onClick={() => {
                      onSelect(acc.id);
                      onClose();
                    }}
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
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="num text-[14.5px] font-semibold text-[var(--ink)]">
                        {hideBalances ? '••••' : formatMoney(acc.balance_cents, acc.currency)}
                      </span>
                      {active && <Check theme="outline" size="15" fill="var(--accent)" strokeWidth={4} />}
                    </div>
                  </button>
                );
              })}

              {filtered.length === 0 && (
                <div className="py-10 text-center text-[13px] text-[var(--ink-3)]">未找到匹配账户</div>
              )}
            </div>
          </>
        ) : (
          <form onSubmit={handleQuickCreate} className="space-y-3 px-4 pb-5">
            <div className="rounded-[14px] bg-[var(--surface-2)] divide-y divide-[var(--border)] text-[14px]">
              <div className="flex items-center px-3.5 py-3">
                <span className="w-16 text-[var(--ink-2)]">名称</span>
                <input
                  autoFocus
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="如：招行储蓄卡 / 零钱通"
                  className="flex-1 bg-transparent outline-none"
                />
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <span className="w-16 text-[var(--ink-2)]">类型</span>
                <ICostSelect
                  variant="inline"
                  align="right"
                  value={type}
                  onChange={(v) => setType(v as AccountType)}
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
                  value={currency}
                  onChange={setCurrency}
                  options={CURRENCIES.map((c) => ({
                    value: c.code,
                    label: `${c.code} · ${c.name}`,
                  }))}
                />
              </div>
              <div className="flex items-center px-3.5 py-3">
                <span className="w-16 text-[var(--ink-2)]">余额</span>
                <input
                  type="number"
                  step="any"
                  inputMode="decimal"
                  value={balance}
                  onChange={(e) => setBalance(e.target.value)}
                  className="num flex-1 bg-transparent text-right font-semibold outline-none"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="pressable w-full rounded-[12px] bg-[var(--accent)] py-2.5 text-[14px] font-semibold text-white disabled:opacity-45"
            >
              {saving ? '创建中…' : '创建并选中'}
            </button>
          </form>
        )}
      </div>
    </div>,
    document.body
  );
}

/**
 * Custom iCost Currency & Live Exchange Rate Picker Modal
 */
export function CurrencyPickerModal({
  open,
  onClose,
  currency,
  baseCurrency,
  exchangeRate,
  exchangeRates = [],
  onChangeCurrency,
  onChangeRate,
  onRatesRefreshed,
}: {
  open: boolean;
  onClose: () => void;
  currency: string;
  baseCurrency: string;
  exchangeRate: string;
  exchangeRates?: ExchangeRateItem[];
  onChangeCurrency: (code: string) => void;
  onChangeRate: (rate: string) => void;
  onRatesRefreshed?: () => void;
}) {
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [liveRatesMap, setLiveRatesMap] = useState<Record<string, number> | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return CURRENCIES;
    return CURRENCIES.filter(
      (c) =>
        c.code.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.symbol.toLowerCase().includes(q)
    );
  }, [query]);

  const handleRefreshLive = async () => {
    setRefreshing(true);
    try {
      const snap = await api.get<{ rates: Record<string, number> }>(
        `/api/rates/live?base=${encodeURIComponent(baseCurrency)}&refresh=1`
      );
      if (snap?.rates) {
        setLiveRatesMap(snap.rates);
        if (currency !== baseCurrency && snap.rates[currency]) {
          onChangeRate(String(snap.rates[currency]));
        }
        onRatesRefreshed?.();
      }
    } catch {
      // ignore transient network failure
    } finally {
      setRefreshing(false);
    }
  };

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-black/32 backdrop-blur-[2px] md:items-center md:p-4"
      onClick={onClose}
    >
      <div
        className="drawer-up md:modal-pop flex max-h-[80dvh] w-full max-w-[380px] flex-col overflow-hidden rounded-t-[22px] bg-[var(--surface)] shadow-[0_24px_64px_rgba(0,0,0,0.24)] md:rounded-[20px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="grid grid-cols-[1fr_auto_1fr] items-center px-4 pt-3.5 pb-2.5">
          <div className="flex justify-start">
            <button
              type="button"
              onClick={onClose}
              className="pressable flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--surface-2)]"
            >
              <Close theme="outline" size="15" strokeWidth={3.5} />
            </button>
          </div>
          <span className="text-[15.5px] font-semibold text-[var(--ink)]">选择币种</span>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="pressable text-[13.5px] font-semibold text-[var(--accent)]"
            >
              完成
            </button>
          </div>
        </div>

        <div className="px-4 pb-2.5">
          <div className="flex items-center gap-2 rounded-[10px] bg-[var(--surface-2)] px-3 py-2">
            <Search theme="outline" size="14" fill="var(--ink-3)" strokeWidth={3.4} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索币种，如 USD / 美元 / JPY"
              className="w-full bg-transparent text-[13px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
            />
          </div>
        </div>

        {currency !== baseCurrency && (
          <div className="mx-4 mb-2.5 flex items-center justify-between gap-2 rounded-[12px] bg-[var(--accent-soft)] px-3 py-2 text-[12.5px]">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="num truncate font-medium text-[var(--accent)]">
                实时汇率 1 {currency} → {baseCurrency}
              </span>
              <button
                type="button"
                disabled={refreshing}
                onClick={handleRefreshLive}
                title="刷新最新实时汇率"
                className="pressable flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--surface)] text-[var(--accent)] disabled:opacity-50"
              >
                <Refresh
                  theme="outline"
                  size="12"
                  strokeWidth={3.6}
                  className={refreshing ? 'animate-spin' : ''}
                />
              </button>
            </div>
            <input
              type="number"
              step="any"
              inputMode="decimal"
              value={exchangeRate}
              onChange={(e) => onChangeRate(e.target.value)}
              className="num w-24 shrink-0 rounded-[8px] bg-[var(--surface)] px-2 py-1 text-right font-bold text-[var(--ink)] outline-none"
            />
          </div>
        )}

        <div className="sheet-scroll flex-1 divide-y divide-[var(--border)] px-2 pb-4">
          {filtered.map((cur) => {
            const active = cur.code === currency;
            const rateToBase =
              cur.code === baseCurrency
                ? 1
                : liveRatesMap?.[cur.code] ?? getRateToBase(cur.code, baseCurrency, exchangeRates);
            return (
              <button
                key={cur.code}
                type="button"
                onClick={() => {
                  onChangeCurrency(cur.code);
                  if (liveRatesMap?.[cur.code] && cur.code !== baseCurrency) {
                    onChangeRate(String(liveRatesMap[cur.code]));
                  }
                  if (cur.code === baseCurrency) onClose();
                }}
                className={`pressable flex w-full items-center justify-between rounded-[11px] px-3 py-2.5 text-left ${
                  active ? 'bg-[var(--accent-soft)]/70' : 'hover-row'
                }`}
              >
                <div className="flex items-center gap-3">
                  <span className="num flex h-8 w-8 items-center justify-center rounded-full bg-[var(--surface-2)] text-[13px] font-bold text-[var(--ink)]">
                    {cur.symbol}
                  </span>
                  <div>
                    <div className="num text-[14px] font-semibold text-[var(--ink)]">
                      {cur.code}{' '}
                      {cur.code === baseCurrency && (
                        <span className="ml-1 rounded bg-[var(--surface-2)] px-1.5 py-[1px] text-[10px] font-medium text-[var(--ink-3)]">
                          本位币
                        </span>
                      )}
                    </div>
                    <div className="text-[12px] text-[var(--ink-3)]">{cur.name}</div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {cur.code !== baseCurrency && (
                    <span className="num text-[12px] text-[var(--ink-3)]">
                      ≈ {Number(rateToBase.toFixed(4))} {baseCurrency}
                    </span>
                  )}
                  {active && <Check theme="outline" size="15" fill="var(--accent)" strokeWidth={4} />}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>,
    document.body
  );
}

/**
 * Clean Apple-style Confirmation Dialog (replaces ugly native browser window.confirm)
 */
export function ConfirmActionModal({
  open,
  title,
  description,
  confirmLabel = '确认',
  cancelLabel = '取消',
  destructive = true,
  loading = false,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center bg-black/36 p-4 backdrop-blur-[2px]"
      onClick={() => !loading && onClose()}
    >
      <div
        className="modal-pop w-full max-w-[340px] overflow-hidden rounded-[20px] bg-[var(--surface)] p-5 shadow-[0_24px_64px_rgba(0,0,0,0.28)]"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="text-[16.5px] font-bold text-[var(--ink)]">{title}</h3>
        <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--ink-2)]">{description}</p>
        <div className="mt-5 flex gap-2.5">
          <button
            type="button"
            disabled={loading}
            onClick={onClose}
            className="pressable flex-1 rounded-[12px] bg-[var(--surface-2)] py-2.5 text-[14px] font-medium text-[var(--ink)] disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onConfirm}
            className={`pressable flex-1 rounded-[12px] py-2.5 text-[14px] font-semibold text-white disabled:opacity-50 ${
              destructive ? 'bg-[var(--icost-coral-bright)]' : 'bg-[var(--accent)]'
            }`}
          >
            {loading ? '处理中…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/**
 * Custom iCost Ledger Picker Modal (for 记一笔 top-right ledger switcher)
 */
export function LedgerPickerModal({
  open,
  onClose,
  ledgers,
  selectedId,
  baseCurrency,
  onSelect,
}: {
  open: boolean;
  onClose: () => void;
  ledgers: Ledger[];
  selectedId: string;
  baseCurrency: string;
  onSelect: (ledgerId: string) => void;
}) {
  if (!open) return null;
  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-black/32 backdrop-blur-[2px] md:items-center md:p-4"
      onClick={onClose}
    >
      <div
        className="drawer-up md:modal-pop flex max-h-[75dvh] w-full max-w-[360px] flex-col overflow-hidden rounded-t-[22px] bg-[var(--surface)] shadow-[0_24px_64px_rgba(0,0,0,0.24)] md:rounded-[20px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="grid grid-cols-[1fr_auto_1fr] items-center px-4 pt-3.5 pb-2.5">
          <div className="flex justify-start">
            <button
              type="button"
              onClick={onClose}
              className="pressable flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--surface-2)]"
            >
              <Close theme="outline" size="15" strokeWidth={3.5} />
            </button>
          </div>
          <span className="text-[15.5px] font-semibold text-[var(--ink)]">选择账本</span>
          <div />
        </div>

        <div className="sheet-scroll flex-1 divide-y divide-[var(--border)] px-2 pb-4">
          {ledgers.map((l) => {
            const active = l.id === selectedId;
            return (
              <button
                key={l.id}
                type="button"
                onClick={() => {
                  onSelect(l.id);
                  onClose();
                }}
                className={`pressable flex w-full items-center justify-between rounded-[12px] px-3 py-3 text-left ${
                  active ? 'bg-[var(--accent-soft)]/70' : 'hover-row'
                }`}
              >
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-[var(--icost-amber)] text-white">
                    <NotebookOne theme="outline" size="18" strokeWidth={3.2} />
                  </span>
                  <div>
                    <div className="text-[14.5px] font-semibold text-[var(--ink)]">{l.name}</div>
                    <div className="num text-[12px] text-[var(--ink-3)]">
                      {l.monthly_budget_cents > 0
                        ? `月预算 ${formatMoney(l.monthly_budget_cents, baseCurrency)}`
                        : '未设月预算'}
                    </div>
                  </div>
                </div>
                {active && <Check theme="outline" size="15" fill="var(--accent)" strokeWidth={4} />}
              </button>
            );
          })}
        </div>
      </div>
    </div>,
    document.body
  );
}

/**
 * Custom iCost Member Picker Modal (for Group Payer selection)
 */
export function MemberPickerModal({
  open,
  onClose,
  title = '选择经手人',
  members,
  selectedId,
  onSelect,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  members: OrgMember[];
  selectedId: string;
  onSelect: (userId: string) => void;
}) {
  if (!open) return null;
  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-black/32 backdrop-blur-[2px] md:items-center md:p-4"
      onClick={onClose}
    >
      <div
        className="drawer-up md:modal-pop flex max-h-[75dvh] w-full max-w-[360px] flex-col overflow-hidden rounded-t-[22px] bg-[var(--surface)] shadow-[0_24px_64px_rgba(0,0,0,0.24)] md:rounded-[20px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="grid grid-cols-[1fr_auto_1fr] items-center px-4 pt-3.5 pb-2.5">
          <div className="flex justify-start">
            <button
              type="button"
              onClick={onClose}
              className="pressable flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--surface-2)]"
            >
              <Close theme="outline" size="15" strokeWidth={3.5} />
            </button>
          </div>
          <span className="text-[15.5px] font-semibold text-[var(--ink)]">{title}</span>
          <div />
        </div>

        <div className="sheet-scroll flex-1 divide-y divide-[var(--border)] px-2 pb-4">
          {members.map((m) => {
            const active = m.user_id === selectedId;
            return (
              <button
                key={m.user_id}
                type="button"
                onClick={() => {
                  onSelect(m.user_id);
                  onClose();
                }}
                className={`pressable flex w-full items-center justify-between rounded-[12px] px-3 py-3 text-left ${
                  active ? 'bg-[var(--accent-soft)]/70' : 'hover-row'
                }`}
              >
                <div className="flex items-center gap-3">
                  <UserAvatar
                    name={m.nickname || m.name}
                    avatarColor={m.avatar_color}
                    avatarUrl={m.avatar_url}
                    size="md"
                  />
                  <div>
                    <div className="text-[14.5px] font-semibold text-[var(--ink)]">
                      {m.nickname || m.name}
                    </div>
                    <div className="text-[12px] text-[var(--ink-3)]">{m.email}</div>
                  </div>
                </div>
                {active && <Check theme="outline" size="15" fill="var(--accent)" strokeWidth={4} />}
              </button>
            );
          })}
        </div>
      </div>
    </div>,
    document.body
  );
}

/**
 * Custom iCost Tag Picker & Quick-Creator Modal
 */
export function TagPickerModal({
  open,
  onClose,
  tags,
  selectedTags,
  orgId,
  onChange,
  onTagCreated,
}: {
  open: boolean;
  onClose: () => void;
  tags: OrgTag[];
  selectedTags: string[];
  orgId: string | null;
  onChange: (next: string[]) => void;
  onTagCreated?: () => Promise<void> | void;
}) {
  const [name, setName] = useState('');
  const [color, setColor] = useState('#007DFF');
  const [creating, setCreating] = useState(false);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId || !name.trim()) return;
    setCreating(true);
    try {
      await api.post(`/api/orgs/${orgId}/tags`, { name: name.trim(), color });
      if (!selectedTags.includes(name.trim())) {
        onChange([...selectedTags, name.trim()]);
      }
      setName('');
      await onTagCreated?.();
    } finally {
      setCreating(false);
    }
  };

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-black/32 backdrop-blur-[2px] md:items-center md:p-4"
      onClick={onClose}
    >
      <div
        className="drawer-up md:modal-pop flex max-h-[80dvh] w-full max-w-[380px] flex-col overflow-hidden rounded-t-[22px] bg-[var(--surface)] shadow-[0_24px_64px_rgba(0,0,0,0.24)] md:rounded-[20px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="grid grid-cols-[1fr_auto_1fr] items-center px-4 pt-3.5 pb-2.5">
          <div className="flex justify-start">
            <button
              type="button"
              onClick={onClose}
              className="pressable flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--surface-2)]"
            >
              <Close theme="outline" size="15" strokeWidth={3.5} />
            </button>
          </div>
          <span className="text-[15.5px] font-semibold text-[var(--ink)]">选择标签</span>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="pressable text-[13.5px] font-semibold text-[var(--accent)]"
            >
              确定
            </button>
          </div>
        </div>

        <div className="space-y-3.5 px-4 pb-5">
          {tags.length === 0 ? (
            <div className="py-6 text-center text-[13px] text-[var(--ink-3)]">
              暂无标签，下方快速创建一个
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {tags.map((t) => {
                const active = selectedTags.includes(t.name);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() =>
                      onChange(
                        active
                          ? selectedTags.filter((x) => x !== t.name)
                          : [...selectedTags, t.name]
                      )
                    }
                    className={`pressable inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-medium transition-all ${
                      active ? 'text-white shadow-xs' : 'bg-[var(--surface-2)] text-[var(--ink)]'
                    }`}
                    style={active ? { backgroundColor: t.color } : undefined}
                  >
                    <TagOne
                      theme="filled"
                      size="12"
                      fill={active ? '#ffffff' : t.color}
                    />
                    {t.name}
                  </button>
                );
              })}
            </div>
          )}

          <form onSubmit={handleAdd} className="space-y-2.5 border-t border-[var(--border)] pt-3">
            <div className="flex gap-2">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="新标签名（如：出差 / 聚会）"
                className="flex-1 rounded-[10px] bg-[var(--surface-2)] px-3 py-2 text-[13.5px] outline-none"
              />
              <button
                type="submit"
                disabled={creating || !name.trim()}
                className="pressable inline-flex items-center gap-1 rounded-[10px] bg-[var(--accent)] px-3.5 py-2 text-[13px] font-semibold text-white disabled:opacity-45"
              >
                <Plus theme="outline" size="13" strokeWidth={4} />
                添加
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {PICKABLE_COLORS.slice(0, 8).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className={`h-5 w-5 rounded-full ${
                    color === c ? 'ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--surface)]' : ''
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </form>
        </div>
      </div>
    </div>,
    document.body
  );
}

/**
 * Custom iCost Calendar Date (+ Time) Picker Modal — completely replaces ugly native browser datetime-local / date inputs!
 */
export function DateTimePickerModal({
  open,
  onClose,
  value, // YYYY-MM-DDTHH:mm or YYYY-MM-DD
  includeTime = true,
  onChange,
}: {
  open: boolean;
  onClose: () => void;
  value: string;
  includeTime?: boolean;
  onChange: (next: string) => void;
}) {
  const initialDate = value.slice(0, 10) || new Date().toISOString().slice(0, 10);
  const initialTime = value.length >= 16 ? value.slice(11, 16) : '12:00';

  const [viewYear, setViewYear] = useState(() => Number(initialDate.slice(0, 4)) || new Date().getFullYear());
  const [viewMonth, setViewMonth] = useState(() => Number(initialDate.slice(5, 7)) || new Date().getMonth() + 1);
  const [selDate, setSelDate] = useState(initialDate);
  const [hour, setHour] = useState(() => initialTime.slice(0, 2));
  const [minute, setMinute] = useState(() => initialTime.slice(3, 5));

  useEffect(() => {
    if (!open) return;
    const d = value.slice(0, 10) || new Date().toISOString().slice(0, 10);
    const t = value.length >= 16 ? value.slice(11, 16) : '12:00';
    setSelDate(d);
    setViewYear(Number(d.slice(0, 4)));
    setViewMonth(Number(d.slice(5, 7)));
    setHour(t.slice(0, 2));
    setMinute(t.slice(3, 5));
  }, [open, value]);

  const shiftViewMonth = (delta: number) => {
    const dt = new Date(viewYear, viewMonth - 1 + delta, 1);
    setViewYear(dt.getFullYear());
    setViewMonth(dt.getMonth() + 1);
  };

  const formatLocalDate = (dt: Date) =>
    `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;

  const setRelativeDay = (offsetDays: number, resetNowTime = false) => {
    const dt = new Date();
    dt.setDate(dt.getDate() + offsetDays);
    const ds = formatLocalDate(dt);
    setSelDate(ds);
    setViewYear(dt.getFullYear());
    setViewMonth(dt.getMonth() + 1);
    if (resetNowTime) {
      setHour(String(dt.getHours()).padStart(2, '0'));
      setMinute(String(dt.getMinutes()).padStart(2, '0'));
    }
  };

  const handleConfirm = () => {
    const hh = String(Math.min(23, Math.max(0, Number(hour) || 0))).padStart(2, '0');
    const mm = String(Math.min(59, Math.max(0, Number(minute) || 0))).padStart(2, '0');
    onChange(includeTime ? `${selDate}T${hh}:${mm}` : selDate);
    onClose();
  };

  if (!open) return null;

  const firstWeekday = new Date(viewYear, viewMonth - 1, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth, 0).getDate();
  const cells: Array<number | null> = [];
  for (let i = 0; i < firstWeekday; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  const monthStr = `${viewYear}-${String(viewMonth).padStart(2, '0')}`;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-black/32 backdrop-blur-[2px] md:items-center md:p-4"
      onClick={onClose}
    >
      <div
        className="drawer-up md:modal-pop w-full max-w-[360px] overflow-hidden rounded-t-[22px] bg-[var(--surface)] shadow-[0_24px_64px_rgba(0,0,0,0.24)] md:rounded-[20px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="grid grid-cols-[1fr_auto_1fr] items-center px-4 pt-3.5 pb-2.5">
          <div className="flex justify-start">
            <button
              type="button"
              onClick={onClose}
              className="pressable flex h-7 w-7 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--surface-2)]"
            >
              <Close theme="outline" size="15" strokeWidth={3.5} />
            </button>
          </div>
          <span className="text-[15.5px] font-semibold text-[var(--ink)]">
            {includeTime ? '选择日期时间' : '选择日期'}
          </span>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleConfirm}
              className="pressable text-[13.5px] font-semibold text-[var(--accent)]"
            >
              确定
            </button>
          </div>
        </div>

        <div className="space-y-3 px-4 pb-5">
          {/* Quick day shortcuts */}
          <div className="flex items-center gap-1.5">
            {[
              { label: includeTime ? '此刻' : '今天', offset: 0, nowTime: true },
              { label: '昨天', offset: -1, nowTime: false },
              { label: '前天', offset: -2, nowTime: false },
            ].map((s) => (
              <button
                key={s.label}
                type="button"
                onClick={() => setRelativeDay(s.offset, s.nowTime)}
                className="pressable rounded-full bg-[var(--surface-2)] px-3 py-1 text-[12px] font-medium text-[var(--ink-2)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
              >
                {s.label}
              </button>
            ))}
          </div>

          {/* Month nav */}
          <div className="flex items-center justify-between px-1">
            <button
              type="button"
              onClick={() => shiftViewMonth(-1)}
              className="pressable flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent-circle)] text-white"
            >
              <ArrowLeft theme="outline" size="12" strokeWidth={3.8} />
            </button>
            <span className="num text-[14px] font-semibold text-[var(--ink)]">
              {viewYear}年{viewMonth}月
            </span>
            <button
              type="button"
              onClick={() => shiftViewMonth(1)}
              className="pressable flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent-circle)] text-white"
            >
              <ArrowRight theme="outline" size="12" strokeWidth={3.8} />
            </button>
          </div>

          {/* Calendar grid */}
          <div>
            <div className="mb-1 grid grid-cols-7 text-center text-[11px] font-medium text-[var(--ink-3)]">
              {['日', '一', '二', '三', '四', '五', '六'].map((d) => (
                <div key={d} className="py-1">
                  {d}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {cells.map((day, idx) => {
                if (!day) return <div key={`e-${idx}`} className="h-9" />;
                const key = `${monthStr}-${String(day).padStart(2, '0')}`;
                const active = key === selDate;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSelDate(key)}
                    className={`pressable num flex h-9 items-center justify-center rounded-[9px] text-[13px] font-medium ${
                      active
                        ? 'bg-[var(--accent)] font-bold text-white'
                        : 'hover:bg-[var(--surface-2)] text-[var(--ink)]'
                    }`}
                  >
                    {day}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Optional clean time inputs */}
          {includeTime && (
            <div className="flex items-center justify-between rounded-[12px] bg-[var(--surface-2)] px-3.5 py-2.5">
              <span className="text-[13px] font-medium text-[var(--ink-2)]">时间</span>
              <div className="num flex items-center gap-1.5">
                <input
                  type="number"
                  min={0}
                  max={23}
                  value={hour}
                  onChange={(e) => setHour(e.target.value.slice(0, 2))}
                  className="w-11 rounded-[8px] bg-[var(--surface)] py-1 text-center text-[14px] font-bold text-[var(--ink)] outline-none"
                />
                <span className="font-bold text-[var(--ink-3)]">:</span>
                <input
                  type="number"
                  min={0}
                  max={59}
                  value={minute}
                  onChange={(e) => setMinute(e.target.value.slice(0, 2))}
                  className="w-11 rounded-[8px] bg-[var(--surface)] py-1 text-center text-[14px] font-bold text-[var(--ink)] outline-none"
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

/**
 * Custom iCost Month Picker Popover (replaces native HTML <input type="month">)
 */
export function MonthPickerButton({
  value, // YYYY-MM
  onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(() => Number(value.slice(0, 4)) || new Date().getFullYear());
  const curMonth = Number(value.slice(5, 7)) || 1;
  const curYear = Number(value.slice(0, 4)) || year;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setYear(curYear);
          setOpen(true);
        }}
        className="pressable num inline-flex items-center gap-1.5 rounded-[9px] bg-[var(--surface)] px-3 py-1.5 text-[13.5px] font-semibold text-[var(--ink)] shadow-xs"
      >
        <CalendarDot theme="outline" size="14" fill="var(--accent)" strokeWidth={3.4} />
        {curYear}年{curMonth}月
      </button>

      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-end justify-center bg-black/32 backdrop-blur-[2px] md:items-center md:p-4"
            onClick={() => setOpen(false)}
          >
            <div
              className="drawer-up md:modal-pop w-full max-w-[320px] rounded-t-[22px] bg-[var(--surface)] p-4 shadow-2xl md:rounded-[20px]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-3 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setYear((y) => y - 1)}
                  className="pressable flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent-circle)] text-white"
                >
                  <ArrowLeft theme="outline" size="12" strokeWidth={3.8} />
                </button>
                <span className="num text-[15px] font-bold text-[var(--ink)]">{year}年</span>
                <button
                  type="button"
                  onClick={() => setYear((y) => y + 1)}
                  className="pressable flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent-circle)] text-white"
                >
                  <ArrowRight theme="outline" size="12" strokeWidth={3.8} />
                </button>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
                  const key = `${year}-${String(m).padStart(2, '0')}`;
                  const active = key === value;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        onChange(key);
                        setOpen(false);
                      }}
                      className={`pressable num rounded-[10px] py-2.5 text-[13.5px] font-medium ${
                        active
                          ? 'bg-[var(--accent)] font-bold text-white'
                          : 'bg-[var(--surface-2)] text-[var(--ink)] hover:bg-[var(--surface-3)]'
                      }`}
                    >
                      {m}月
                    </button>
                  );
                })}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
