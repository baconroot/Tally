import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type {
  Account,
  Category,
  ExchangeRateItem,
  Ledger,
  Organization,
  OrgMember,
} from '@shared/types';
import { api, ApiError } from '@client/lib/api';
import { convertFromBase } from '@client/lib/format';
import { type OnlineUser, useOrgRealtime } from '@client/lib/realtime';
import { useToast } from '@client/components/Toast';
import { useAuth } from './AuthContext';

export interface OrgTag {
  id: string;
  org_id: string;
  name: string;
  color: string;
  created_at: string;
}

export interface TxTemplate {
  id: string;
  org_id: string;
  ledger_id: string | null;
  name: string;
  type: 'expense' | 'income';
  category_id: string | null;
  account_id: string | null;
  currency: string;
  amount_cents: number;
  funding_source: string;
  note: string;
  created_by: string;
  created_at: string;
}

export interface RatesMeta {
  source: string;
  fetched_at: string;
  provider_updated_at?: string;
  custom_currencies: string[];
}

export interface OrgBootstrapData {
  organization: Organization;
  members: OrgMember[];
  ledgers: Ledger[];
  accounts: Account[];
  hideBalances: boolean;
  categories: Category[];
  exchangeRates: ExchangeRateItem[];
  ratesMeta?: RatesMeta;
  pendingReimbursementCount: number;
  tags?: OrgTag[];
  templates?: TxTemplate[];
}

interface OrgContextValue {
  activeOrgId: string | null;
  setActiveOrgId: (id: string) => void;
  activeLedgerId: string; // '' means all ledgers
  setActiveLedgerId: (id: string) => void;
  displayCurrency: string;
  setDisplayCurrency: (code: string) => void;
  org: Organization | null;
  isPersonal: boolean;
  members: OrgMember[];
  ledgers: Ledger[];
  accounts: Account[];
  hideBalances: boolean;
  categories: Category[];
  exchangeRates: ExchangeRateItem[];
  ratesMeta: RatesMeta | null;
  tags: OrgTag[];
  templates: TxTemplate[];
  pendingReimbursementCount: number;
  isLoading: boolean;
  wsConnected: boolean;
  onlineUsers: OnlineUser[];
  toDisplayCents: (baseCents: number) => number;
  refetchOrg: () => Promise<void>;
}

const OrgContext = createContext<OrgContextValue>({
  activeOrgId: null,
  setActiveOrgId: () => {},
  activeLedgerId: '',
  setActiveLedgerId: () => {},
  displayCurrency: 'CNY',
  setDisplayCurrency: () => {},
  org: null,
  isPersonal: false,
  members: [],
  ledgers: [],
  accounts: [],
  hideBalances: false,
  categories: [],
  exchangeRates: [],
  ratesMeta: null,
  tags: [],
  templates: [],
  pendingReimbursementCount: 0,
  isLoading: false,
  wsConnected: false,
  onlineUsers: [],
  toDisplayCents: (c) => c,
  refetchOrg: async () => {},
});

const ACTIVE_ORG_KEY = 'cocost_active_org';
const ACTIVE_LEDGER_PREFIX = 'tally_active_ledger:';
const DISPLAY_CUR_PREFIX = 'tally_display_cur:';

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, val: string | null) {
  try {
    if (val === null || val === '') localStorage.removeItem(key);
    else localStorage.setItem(key, val);
  } catch {
    // ignore storage errors
  }
}

export function OrgProvider({ children }: { children: React.ReactNode }) {
  const { user, organizations, isLoading: authLoading, refetchAuth } = useAuth();
  const { toast } = useToast();

  const [activeOrgId, setActiveOrgIdState] = useState<string | null>(() =>
    readStorage(ACTIVE_ORG_KEY)
  );
  const [activeLedgerId, setActiveLedgerIdState] = useState<string>(() => {
    const savedOrg = readStorage(ACTIVE_ORG_KEY);
    return savedOrg ? readStorage(`${ACTIVE_LEDGER_PREFIX}${savedOrg}`) || '' : '';
  });
  const [displayCurrencyOverride, setDisplayCurrencyOverrideState] = useState<string | null>(() => {
    const savedOrg = readStorage(ACTIVE_ORG_KEY);
    return savedOrg ? readStorage(`${DISPLAY_CUR_PREFIX}${savedOrg}`) : null;
  });

  useEffect(() => {
    // Never wipe saved activeOrgId while /api/auth/me is still loading on page refresh!
    if (authLoading) return;

    if (!user || organizations.length === 0) {
      setActiveOrgIdState(null);
      return;
    }

    const candidate = activeOrgId || readStorage(ACTIVE_ORG_KEY);
    if (candidate && organizations.some((o) => o.id === candidate)) {
      if (candidate !== activeOrgId) {
        setActiveOrgIdState(candidate);
      }
      writeStorage(ACTIVE_ORG_KEY, candidate);
      return;
    }

    // Fallback only if saved org does not exist (e.g. first login or group deleted/left)
    const nextId = organizations[0].id;
    setActiveOrgIdState(nextId);
    setActiveLedgerIdState(readStorage(`${ACTIVE_LEDGER_PREFIX}${nextId}`) || '');
    setDisplayCurrencyOverrideState(readStorage(`${DISPLAY_CUR_PREFIX}${nextId}`));
    writeStorage(ACTIVE_ORG_KEY, nextId);
  }, [authLoading, user, organizations, activeOrgId]);

  const setActiveOrgId = (id: string) => {
    setActiveOrgIdState(id);
    setActiveLedgerIdState(readStorage(`${ACTIVE_LEDGER_PREFIX}${id}`) || '');
    setDisplayCurrencyOverrideState(readStorage(`${DISPLAY_CUR_PREFIX}${id}`));
    writeStorage(ACTIVE_ORG_KEY, id);
  };

  const setActiveLedgerId = (id: string) => {
    setActiveLedgerIdState(id);
    if (activeOrgId) {
      writeStorage(`${ACTIVE_LEDGER_PREFIX}${activeOrgId}`, id);
    }
  };

  const orgConfirmed = Boolean(
    user && activeOrgId && organizations.some((o) => o.id === activeOrgId)
  );

  const { data, isLoading, error: bootstrapError, refetch } = useQuery<OrgBootstrapData>({
    queryKey: ['bootstrap', activeOrgId],
    queryFn: () => api.get<OrgBootstrapData>(`/api/orgs/${activeOrgId}/bootstrap`),
    enabled: orgConfirmed,
    staleTime: 15_000,
    retry: (count, err) => {
      if (err instanceof ApiError && (err.status === 403 || err.status === 404)) return false;
      return count < 1;
    },
  });

  // Reset saved ledger if it no longer exists in this org
  useEffect(() => {
    if (!data || !activeLedgerId) return;
    const exists = data.ledgers.some((l) => l.id === activeLedgerId && !l.is_archived);
    if (!exists) {
      setActiveLedgerId('');
    }
  }, [data, activeLedgerId]);

  // If the current org was deleted or user was removed, refresh org list so we switch cleanly
  useEffect(() => {
    if (bootstrapError instanceof ApiError && (bootstrapError.status === 403 || bootstrapError.status === 404)) {
      refetchAuth().catch(() => undefined);
    }
  }, [bootstrapError, refetchAuth]);

  const { connected: wsConnected, onlineUsers } = useOrgRealtime(
    orgConfirmed ? activeOrgId : null,
    user?.id ?? null,
    (summary) => toast(summary, 'sync')
  );

  const baseCurrency = data?.organization.base_currency || 'CNY';
  const displayCurrency = displayCurrencyOverride || baseCurrency;

  const toDisplayCents = useMemo(() => {
    const rates = data?.exchangeRates ?? [];
    return (baseCents: number) => convertFromBase(baseCents, baseCurrency, displayCurrency, rates);
  }, [baseCurrency, displayCurrency, data?.exchangeRates]);

  return (
    <OrgContext.Provider
      value={{
        activeOrgId,
        setActiveOrgId,
        activeLedgerId,
        setActiveLedgerId,
        displayCurrency,
        setDisplayCurrency: (code) => {
          const next = code === baseCurrency ? null : code;
          setDisplayCurrencyOverrideState(next);
          if (activeOrgId) {
            writeStorage(`${DISPLAY_CUR_PREFIX}${activeOrgId}`, next);
          }
        },
        org: data?.organization ?? null,
        isPersonal: data?.organization?.kind === 'personal',
        members: data?.members ?? [],
        ledgers: data?.ledgers ?? [],
        accounts: data?.accounts ?? [],
        hideBalances: data?.hideBalances ?? false,
        categories: data?.categories ?? [],
        exchangeRates: data?.exchangeRates ?? [],
        ratesMeta: data?.ratesMeta ?? null,
        tags: data?.tags ?? [],
        templates: data?.templates ?? [],
        pendingReimbursementCount: data?.pendingReimbursementCount ?? 0,
        isLoading,
        wsConnected,
        onlineUsers,
        toDisplayCents,
        refetchOrg: async () => {
          await refetch();
        },
      }}
    >
      {children}
    </OrgContext.Provider>
  );
}

export function useOrg() {
  return useContext(OrgContext);
}
