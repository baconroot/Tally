import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ChartHistogram,
  Layers,
  NotebookOne,
  PeoplesTwo,
  Refresh,
  SettingTwo,
} from '@icon-park/react';
import { CURRENCIES } from '@shared/currencies';
import { api } from '@client/lib/api';
import { useOrg } from '@client/contexts/OrgContext';
import { ICostSelect } from './ICostPickers';
import { OrgSwitcher } from './OrgSwitcher';

export type NavTab = 'ledger' | 'assets' | 'stats' | 'spaces' | 'settings';

interface LayoutProps {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  onQuickAdd: () => void;
  children: React.ReactNode;
}

export function Layout({ activeTab, onTabChange, onQuickAdd, children }: LayoutProps) {
  const {
    org,
    onlineUsers,
    wsConnected,
    displayCurrency,
    setDisplayCurrency,
    pendingReimbursementCount,
    refetchOrg,
  } = useOrg();

  const [syncing, setSyncing] = useState(false);
  const canWrite = org?.role !== 'viewer';

  const { data: friendsMeta } = useQuery<{ incoming: Array<{ id: string }> }>({
    queryKey: ['friends'],
    queryFn: () => api.get('/api/friends'),
    staleTime: 30_000,
  });
  const pendingFriendCount = friendsMeta?.incoming?.length ?? 0;

  const navItems: Array<{
    id: NavTab;
    label: string;
    renderIcon: (active: boolean) => React.ReactNode;
    badge?: number;
  }> = [
    {
      id: 'ledger',
      label: '账本',
      renderIcon: (active) => (
        <NotebookOne
          theme={active ? 'filled' : 'outline'}
          size="19"
          strokeWidth={3.2}
        />
      ),
    },
    {
      id: 'assets',
      label: '资产',
      badge: pendingReimbursementCount > 0 ? pendingReimbursementCount : undefined,
      renderIcon: (active) => (
        <Layers
          theme={active ? 'filled' : 'outline'}
          size="19"
          strokeWidth={3.2}
        />
      ),
    },
    {
      id: 'stats',
      label: '统计',
      renderIcon: (active) => (
        <ChartHistogram
          theme={active ? 'filled' : 'outline'}
          size="19"
          strokeWidth={3.2}
        />
      ),
    },
    {
      id: 'spaces',
      label: '多人',
      badge: pendingFriendCount > 0 ? pendingFriendCount : undefined,
      renderIcon: (active) => (
        <PeoplesTwo
          theme={active ? 'filled' : 'outline'}
          size="19"
          strokeWidth={3.2}
        />
      ),
    },
    {
      id: 'settings',
      label: '设置',
      renderIcon: (active) => (
        <SettingTwo
          theme={active ? 'filled' : 'outline'}
          size="19"
          strokeWidth={3.2}
        />
      ),
    },
  ];

  const handleManualSync = async () => {
    setSyncing(true);
    try {
      await refetchOrg();
    } finally {
      setTimeout(() => setSyncing(false), 450);
    }
  };

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-[var(--bg)] text-[var(--ink)]">
      {/* Desktop Exact iCost Slim 64px White Left Icon Rail */}
      <aside className="hidden w-[64px] shrink-0 flex-col items-center border-r border-[var(--border)] bg-[var(--surface)] pt-2.5 pb-3.5 md:flex">
        {/* Top Personal / Multi-user Group Avatar Switcher */}
        <div className="mb-3 flex flex-col items-center">
          <OrgSwitcher variant="rail" onOpenSpaces={() => onTabChange('spaces')} />
        </div>

        {/* Stacked IconPark Nav Items matching iCost's calm light-weight rail */}
        <nav className="flex w-full flex-1 flex-col items-center gap-2 px-1.5">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onTabChange(item.id)}
                className={`pressable relative flex h-[50px] w-[48px] flex-col items-center justify-center gap-1 rounded-[12px] transition-colors ${
                  active
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[#6E6E73] hover:bg-[var(--surface-2)] hover:text-[var(--ink)] dark:text-[var(--ink-2)]'
                }`}
              >
                {item.renderIcon(active)}
                <span className={`text-[10.5px] leading-none ${active ? 'font-semibold' : 'font-normal'}`}>
                  {item.label}
                </span>
                {item.badge !== undefined && (
                  <span className="num absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--icost-coral-bright)] px-1 text-[9.5px] font-bold text-white">
                    {item.badge > 9 ? '9+' : item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Currency Switcher & Sync Utility Icons matching iCost bottom-left rail */}
        <div className="mt-auto flex flex-col items-center gap-2 pt-2">
          <button
            type="button"
            onClick={handleManualSync}
            title={
              wsConnected
                ? `实时同步已连接 · ${onlineUsers.length || 1} 人在线（${onlineUsers.map((u) => u.name).join('、') || '我'}）`
                : '点击刷新同步'
            }
            className="pressable relative flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-3)] hover:bg-[var(--surface-2)] hover:text-[var(--ink)]"
          >
            <Refresh
              theme="outline"
              size="17"
              strokeWidth={3.2}
              className={syncing ? 'animate-spin text-[var(--accent)]' : ''}
            />
            <span
              className={`absolute top-1.5 right-1.5 h-[7px] w-[7px] rounded-full border border-[var(--surface)] ${
                wsConnected ? 'bg-[var(--icost-green-bright)]' : 'bg-[var(--ink-3)]'
              }`}
            />
          </button>

          <ICostSelect
            variant="rail"
            value={displayCurrency}
            onChange={setDisplayCurrency}
            menuWidth={185}
            options={CURRENCIES.map((c) => ({
              value: c.code,
              label: c.code,
              sublabel: c.name,
              badge: c.symbol,
            }))}
          />
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Mobile Clean White Top Header */}
        <header className="safe-top sticky top-0 z-30 flex items-center justify-between border-b border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 md:hidden">
          <OrgSwitcher variant="pill" onOpenSpaces={() => onTabChange('spaces')} />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onTabChange('spaces')}
              aria-label="多人账本与好友"
              className={`pressable relative flex h-8 w-8 items-center justify-center rounded-full ${
                activeTab === 'spaces'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'bg-[var(--surface-2)] text-[var(--ink-2)]'
              }`}
            >
              <PeoplesTwo theme="outline" size="17" strokeWidth={3.2} />
              {pendingFriendCount > 0 && (
                <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-[var(--icost-coral-bright)]" />
              )}
            </button>
            <ICostSelect
              variant="pill"
              align="right"
              value={displayCurrency}
              onChange={setDisplayCurrency}
              menuWidth={185}
              className="num rounded-full py-1"
              options={CURRENCIES.map((c) => ({
                value: c.code,
                label: c.code,
                sublabel: c.name,
                badge: c.symbol,
              }))}
            />
          </div>
        </header>

        {/* Viewport: Mobile scrolls globally with bottom tab padding; Desktop hands full height to each page for true macOS independent split-pane scrolling! */}
        <main className="sheet-scroll flex-1 pb-24 md:flex md:min-h-0 md:flex-col md:overflow-hidden md:pb-0">
          {children}
        </main>

        {/* Desktop Signature Flat Egg-Yolk Yellow Floating '+' Button (shown on Ledger tab) */}
        {canWrite && activeTab === 'ledger' && (
          <button
            type="button"
            onClick={onQuickAdd}
            aria-label="记一笔"
            title="记一笔 (快捷键 N)"
            className="pressable fixed right-7 bottom-7 z-30 hidden h-[52px] w-[52px] items-center justify-center rounded-full bg-[#FEC41E] text-white shadow-[0_6px_20px_rgba(254,196,30,0.34)] hover:brightness-[1.03] md:flex"
          >
            <svg width="22" height="22" viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <path
                d="M10 3.25V16.75M3.25 10H16.75"
                stroke="currentColor"
                strokeWidth="3.6"
                strokeLinecap="round"
              />
            </svg>
          </button>
        )}

        {/* Mobile Bottom TabBar (iCost 5-slot layout with Golden-Yellow center '+') */}
        <nav className="glass-bar safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-[var(--glass-border)] md:hidden">
          <div className="mx-auto grid max-w-md grid-cols-5 items-center px-2 pt-1.5">
            {navItems.slice(0, 2).map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onTabChange(item.id)}
                  className={`pressable relative flex flex-col items-center gap-0.5 py-1 ${
                    active ? 'text-[var(--accent)]' : 'text-[var(--ink-3)]'
                  }`}
                >
                  <div className="relative">
                    {item.renderIcon(active)}
                    {item.badge !== undefined && (
                      <span className="absolute -top-0.5 -right-1 h-2 w-2 rounded-full bg-[var(--icost-coral-bright)]" />
                    )}
                  </div>
                  <span className={`text-[10px] ${active ? 'font-semibold' : 'font-medium'}`}>
                    {item.label}
                  </span>
                </button>
              );
            })}

            <div className="flex justify-center">
              <button
                type="button"
                disabled={!canWrite}
                onClick={onQuickAdd}
                aria-label="记一笔"
                className="pressable flex h-11 w-11 items-center justify-center rounded-full bg-[#FEC41E] text-white shadow-[0_4px_14px_rgba(254,196,30,0.32)] disabled:opacity-40"
              >
                <svg width="19" height="19" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <path
                    d="M10 3.25V16.75M3.25 10H16.75"
                    stroke="currentColor"
                    strokeWidth="3.6"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </div>

            {[navItems[2], navItems[4]].map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onTabChange(item.id)}
                  className={`pressable flex flex-col items-center gap-0.5 py-1 ${
                    active ? 'text-[var(--accent)]' : 'text-[var(--ink-3)]'
                  }`}
                >
                  {item.renderIcon(active)}
                  <span className={`text-[10px] ${active ? 'font-semibold' : 'font-medium'}`}>
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>
    </div>
  );
}
