import { lazy, Suspense, useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Transaction } from '@shared/types';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { OrgProvider, type TxTemplate, useOrg } from './contexts/OrgContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { Layout, type NavTab } from './components/Layout';
import { ToastProvider } from './components/Toast';
import { TransactionSheet } from './components/TransactionSheet';
import { AuthPage } from './pages/AuthPage';
import { InvitePage } from './pages/InvitePage';
import { LedgerPage } from './pages/LedgerPage';
import { AssetsPage, type AssetsTab } from './pages/AssetsPage';
import { SpacesPage } from './pages/SpacesPage';

const StatsPage = lazy(() => import('./pages/StatsPage').then((m) => ({ default: m.StatsPage })));
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

function getInviteTokenFromUrl(): string | null {
  const match = window.location.pathname.match(/^\/invite\/([^/]+)$/);
  return match ? decodeURIComponent(match[1]) : null;
}

const VALID_TABS: NavTab[] = ['ledger', 'assets', 'spaces', 'stats', 'settings'];
const VALID_ASSETS_TABS: AssetsTab[] = ['accounts', 'reimburse', 'split'];

function readStoredTab(): NavTab {
  try {
    const v = localStorage.getItem('tally_active_tab') as NavTab | null;
    if (v && VALID_TABS.includes(v)) return v;
  } catch {
    // ignore
  }
  return 'ledger';
}

function readStoredAssetsSubTab(): AssetsTab {
  try {
    const v = localStorage.getItem('tally_assets_subtab') as AssetsTab | null;
    if (v && VALID_ASSETS_TABS.includes(v)) return v;
  } catch {
    // ignore
  }
  return 'accounts';
}

function readStoredSettingsSection(): string | undefined {
  try {
    return localStorage.getItem('tally_settings_section') || undefined;
  } catch {
    return undefined;
  }
}

function AppRouter() {
  const { user, isLoading } = useAuth();
  const { org } = useOrg();

  const [inviteToken, setInviteToken] = useState<string | null>(() => getInviteTokenFromUrl());
  const [activeTab, setActiveTabState] = useState<NavTab>(readStoredTab);
  const [assetsSubTab, setAssetsSubTabState] = useState<AssetsTab>(readStoredAssetsSubTab);
  const [settingsSection, setSettingsSectionState] = useState<string | undefined>(
    readStoredSettingsSection
  );

  const setActiveTab = (tab: NavTab) => {
    setActiveTabState(tab);
    try {
      localStorage.setItem('tally_active_tab', tab);
    } catch {
      // ignore
    }
  };

  const setAssetsSubTab = (sub: AssetsTab) => {
    setAssetsSubTabState(sub);
    try {
      localStorage.setItem('tally_assets_subtab', sub);
    } catch {
      // ignore
    }
  };

  const setSettingsSection = (sec: string | undefined) => {
    setSettingsSectionState(sec);
    try {
      if (sec) localStorage.setItem('tally_settings_section', sec);
      else localStorage.removeItem('tally_settings_section');
    } catch {
      // ignore
    }
  };
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [refundTargetTx, setRefundTargetTx] = useState<Transaction | null>(null);
  const [defaultDate, setDefaultDate] = useState<string | undefined>(undefined);
  const [activeTemplate, setActiveTemplate] = useState<TxTemplate | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!user || !org || org.role === 'viewer' || sheetOpen) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((e.key === 'n' || e.key === 'N') && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setEditingTx(null);
        setRefundTargetTx(null);
        setActiveTemplate(null);
        setDefaultDate(undefined);
        setSheetOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user, org, sheetOpen]);

  const clearInviteRoute = () => {
    setInviteToken(null);
    if (window.location.pathname !== '/') {
      window.history.replaceState({}, '', '/');
    }
  };

  const openQuickAdd = (date?: string) => {
    setEditingTx(null);
    setRefundTargetTx(null);
    setActiveTemplate(null);
    setDefaultDate(date);
    setSheetOpen(true);
  };

  const openWithTemplate = (tpl: TxTemplate) => {
    setEditingTx(null);
    setRefundTargetTx(null);
    setDefaultDate(undefined);
    setActiveTemplate(tpl);
    setSheetOpen(true);
  };

  const openEditTx = (tx: Transaction) => {
    setRefundTargetTx(null);
    setActiveTemplate(null);
    setEditingTx(tx);
    setSheetOpen(true);
  };

  const openRefundTx = (tx: Transaction) => {
    setEditingTx(null);
    setActiveTemplate(null);
    setRefundTargetTx(tx);
    setSheetOpen(true);
  };

  const navigateTo = (tab: NavTab, sub?: AssetsTab | string) => {
    if (tab === 'assets' && sub && (sub === 'accounts' || sub === 'reimburse' || sub === 'split')) {
      setAssetsSubTab(sub);
    } else if (tab === 'settings' && sub) {
      setSettingsSection(sub);
      try {
        sessionStorage.setItem('tally_settings_mobile_detail', '1');
      } catch {
        // ignore
      }
    }
    setActiveTab(tab);
  };

  if (inviteToken) {
    return <InvitePage token={inviteToken} onDone={clearInviteRoute} />;
  }

  if (isLoading) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[var(--bg)]">
        <img
          src="/icon-192.png"
          alt="Tally"
          className="h-14 w-14 animate-pulse drop-shadow-[0_6px_16px_rgba(254,196,30,0.32)]"
        />
      </div>
    );
  }

  if (!user) {
    return <AuthPage />;
  }

  return (
    <>
      <Layout
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onQuickAdd={() => openQuickAdd()}
      >
        {activeTab === 'ledger' && (
          <LedgerPage
            onEditTx={openEditTx}
            onRefundTx={openRefundTx}
            onQuickAddWithDate={openQuickAdd}
            onNavigate={navigateTo}
          />
        )}
        {activeTab === 'assets' && (
          <AssetsPage
            subTab={assetsSubTab}
            onSubTabChange={setAssetsSubTab}
            onQuickAdd={() => openQuickAdd()}
            onEditTx={openEditTx}
            onRefundTx={openRefundTx}
          />
        )}
        {activeTab === 'spaces' && <SpacesPage onEnterLedger={() => setActiveTab('ledger')} />}
        <Suspense
          fallback={
            <div className="p-4">
              <div className="icost-card h-48 animate-pulse" />
            </div>
          }
        >
          {activeTab === 'stats' && <StatsPage />}
          {activeTab === 'settings' && (
            <SettingsPage
              initialSection={settingsSection}
              onSectionChange={setSettingsSection}
              onNavigate={navigateTo}
              onUseTemplate={openWithTemplate}
            />
          )}
        </Suspense>
      </Layout>

      <TransactionSheet
        open={sheetOpen}
        onClose={() => {
          setSheetOpen(false);
          setEditingTx(null);
          setRefundTargetTx(null);
          setActiveTemplate(null);
          setDefaultDate(undefined);
        }}
        editingTx={editingTx}
        refundTargetTx={refundTargetTx}
        defaultDate={defaultDate}
        template={activeTemplate}
      />
    </>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <OrgProvider>
              <AppRouter />
            </OrgProvider>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;
