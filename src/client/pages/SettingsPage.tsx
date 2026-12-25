import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ApplicationOne,
  Bill,
  BuildingTwo,
  CalendarDot,
  ChartPie,
  CloudStorage,
  Copy,
  Delete,
  DocDetail,
  Download,
  Edit,
  ExchangeOne,
  History,
  Key,
  Left,
  Logout,
  NotebookOne,
  Peoples,
  Play,
  Plus,
  Refresh,
  Right,
  TagOne,
  Upload,
  World,
} from '@icon-park/react';
import { CURRENCIES } from '@shared/currencies';
import type {
  AuditLog,
  Category,
  FriendItem,
  OrgInvite,
  OrgRole,
  RecurringRule,
  Transaction,
} from '@shared/types';
import { api } from '@client/lib/api';
import { currentMonthStr, formatMoney, todayDateStr } from '@client/lib/format';
import { DynamicIcon, PICKABLE_COLORS } from '@client/lib/icons';
import { useReimbursePrefs } from '@client/lib/prefs';
import { useAuth } from '@client/contexts/AuthContext';
import { type TxTemplate, useOrg } from '@client/contexts/OrgContext';
import { type ThemeMode, useTheme } from '@client/contexts/ThemeContext';
import { ApiKeysPanel } from '@client/components/ApiKeysPanel';
import {
  CategoryEditorModal,
  CategoryListBody,
} from '@client/components/CategoryManagerModal';
import {
  ConfirmActionModal,
  DateTimePickerModal,
  ICostSelect,
  MonthPickerButton,
} from '@client/components/ICostPickers';
import { GroupAvatar, UserAvatar } from '@client/components/GroupAvatar';
import type { NavTab } from '@client/components/Layout';
import { GroupEditModal, UserProfileModal } from '@client/components/ProfileEditModal';
import { useToast } from '@client/components/Toast';
import type { AssetsTab } from './AssetsPage';

type SettingsSection =
  | 'sync'
  | 'apikeys'
  | 'import'
  | 'export'
  | 'recurring'
  | 'categories'
  | 'tags'
  | 'budget'
  | 'reimburse'
  | 'rates'
  | 'templates'
  | 'ledgers'
  | 'org'
  | 'members'
  | 'audit'
  | 'trash';

const ROLE_LABELS: Record<OrgRole, string> = {
  owner: '创建者',
  admin: '管理员',
  member: '成员',
  viewer: '只读',
};

const SECTION_TITLES: Record<SettingsSection, string> = {
  sync: 'Cloudflare 云同步与备份',
  apikeys: 'API 密钥与 MCP',
  import: '账单导入',
  export: '账单导出',
  recurring: '周期管理',
  categories: '分类管理',
  tags: '标签管理',
  budget: '预算功能',
  reimburse: '报销设置',
  rates: '货币和汇率',
  templates: '模板设置',
  ledgers: '账本管理',
  org: '分组设置',
  members: '成员与邀请',
  audit: '操作日志',
  trash: '回收站',
};

interface ParsedCsvRow {
  date: string;
  type: 'expense' | 'income';
  category_name: string;
  amount_cents: number;
  currency: string;
  note: string;
}

/**
 * Parses common CSV exports (CoCost, iCost, WeChat Pay, Alipay, generic CSV)
 */
function parseBillCsv(text: string, defaultCurrency: string): ParsedCsvRow[] {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  const splitCsvLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  // Find header line (may be preceded by WeChat/Alipay metadata lines)
  let headerIdx = -1;
  let headers: string[] = [];
  for (let i = 0; i < Math.min(30, lines.length); i++) {
    const cols = splitCsvLine(lines[i]);
    const joined = cols.join('|');
    if (
      cols.length >= 3 &&
      (joined.includes('金额') || joined.includes('日期') || joined.includes('时间') || joined.toLowerCase().includes('amount'))
    ) {
      headerIdx = i;
      headers = cols;
      break;
    }
  }

  const findCol = (patterns: string[]) =>
    headers.findIndex((h) => patterns.some((p) => h.toLowerCase().includes(p.toLowerCase())));

  const dateCol = headerIdx >= 0 ? findCol(['日期', '时间', 'date', 'time']) : 0;
  const typeCol = headerIdx >= 0 ? findCol(['收支', '类型', 'type']) : 1;
  const catCol = headerIdx >= 0 ? findCol(['分类', '类别', 'category']) : 2;
  const amtCol = headerIdx >= 0 ? findCol(['金额', 'amount']) : 3;
  const curCol = headerIdx >= 0 ? findCol(['币种', '货币', 'currency']) : -1;
  const noteCol = headerIdx >= 0 ? findCol(['备注', '商品', '说明', '对方', 'note', 'remark']) : 4;

  const start = headerIdx >= 0 ? headerIdx + 1 : 0;
  const rows: ParsedCsvRow[] = [];

  for (let i = start; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    if (cols.length < 3) continue;
    const rawAmt = (cols[amtCol >= 0 ? amtCol : 3] || '').replace(/[¥￥$,\s+]/g, '');
    const parsedNum = Number(rawAmt);
    if (!Number.isFinite(parsedNum) || parsedNum === 0) continue;

    const rawType = (cols[typeCol >= 0 ? typeCol : 1] || '').toLowerCase();
    const isIncome =
      rawType.includes('收') || rawType.includes('income') || rawType.includes('转入');
    const isSkip = rawType.includes('不计') || rawType.includes('转账') || rawType.includes('transfer');
    if (isSkip) continue;

    const rawDate = (cols[dateCol >= 0 ? dateCol : 0] || '')
      .replace(/[./]/g, '-')
      .replace(/年|月/g, '-')
      .replace(/日/g, '');
    const mDate = rawDate.match(/(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}:\d{2}))?/);
    const isoDate = mDate
      ? `${mDate[1]}-${mDate[2].padStart(2, '0')}-${mDate[3].padStart(2, '0')}T${mDate[4] || '12:00'}:00`
      : `${todayDateStr()}T12:00:00`;

    rows.push({
      date: isoDate,
      type: isIncome ? 'income' : 'expense',
      category_name: cols[catCol >= 0 ? catCol : 2] || (isIncome ? '其他收入' : '其他'),
      amount_cents: Math.round(Math.abs(parsedNum) * 100),
      currency:
        curCol >= 0 && cols[curCol] && cols[curCol].length >= 3
          ? cols[curCol].slice(0, 3).toUpperCase()
          : defaultCurrency,
      note: noteCol >= 0 ? cols[noteCol] || '' : '',
    });
  }

  return rows;
}

export function SettingsPage({
  initialSection,
  onSectionChange,
  onNavigate,
  onUseTemplate,
}: {
  initialSection?: string;
  onSectionChange?: (section: string) => void;
  onNavigate: (tab: NavTab, sub?: AssetsTab) => void;
  onUseTemplate: (tpl: TxTemplate) => void;
}) {
  const { user, organizations, logout, refetchAuth } = useAuth();
  const {
    org,
    isPersonal,
    activeOrgId,
    setActiveOrgId,
    members,
    ledgers,
    accounts,
    categories,
    exchangeRates,
    ratesMeta,
    tags,
    templates,
    wsConnected,
    onlineUsers,
    pendingReimbursementCount,
    refetchOrg,
  } = useOrg();
  const { mode: themeMode, setMode: setThemeMode } = useTheme();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [activeSection, setActiveSection] = useState<SettingsSection>(
    initialSection && initialSection in SECTION_TITLES
      ? (initialSection as SettingsSection)
      : 'reimburse'
  );
  const [mobileDetailOpen, setMobileDetailOpen] = useState(() => {
    try {
      return sessionStorage.getItem('tally_settings_mobile_detail') === '1';
    } catch {
      return Boolean(initialSection);
    }
  });
  const [recDateModalOpen, setRecDateModalOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [groupModalOpen, setGroupModalOpen] = useState(false);

  useEffect(() => {
    if (initialSection && initialSection in SECTION_TITLES) {
      setActiveSection(initialSection as SettingsSection);
    }
  }, [initialSection]);

  useEffect(() => {
    if (isPersonal && activeSection === 'members') {
      setActiveSection('org');
      onSectionChange?.('org');
    }
  }, [isPersonal, activeSection, onSectionChange]);

  const isOwner = org?.role === 'owner';
  const isAdmin = org?.role === 'owner' || org?.role === 'admin';
  const canManageCategories = org?.role !== 'viewer';
  const activeLedgers = ledgers.filter((l) => !l.is_archived);
  const activeAccounts = accounts.filter((a) => !a.is_archived);

  // Confirm modal state for Delete Group / Leave Group / Remove Member
  const [confirmState, setConfirmState] = useState<
    | { kind: 'delete_org' }
    | { kind: 'leave_org' }
    | { kind: 'remove_member'; userId: string; name: string }
    | null
  >(null);
  const [confirmLoading, setConfirmLoading] = useState(false);
  const [syncingRates, setSyncingRates] = useState(false);

  // Org edit state
  const [orgName, setOrgName] = useState(org?.name || '');
  const [orgBaseCurrency, setOrgBaseCurrency] = useState(org?.base_currency || 'CNY');
  const [allowViewAssets, setAllowViewAssets] = useState(Boolean(org?.allow_member_view_assets));

  // Reactive reimbursement preferences shared with Ledger & TransactionSheet
  const { prefs: reimbursePrefs, updatePrefs: updateReimbursePrefs } = useReimbursePrefs();

  // Import state
  const [importRows, setImportRows] = useState<ParsedCsvRow[]>([]);
  const [importLedgerId, setImportLedgerId] = useState('');
  const [importAccountId, setImportAccountId] = useState('');
  const [importing, setImporting] = useState(false);

  // Export state
  const [exportMonth, setExportMonth] = useState(currentMonthStr());
  const [exportScope, setExportScope] = useState<'month' | 'all'>('month');

  // Invite form
  const [inviteRole, setInviteRole] = useState<'admin' | 'member' | 'viewer'>('member');
  const [inviteMaxUses, setInviteMaxUses] = useState('20');

  // New ledger + Budget edits
  const [newLedgerName, setNewLedgerName] = useState('');
  const [newLedgerBudget, setNewLedgerBudget] = useState('');
  const [budgetDrafts, setBudgetDrafts] = useState<Record<string, string>>({});

  // Category manager state
  const [catManageType, setCatManageType] = useState<'expense' | 'income'>('expense');
  const [catEditorOpen, setCatEditorOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [editingParentCategory, setEditingParentCategory] = useState<Category | null>(null);

  // New tag
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState('#007DFF');

  // New template
  const [tplName, setTplName] = useState('');
  const [tplType, setTplType] = useState<'expense' | 'income'>('expense');
  const [tplAmount, setTplAmount] = useState('');
  const [tplCatId, setTplCatId] = useState('');
  const [tplNote, setTplNote] = useState('');

  // Rates
  const [rateDrafts, setRateDrafts] = useState<Record<string, string>>({});

  // Recurring
  const [recName, setRecName] = useState('');
  const [recAmount, setRecAmount] = useState('');
  const [recFreq, setRecFreq] = useState<'monthly' | 'weekly' | 'daily' | 'yearly'>('monthly');
  const [recDate, setRecDate] = useState(todayDateStr());

  useEffect(() => {
    if (!org) return;
    setOrgName(org.name);
    setOrgBaseCurrency(org.base_currency);
    setAllowViewAssets(Boolean(org.allow_member_view_assets));
  }, [org]);

  useEffect(() => {
    const drafts: Record<string, string> = {};
    for (const l of ledgers) {
      drafts[l.id] = l.monthly_budget_cents > 0 ? String(l.monthly_budget_cents / 100) : '';
    }
    setBudgetDrafts(drafts);
  }, [ledgers]);

  useEffect(() => {
    if (!org) return;
    const map: Record<string, string> = {};
    for (const c of CURRENCIES) {
      if (c.code === org.base_currency) continue;
      const found = exchangeRates.find((r) => r.from_currency === c.code);
      map[c.code] = found ? String(found.rate) : '';
    }
    setRateDrafts(map);
  }, [org, exchangeRates]);

  const { data: invitesData, refetch: refetchInvites } = useQuery<{ invites: OrgInvite[] }>({
    queryKey: ['invites', activeOrgId],
    queryFn: () => api.get(`/api/orgs/${activeOrgId}/invites`),
    enabled: Boolean(activeOrgId && isAdmin && activeSection === 'members'),
  });

  const { data: friendsData } = useQuery<{ friends: FriendItem[] }>({
    queryKey: ['friends'],
    queryFn: () => api.get('/api/friends'),
    enabled: Boolean(!isPersonal && isAdmin && activeSection === 'members'),
  });

  const { data: recurringData, refetch: refetchRecurring } = useQuery<{ rules: RecurringRule[] }>({
    queryKey: ['recurring', activeOrgId],
    queryFn: () => api.get(`/api/orgs/${activeOrgId}/recurring`),
    enabled: Boolean(activeOrgId && activeSection === 'recurring'),
  });

  const { data: auditData } = useQuery<{ logs: AuditLog[] }>({
    queryKey: ['audit', activeOrgId],
    queryFn: () => api.get(`/api/orgs/${activeOrgId}/audit-logs?limit=60`),
    enabled: Boolean(activeOrgId && activeSection === 'audit'),
  });

  const { data: trashData, refetch: refetchTrash } = useQuery<{ transactions: Transaction[] }>({
    queryKey: ['trash', activeOrgId],
    queryFn: () => api.get(`/api/orgs/${activeOrgId}/transactions?includeDeleted=1&limit=100`),
    enabled: Boolean(activeOrgId && activeSection === 'trash'),
  });

  const { data: backupsData, refetch: refetchBackups } = useQuery<{
    backups: Array<{ key: string; name: string; size: number; uploaded: string }>;
  }>({
    queryKey: ['backups', activeOrgId],
    queryFn: () => api.get(`/api/orgs/${activeOrgId}/backups`),
    enabled: Boolean(activeOrgId && isAdmin && activeSection === 'sync'),
  });

  if (!org || !activeOrgId) return null;

  const openSection = (next: SettingsSection) => {
    setActiveSection(next);
    setMobileDetailOpen(true);
    onSectionChange?.(next);
    try {
      sessionStorage.setItem('tally_settings_mobile_detail', '1');
    } catch {
      // ignore
    }
  };

  const handleSaveOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.patch(`/api/orgs/${activeOrgId}`, {
        name: orgName.trim(),
        base_currency: orgBaseCurrency,
        allow_member_view_assets: allowViewAssets,
      });
      await Promise.all([refetchOrg(), refetchAuth()]);
      toast('已保存', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const handleCsvFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseBillCsv(text, org.base_currency);
    if (parsed.length === 0) {
      toast('未识别到有效账单行，请确认 CSV 包含日期与金额列', 'error');
      return;
    }
    setImportRows(parsed);
    toast(`已解析 ${parsed.length} 笔账单，确认后点击导入`, 'success');
  };

  const handleConfirmImport = async () => {
    if (importRows.length === 0) return;
    setImporting(true);
    try {
      const res = await api.post<{ imported: number }>(`/api/orgs/${activeOrgId}/import-csv`, {
        ledger_id: importLedgerId || activeLedgers[0]?.id,
        account_id: importAccountId || null,
        rows: importRows,
      });
      setImportRows([]);
      queryClient.invalidateQueries({ queryKey: ['transactions', activeOrgId] });
      queryClient.invalidateQueries({ queryKey: ['stats', activeOrgId] });
      await refetchOrg();
      toast(`成功导入 ${res.imported} 笔账单`, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleCreateTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTagName.trim()) return;
    try {
      await api.post(`/api/orgs/${activeOrgId}/tags`, {
        name: newTagName.trim(),
        color: newTagColor,
      });
      setNewTagName('');
      await refetchOrg();
      toast('已添加标签', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplName.trim()) return;
    try {
      const defaultCat = categories.find((c) => c.type === tplType && !c.is_archived);
      await api.post(`/api/orgs/${activeOrgId}/templates`, {
        name: tplName.trim(),
        type: tplType,
        category_id: tplCatId || defaultCat?.id || null,
        account_id: activeAccounts[0]?.id || null,
        currency: org.base_currency,
        amount_cents: Math.round((Number(tplAmount) || 0) * 100),
        note: tplNote.trim(),
      });
      setTplName('');
      setTplAmount('');
      setTplNote('');
      await refetchOrg();
      toast('已创建记账模板', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const handleSaveLedgerBudget = async (ledgerId: string) => {
    try {
      const val = Math.max(0, Math.round((Number(budgetDrafts[ledgerId]) || 0) * 100));
      await api.patch(`/api/orgs/${activeOrgId}/ledgers/${ledgerId}`, {
        monthly_budget_cents: val,
      });
      await refetchOrg();
      queryClient.invalidateQueries({ queryKey: ['stats', activeOrgId] });
      toast('预算已保存', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const handleCreateInvite = async () => {
    try {
      const res = await api.post<{ invite: OrgInvite }>(`/api/orgs/${activeOrgId}/invites`, {
        role: inviteRole,
        max_uses: Number(inviteMaxUses) || 20,
        expires_in_hours: 24 * 7,
      });
      await refetchInvites();
      const url = `${window.location.origin}/invite/${res.invite.token}`;
      await navigator.clipboard?.writeText(url).catch(() => undefined);
      toast('邀请链接已复制', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const handleCreateLedger = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLedgerName.trim()) return;
    try {
      await api.post(`/api/orgs/${activeOrgId}/ledgers`, {
        name: newLedgerName.trim(),
        monthly_budget_cents: Math.round((Number(newLedgerBudget) || 0) * 100),
      });
      setNewLedgerName('');
      setNewLedgerBudget('');
      await refetchOrg();
      toast('已添加账本', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const handleSaveRates = async () => {
    const rates = Object.entries(rateDrafts)
      .map(([from_currency, val]) => ({ from_currency, rate: Number(val) }))
      .filter((r) => Number.isFinite(r.rate) && r.rate > 0);
    try {
      await api.put(`/api/orgs/${activeOrgId}/rates`, { rates });
      await refetchOrg();
      queryClient.invalidateQueries({ queryKey: ['stats', activeOrgId] });
      toast('自定义汇率已保存', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const handleSyncLiveRates = async () => {
    setSyncingRates(true);
    try {
      await api.post(`/api/orgs/${activeOrgId}/rates/sync`);
      await refetchOrg();
      queryClient.invalidateQueries({ queryKey: ['stats', activeOrgId] });
      toast('已同步最新实时汇率', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSyncingRates(false);
    }
  };

  const switchToFallbackSpace = (removedOrgId: string) => {
    const personal = organizations.find((o) => o.kind === 'personal' && o.id !== removedOrgId);
    const next = personal || organizations.find((o) => o.id !== removedOrgId);
    if (next) setActiveOrgId(next.id);
  };

  const handleConfirmAction = async () => {
    if (!confirmState || !activeOrgId || !org) return;
    setConfirmLoading(true);
    try {
      if (confirmState.kind === 'delete_org') {
        const deletedName = org.name;
        const deletedId = activeOrgId;
        await api.delete(`/api/orgs/${deletedId}`);
        queryClient.removeQueries({ queryKey: ['bootstrap', deletedId] });
        switchToFallbackSpace(deletedId);
        await refetchAuth();
        toast(`已删除分组「${deletedName}」`, 'success');
        setConfirmState(null);
        onNavigate('ledger');
      } else if (confirmState.kind === 'leave_org') {
        const leftName = org.name;
        const leftId = activeOrgId;
        await api.post(`/api/orgs/${leftId}/leave`);
        queryClient.removeQueries({ queryKey: ['bootstrap', leftId] });
        switchToFallbackSpace(leftId);
        await refetchAuth();
        toast(`已退出分组「${leftName}」`, 'success');
        setConfirmState(null);
        onNavigate('ledger');
      } else if (confirmState.kind === 'remove_member') {
        await api.delete(`/api/orgs/${activeOrgId}/members/${confirmState.userId}`);
        await Promise.all([refetchOrg(), refetchAuth()]);
        toast(`已移出成员「${confirmState.name}」`, 'success');
        setConfirmState(null);
      }
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setConfirmLoading(false);
    }
  };

  const handleCreateRecurring = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Math.round((Number(recAmount) || 0) * 100);
    const defaultLedger = activeLedgers[0];
    const defaultCat = categories.find((c) => c.type === 'expense' && !c.is_archived);
    const defaultAcc = activeAccounts[0];
    if (!recName.trim() || amt <= 0 || !defaultLedger) return;
    try {
      await api.post(`/api/orgs/${activeOrgId}/recurring`, {
        ledger_id: defaultLedger.id,
        name: recName.trim(),
        type: 'expense',
        category_id: defaultCat?.id ?? null,
        account_id: defaultAcc?.id ?? null,
        currency: org.base_currency,
        amount_cents: amt,
        exchange_rate: 1,
        funding_source: 'org_account',
        frequency: recFreq,
        next_run_date: recDate,
      });
      setRecName('');
      setRecAmount('');
      await refetchRecurring();
      toast('已添加周期规则', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const invitableFriends = (friendsData?.friends ?? []).filter(
    (f) => !members.some((m) => m.user_id === f.user_id)
  );

  const renderRightPanel = () => {
    // 1. CLOUD SYNC & BACKUPS (Matches iCloud 云同步)
    if (activeSection === 'sync') {
      return (
        <div className="space-y-3">
          <div className="icost-card icost-inset-list overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3.5">
              <div>
                <div className="text-[14.5px] font-normal text-[var(--ink)]">
                  Cloudflare 实时同步
                </div>
                <div className="mt-0.5 text-[12px] text-[var(--ink-3)]">
                  {wsConnected
                    ? `已连接 · ${onlineUsers.length || 1} 人在线`
                    : '重连中'}
                </div>
              </div>
              <span
                className={`rounded-full px-2.5 py-1 text-[12px] font-medium ${
                  wsConnected
                    ? 'bg-[#52BC6C]/15 text-[var(--icost-green)]'
                    : 'bg-[var(--surface-2)] text-[var(--ink-3)]'
                }`}
              >
                {wsConnected ? '同步正常' : '离线'}
              </span>
            </div>

            <div className="flex items-center justify-between px-4 py-3.5">
              <div>
                <div className="text-[14.5px] font-normal text-[var(--ink)]">立即同步云端数据</div>
                <div className="mt-0.5 text-[12px] text-[var(--ink-3)]">
                  D1 数据库 · KV 缓存 · Durable Objects
                </div>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await refetchOrg();
                  toast('已同步最新数据', 'success');
                }}
                className="pressable rounded-[9px] bg-[var(--accent-soft)] px-3.5 py-1.5 text-[13px] font-medium text-[var(--accent)]"
              >
                立即同步
              </button>
            </div>
          </div>

          {isAdmin && (
            <div className="space-y-2.5 pt-1">
              <div className="flex items-center justify-between px-1">
                <span className="text-[12.5px] font-medium text-[var(--ink-2)]">
                  R2 快照备份
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await api.post(`/api/orgs/${activeOrgId}/backups`);
                      await refetchBackups();
                      toast('快照已存入 R2', 'success');
                    } catch (err) {
                      toast((err as Error).message, 'error');
                    }
                  }}
                  className="pressable rounded-[8px] bg-[var(--accent)] px-3 py-1 text-[12px] font-medium text-white"
                >
                  生成快照
                </button>
              </div>
              <div className="icost-card icost-inset-list overflow-hidden">
                {(backupsData?.backups ?? []).length === 0 ? (
                  <div className="py-10 text-center text-[13px] text-[var(--ink-3)]">
                    暂无云端快照
                  </div>
                ) : (
                  backupsData!.backups.map((b) => (
                    <div key={b.key} className="flex items-center justify-between px-4 py-3">
                      <div className="min-w-0">
                        <div className="num truncate text-[13.5px] font-medium">{b.name}</div>
                        <div className="num text-[11.5px] text-[var(--ink-3)]">
                          {(b.size / 1024).toFixed(1)} KB
                        </div>
                      </div>
                      <a
                        href={`/api/orgs/${activeOrgId}/backups/${encodeURIComponent(b.name)}`}
                        className="pressable flex h-8 w-8 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]"
                      >
                        <Download theme="outline" size="15" strokeWidth={3.4} />
                      </a>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      );
    }

    // 1.5 API KEYS & MCP
    if (activeSection === 'apikeys') {
      return <ApiKeysPanel />;
    }

    // 2. BILL IMPORT (Matches 账单导入 - Closed-loop CSV Import!)
    if (activeSection === 'import') {
      return (
        <div className="space-y-3">
          <div className="icost-card space-y-3.5 p-4">
            <div>
              <div className="text-[14.5px] font-medium text-[var(--ink)]">
                批量导入 CSV 账单
              </div>
              <div className="mt-0.5 text-[12px] text-[var(--ink-3)]">
                支持 Tally、iCost、微信及支付宝 CSV 文件
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-[13px]">
              <div className="rounded-[10px] bg-[var(--surface-2)] px-3.5 py-2.5">
                <div className="mb-1 text-[11.5px] text-[var(--ink-3)]">目标账本</div>
                <ICostSelect
                  variant="inline"
                  value={importLedgerId || activeLedgers[0]?.id || ''}
                  onChange={setImportLedgerId}
                  className="w-full justify-between text-[13.5px]"
                  options={activeLedgers.map((l) => ({ value: l.id, label: l.name }))}
                />
              </div>

              <div className="rounded-[10px] bg-[var(--surface-2)] px-3.5 py-2.5">
                <div className="mb-1 text-[11.5px] text-[var(--ink-3)]">关联账户</div>
                <ICostSelect
                  variant="inline"
                  align="right"
                  value={importAccountId}
                  onChange={setImportAccountId}
                  className="w-full justify-between text-[13.5px]"
                  options={[
                    { value: '', label: '不扣减账户余额' },
                    ...activeAccounts.map((a) => ({
                      value: a.id,
                      label: `${a.name} (${a.currency})`,
                    })),
                  ]}
                />
              </div>
            </div>

            <label className="pressable flex cursor-pointer flex-col items-center justify-center gap-2 rounded-[12px] border border-dashed border-[var(--border-strong)] bg-[var(--surface-2)]/70 py-8 text-center hover:bg-[var(--surface-2)]">
              <Upload theme="outline" size="24" fill="var(--accent)" strokeWidth={3.2} />
              <span className="text-[14px] font-medium text-[var(--accent)]">
                选择 CSV 文件
              </span>
              <span className="text-[11.5px] text-[var(--ink-3)]">单次最多 500 笔</span>
              <input
                type="file"
                accept=".csv,text/csv,text/plain"
                onChange={handleCsvFileSelect}
                className="hidden"
              />
            </label>
          </div>

          {importRows.length > 0 && (
            <div className="icost-card overflow-hidden">
              <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
                <span className="num text-[13.5px] font-medium">
                  待导入预览（{importRows.length} 笔）
                </span>
                <button
                  type="button"
                  disabled={importing}
                  onClick={handleConfirmImport}
                  className="pressable rounded-[9px] bg-[var(--accent)] px-4 py-1.5 text-[13px] font-medium text-white disabled:opacity-45"
                >
                  {importing ? '导入中…' : `确认导入`}
                </button>
              </div>
              <div className="icost-inset-list text-[13.5px]">
                {importRows.slice(0, 8).map((r, idx) => (
                  <div key={idx} className="flex items-center justify-between px-4 py-2.5">
                    <div className="min-w-0">
                      <div className="truncate font-normal">
                        {r.category_name} {r.note ? `· ${r.note}` : ''}
                      </div>
                      <div className="num text-[11.5px] text-[var(--ink-3)]">
                        {r.date.slice(0, 10)}
                      </div>
                    </div>
                    <span
                      className={`num font-medium ${
                        r.type === 'income' ? 'text-[var(--icost-green)]' : 'text-[var(--ink)]'
                      }`}
                    >
                      {r.type === 'income' ? '+' : '-'}
                      {formatMoney(r.amount_cents, r.currency)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      );
    }

    // 3. BILL EXPORT (Matches 账单导出)
    if (activeSection === 'export') {
      return (
        <div className="space-y-3">
          <div className="icost-card space-y-3.5 p-4">
            <div className="icost-seg grid grid-cols-2 text-[13px]">
              <button
                type="button"
                onClick={() => setExportScope('month')}
                className={`py-1.5 ${exportScope === 'month' ? 'icost-seg-active' : 'text-[var(--ink-2)]'}`}
              >
                按月导出
              </button>
              <button
                type="button"
                onClick={() => setExportScope('all')}
                className={`py-1.5 ${exportScope === 'all' ? 'icost-seg-active' : 'text-[var(--ink-2)]'}`}
              >
                全部流水
              </button>
            </div>

            {exportScope === 'month' && (
              <div className="flex items-center justify-between rounded-[10px] bg-[var(--surface-2)] px-4 py-2.5 text-[14px]">
                <span className="text-[var(--ink-2)]">导出月份</span>
                <MonthPickerButton value={exportMonth} onChange={setExportMonth} />
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                const url =
                  exportScope === 'month'
                    ? `/api/orgs/${activeOrgId}/export.csv?month=${encodeURIComponent(exportMonth)}`
                    : `/api/orgs/${activeOrgId}/export.csv`;
                window.location.href = url;
              }}
              className="pressable flex w-full items-center justify-center gap-2 rounded-[12px] bg-[var(--accent)] py-2.5 text-[14px] font-medium text-white"
            >
              <Download theme="outline" size="16" strokeWidth={3.5} />
              导出 CSV 表格
            </button>
          </div>
        </div>
      );
    }

    // 4. REIMBURSEMENT SETTINGS (1-to-1 Pixel Match to real iCost 报销设置!)
    if (activeSection === 'reimburse') {
      return (
        <div className="space-y-3">
          <div className="icost-card icost-inset-list overflow-hidden">
            <ToggleRow
              title="开启报销"
              subtitle="开启后，可以标记以及报销账单"
              checked={reimbursePrefs.enabled}
              onChange={(v) => updateReimbursePrefs({ enabled: v })}
            />
            <ToggleRow
              title="显示报销入账"
              checked={reimbursePrefs.showPayout}
              onChange={(v) => updateReimbursePrefs({ showPayout: v })}
            />
          </div>

          <div className="icost-card overflow-hidden">
            <ToggleRow
              title="待报销统计全部账单"
              checked={reimbursePrefs.allBooks}
              onChange={(v) => updateReimbursePrefs({ allBooks: v })}
            />
          </div>

          <button
            type="button"
            onClick={() => onNavigate('assets', 'reimburse')}
            className="icost-card hover-row pressable flex w-full items-center justify-between px-4 py-3.5 text-left"
          >
            <span className="text-[14.5px] font-normal text-[var(--ink)]">报销管理</span>
            <span className="flex items-center gap-2 text-[13px] text-[var(--ink-3)]">
              {pendingReimbursementCount > 0 && (
                <span className="num rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--accent)]">
                  {pendingReimbursementCount} 笔待核销
                </span>
              )}
              <Right theme="outline" size="13" fill="#C7C7CC" strokeWidth={3.6} />
            </span>
          </button>
        </div>
      );
    }

    // 5. BUDGET MANAGEMENT (Closed-loop per-ledger budget settings)
    if (activeSection === 'budget') {
      return (
        <div className="space-y-3">
          <div className="icost-card icost-inset-list overflow-hidden">
            {activeLedgers.map((l) => (
              <div key={l.id} className="flex items-center justify-between gap-3 px-4 py-3.5">
                <div className="min-w-0">
                  <div className="truncate text-[14.5px] font-normal text-[var(--ink)]">{l.name}</div>
                  <div className="num mt-0.5 text-[12px] text-[var(--ink-3)]">
                    月预算 {formatMoney(l.monthly_budget_cents, org.base_currency)}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <input
                    disabled={!isAdmin}
                    type="number"
                    step="any"
                    inputMode="decimal"
                    value={budgetDrafts[l.id] ?? ''}
                    onChange={(e) =>
                      setBudgetDrafts((prev) => ({ ...prev, [l.id]: e.target.value }))
                    }
                    placeholder="0"
                    className="num w-28 rounded-[9px] bg-[var(--surface-2)] px-3 py-1.5 text-right text-[14px] font-medium outline-none disabled:opacity-60"
                  />
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => handleSaveLedgerBudget(l.id)}
                      className="pressable rounded-[9px] bg-[var(--accent)] px-3.5 py-1.5 text-[13px] font-medium text-white"
                    >
                      保存
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      );
    }

    // 6. TAG MANAGEMENT (Closed-loop custom tags!)
    if (activeSection === 'tags') {
      return (
        <div className="space-y-3.5">
          <div className="icost-card p-4">
            {tags.length === 0 ? (
              <div className="py-8 text-center text-[13px] text-[var(--ink-3)]">
                暂无标签，添加后记账时可直接点选归类
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {tags.map((t) => (
                  <span
                    key={t.id}
                    className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-medium text-white"
                    style={{ backgroundColor: t.color }}
                  >
                    #{t.name}
                    <button
                      type="button"
                      onClick={async () => {
                        await api.delete(`/api/orgs/${activeOrgId}/tags/${t.id}`);
                        await refetchOrg();
                      }}
                      className="ml-0.5 opacity-80 hover:opacity-100"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <form onSubmit={handleCreateTag} className="icost-card space-y-3 p-4">
            <input
              required
              value={newTagName}
              onChange={(e) => setNewTagName(e.target.value)}
              placeholder="新建标签（如：出差、团建、必需品）"
              className="w-full rounded-[10px] bg-[var(--surface-2)] px-3 py-2.5 text-[14px] outline-none"
            />
            <div className="flex flex-wrap gap-2">
              {PICKABLE_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setNewTagColor(c)}
                  className={`h-6 w-6 rounded-full ${
                    newTagColor === c ? 'ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--surface)]' : ''
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
            <button
              type="submit"
              className="pressable w-full rounded-[12px] bg-[var(--accent)] py-2.5 text-[14px] font-semibold text-white"
            >
              添加标签
            </button>
          </form>
        </div>
      );
    }

    // 7. TEMPLATES (Closed-loop Quick-Record Templates!)
    if (activeSection === 'templates') {
      const catList = categories.filter((c) => c.type === tplType && !c.is_archived);
      return (
        <div className="space-y-3.5">
          <div className="icost-card icost-inset-list-avatar overflow-hidden">
            {templates.length === 0 ? (
              <div className="py-10 text-center text-[13px] text-[var(--ink-3)]">
                暂无记账模板（例如「工作日午餐 ¥35」「服务器月费」），创建后一键记账
              </div>
            ) : (
              templates.map((tpl) => {
                const cat = categories.find((c) => c.id === tpl.category_id);
                return (
                  <div key={tpl.id} className="flex items-center justify-between gap-2 px-4 py-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white"
                        style={{ backgroundColor: cat?.color || '#DF6E5B' }}
                      >
                        <DynamicIcon name={cat?.icon || 'tag'} className="h-[16px] w-[16px]" />
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-[14px] font-semibold">{tpl.name}</div>
                        <div className="num text-[12px] text-[var(--ink-3)]">
                          {tpl.amount_cents > 0 ? formatMoney(tpl.amount_cents, tpl.currency) : '自定义金额'}
                          {tpl.note ? ` · ${tpl.note}` : ''}
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onUseTemplate(tpl)}
                        className="pressable rounded-[8px] bg-[var(--accent-soft)] px-2.5 py-1 text-[12px] font-semibold text-[var(--accent)]"
                      >
                        立即记一笔
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.delete(`/api/orgs/${activeOrgId}/templates/${tpl.id}`);
                          await refetchOrg();
                        }}
                        className="text-[var(--icost-coral)]"
                      >
                        <Delete theme="outline" size="15" strokeWidth={3.2} />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <form onSubmit={handleCreateTemplate} className="icost-card space-y-2.5 p-4">
            <div className="icost-seg grid grid-cols-2 text-[12.5px]">
              <button
                type="button"
                onClick={() => setTplType('expense')}
                className={`py-1 ${tplType === 'expense' ? 'icost-seg-active' : 'text-[var(--ink-2)]'}`}
              >
                支出模板
              </button>
              <button
                type="button"
                onClick={() => setTplType('income')}
                className={`py-1 ${tplType === 'income' ? 'icost-seg-active' : 'text-[var(--ink-2)]'}`}
              >
                收入模板
              </button>
            </div>
            <div className="flex gap-2">
              <input
                required
                value={tplName}
                onChange={(e) => setTplName(e.target.value)}
                placeholder="模板名（如：日常午饭）"
                className="flex-1 rounded-[10px] bg-[var(--surface-2)] px-3 py-2 text-[14px] outline-none"
              />
              <input
                type="number"
                step="any"
                inputMode="decimal"
                value={tplAmount}
                onChange={(e) => setTplAmount(e.target.value)}
                placeholder="默认金额"
                className="num w-24 rounded-[10px] bg-[var(--surface-2)] px-3 py-2 text-[14px] outline-none"
              />
            </div>
            <div className="flex gap-2">
              <div className="flex-1">
                <ICostSelect
                  variant="field"
                  value={tplCatId || catList[0]?.id || ''}
                  onChange={setTplCatId}
                  searchable
                  options={catList.map((c) => ({ value: c.id, label: c.name }))}
                />
              </div>
              <input
                value={tplNote}
                onChange={(e) => setTplNote(e.target.value)}
                placeholder="默认备注（选填）"
                className="flex-1 rounded-[10px] bg-[var(--surface-2)] px-3 py-2 text-[13px] outline-none"
              />
            </div>
            <button
              type="submit"
              className="pressable w-full rounded-[12px] bg-[var(--accent)] py-2.5 text-[14px] font-semibold text-white"
            >
              添加模板
            </button>
          </form>
        </div>
      );
    }

    // 8. CATEGORIES (Exact iCost List + Floating '+' Editor Modal!)
    if (activeSection === 'categories') {
      return (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="icost-seg grid w-[200px] grid-cols-2 text-[13px]">
              <button
                type="button"
                onClick={() => setCatManageType('expense')}
                className={`py-1.5 ${catManageType === 'expense' ? 'icost-seg-active' : 'text-[var(--ink-2)]'}`}
              >
                支出分类
              </button>
              <button
                type="button"
                onClick={() => setCatManageType('income')}
                className={`py-1.5 ${catManageType === 'income' ? 'icost-seg-active' : 'text-[var(--ink-2)]'}`}
              >
                收入分类
              </button>
            </div>
            {canManageCategories && (
              <button
                type="button"
                onClick={() => {
                  setEditingCategory(null);
                  setEditingParentCategory(null);
                  setCatEditorOpen(true);
                }}
                aria-label="添加分类"
                className="pressable flex h-8 w-8 items-center justify-center rounded-full bg-[var(--surface)] text-[var(--ink)] shadow-[0_1px_4px_rgba(0,0,0,0.06)] hover:text-[var(--accent)]"
              >
                <Plus theme="outline" size="16" strokeWidth={3.4} />
              </button>
            )}
          </div>

          <CategoryListBody
            catType={catManageType}
            categories={categories}
            canManage={canManageCategories}
            onAddSub={(parent) => {
              setEditingCategory(null);
              setEditingParentCategory(parent);
              setCatEditorOpen(true);
            }}
            onEdit={(cat, parent) => {
              setEditingCategory(cat);
              setEditingParentCategory(parent ?? null);
              setCatEditorOpen(true);
            }}
            onArchive={async (cat) => {
              await api.patch(`/api/orgs/${activeOrgId}/categories/${cat.id}`, { is_archived: 1 });
              await refetchOrg();
              toast(`已删除「${cat.name}」`, 'success');
            }}
            onRestore={async (cat) => {
              await api.patch(`/api/orgs/${activeOrgId}/categories/${cat.id}`, { is_archived: 0 });
              await refetchOrg();
              toast(`已恢复「${cat.name}」`, 'success');
            }}
          />
        </div>
      );
    }

    // 9. GROUP / PERSONAL BOOK SETTINGS
    if (activeSection === 'org') {
      return (
        <form onSubmit={handleSaveOrg} className="space-y-3.5">
          {/* Quick Avatar & Name Card */}
          <div className="icost-card flex items-center justify-between gap-3 px-4 py-3.5">
            <div className="flex min-w-0 items-center gap-3">
              <GroupAvatar
                org={org}
                userColor={user?.avatar_color}
                userName={user?.name}
                userAvatarUrl={user?.avatar_url}
                size="lg"
              />
              <div className="min-w-0">
                <div className="truncate text-[15px] font-semibold text-[var(--ink)]">
                  {isPersonal ? user?.name : org.name}
                </div>
                <div className="mt-0.5 text-[12px] text-[var(--ink-3)]">
                  {isPersonal ? '自定义个人头像与昵称' : '自定义分组头像与名称'}
                </div>
              </div>
            </div>
            {(isPersonal || isAdmin) && (
              <button
                type="button"
                onClick={() => (isPersonal ? setProfileModalOpen(true) : setGroupModalOpen(true))}
                className="pressable shrink-0 rounded-[9px] bg-[var(--accent-soft)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--accent)]"
              >
                修改头像
              </button>
            )}
          </div>

          <div className="icost-card icost-inset-list overflow-hidden text-[14.5px]">
            <div className="flex items-center px-4 py-3.5">
              <span className="w-28 text-[var(--ink-2)]">
                {isPersonal ? '个人账本名称' : '分组名称'}
              </span>
              <input
                disabled={!isAdmin}
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                className="flex-1 bg-transparent text-right font-medium outline-none disabled:opacity-60"
              />
            </div>
            <div className="flex items-center justify-between px-4 py-3">
              <span className="w-28 text-[var(--ink-2)]">本位币</span>
              <ICostSelect
                variant="inline"
                align="right"
                disabled={!isAdmin}
                value={orgBaseCurrency}
                onChange={setOrgBaseCurrency}
                menuWidth={210}
                options={CURRENCIES.map((c) => ({
                  value: c.code,
                  label: `${c.code} · ${c.name}`,
                  badge: c.symbol,
                }))}
              />
            </div>
            {!isPersonal && (
              <ToggleRow
                title="普通成员可见资产余额"
                checked={allowViewAssets}
                disabled={!isAdmin}
                onChange={setAllowViewAssets}
              />
            )}
          </div>
          {isAdmin && (
            <button
              type="submit"
              className="pressable w-full rounded-[12px] bg-[var(--accent)] py-2.5 text-[14px] font-semibold text-white"
            >
              保存更改
            </button>
          )}

          {!isPersonal && (
            <div className="pt-2">
              {isOwner ? (
                <button
                  type="button"
                  onClick={() => setConfirmState({ kind: 'delete_org' })}
                  className="icost-card hover-row pressable flex w-full items-center justify-center gap-2 py-3.5 text-[14.5px] font-medium text-[var(--icost-coral-bright)]"
                >
                  <Delete theme="outline" size="15" strokeWidth={3.4} />
                  删除分组
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmState({ kind: 'leave_org' })}
                  className="icost-card hover-row pressable flex w-full items-center justify-center gap-2 py-3.5 text-[14.5px] font-medium text-[var(--icost-coral-bright)]"
                >
                  <Logout theme="outline" size="15" strokeWidth={3.4} />
                  退出分组
                </button>
              )}
            </div>
          )}
        </form>
      );
    }

    // 10. MEMBERS & INVITES (Group mode: includes direct pull from Friends!)
    if (activeSection === 'members') {
      return (
        <div className="space-y-3.5">
          <div className="icost-card icost-inset-list-avatar overflow-hidden">
            {members.map((m) => (
              <div key={m.user_id} className="flex items-center justify-between px-4 py-3">
                <div className="flex items-center gap-3">
                  <UserAvatar
                    name={m.nickname || m.name}
                    avatarColor={m.avatar_color}
                    avatarUrl={m.avatar_url}
                    size="md"
                  />
                  <div>
                    <div className="text-[14px] font-semibold">
                      {m.nickname || m.name}
                      {m.user_id === user?.id && (
                        <span className="ml-1.5 rounded bg-[var(--accent-soft)] px-1.5 py-[1px] text-[10.5px] font-medium text-[var(--accent)]">
                          我
                        </span>
                      )}
                    </div>
                    <div className="text-[12px] text-[var(--ink-3)]">{m.email}</div>
                  </div>
                </div>
                {isAdmin && m.role !== 'owner' && m.user_id !== user?.id && (isOwner || m.role !== 'admin') ? (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <ICostSelect
                      variant="pill"
                      align="right"
                      value={m.role}
                      onChange={async (nextRole) => {
                        try {
                          await api.patch(`/api/orgs/${activeOrgId}/members/${m.user_id}`, {
                            role: nextRole,
                          });
                          await refetchOrg();
                          toast('角色已更新', 'success');
                        } catch (err) {
                          toast((err as Error).message, 'error');
                        }
                      }}
                      menuWidth={130}
                      options={[
                        { value: 'admin', label: '管理员' },
                        { value: 'member', label: '成员' },
                        { value: 'viewer', label: '只读' },
                      ]}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmState({
                          kind: 'remove_member',
                          userId: m.user_id,
                          name: m.nickname || m.name,
                        })
                      }
                      className="pressable rounded-[8px] bg-[var(--icost-coral)]/10 px-2.5 py-1 text-[12px] font-medium text-[var(--icost-coral-bright)] hover:bg-[var(--icost-coral)]/18"
                    >
                      移出
                    </button>
                  </div>
                ) : (
                  <span
                    className={`rounded-md px-2 py-0.5 text-[12px] font-medium ${
                      m.role === 'owner'
                        ? 'bg-[var(--brand-soft)] text-[var(--brand)]'
                        : 'bg-[var(--surface-2)] text-[var(--ink-2)]'
                    }`}
                  >
                    {ROLE_LABELS[m.role]}
                  </span>
                )}
              </div>
            ))}
          </div>

          {!isPersonal && isAdmin && invitableFriends.length > 0 && (
            <div className="icost-card space-y-2.5 p-4">
              <div className="text-[13px] font-semibold text-[var(--ink)]">从好友直接拉入本分组</div>
              <div className="flex flex-wrap gap-2">
                {invitableFriends.map((f) => (
                  <button
                    key={f.user_id}
                    type="button"
                    onClick={async () => {
                      await api.post(`/api/orgs/${activeOrgId}/members/add-friends`, {
                        user_ids: [f.user_id],
                      });
                      await Promise.all([refetchOrg(), refetchAuth()]);
                      toast(`已拉入 ${f.name}`, 'success');
                    }}
                    className="pressable inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-2)] py-1 pr-3 pl-1.5 text-[12.5px] font-medium text-[var(--ink)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                  >
                    <UserAvatar
                      name={f.name}
                      avatarColor={f.avatar_color}
                      avatarUrl={f.avatar_url}
                      size="xs"
                    />
                    + {f.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {!isPersonal && isAdmin && (
            <div className="icost-card space-y-3 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <ICostSelect
                  variant="pill"
                  value={inviteRole}
                  onChange={(v) => setInviteRole(v as 'admin' | 'member' | 'viewer')}
                  className="py-2"
                  menuWidth={150}
                  options={[
                    { value: 'member', label: '成员权限' },
                    { value: 'admin', label: '管理员权限' },
                    { value: 'viewer', label: '只读权限' },
                  ]}
                />
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={inviteMaxUses}
                  onChange={(e) => setInviteMaxUses(e.target.value)}
                  className="num w-20 rounded-[10px] bg-[var(--surface-2)] px-3 py-2 text-[13px] outline-none"
                  title="可用次数"
                />
                <button
                  type="button"
                  onClick={handleCreateInvite}
                  className="pressable ml-auto flex items-center gap-1 rounded-[10px] bg-[var(--accent)] px-4 py-2 text-[13px] font-semibold text-white"
                >
                  <Plus theme="outline" size="14" strokeWidth={3.6} />
                  生成邀请链接
                </button>
              </div>

              {(invitesData?.invites ?? []).length > 0 && (
                <div className="divide-y divide-[var(--border)] border-t border-[var(--border)] pt-2">
                  {invitesData!.invites.map((inv) => {
                    const url = `${window.location.origin}/invite/${inv.token}`;
                    return (
                      <div
                        key={inv.id}
                        className="flex items-center justify-between gap-2 py-2.5 text-[13px]"
                      >
                        <div className="min-w-0">
                          <div className="num truncate font-medium text-[var(--ink)]">
                            /invite/{inv.token.slice(0, 12)}…
                          </div>
                          <div className="num text-[11.5px] text-[var(--ink-3)]">
                            {ROLE_LABELS[inv.role]} · 已用 {inv.used_count}/{inv.max_uses} · 有效期至{' '}
                            {inv.expires_at.slice(0, 10)}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              await navigator.clipboard?.writeText(url);
                              toast('已复制链接', 'success');
                            }}
                            className="pressable flex h-8 w-8 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--accent)]"
                          >
                            <Copy theme="outline" size="14" strokeWidth={3.4} />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await api.delete(`/api/orgs/${activeOrgId}/invites/${inv.id}`);
                              await refetchInvites();
                              toast('已撤销', 'success');
                            }}
                            className="pressable flex h-8 w-8 items-center justify-center rounded-full bg-[var(--icost-coral)]/12 text-[var(--icost-coral)]"
                          >
                            <Delete theme="outline" size="14" strokeWidth={3.4} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {!isPersonal && !isOwner && (
            <button
              type="button"
              onClick={() => setConfirmState({ kind: 'leave_org' })}
              className="icost-card hover-row pressable flex w-full items-center justify-center gap-2 py-3.5 text-[14.5px] font-medium text-[var(--icost-coral-bright)]"
            >
              <Logout theme="outline" size="15" strokeWidth={3.4} />
              退出该分组
            </button>
          )}
        </div>
      );
    }

    // 11. LEDGERS
    if (activeSection === 'ledgers') {
      return (
        <div className="space-y-3.5">
          <div className="icost-card icost-inset-list-avatar overflow-hidden">
            {ledgers.map((l) => (
              <div key={l.id} className="flex items-center justify-between px-4 py-3">
                <div className="flex items-center gap-3">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--icost-amber)] text-white">
                    <NotebookOne theme="outline" size="16" strokeWidth={3.4} />
                  </span>
                  <div>
                    <div className="text-[14px] font-semibold">
                      {l.name}
                      {l.is_archived ? (
                        <span className="ml-2 text-[11px] font-normal text-[var(--ink-3)]">已归档</span>
                      ) : null}
                    </div>
                    <div className="num text-[12px] text-[var(--ink-3)]">
                      {l.monthly_budget_cents > 0
                        ? `月预算 ${formatMoney(l.monthly_budget_cents, org.base_currency)}`
                        : '未设预算'}
                    </div>
                  </div>
                </div>
                {isAdmin && !l.is_default && (
                  <button
                    type="button"
                    onClick={async () => {
                      await api.patch(`/api/orgs/${activeOrgId}/ledgers/${l.id}`, {
                        is_archived: l.is_archived ? 0 : 1,
                      });
                      await refetchOrg();
                    }}
                    className="text-[12.5px] font-medium text-[var(--accent)]"
                  >
                    {l.is_archived ? '启用' : '归档'}
                  </button>
                )}
              </div>
            ))}
          </div>

          {isAdmin && (
            <form onSubmit={handleCreateLedger} className="icost-card space-y-3 p-4">
              <div className="flex gap-2">
                <input
                  required
                  value={newLedgerName}
                  onChange={(e) => setNewLedgerName(e.target.value)}
                  placeholder="新账本名称（如：旅行账本 / 装修账本）"
                  className="flex-1 rounded-[10px] bg-[var(--surface-2)] px-3 py-2 text-[14px] outline-none"
                />
                <input
                  type="number"
                  inputMode="decimal"
                  value={newLedgerBudget}
                  onChange={(e) => setNewLedgerBudget(e.target.value)}
                  placeholder="月预算"
                  className="num w-28 rounded-[10px] bg-[var(--surface-2)] px-3 py-2 text-[14px] outline-none"
                />
              </div>
              <button
                type="submit"
                className="pressable w-full rounded-[12px] bg-[var(--accent)] py-2.5 text-[14px] font-semibold text-white"
              >
                添加账本
              </button>
            </form>
          )}
        </div>
      );
    }

    // 12. EXCHANGE RATES (Real-time market rates + optional manual override)
    if (activeSection === 'rates') {
      const customSet = new Set(ratesMeta?.custom_currencies ?? []);
      const fetchedLabel = ratesMeta?.fetched_at
        ? new Date(ratesMeta.fetched_at).toLocaleString('zh-CN', {
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          })
        : null;
      return (
        <div className="space-y-3.5">
          {/* Real-time status & instant sync bar */}
          <div className="icost-card flex items-center justify-between gap-3 px-4 py-3.5">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[14.5px] font-medium text-[var(--ink)]">
                <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--icost-green)]" />
                <span>实时市场汇率</span>
                {customSet.size > 0 && (
                  <span className="rounded-full bg-[var(--brand-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--brand)]">
                    {customSet.size} 项自定义
                  </span>
                )}
              </div>
              <div className="num mt-0.5 truncate text-[12px] text-[var(--ink-3)]">
                {fetchedLabel ? `同步于 ${fetchedLabel}` : '自动实时同步'}
                {ratesMeta?.source && ratesMeta.source !== 'fallback'
                  ? ` · ${ratesMeta.source}`
                  : ''}
              </div>
            </div>
            {canManageCategories && (
              <button
                type="button"
                disabled={syncingRates}
                onClick={handleSyncLiveRates}
                className="pressable inline-flex shrink-0 items-center gap-1.5 rounded-[10px] bg-[var(--accent-soft)] px-3 py-1.5 text-[13px] font-medium text-[var(--accent)] disabled:opacity-50"
              >
                <Refresh
                  theme="outline"
                  size="13"
                  strokeWidth={3.5}
                  className={syncingRates ? 'animate-spin' : ''}
                />
                {syncingRates ? '刷新中…' : customSet.size > 0 ? '恢复实时汇率' : '刷新汇率'}
              </button>
            )}
          </div>

          <div className="icost-card icost-inset-list overflow-hidden">
            {CURRENCIES.filter((c) => c.code !== org.base_currency).map((cur) => {
              const isCustom = customSet.has(cur.code);
              return (
                <div key={cur.code} className="flex items-center justify-between px-4 py-3 text-[14px]">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="num truncate">
                      1 {cur.code} ({cur.name}) → {org.base_currency}
                    </span>
                    {isCustom && (
                      <span className="shrink-0 rounded bg-[var(--brand-soft)] px-1.5 py-[1px] text-[10.5px] font-medium text-[var(--brand)]">
                        自定义
                      </span>
                    )}
                  </div>
                  <input
                    disabled={!isAdmin}
                    type="number"
                    step="any"
                    inputMode="decimal"
                    value={rateDrafts[cur.code] ?? ''}
                    onChange={(e) =>
                      setRateDrafts((prev) => ({ ...prev, [cur.code]: e.target.value }))
                    }
                    className="num w-28 shrink-0 rounded-[8px] bg-[var(--surface-2)] px-2.5 py-1 text-right font-semibold outline-none disabled:opacity-60"
                  />
                </div>
              );
            })}
          </div>
          {isAdmin && (
            <button
              type="button"
              onClick={handleSaveRates}
              className="pressable w-full rounded-[12px] bg-[var(--accent)] py-2.5 text-[14px] font-semibold text-white"
            >
              保存自定义汇率
            </button>
          )}
        </div>
      );
    }

    // 13. RECURRING
    if (activeSection === 'recurring') {
      return (
        <div className="space-y-3.5">
          {isAdmin && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={async () => {
                  const res = await api.post<{ generated: number }>(
                    `/api/orgs/${activeOrgId}/recurring/run`
                  );
                  await refetchRecurring();
                  queryClient.invalidateQueries({ queryKey: ['transactions', activeOrgId] });
                  queryClient.invalidateQueries({ queryKey: ['stats', activeOrgId] });
                  queryClient.invalidateQueries({ queryKey: ['bootstrap', activeOrgId] });
                  queryClient.invalidateQueries({ queryKey: ['clearing', activeOrgId] });
                  toast(res.generated > 0 ? `已执行 ${res.generated} 笔周期入账` : '暂无到期规则', 'success');
                }}
                className="pressable inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--accent-soft)] px-3 py-1.5 text-[13px] font-medium text-[var(--accent)]"
              >
                <Play theme="outline" size="14" strokeWidth={3.5} />
                立即检查执行
              </button>
            </div>
          )}

          <div className="icost-card icost-inset-list overflow-hidden">
            {(recurringData?.rules ?? []).length === 0 ? (
              <div className="py-10 text-center text-[13.5px] text-[var(--ink-3)]">暂无周期规则</div>
            ) : (
              recurringData!.rules.map((r) => (
                <div key={r.id} className="flex items-center justify-between px-4 py-3">
                  <div>
                    <div className="text-[14px] font-semibold">{r.name}</div>
                    <div className="num text-[12px] text-[var(--ink-3)]">
                      {formatMoney(r.amount_cents, r.currency)} · 下次 {r.next_run_date}
                    </div>
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={async () => {
                        await api.delete(`/api/orgs/${activeOrgId}/recurring/${r.id}`);
                        await refetchRecurring();
                      }}
                      className="text-[var(--icost-coral)]"
                    >
                      <Delete theme="outline" size="15" strokeWidth={3.2} />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>

          {isAdmin && (
            <form onSubmit={handleCreateRecurring} className="icost-card space-y-2.5 p-4">
              <div className="flex gap-2">
                <input
                  required
                  value={recName}
                  onChange={(e) => setRecName(e.target.value)}
                  placeholder="如：服务器续费 / 房租 / 会员订阅"
                  className="flex-1 rounded-[10px] bg-[var(--surface-2)] px-3 py-2 text-[14px] outline-none"
                />
                <input
                  required
                  type="number"
                  step="any"
                  inputMode="decimal"
                  value={recAmount}
                  onChange={(e) => setRecAmount(e.target.value)}
                  placeholder="金额"
                  className="num w-24 rounded-[10px] bg-[var(--surface-2)] px-3 py-2 text-[14px] outline-none"
                />
              </div>
              <div className="flex gap-2">
                <div className="flex-1">
                  <ICostSelect
                    variant="field"
                    value={recFreq}
                    onChange={(v) => setRecFreq(v as 'monthly' | 'weekly' | 'daily' | 'yearly')}
                    options={[
                      { value: 'monthly', label: '每月' },
                      { value: 'weekly', label: '每周' },
                      { value: 'daily', label: '每天' },
                      { value: 'yearly', label: '每年' },
                    ]}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setRecDateModalOpen(true)}
                  className="pressable num flex flex-1 items-center justify-between rounded-[10px] bg-[var(--surface-2)] px-3 py-2 text-[13px] font-medium text-[var(--ink)]"
                >
                  <span>{recDate}</span>
                  <CalendarDot theme="outline" size="14" fill="var(--ink-3)" strokeWidth={3.4} />
                </button>
              </div>
              <DateTimePickerModal
                open={recDateModalOpen}
                onClose={() => setRecDateModalOpen(false)}
                value={recDate}
                includeTime={false}
                onChange={setRecDate}
              />
              <button
                type="submit"
                className="pressable w-full rounded-[12px] bg-[var(--accent)] py-2.5 text-[14px] font-semibold text-white"
              >
                添加周期记账
              </button>
            </form>
          )}
        </div>
      );
    }

    // 14. AUDIT LOGS
    if (activeSection === 'audit') {
      return (
        <div className="icost-card icost-inset-list overflow-hidden">
          {(auditData?.logs ?? []).length === 0 ? (
            <div className="py-12 text-center text-[13.5px] text-[var(--ink-3)]">暂无日志</div>
          ) : (
            auditData!.logs.map((log) => (
              <div key={log.id} className="px-4 py-3">
                <div className="text-[14px] text-[var(--ink)]">{log.summary}</div>
                <div className="num mt-0.5 text-[12px] text-[var(--ink-3)]">
                  {log.actor_name || '成员'} · {log.created_at.replace('T', ' ').slice(0, 16)}
                </div>
              </div>
            ))
          )}
        </div>
      );
    }

    // 15. TRASH
    return (
      <div className="icost-card icost-inset-list overflow-hidden">
        {(trashData?.transactions ?? []).length === 0 ? (
          <div className="py-12 text-center text-[13.5px] text-[var(--ink-3)]">回收站为空</div>
        ) : (
          trashData!.transactions.map((tx) => (
            <div key={tx.id} className="flex items-center justify-between px-4 py-3">
              <div>
                <div className="num text-[14px] font-semibold">
                  {formatMoney(tx.amount_cents, tx.currency)}
                  {tx.note ? ` · ${tx.note}` : ''}
                </div>
                <div className="num text-[12px] text-[var(--ink-3)]">{tx.occurred_at.slice(0, 10)}</div>
              </div>
              {isAdmin && (
                <button
                  type="button"
                  onClick={async () => {
                    await api.post(`/api/orgs/${activeOrgId}/transactions/${tx.id}/restore`);
                    await refetchTrash();
                    queryClient.invalidateQueries({ queryKey: ['transactions', activeOrgId] });
                    queryClient.invalidateQueries({ queryKey: ['stats', activeOrgId] });
                    queryClient.invalidateQueries({ queryKey: ['clearing', activeOrgId] });
                    queryClient.invalidateQueries({ queryKey: ['bootstrap', activeOrgId] });
                    toast('已恢复', 'success');
                  }}
                  className="pressable rounded-lg bg-[var(--accent-soft)] px-3 py-1 text-[12px] font-semibold text-[var(--accent)]"
                >
                  恢复
                </button>
              )}
            </div>
          ))
        )}
      </div>
    );
  };

  return (
    <div className="flex min-h-full w-full flex-col md:h-full md:overflow-hidden">
      {/* Desktop Full-Bleed Continuous Pure-White Top Header Bar (Exact iCost Settings Layout!) */}
      <header className="hidden h-[46px] shrink-0 items-center border-b border-[var(--border)] bg-[var(--surface)] md:grid md:grid-cols-[46%_54%]">
        <div />
        <div className="flex items-center justify-between px-6">
          <h1 className="text-[15.5px] font-semibold tracking-tight text-[var(--ink)]">
            {activeSection === 'org'
              ? isPersonal
                ? '个人账本设置'
                : '分组设置'
              : SECTION_TITLES[activeSection]}
          </h1>
          {activeSection === 'categories' && canManageCategories && (
            <button
              type="button"
              onClick={() => {
                setEditingCategory(null);
                setEditingParentCategory(null);
                setCatEditorOpen(true);
              }}
              aria-label="添加分类"
              className="pressable flex h-7 w-7 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--ink)] hover:text-[var(--accent)]"
            >
              <Plus theme="outline" size="15" strokeWidth={3.4} />
            </button>
          )}
        </div>
      </header>

      {/* Full-Bleed 2-Pane Split (46% Left / 54% Right, Independent Scroll, ZERO max-w centering voids!) */}
      <div className="flex-1 md:grid md:min-h-0 md:grid-cols-[46%_54%]">
        {/* LEFT SETTINGS MENU PANE */}
        <div
          className={`space-y-3 px-3.5 pt-4 pb-8 md:h-full md:overflow-y-auto md:overscroll-contain md:border-r md:border-[var(--border)] md:px-5 md:pt-5 md:pb-12 ${
            mobileDetailOpen ? 'hidden md:block' : 'block'
          }`}
        >
          {/* Centered iCost User Avatar & Name (Click to edit own avatar & nickname!) */}
          <div className="flex flex-col items-center pt-1 pb-3 text-center">
            <button
              type="button"
              onClick={() => setProfileModalOpen(true)}
              title="点击修改个人头像与昵称"
              className="pressable group flex flex-col items-center"
            >
              <div
                className="relative flex h-[74px] w-[74px] items-center justify-center overflow-hidden rounded-full text-[27px] font-bold text-white shadow-[0_2px_10px_rgba(0,0,0,0.06)] ring-[3px] ring-[var(--surface)]"
                style={{ backgroundColor: user?.avatar_color || '#DF6E5B' }}
              >
                {user?.avatar_url ? (
                  <img
                    src={user.avatar_url}
                    alt={user.name}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="-translate-y-1">{(user?.name || '?').slice(0, 1)}</span>
                )}
                <span className="absolute inset-x-0 bottom-0 bg-black/36 py-[2px] text-center text-[9.5px] font-medium tracking-wide text-white backdrop-blur-[2px]">
                  {isPersonal ? '个人账本' : ROLE_LABELS[org.role || 'member']}
                </span>
              </div>
              <div className="mt-2.5 flex items-center gap-1.5 text-[20px] font-bold tracking-tight text-[var(--ink)]">
                <span>{user?.name}</span>
                <Edit
                  theme="outline"
                  size="14"
                  fill="var(--ink-3)"
                  strokeWidth={3.4}
                  className="opacity-60 transition-opacity group-hover:opacity-100"
                />
              </div>
            </button>
          </div>

          {/* Group 1: Cloud Sync & Developer API / MCP */}
          <div className="icost-card icost-inset-list-icon overflow-hidden">
            <SettingsMenuRow
              icon={<CloudStorage theme="outline" size="14" strokeWidth={3.5} />}
              iconBg="#3A3A3C"
              label="Cloudflare 云同步"
              value={wsConnected ? '已开启' : undefined}
              active={activeSection === 'sync'}
              onClick={() => openSection('sync')}
            />
            <SettingsMenuRow
              icon={<Key theme="outline" size="14" strokeWidth={3.5} />}
              iconBg="#4F46E5"
              label="API 密钥与 MCP"
              active={activeSection === 'apikeys'}
              onClick={() => openSection('apikeys')}
            />
          </div>

          {/* Group 2: Bill Import / Export */}
          <div className="icost-card icost-inset-list-icon overflow-hidden">
            <SettingsMenuRow
              icon={<Upload theme="outline" size="14" strokeWidth={3.5} />}
              iconBg="#6366F1"
              label="账单导入"
              active={activeSection === 'import'}
              onClick={() => openSection('import')}
            />
            <SettingsMenuRow
              icon={<Download theme="outline" size="14" strokeWidth={3.5} />}
              iconBg="#F5BC1C"
              label="账单导出"
              active={activeSection === 'export'}
              onClick={() => openSection('export')}
            />
          </div>

          {/* Group 3: Core iCost Bookkeeping Modules */}
          <div className="icost-card icost-inset-list-icon overflow-hidden">
            <SettingsMenuRow
              icon={<Refresh theme="outline" size="14" strokeWidth={3.5} />}
              iconBg="#2CC25B"
              label="周期管理"
              active={activeSection === 'recurring'}
              onClick={() => openSection('recurring')}
            />
            <SettingsMenuRow
              icon={<ApplicationOne theme="outline" size="14" strokeWidth={3.5} />}
              iconBg="#007DFF"
              label="分类管理"
              value={`${categories.filter((c) => !c.is_archived).length}`}
              active={activeSection === 'categories'}
              onClick={() => openSection('categories')}
            />
            <SettingsMenuRow
              icon={<TagOne theme="outline" size="14" strokeWidth={3.5} />}
              iconBg="#8B5CF6"
              label="标签管理"
              value={tags.length > 0 ? `${tags.length}` : undefined}
              active={activeSection === 'tags'}
              onClick={() => openSection('tags')}
            />
            <SettingsMenuRow
              icon={<ChartPie theme="outline" size="14" strokeWidth={3.5} />}
              iconBg="#F97316"
              label="预算功能"
              active={activeSection === 'budget'}
              onClick={() => openSection('budget')}
            />
            <SettingsMenuRow
              icon={<Bill theme="outline" size="14" strokeWidth={3.5} />}
              iconBg="#3A3A3C"
              label="报销功能"
              active={activeSection === 'reimburse'}
              onClick={() => openSection('reimburse')}
            />
            <SettingsMenuRow
              icon={<World theme="outline" size="14" strokeWidth={3.5} />}
              iconBg="#1890FF"
              label="货币和汇率"
              value={org.base_currency}
              active={activeSection === 'rates'}
              onClick={() => openSection('rates')}
            />
          </div>

          {/* Group 4: Templates, Ledgers, Space & Members */}
          <div className="icost-card icost-inset-list-icon overflow-hidden">
            <SettingsMenuRow
              icon={<DocDetail theme="outline" size="14" strokeWidth={3.5} />}
              iconBg="#EF4444"
              label="模板设置"
              value={templates.length > 0 ? `${templates.length}` : undefined}
              active={activeSection === 'templates'}
              onClick={() => openSection('templates')}
            />
            <SettingsMenuRow
              icon={<NotebookOne theme="outline" size="14" strokeWidth={3.5} />}
              iconBg="#F4A51D"
              label="账本管理"
              value={`${activeLedgers.length} 个`}
              active={activeSection === 'ledgers'}
              onClick={() => openSection('ledgers')}
            />
            <SettingsMenuRow
              icon={<BuildingTwo theme="outline" size="14" strokeWidth={3.5} />}
              iconBg="#3B74F6"
              label={isPersonal ? '个人账本设置' : '分组设置'}
              value={org.name}
              active={activeSection === 'org'}
              onClick={() => openSection('org')}
            />
            {!isPersonal && (
              <SettingsMenuRow
                icon={<Peoples theme="outline" size="14" strokeWidth={3.5} />}
                iconBg="#52BC6C"
                label="成员与邀请"
                value={`${members.length} 人`}
                active={activeSection === 'members'}
                onClick={() => openSection('members')}
              />
            )}
          </div>

          {/* Group 5: Audit & Trash */}
          <div className="icost-card icost-inset-list-icon overflow-hidden">
            <SettingsMenuRow
              icon={<History theme="outline" size="14" strokeWidth={3.5} />}
              iconBg="#64748B"
              label="操作日志"
              active={activeSection === 'audit'}
              onClick={() => openSection('audit')}
            />
            <SettingsMenuRow
              icon={<ExchangeOne theme="outline" size="14" strokeWidth={3.5} />}
              iconBg="#DF6E5B"
              label="回收站"
              active={activeSection === 'trash'}
              onClick={() => openSection('trash')}
            />
          </div>

          {/* Appearance */}
          <div className="icost-card flex items-center justify-between px-4 py-3">
            <span className="text-[14.5px] font-normal text-[var(--ink)]">外观主题</span>
            <div className="icost-seg flex text-[12px]">
              {(
                [
                  { id: 'system', label: '自动' },
                  { id: 'light', label: '浅色' },
                  { id: 'dark', label: '深色' },
                ] as Array<{ id: ThemeMode; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setThemeMode(opt.id)}
                  className={`px-2.5 py-1 ${
                    themeMode === opt.id ? 'icost-seg-active' : 'text-[var(--ink-2)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Logout */}
          <button
            type="button"
            onClick={logout}
            className="icost-card hover-row pressable flex w-full items-center justify-center gap-2 py-3.5 text-[14.5px] font-medium text-[var(--icost-coral-bright)]"
          >
            <Logout theme="outline" size="15" strokeWidth={3.5} />
            退出登录
          </button>
        </div>

        {/* RIGHT DETAIL PANE (100% Full-Width Cards, Independent Scroll!) */}
        <div
          className={`flex-col px-3.5 pt-3.5 pb-8 md:h-full md:overflow-y-auto md:overscroll-contain md:px-6 md:py-5 md:pb-12 ${
            mobileDetailOpen ? 'flex' : 'hidden md:flex'
          }`}
        >
          <div className="mb-3 flex items-center gap-2 md:hidden">
            <button
              type="button"
              onClick={() => {
                setMobileDetailOpen(false);
                try {
                  sessionStorage.setItem('tally_settings_mobile_detail', '0');
                } catch {
                  // ignore
                }
              }}
              className="pressable flex items-center gap-0.5 text-[14px] font-medium text-[var(--accent)]"
            >
              <Left theme="outline" size="16" strokeWidth={3.6} />
              设置
            </button>
            <span className="text-[15.5px] font-semibold text-[var(--ink)]">
              {activeSection === 'org'
                ? isPersonal
                  ? '个人账本设置'
                  : '分组设置'
                : SECTION_TITLES[activeSection]}
            </span>
          </div>
          <div className="w-full">{renderRightPanel()}</div>
        </div>
      </div>

      <UserProfileModal open={profileModalOpen} onClose={() => setProfileModalOpen(false)} />
      <GroupEditModal
        open={groupModalOpen}
        org={org}
        onClose={() => setGroupModalOpen(false)}
      />
      <CategoryEditorModal
        open={catEditorOpen}
        catType={catManageType}
        parentCategory={editingParentCategory}
        editingCategory={editingCategory}
        onClose={() => {
          setCatEditorOpen(false);
          setEditingCategory(null);
          setEditingParentCategory(null);
        }}
      />
      <ConfirmActionModal
        open={Boolean(confirmState)}
        loading={confirmLoading}
        title={
          confirmState?.kind === 'delete_org'
            ? `删除分组「${org.name}」？`
            : confirmState?.kind === 'leave_org'
              ? `退出分组「${org.name}」？`
              : confirmState?.kind === 'remove_member'
                ? `移出成员「${confirmState.name}」？`
                : ''
        }
        description={
          confirmState?.kind === 'delete_org'
            ? '删除后该分组内的所有账本、账单流水、账户与成员关系将被永久清除，且无法恢复。'
            : confirmState?.kind === 'leave_org'
              ? '退出后你将无法再查看或记录该分组账单，如需重新加入需由管理员再次邀请。'
              : '移出后该成员将无法再访问本分组，历史账单记录仍会保留。'
        }
        confirmLabel={
          confirmState?.kind === 'delete_org'
            ? '确认删除'
            : confirmState?.kind === 'leave_org'
              ? '确认退出'
              : '确认移出'
        }
        onConfirm={handleConfirmAction}
        onClose={() => setConfirmState(null)}
      />
    </div>
  );
}

function SettingsMenuRow({
  icon,
  iconBg,
  label,
  value,
  active,
  onClick,
}: {
  icon: React.ReactNode;
  iconBg: string;
  label: string;
  value?: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`pressable flex w-full items-center justify-between px-4 py-[13px] text-left transition-colors ${
        active ? 'md:bg-[#F4F7FC] dark:md:bg-white/[0.06]' : 'hover-row'
      }`}
    >
      <div className="flex min-w-0 items-center gap-3">
        <span
          className="flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-[6px] text-white"
          style={{ backgroundColor: iconBg }}
        >
          {icon}
        </span>
        <span
          className={`truncate text-[14.5px] ${
            active
              ? 'font-medium text-[var(--ink)] md:text-[var(--accent)]'
              : 'font-normal text-[var(--ink)]'
          }`}
        >
          {label}
        </span>
      </div>
      <span className="flex shrink-0 items-center gap-1.5 text-[13px] text-[var(--ink-3)]">
        {value && <span className="num max-w-[120px] truncate">{value}</span>}
        <Right
          theme="outline"
          size="13"
          fill={active ? 'var(--accent)' : '#C7C7CC'}
          strokeWidth={3.6}
        />
      </span>
    </button>
  );
}

/**
 * Exact iCost outlined pill toggle switch matching Screenshot 6!
 */
function ToggleRow({
  title,
  subtitle,
  checked,
  disabled = false,
  onChange,
}: {
  title: string;
  subtitle?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-[13px]">
      <div className="min-w-0">
        <div className="text-[14.5px] font-normal text-[var(--ink)]">{title}</div>
        {subtitle && <div className="mt-0.5 text-[12px] text-[var(--ink-3)]">{subtitle}</div>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-[26px] w-[46px] shrink-0 cursor-pointer items-center rounded-full border-[1.5px] transition-colors duration-200 disabled:opacity-45 ${
          checked
            ? 'border-[var(--accent)] bg-[var(--accent)]'
            : 'border-[#D0D0D6] bg-[#D8D8DE] dark:border-[#4A4A50] dark:bg-[#3A3A3E]'
        }`}
      >
        <span
          className={`inline-block h-[21px] w-[25px] rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.12)] transition-transform duration-200 ${
            checked ? 'translate-x-[17px]' : 'translate-x-[1px]'
          }`}
        />
      </button>
    </div>
  );
}
