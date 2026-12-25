import { Hono, type ExecutionContext as HonoExecutionContext } from 'hono';
import type {
  Account,
  Category,
  ExchangeRateItem,
  Ledger,
  Organization,
  OrgMember,
  Transaction,
} from '@shared/types';
import type { AppVariables, Env } from '../types';
import { requireAuth } from '../lib/auth';

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-03-26', '2024-11-05'];

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

interface InternalCaller {
  (
    method: string,
    path: string,
    body?: unknown
  ): Promise<{ status: number; data: Record<string, unknown> }>;
}

interface SpaceBootstrap {
  organization: Organization;
  members: OrgMember[];
  ledgers: Ledger[];
  accounts: Account[];
  hideBalances: boolean;
  categories: Category[];
  exchangeRates: ExchangeRateItem[];
  ratesMeta?: { source: string; fetched_at: string; custom_currencies: string[] };
  tags?: Array<{ id: string; name: string; color: string }>;
}

const MCP_TOOLS = [
  {
    name: 'list_spaces',
    description:
      'List all Tally bookkeeping spaces (personal book and multi-user groups) accessible to this API key.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'get_space_context',
    description:
      'Fetch ledgers, accounts (with balances), categories (including subcategories), members, tags, and live exchange rates for a space. Call this before recording transactions if you need exact account/category/member names.',
    inputSchema: {
      type: 'object',
      properties: {
        space: {
          type: 'string',
          description:
            'Space org_id or name (e.g. "个人账本" or group name). Defaults to personal space or the only accessible space.',
        },
      },
    },
  },
  {
    name: 'record_transaction',
    description:
      'Record a new expense, income, transfer, or refund in Tally. Accepts human-readable names for space, category, account, and ledger, plus amount in major currency units (e.g. 38.5 for ¥38.50). Automatically applies real-time exchange rates for foreign currencies.',
    inputSchema: {
      type: 'object',
      required: ['amount'],
      properties: {
        space: {
          type: 'string',
          description: 'Space org_id or name. Omit to use personal space (or the only allowed space).',
        },
        type: {
          type: 'string',
          enum: ['expense', 'income', 'transfer', 'refund'],
          description: 'Transaction type (default: expense).',
        },
        amount: {
          type: 'number',
          description: 'Positive amount in major currency units (e.g. 42.5).',
        },
        currency: {
          type: 'string',
          description: '3-letter currency code such as CNY, USD, HKD, JPY, EUR. Defaults to space base currency.',
        },
        exchange_rate: {
          type: 'number',
          description: 'Optional custom rate (1 currency = rate * base_currency). Omit to auto-use live market rate.',
        },
        category: {
          type: 'string',
          description: 'Category name (e.g. "餐饮", "餐饮-奶茶", "交通") or category_id.',
        },
        account: {
          type: 'string',
          description: 'Source account name (e.g. "微信零钱", "支付宝") or account_id.',
        },
        to_account: {
          type: 'string',
          description: 'Destination account name or account_id (for transfer only).',
        },
        ledger: {
          type: 'string',
          description: 'Ledger name or ledger_id (defaults to default ledger).',
        },
        occurred_at: {
          type: 'string',
          description: 'Date/time in YYYY-MM-DD or YYYY-MM-DDTHH:mm:ss format. Defaults to now.',
        },
        note: {
          type: 'string',
          description: 'Transaction note / description.',
        },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional tags.',
        },
        reimburse: {
          type: 'boolean',
          description: 'Set true to mark expense as member advance pending reimbursement.',
        },
        split_members: {
          type: 'array',
          items: { type: 'string' },
          description:
            'For shared group expenses, pass ["all"] or member names/user_ids to split equally.',
        },
        payer: {
          type: 'string',
          description: 'Optional payer member name or user_id (defaults to API key owner).',
        },
      },
    },
  },
  {
    name: 'list_transactions',
    description:
      'List and filter transactions in a space by month, date range, type, keyword, or reimbursement status.',
    inputSchema: {
      type: 'object',
      properties: {
        space: { type: 'string', description: 'Space org_id or name.' },
        month: { type: 'string', description: 'Filter by month in YYYY-MM format (e.g. 2026-12).' },
        from: { type: 'string', description: 'Start date YYYY-MM-DD.' },
        to: { type: 'string', description: 'End date YYYY-MM-DD.' },
        type: { type: 'string', enum: ['expense', 'income', 'transfer', 'refund'] },
        keyword: { type: 'string', description: 'Search keyword in note or tags.' },
        reimbursement_status: { type: 'string', enum: ['pending', 'reimbursed', 'none'] },
        limit: { type: 'number', description: 'Max records to return (default 30, max 100).' },
      },
    },
  },
  {
    name: 'update_transaction',
    description: 'Update an existing transaction (amount, note, category, account, date, tags).',
    inputSchema: {
      type: 'object',
      required: ['transaction_id'],
      properties: {
        space: { type: 'string', description: 'Space org_id or name.' },
        transaction_id: { type: 'string', description: 'ID of the transaction to update.' },
        amount: { type: 'number', description: 'New positive amount in major units.' },
        category: { type: 'string', description: 'New category name or ID.' },
        account: { type: 'string', description: 'New account name or ID.' },
        occurred_at: { type: 'string', description: 'New date/time.' },
        note: { type: 'string', description: 'New note.' },
        tags: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  {
    name: 'delete_transaction',
    description: 'Soft-delete a transaction into the trash (reverses account balance changes).',
    inputSchema: {
      type: 'object',
      required: ['transaction_id'],
      properties: {
        space: { type: 'string', description: 'Space org_id or name.' },
        transaction_id: { type: 'string', description: 'Transaction ID to delete.' },
      },
    },
  },
  {
    name: 'get_stats_summary',
    description:
      'Get monthly or yearly financial statistics: total expense, income, net, budget usage, category breakdown, and member spending.',
    inputSchema: {
      type: 'object',
      properties: {
        space: { type: 'string', description: 'Space org_id or name.' },
        mode: { type: 'string', enum: ['month', 'year'], description: 'Default: month.' },
        month: { type: 'string', description: 'YYYY-MM (when mode=month, defaults to current month).' },
        year: { type: 'string', description: 'YYYY (when mode=year, defaults to current year).' },
      },
    },
  },
  {
    name: 'get_clearing_status',
    description:
      'Get pending reimbursements and minimum-transfer split settlement plan for a multi-user group space.',
    inputSchema: {
      type: 'object',
      properties: {
        space: { type: 'string', description: 'Group org_id or name.' },
      },
    },
  },
  {
    name: 'get_exchange_rates',
    description:
      'Fetch live market exchange rates relative to a base currency, and optionally convert an amount between currencies.',
    inputSchema: {
      type: 'object',
      properties: {
        base: { type: 'string', description: 'Base currency code (default: CNY).' },
        amount: { type: 'number', description: 'Optional amount to convert.' },
        from: { type: 'string', description: 'Source currency code for conversion.' },
        to: { type: 'string', description: 'Target currency code for conversion (defaults to base).' },
        refresh: { type: 'boolean', description: 'Force refresh from live forex providers.' },
      },
    },
  },
  {
    name: 'create_category',
    description: 'Create a new expense or income category (or subcategory under an existing parent category).',
    inputSchema: {
      type: 'object',
      required: ['name', 'type'],
      properties: {
        space: { type: 'string', description: 'Space org_id or name.' },
        type: { type: 'string', enum: ['expense', 'income'] },
        name: { type: 'string', description: 'Category name.' },
        parent_category: { type: 'string', description: 'Optional parent category name or ID.' },
        icon: { type: 'string', description: 'Icon key or emoji:🍕 (default: tag).' },
        color: { type: 'string', description: 'Hex color (default: #DF6E5B for expense, #2EC04F for income).' },
      },
    },
  },
  {
    name: 'create_account',
    description: 'Create a new financial account in a space (requires admin API key permission).',
    inputSchema: {
      type: 'object',
      required: ['name', 'type'],
      properties: {
        space: { type: 'string', description: 'Space org_id or name.' },
        name: { type: 'string', description: 'Account name (e.g. 招行储蓄卡).' },
        type: {
          type: 'string',
          enum: ['cash', 'bank', 'alipay', 'wechat', 'credit', 'investment', 'receivable', 'payable'],
        },
        currency: { type: 'string', description: 'Currency code (defaults to space base currency).' },
        balance: { type: 'number', description: 'Initial balance in major currency units (default 0).' },
        note: { type: 'string' },
      },
    },
  },
];

function centsToAmount(cents: number): number {
  return Number((cents / 100).toFixed(2));
}

function normalizeOccurredAt(input?: string): string {
  const now = new Date();
  if (!input || !input.trim()) {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:00`;
  }
  const s = input.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s}T12:00:00`;
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}$/.test(s)) return s.replace(' ', 'T') + ':00';
  return s.replace(' ', 'T');
}

function matchCategory(
  categories: Category[],
  type: 'expense' | 'income',
  query?: string
): Category | null {
  const pool = categories.filter((c) => !c.is_archived && c.type === type);
  if (pool.length === 0) return null;
  if (!query || !query.trim()) {
    return pool.find((c) => !c.parent_id) || pool[0];
  }
  const q = query.trim().toLowerCase();
  const byId = pool.find((c) => c.id === query.trim());
  if (byId) return byId;

  const byIdMap = new Map(pool.map((c) => [c.id, c]));
  // Handle "父分类-子分类" syntax
  if (q.includes('-') || q.includes('/')) {
    const parts = q.split(/[-/]/).map((p) => p.trim()).filter(Boolean);
    if (parts.length === 2) {
      const sub = pool.find((c) => {
        if (!c.parent_id) return false;
        const parent = byIdMap.get(c.parent_id);
        return (
          parent &&
          parent.name.toLowerCase().includes(parts[0]) &&
          c.name.toLowerCase().includes(parts[1])
        );
      });
      if (sub) return sub;
    }
  }

  const exact = pool.find((c) => c.name.toLowerCase() === q);
  if (exact) return exact;
  const partial = pool.find((c) => c.name.toLowerCase().includes(q) || q.includes(c.name.toLowerCase()));
  return partial || null;
}

function matchAccount(accounts: Account[], query?: string): Account | null {
  const pool = accounts.filter((a) => !a.is_archived);
  if (pool.length === 0) return null;
  if (!query || !query.trim()) return null;
  const q = query.trim().toLowerCase();
  return (
    pool.find((a) => a.id === query.trim()) ||
    pool.find((a) => a.name.toLowerCase() === q) ||
    pool.find((a) => a.name.toLowerCase().includes(q)) ||
    null
  );
}

function matchLedger(ledgers: Ledger[], query?: string): Ledger | null {
  const pool = ledgers.filter((l) => !l.is_archived);
  if (pool.length === 0) return null;
  if (!query || !query.trim()) {
    return pool.find((l) => l.is_default) || pool[0];
  }
  const q = query.trim().toLowerCase();
  return (
    pool.find((l) => l.id === query.trim()) ||
    pool.find((l) => l.name.toLowerCase() === q) ||
    pool.find((l) => l.name.toLowerCase().includes(q)) ||
    pool.find((l) => l.is_default) ||
    pool[0]
  );
}

function matchMember(members: OrgMember[], query: string): OrgMember | null {
  const q = query.trim().toLowerCase();
  return (
    members.find((m) => m.user_id === query.trim()) ||
    members.find((m) => (m.nickname || m.name).toLowerCase() === q || m.name.toLowerCase() === q) ||
    members.find((m) => m.email.toLowerCase() === q) ||
    members.find((m) => (m.nickname || m.name).toLowerCase().includes(q) || m.name.toLowerCase().includes(q)) ||
    null
  );
}

async function resolveSpaceId(callApi: InternalCaller, spaceQuery?: string): Promise<string> {
  const { status, data } = await callApi('GET', '/api/orgs');
  if (status !== 200) {
    throw new Error(String(data.error || '无法获取空间列表'));
  }
  const orgs = (data.organizations as Organization[]) || [];
  if (orgs.length === 0) {
    throw new Error('当前密钥没有可访问的记账空间');
  }
  if (!spaceQuery || !spaceQuery.trim()) {
    const personal = orgs.find((o) => o.kind === 'personal');
    return (personal || orgs[0]).id;
  }
  const q = spaceQuery.trim().toLowerCase();
  const matched =
    orgs.find((o) => o.id === spaceQuery.trim()) ||
    orgs.find((o) => o.name.toLowerCase() === q) ||
    orgs.find((o) => o.name.toLowerCase().includes(q));
  if (!matched) {
    throw new Error(
      `未找到空间「${spaceQuery}」。当前可用空间：${orgs.map((o) => `${o.name}(${o.id})`).join('、')}`
    );
  }
  return matched.id;
}

async function loadBootstrap(callApi: InternalCaller, orgId: string): Promise<SpaceBootstrap> {
  const { status, data } = await callApi('GET', `/api/orgs/${orgId}/bootstrap`);
  if (status !== 200) {
    throw new Error(String(data.error || '无法加载空间上下文'));
  }
  return data as unknown as SpaceBootstrap;
}

async function executeMcpTool(
  toolName: string,
  args: Record<string, unknown>,
  callApi: InternalCaller,
  currentUserId: string
): Promise<unknown> {
  switch (toolName) {
    case 'list_spaces': {
      const { status, data } = await callApi('GET', '/api/orgs');
      if (status !== 200) throw new Error(String(data.error || '获取空间失败'));
      const orgs = (data.organizations as Organization[]) || [];
      return {
        spaces: orgs.map((o) => ({
          org_id: o.id,
          name: o.name,
          kind: o.kind || 'group',
          base_currency: o.base_currency,
          role: o.role,
          member_count: o.member_count || 1,
          ledger_count: o.ledger_count || 1,
        })),
      };
    }

    case 'get_space_context': {
      const orgId = await resolveSpaceId(callApi, args.space as string | undefined);
      const boot = await loadBootstrap(callApi, orgId);
      const catById = new Map(boot.categories.map((c) => [c.id, c]));
      return {
        space: {
          org_id: boot.organization.id,
          name: boot.organization.name,
          kind: boot.organization.kind,
          base_currency: boot.organization.base_currency,
          role: boot.organization.role,
        },
        ledgers: boot.ledgers
          .filter((l) => !l.is_archived)
          .map((l) => ({
            id: l.id,
            name: l.name,
            is_default: Boolean(l.is_default),
            monthly_budget: centsToAmount(l.monthly_budget_cents),
          })),
        accounts: boot.accounts
          .filter((a) => !a.is_archived)
          .map((a) => ({
            id: a.id,
            name: a.name,
            type: a.type,
            currency: a.currency,
            balance: boot.hideBalances ? null : centsToAmount(a.balance_cents),
          })),
        categories: {
          expense: boot.categories
            .filter((c) => !c.is_archived && c.type === 'expense')
            .map((c) => ({
              id: c.id,
              name: c.parent_id ? `${catById.get(c.parent_id)?.name || ''}-${c.name}` : c.name,
            })),
          income: boot.categories
            .filter((c) => !c.is_archived && c.type === 'income')
            .map((c) => ({
              id: c.id,
              name: c.parent_id ? `${catById.get(c.parent_id)?.name || ''}-${c.name}` : c.name,
            })),
        },
        members: boot.members.map((m) => ({
          user_id: m.user_id,
          name: m.nickname || m.name,
          role: m.role,
        })),
        tags: (boot.tags || []).map((t) => t.name),
        exchange_rates_to_base: Object.fromEntries(
          boot.exchangeRates.map((r) => [r.from_currency, r.rate])
        ),
        rates_source: boot.ratesMeta?.source,
      };
    }

    case 'record_transaction': {
      const amount = Number(args.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error('amount 必须是大于 0 的数字');
      }
      const orgId = await resolveSpaceId(callApi, args.space as string | undefined);
      const boot = await loadBootstrap(callApi, orgId);
      const type = (args.type as 'expense' | 'income' | 'transfer' | 'refund') || 'expense';
      const ledger = matchLedger(boot.ledgers, args.ledger as string | undefined);
      if (!ledger) throw new Error('未找到可用账本');

      const currency = String(args.currency || boot.organization.base_currency).toUpperCase();
      let exchangeRate = Number(args.exchange_rate);
      if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
        if (currency === boot.organization.base_currency) {
          exchangeRate = 1;
        } else {
          const found = boot.exchangeRates.find((r) => r.from_currency === currency);
          exchangeRate = found?.rate || 1;
        }
      }

      const category =
        type === 'transfer'
          ? null
          : matchCategory(
              boot.categories,
              type === 'income' ? 'income' : 'expense',
              args.category as string | undefined
            );

      const account = matchAccount(boot.accounts, args.account as string | undefined);
      const toAccount =
        type === 'transfer'
          ? matchAccount(boot.accounts, args.to_account as string | undefined)
          : null;

      if (type === 'transfer' && (!account || !toAccount)) {
        throw new Error('转账必须指定有效的转出账户 (account) 和转入账户 (to_account)');
      }

      const amountCents = Math.round(amount * 100);
      let fundingSource: 'org_account' | 'member_advance' | 'member_split' = 'org_account';
      let splits: Array<{
        user_id: string;
        share_mode: 'equal';
        share_value: number;
        amount_cents: number;
      }> = [];

      const rawSplitMembers = Array.isArray(args.split_members)
        ? (args.split_members as string[])
        : [];
      if (type === 'expense' && rawSplitMembers.length > 0 && boot.organization.kind !== 'personal') {
        fundingSource = 'member_split';
        const targetMembers = rawSplitMembers.some((s) => s.toLowerCase() === 'all')
          ? boot.members
          : rawSplitMembers
              .map((q) => matchMember(boot.members, q))
              .filter((m): m is OrgMember => Boolean(m));
        const uniqueMembers = Array.from(new Map(targetMembers.map((m) => [m.user_id, m])).values());
        if (uniqueMembers.length > 0) {
          const baseEach = Math.floor(amountCents / uniqueMembers.length);
          let rem = amountCents - baseEach * uniqueMembers.length;
          splits = uniqueMembers.map((m) => {
            const extra = rem > 0 ? 1 : 0;
            if (rem > 0) rem--;
            return {
              user_id: m.user_id,
              share_mode: 'equal',
              share_value: 1,
              amount_cents: baseEach + extra,
            };
          });
        }
      } else if (type === 'expense' && args.reimburse === true) {
        fundingSource = 'member_advance';
      }

      const payerMember =
        typeof args.payer === 'string' && args.payer.trim()
          ? matchMember(boot.members, args.payer)
          : null;

      const payload = {
        ledger_id: ledger.id,
        type,
        category_id: category?.id ?? null,
        account_id: account?.id ?? null,
        to_account_id: toAccount?.id ?? null,
        currency,
        amount_cents: amountCents,
        exchange_rate: exchangeRate,
        occurred_at: normalizeOccurredAt(args.occurred_at as string | undefined),
        note: typeof args.note === 'string' ? args.note : '',
        tags: Array.isArray(args.tags) ? args.tags.map(String) : [],
        payer_user_id: payerMember?.user_id || currentUserId,
        funding_source: fundingSource,
        splits,
      };

      const { status, data } = await callApi('POST', `/api/orgs/${orgId}/transactions`, payload);
      if (status !== 201 && status !== 200) {
        throw new Error(String(data.error || '记账失败'));
      }
      const tx = data.transaction as Transaction;
      return {
        ok: true,
        transaction: {
          id: tx.id,
          space: boot.organization.name,
          ledger: ledger.name,
          type: tx.type,
          category: category?.name ?? null,
          account: account?.name ?? null,
          currency: tx.currency,
          amount: centsToAmount(tx.amount_cents),
          base_currency: boot.organization.base_currency,
          base_amount: centsToAmount(tx.base_amount_cents),
          exchange_rate: tx.exchange_rate,
          occurred_at: tx.occurred_at,
          note: tx.note,
          tags: tx.tags,
          funding_source: tx.funding_source,
          reimbursement_status: tx.reimbursement_status,
        },
      };
    }

    case 'list_transactions': {
      const orgId = await resolveSpaceId(callApi, args.space as string | undefined);
      const boot = await loadBootstrap(callApi, orgId);
      const qs = new URLSearchParams();
      if (args.month) qs.set('month', String(args.month));
      if (args.from) qs.set('from', String(args.from));
      if (args.to) qs.set('to', String(args.to));
      if (args.type) qs.set('type', String(args.type));
      if (args.keyword) qs.set('keyword', String(args.keyword));
      if (args.reimbursement_status) qs.set('reimbursementStatus', String(args.reimbursement_status));
      qs.set('limit', String(Math.min(100, Math.max(1, Number(args.limit) || 30))));

      const { status, data } = await callApi('GET', `/api/orgs/${orgId}/transactions?${qs.toString()}`);
      if (status !== 200) throw new Error(String(data.error || '查询流水失败'));

      const catMap = new Map(boot.categories.map((c) => [c.id, c]));
      const accMap = new Map(boot.accounts.map((a) => [a.id, a.name]));
      const memMap = new Map(boot.members.map((m) => [m.user_id, m.nickname || m.name]));
      const txs = (data.transactions as Transaction[]) || [];

      return {
        space: boot.organization.name,
        base_currency: boot.organization.base_currency,
        count: txs.length,
        transactions: txs.map((t) => {
          const cat = t.category_id ? catMap.get(t.category_id) : null;
          const parent = cat?.parent_id ? catMap.get(cat.parent_id) : null;
          return {
            id: t.id,
            type: t.type,
            category: cat ? (parent ? `${parent.name}-${cat.name}` : cat.name) : null,
            account: t.account_id ? accMap.get(t.account_id) || null : null,
            currency: t.currency,
            amount: centsToAmount(t.amount_cents),
            base_amount: centsToAmount(t.base_amount_cents),
            occurred_at: t.occurred_at,
            note: t.note,
            tags: t.tags,
            payer: t.payer_user_id ? memMap.get(t.payer_user_id) || null : null,
            funding_source: t.funding_source,
            reimbursement_status: t.reimbursement_status,
            version: t.version,
          };
        }),
      };
    }

    case 'update_transaction': {
      const txId = String(args.transaction_id || '').trim();
      if (!txId) throw new Error('缺少 transaction_id');
      const orgId = await resolveSpaceId(callApi, args.space as string | undefined);
      const boot = await loadBootstrap(callApi, orgId);

      // Fetch current transaction to get optimistic version
      const listRes = await callApi('GET', `/api/orgs/${orgId}/transactions?limit=200`);
      const existing = ((listRes.data.transactions as Transaction[]) || []).find((t) => t.id === txId);
      if (!existing) throw new Error(`未找到流水 ${txId}`);

      const patchBody: Record<string, unknown> = { version: existing.version };
      if (args.amount !== undefined) {
        const num = Number(args.amount);
        if (!Number.isFinite(num) || num <= 0) throw new Error('amount 必须大于 0');
        patchBody.amount_cents = Math.round(num * 100);
      }
      if (typeof args.category === 'string') {
        const cat = matchCategory(
          boot.categories,
          existing.type === 'income' ? 'income' : 'expense',
          args.category
        );
        if (cat) patchBody.category_id = cat.id;
      }
      if (typeof args.account === 'string') {
        const acc = matchAccount(boot.accounts, args.account);
        if (acc) patchBody.account_id = acc.id;
      }
      if (typeof args.occurred_at === 'string') {
        patchBody.occurred_at = normalizeOccurredAt(args.occurred_at);
      }
      if (typeof args.note === 'string') patchBody.note = args.note;
      if (Array.isArray(args.tags)) patchBody.tags = args.tags.map(String);

      const { status, data } = await callApi(
        'PATCH',
        `/api/orgs/${orgId}/transactions/${txId}`,
        patchBody
      );
      if (status !== 200) throw new Error(String(data.error || '更新失败'));
      return { ok: true, transaction: data.transaction };
    }

    case 'delete_transaction': {
      const txId = String(args.transaction_id || '').trim();
      if (!txId) throw new Error('缺少 transaction_id');
      const orgId = await resolveSpaceId(callApi, args.space as string | undefined);
      const { status, data } = await callApi('DELETE', `/api/orgs/${orgId}/transactions/${txId}`);
      if (status !== 200) throw new Error(String(data.error || '删除失败'));
      return { ok: true, deleted_id: txId };
    }

    case 'get_stats_summary': {
      const orgId = await resolveSpaceId(callApi, args.space as string | undefined);
      const boot = await loadBootstrap(callApi, orgId);
      const mode = args.mode === 'year' ? 'year' : 'month';
      const nowStr = new Date().toISOString();
      const qs = new URLSearchParams({ mode });
      if (mode === 'year') {
        qs.set('year', String(args.year || nowStr.slice(0, 4)));
      } else {
        qs.set('month', String(args.month || nowStr.slice(0, 7)));
      }
      const { status, data } = await callApi('GET', `/api/orgs/${orgId}/stats?${qs.toString()}`);
      if (status !== 200) throw new Error(String(data.error || '获取统计失败'));

      const summary = (data.summary as Record<string, number>) || {};
      const byCategory = (data.byCategory as Array<{ name: string; amount_base_cents: number; percent: number }>) || [];
      const byMember =
        (data.byMember as Array<{ name: string; paid_base_cents: number; count: number }>) || [];
      return {
        space: boot.organization.name,
        base_currency: boot.organization.base_currency,
        period: mode === 'year' ? qs.get('year') : qs.get('month'),
        summary: {
          expense: centsToAmount(summary.expense_base_cents || 0),
          income: centsToAmount(summary.income_base_cents || 0),
          net: centsToAmount(summary.net_base_cents || 0),
          budget: centsToAmount(summary.budget_base_cents || 0),
          tx_count: summary.tx_count || 0,
          pending_reimbursement: centsToAmount(summary.reimburse_pending_base_cents || 0),
        },
        top_categories: byCategory.slice(0, 10).map((c) => ({
          name: c.name,
          amount: centsToAmount(c.amount_base_cents),
          percent: c.percent,
        })),
        by_member: byMember.map((m) => ({
          name: m.name,
          paid: centsToAmount(m.paid_base_cents),
          count: m.count,
        })),
      };
    }

    case 'get_clearing_status': {
      const orgId = await resolveSpaceId(callApi, args.space as string | undefined);
      const boot = await loadBootstrap(callApi, orgId);
      const { status, data } = await callApi('GET', `/api/orgs/${orgId}/clearing`);
      if (status !== 200) throw new Error(String(data.error || '获取清算状态失败'));
      const members =
        (data.members as Array<{
          name: string;
          pending_reimbursement_base_cents: number;
          split_net_base_cents: number;
        }>) || [];
      const transfers =
        (data.transfers as Array<{
          from_name: string;
          to_name: string;
          amount_base_cents: number;
        }>) || [];
      return {
        space: boot.organization.name,
        base_currency: boot.organization.base_currency,
        members: members.map((m) => ({
          name: m.name,
          pending_reimbursement: centsToAmount(m.pending_reimbursement_base_cents),
          split_net_balance: centsToAmount(m.split_net_base_cents),
        })),
        recommended_transfers: transfers.map((t) => ({
          from: t.from_name,
          to: t.to_name,
          amount: centsToAmount(t.amount_base_cents),
        })),
      };
    }

    case 'get_exchange_rates': {
      const base = String(args.base || 'CNY').toUpperCase();
      const refresh = args.refresh ? '1' : '0';
      const { status, data } = await callApi(
        'GET',
        `/api/rates/live?base=${encodeURIComponent(base)}&refresh=${refresh}`
      );
      if (status !== 200) throw new Error(String(data.error || '获取实时汇率失败'));
      const rates = (data.rates as Record<string, number>) || {};
      const out: Record<string, unknown> = {
        base: data.base,
        source: data.source,
        fetched_at: data.fetched_at,
        rates_to_base: rates,
      };
      if (args.amount !== undefined && args.from) {
        const from = String(args.from).toUpperCase();
        const to = String(args.to || base).toUpperCase();
        const fromToBase = from === base ? 1 : rates[from];
        const toToBase = to === base ? 1 : rates[to];
        if (fromToBase && toToBase) {
          const converted = (Number(args.amount) * fromToBase) / toToBase;
          out.conversion = {
            amount: Number(args.amount),
            from,
            to,
            result: Number(converted.toFixed(4)),
            rate: Number((fromToBase / toToBase).toFixed(6)),
          };
        }
      }
      return out;
    }

    case 'create_category': {
      const orgId = await resolveSpaceId(callApi, args.space as string | undefined);
      const boot = await loadBootstrap(callApi, orgId);
      const type = args.type === 'income' ? 'income' : 'expense';
      const parent =
        typeof args.parent_category === 'string' && args.parent_category.trim()
          ? matchCategory(boot.categories, type, args.parent_category)
          : null;
      const { status, data } = await callApi('POST', `/api/orgs/${orgId}/categories`, {
        type,
        name: String(args.name || '').trim(),
        parent_id: parent?.id ?? null,
        icon: typeof args.icon === 'string' && args.icon.trim() ? args.icon.trim() : 'tag',
        color:
          typeof args.color === 'string' && args.color.trim()
            ? args.color.trim()
            : type === 'income'
              ? '#2EC04F'
              : '#DF6E5B',
      });
      if (status !== 201 && status !== 200) throw new Error(String(data.error || '创建分类失败'));
      return { ok: true, category: data.category };
    }

    case 'create_account': {
      const orgId = await resolveSpaceId(callApi, args.space as string | undefined);
      const boot = await loadBootstrap(callApi, orgId);
      const balanceCents = Math.round((Number(args.balance) || 0) * 100);
      const { status, data } = await callApi('POST', `/api/orgs/${orgId}/accounts`, {
        name: String(args.name || '').trim(),
        type: String(args.type || 'bank'),
        currency: String(args.currency || boot.organization.base_currency).toUpperCase(),
        balance_cents: balanceCents,
        note: typeof args.note === 'string' ? args.note : '',
      });
      if (status !== 201 && status !== 200) throw new Error(String(data.error || '创建账户失败'));
      return { ok: true, account: data.account };
    }

    default:
      throw new Error(`未知工具: ${toolName}`);
  }
}

export function createMcpRoutes(
  dispatchInternal: (req: Request, env: Env, ctx?: HonoExecutionContext) => Promise<Response>
) {
  const mcpRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

  // CORS preflight for browser / remote MCP clients
  mcpRoutes.options('/mcp', (c) => {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept, MCP-Protocol-Version',
      },
    });
  });

  // Info response for GET /api/mcp (per Streamable HTTP MCP spec)
  mcpRoutes.get('/mcp', (c) => {
    return c.json(
      {
        name: 'tally-mcp',
        version: '1.0.0',
        transport: 'streamable-http',
        endpoint: '/api/mcp',
        auth: 'Authorization: Bearer tly_live_...',
      },
      200,
      { 'Access-Control-Allow-Origin': '*' }
    );
  });

  // Main MCP Streamable HTTP JSON-RPC 2.0 endpoint
  mcpRoutes.post('/mcp', requireAuth, async (c) => {
    const user = c.get('user');
    const authHeader = c.req.header('Authorization');
    const cookieHeader = c.req.header('Cookie');
    const origin = new URL(c.req.url).origin;

    let execCtx: HonoExecutionContext | undefined;
    try {
      execCtx = c.executionCtx;
    } catch {
      execCtx = undefined;
    }

    const callApi: InternalCaller = async (method, path, body) => {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (authHeader) headers['Authorization'] = authHeader;
      else if (cookieHeader) headers['Cookie'] = cookieHeader;
      if (body !== undefined) headers['Content-Type'] = 'application/json';

      const req = new Request(`${origin}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const res = await dispatchInternal(req, c.env, execCtx);
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return { status: res.status, data };
    };

    const payload = (await c.req.json().catch(() => null)) as JsonRpcRequest | JsonRpcRequest[] | null;
    if (!payload) {
      return c.json(
        { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } },
        400,
        { 'Access-Control-Allow-Origin': '*' }
      );
    }

    const handleSingle = async (rpc: JsonRpcRequest): Promise<Record<string, unknown> | null> => {
      const id = rpc.id ?? null;
      const method = rpc.method || '';
      const params = rpc.params || {};

      // Notifications have no id and expect no JSON-RPC response body
      if (method.startsWith('notifications/')) {
        return null;
      }

      try {
        if (method === 'initialize') {
          const clientVersion = String(params.protocolVersion || '');
          const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(clientVersion)
            ? clientVersion
            : SUPPORTED_PROTOCOL_VERSIONS[0];
          return {
            jsonrpc: '2.0',
            id,
            result: {
              protocolVersion,
              capabilities: {
                tools: { listChanged: false },
                resources: { listChanged: false },
              },
              serverInfo: {
                name: 'tally-mcp',
                version: '1.0.0',
              },
              instructions:
                'Tally collaborative bookkeeping MCP server. Use list_spaces and get_space_context to inspect personal/group spaces, categories, and accounts, and record_transaction to log expenses, income, transfers, reimbursements, or group splits.',
            },
          };
        }

        if (method === 'ping') {
          return { jsonrpc: '2.0', id, result: {} };
        }

        if (method === 'tools/list') {
          return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
        }

        if (method === 'tools/call') {
          const toolName = String(params.name || '');
          const toolArgs = (params.arguments as Record<string, unknown>) || {};
          try {
            const out = await executeMcpTool(toolName, toolArgs, callApi, user.id);
            return {
              jsonrpc: '2.0',
              id,
              result: {
                content: [{ type: 'text', text: JSON.stringify(out, null, 2) }],
                isError: false,
              },
            };
          } catch (err) {
            return {
              jsonrpc: '2.0',
              id,
              result: {
                content: [{ type: 'text', text: (err as Error).message || '工具执行失败' }],
                isError: true,
              },
            };
          }
        }

        if (method === 'resources/list') {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              resources: [
                {
                  uri: 'tally://spaces',
                  name: 'Accessible Tally Spaces',
                  description: 'Personal and group bookkeeping spaces accessible to this API key.',
                  mimeType: 'application/json',
                },
                {
                  uri: 'tally://rates/CNY',
                  name: 'Live Exchange Rates (CNY)',
                  description: 'Current live market exchange rates relative to CNY.',
                  mimeType: 'application/json',
                },
              ],
            },
          };
        }

        if (method === 'resources/read') {
          const uri = String(params.uri || '');
          if (uri === 'tally://spaces') {
            const out = await executeMcpTool('list_spaces', {}, callApi, user.id);
            return {
              jsonrpc: '2.0',
              id,
              result: {
                contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(out, null, 2) }],
              },
            };
          }
          if (uri.startsWith('tally://rates/')) {
            const base = uri.slice('tally://rates/'.length) || 'CNY';
            const out = await executeMcpTool('get_exchange_rates', { base }, callApi, user.id);
            return {
              jsonrpc: '2.0',
              id,
              result: {
                contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(out, null, 2) }],
              },
            };
          }
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32002, message: `Resource not found: ${uri}` },
          };
        }

        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Method not found: ${method}` },
        };
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32603, message: (err as Error).message || 'Internal error' },
        };
      }
    };

    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Content-Type': 'application/json; charset=utf-8',
    };

    if (Array.isArray(payload)) {
      const results = (await Promise.all(payload.map(handleSingle))).filter(Boolean);
      if (results.length === 0) {
        return new Response(null, { status: 202, headers: { 'Access-Control-Allow-Origin': '*' } });
      }
      return c.json(results, 200, corsHeaders);
    }

    const result = await handleSingle(payload);
    if (result === null) {
      return new Response(null, { status: 202, headers: { 'Access-Control-Allow-Origin': '*' } });
    }
    return c.json(result, 200, corsHeaders);
  });

  return mcpRoutes;
}
