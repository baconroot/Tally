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
import { api } from '@client/lib/api';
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

export interface OrgBootstrapData {
  organization: Organization;
  members: OrgMember[];
  ledgers: Ledger[];
  accounts: Account[];
  hideBalances: boolean;
  categories: Category[];
  exchangeRates: ExchangeRateItem[];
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

export function OrgProvider({ children }: { children: React.ReactNode }) {
  const { user, organizations } = useAuth();
  const { toast } = useToast();

  const [activeOrgId, setActiveOrgIdState] = useState<string | null>(() =>
    localStorage.getItem(ACTIVE_ORG_KEY)
  );
  const [activeLedgerId, setActiveLedgerId] = useState<string>('');
  const [displayCurrencyOverride, setDisplayCurrencyOverride] = useState<string | null>(null);

  useEffect(() => {
    if (!user || organizations.length === 0) {
      setActiveOrgIdState(null);
      return;
    }
    const exists = organizations.some((o) => o.id === activeOrgId);
    if (!exists) {
      const nextId = organizations[0].id;
      setActiveOrgIdState(nextId);
      localStorage.setItem(ACTIVE_ORG_KEY, nextId);
    }
  }, [user, organizations, activeOrgId]);

  const setActiveOrgId = (id: string) => {
    setActiveOrgIdState(id);
    setActiveLedgerId('');
    setDisplayCurrencyOverride(null);
    localStorage.setItem(ACTIVE_ORG_KEY, id);
  };

  const { data, isLoading, refetch } = useQuery<OrgBootstrapData>({
    queryKey: ['bootstrap', activeOrgId],
    queryFn: () => api.get<OrgBootstrapData>(`/api/orgs/${activeOrgId}/bootstrap`),
    enabled: Boolean(user && activeOrgId),
    staleTime: 15_000,
  });

  const { connected: wsConnected, onlineUsers } = useOrgRealtime(
    activeOrgId,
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
        setDisplayCurrency: (code) =>
          setDisplayCurrencyOverride(code === baseCurrency ? null : code),
        org: data?.organization ?? null,
        isPersonal: data?.organization?.kind === 'personal',
        members: data?.members ?? [],
        ledgers: data?.ledgers ?? [],
        accounts: data?.accounts ?? [],
        hideBalances: data?.hideBalances ?? false,
        categories: data?.categories ?? [],
        exchangeRates: data?.exchangeRates ?? [],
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
