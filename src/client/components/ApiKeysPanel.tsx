import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { Check, Close, Copy, Delete, Key, Plus } from '@icon-park/react';
import type { ApiKeyItem, ApiKeyPermission } from '@shared/types';
import { api } from '@client/lib/api';
import { useAuth } from '@client/contexts/AuthContext';
import { ConfirmActionModal } from './ICostPickers';
import { useToast } from './Toast';

const PERM_META: Record<
  ApiKeyPermission,
  { label: string; desc: string; badgeCls: string }
> = {
  read: {
    label: '只读',
    desc: '可查询空间、流水、账户余额、统计报表、实时汇率与清算状态，不可修改数据。',
    badgeCls: 'bg-[var(--surface-2)] text-[var(--ink-2)]',
  },
  write: {
    label: '记账读写',
    desc: '推荐用于 AI 记账助手：含只读权限 + 新增/编辑/删除流水、管理分类与标签、刷新实时汇率。',
    badgeCls: 'bg-[var(--accent-soft)] text-[var(--accent)]',
  },
  admin: {
    label: '完全管理',
    desc: '含读写权限 + 账户创建与校准、报销核销、分摊平账、账本管理（不可删除分组或签发新密钥）。',
    badgeCls: 'bg-[var(--brand-soft)] text-[var(--brand)]',
  },
};

const EXPIRY_OPTIONS: Array<{ label: string; days: number | null }> = [
  { label: '30 天', days: 30 },
  { label: '90 天', days: 90 },
  { label: '1 年', days: 365 },
  { label: '永不过期', days: null },
];

export function ApiKeysPanel() {
  const { organizations } = useAuth();
  const { toast } = useToast();

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [permission, setPermission] = useState<ApiKeyPermission>('write');
  const [scopeMode, setScopeMode] = useState<'all' | 'selected'>('all');
  const [selectedOrgIds, setSelectedOrgIds] = useState<string[]>([]);
  const [expiresDays, setExpiresDays] = useState<number | null>(90);
  const [creating, setCreating] = useState(false);

  const [createdSecret, setCreatedSecret] = useState<{
    secret: string;
    key: ApiKeyItem;
  } | null>(null);
  const [snippetTab, setSnippetTab] = useState<'mcp' | 'cli' | 'curl'>('mcp');

  const [revokeTarget, setRevokeTarget] = useState<ApiKeyItem | null>(null);
  const [revoking, setRevoking] = useState(false);

  const { data, isLoading, refetch } = useQuery<{ apiKeys: ApiKeyItem[] }>({
    queryKey: ['api-keys'],
    queryFn: () => api.get('/api/api-keys'),
  });

  const apiKeys = data?.apiKeys ?? [];
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://tally.baconroot.com';
  const mcpUrl = `${origin}/api/mcp`;

  const orgNameMap = new Map(organizations.map((o) => [o.id, o.name]));

  const copyText = async (text: string, msg = '已复制到剪贴板') => {
    try {
      await navigator.clipboard.writeText(text);
      toast(msg, 'success');
    } catch {
      toast('复制失败，请手动选中复制', 'error');
    }
  };

  const resetForm = () => {
    setName('');
    setPermission('write');
    setScopeMode('all');
    setSelectedOrgIds([]);
    setExpiresDays(90);
    setCreatedSecret(null);
    setSnippetTab('mcp');
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    if (scopeMode === 'selected' && selectedOrgIds.length === 0) {
      toast('请至少选择一个授权空间', 'error');
      return;
    }
    setCreating(true);
    try {
      const res = await api.post<{ apiKey: ApiKeyItem; secret: string }>('/api/api-keys', {
        name: name.trim(),
        permission,
        allowed_org_ids: scopeMode === 'selected' ? selectedOrgIds : null,
        expires_in_days: expiresDays,
      });
      setCreatedSecret({ secret: res.secret, key: res.apiKey });
      await refetch();
      toast('API 密钥已创建', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    setRevoking(true);
    try {
      await api.delete(`/api/api-keys/${revokeTarget.id}`);
      await refetch();
      toast(`已吊销密钥「${revokeTarget.name}」`, 'success');
      setRevokeTarget(null);
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setRevoking(false);
    }
  };

  const toggleOrg = (orgId: string) => {
    setSelectedOrgIds((prev) =>
      prev.includes(orgId) ? prev.filter((id) => id !== orgId) : [...prev, orgId]
    );
  };

  const formatDate = (iso: string | null) => {
    if (!iso) return '永不过期';
    return iso.replace('T', ' ').slice(0, 16);
  };

  const activeSnippet = createdSecret
    ? snippetTab === 'mcp'
      ? JSON.stringify(
          {
            mcpServers: {
              tally: {
                url: mcpUrl,
                headers: {
                  Authorization: `Bearer ${createdSecret.secret}`,
                },
              },
            },
          },
          null,
          2
        )
      : snippetTab === 'cli'
        ? `# 登录保存密钥（权限 0600）\ntally login --key "${createdSecret.secret}" --url "${origin}"\n\n# 或通过环境变量（适合 Agent / 脚本）\nexport TALLY_API_KEY="${createdSecret.secret}"\ntally spaces --json\ntally add expense 38.5 -c 餐饮 -n "午餐"`
        : `curl -sS -H "Authorization: Bearer ${createdSecret.secret}" \\\n  "${origin}/api/auth/me"`
    : '';

  return (
    <div className="space-y-3.5">
      {/* Remote MCP Endpoint Card */}
      <div className="icost-card space-y-2.5 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-[14.5px] font-medium text-[var(--ink)]">
              云端 MCP 接入地址
            </div>
            <div className="mt-0.5 text-[12px] text-[var(--ink-3)]">
              支持 Claude、Cursor、Antigravity、OpenClaw 等 Agent 通过 Streamable HTTP 或 tally CLI 直连
            </div>
          </div>
          <button
            type="button"
            onClick={() => copyText(mcpUrl, '已复制 MCP 地址')}
            className="pressable inline-flex shrink-0 items-center gap-1 rounded-[9px] bg-[var(--accent-soft)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--accent)]"
          >
            <Copy theme="outline" size="13" strokeWidth={3.4} />
            复制地址
          </button>
        </div>
        <div className="num flex items-center justify-between rounded-[10px] bg-[var(--surface-2)] px-3 py-2 font-mono text-[12.5px] text-[var(--ink)]">
          <span className="truncate">{mcpUrl}</span>
          <span className="ml-2 shrink-0 rounded bg-[var(--surface)] px-1.5 py-0.5 text-[10.5px] font-sans font-medium text-[var(--ink-3)]">
            Bearer Token
          </span>
        </div>
      </div>

      {/* Keys List Header */}
      <div className="flex items-center justify-between px-1">
        <span className="text-[12.5px] font-medium text-[var(--ink-2)]">
          我的 API 密钥（{apiKeys.length}）
        </span>
        <button
          type="button"
          onClick={() => {
            resetForm();
            setCreateOpen(true);
          }}
          className="pressable inline-flex items-center gap-1 rounded-[9px] bg-[var(--accent)] px-3 py-1.5 text-[12.5px] font-semibold text-white"
        >
          <Plus theme="outline" size="13" strokeWidth={3.6} />
          创建密钥
        </button>
      </div>

      {/* Keys List */}
      <div className="icost-card icost-inset-list overflow-hidden">
        {isLoading ? (
          <div className="py-10 text-center text-[13px] text-[var(--ink-3)]">加载中…</div>
        ) : apiKeys.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--ink-3)]">
              <Key theme="outline" size="20" strokeWidth={3.2} />
            </span>
            <div className="text-[13.5px] text-[var(--ink-2)]">还没有创建 API 密钥</div>
            <div className="max-w-[280px] text-[12px] text-[var(--ink-3)]">
              创建后可授权 AI Agent 或终端 CLI 按指定空间与权限访问记账本
            </div>
          </div>
        ) : (
          apiKeys.map((item) => {
            const perm = PERM_META[item.permission];
            const scopeLabel =
              item.allowed_org_ids === null
                ? '全部空间'
                : item.allowed_org_ids.map((id) => orgNameMap.get(id) || id).join('、');
            const isExpired =
              Boolean(item.expires_at) && new Date(item.expires_at!).getTime() <= Date.now();
            return (
              <div key={item.id} className="flex items-center justify-between gap-3 px-4 py-3.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-[14.5px] font-semibold text-[var(--ink)]">
                      {item.name}
                    </span>
                    <span
                      className={`rounded-md px-1.5 py-[1px] text-[11px] font-medium ${perm.badgeCls}`}
                    >
                      {perm.label}
                    </span>
                    {isExpired && (
                      <span className="rounded-md bg-[var(--icost-coral)]/12 px-1.5 py-[1px] text-[11px] font-medium text-[var(--icost-coral-bright)]">
                        已过期
                      </span>
                    )}
                  </div>
                  <div className="num mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] text-[var(--ink-3)]">
                    <span className="font-mono text-[var(--ink-2)]">{item.key_prefix}</span>
                    <span>空间：{scopeLabel}</span>
                  </div>
                  <div className="num mt-0.5 flex flex-wrap items-center gap-x-3 text-[11.5px] text-[var(--ink-3)]">
                    <span>
                      最近使用：{item.last_used_at ? formatDate(item.last_used_at) : '尚未使用'}
                    </span>
                    <span>到期：{item.expires_at ? item.expires_at.slice(0, 10) : '永不过期'}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setRevokeTarget(item)}
                  className="pressable inline-flex shrink-0 items-center gap-1 rounded-[8px] bg-[var(--icost-coral)]/10 px-2.5 py-1.5 text-[12px] font-medium text-[var(--icost-coral-bright)] hover:bg-[var(--icost-coral)]/18"
                >
                  <Delete theme="outline" size="13" strokeWidth={3.4} />
                  吊销
                </button>
              </div>
            );
          })
        )}
      </div>

      {/* Create / Reveal Modal */}
      {createOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[110] flex items-end justify-center bg-black/36 backdrop-blur-[2px] md:items-center md:p-4"
            onClick={() => {
              if (!creating) {
                setCreateOpen(false);
                setCreatedSecret(null);
              }
            }}
          >
            <div
              className="drawer-up md:modal-pop flex max-h-[88dvh] w-full max-w-[480px] flex-col overflow-hidden rounded-t-[24px] bg-[var(--bg)] shadow-[0_24px_64px_rgba(0,0,0,0.28)] md:rounded-[20px]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
                <h3 className="text-[15.5px] font-semibold text-[var(--ink)]">
                  {createdSecret ? 'API 密钥已生成' : '创建 API 密钥'}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setCreateOpen(false);
                    setCreatedSecret(null);
                  }}
                  aria-label="关闭"
                  className="pressable flex h-7 w-7 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--ink-2)]"
                >
                  <Close theme="outline" size="14" strokeWidth={3.5} />
                </button>
              </div>

              {!createdSecret ? (
                <form onSubmit={handleCreate} className="sheet-scroll space-y-4 p-4">
                  {/* Name */}
                  <div className="icost-card p-3.5">
                    <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--ink-2)]">
                      密钥名称
                    </label>
                    <input
                      autoFocus
                      required
                      maxLength={50}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="例如：Claude Code / OpenClaw 助手 / 个人终端"
                      className="w-full rounded-[10px] bg-[var(--surface-2)] px-3 py-2.5 text-[14px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
                    />
                  </div>

                  {/* Permission */}
                  <div className="icost-card space-y-2.5 p-3.5">
                    <div className="text-[12.5px] font-medium text-[var(--ink-2)]">权限范围</div>
                    <div className="icost-seg grid grid-cols-3 text-[13px]">
                      {(['read', 'write', 'admin'] as ApiKeyPermission[]).map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setPermission(p)}
                          className={`py-1.5 ${
                            permission === p ? 'icost-seg-active' : 'text-[var(--ink-2)]'
                          }`}
                        >
                          {PERM_META[p].label}
                        </button>
                      ))}
                    </div>
                    <p className="text-[12px] leading-relaxed text-[var(--ink-3)]">
                      {PERM_META[permission].desc}
                    </p>
                  </div>

                  {/* Space scope */}
                  <div className="icost-card space-y-2.5 p-3.5">
                    <div className="text-[12.5px] font-medium text-[var(--ink-2)]">可访问空间</div>
                    <div className="icost-seg grid grid-cols-2 text-[13px]">
                      <button
                        type="button"
                        onClick={() => setScopeMode('all')}
                        className={`py-1.5 ${
                          scopeMode === 'all' ? 'icost-seg-active' : 'text-[var(--ink-2)]'
                        }`}
                      >
                        全部个人与分组
                      </button>
                      <button
                        type="button"
                        onClick={() => setScopeMode('selected')}
                        className={`py-1.5 ${
                          scopeMode === 'selected' ? 'icost-seg-active' : 'text-[var(--ink-2)]'
                        }`}
                      >
                        仅指定空间
                      </button>
                    </div>
                    {scopeMode === 'selected' && (
                      <div className="divide-y divide-[var(--border)] overflow-hidden rounded-[10px] bg-[var(--surface-2)]">
                        {organizations.map((o) => {
                          const checked = selectedOrgIds.includes(o.id);
                          return (
                            <button
                              key={o.id}
                              type="button"
                              onClick={() => toggleOrg(o.id)}
                              className="flex w-full items-center justify-between px-3 py-2.5 text-left text-[13.5px]"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <span
                                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                                    checked
                                      ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                                      : 'border-[var(--border-strong)]'
                                  }`}
                                >
                                  {checked && <Check theme="outline" size="10" strokeWidth={4} />}
                                </span>
                                <span className="truncate font-medium text-[var(--ink)]">
                                  {o.name}
                                </span>
                                <span className="shrink-0 rounded bg-[var(--surface)] px-1.5 py-[1px] text-[10.5px] text-[var(--ink-3)]">
                                  {o.kind === 'personal' ? '个人' : '分组'}
                                </span>
                              </div>
                              <span className="num text-[11.5px] text-[var(--ink-3)]">
                                {o.base_currency}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Expiration */}
                  <div className="icost-card space-y-2.5 p-3.5">
                    <div className="text-[12.5px] font-medium text-[var(--ink-2)]">有效期</div>
                    <div className="grid grid-cols-4 gap-2">
                      {EXPIRY_OPTIONS.map((opt) => {
                        const active = expiresDays === opt.days;
                        return (
                          <button
                            key={opt.label}
                            type="button"
                            onClick={() => setExpiresDays(opt.days)}
                            className={`pressable rounded-[9px] py-2 text-[12.5px] font-medium transition-colors ${
                              active
                                ? 'bg-[var(--accent)] text-white'
                                : 'bg-[var(--surface-2)] text-[var(--ink-2)] hover:text-[var(--ink)]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={creating || !name.trim()}
                    className="pressable w-full rounded-[12px] bg-[var(--accent)] py-2.5 text-[14.5px] font-semibold text-white disabled:opacity-45"
                  >
                    {creating ? '生成中…' : '生成 API 密钥'}
                  </button>
                </form>
              ) : (
                <div className="sheet-scroll space-y-3.5 p-4">
                  <div className="rounded-[12px] bg-[#FFF6DA] px-3.5 py-2.5 text-[12.5px] font-medium text-[#9A6300] dark:bg-[#FEC41E]/15 dark:text-[#FFD666]">
                    此密钥明文仅展示这一次，关闭后无法再次查看，请立即妥善保存。
                  </div>

                  <div className="icost-card space-y-2 p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[12.5px] font-medium text-[var(--ink-2)]">
                        API 密钥（{createdSecret.key.name}）
                      </span>
                      <button
                        type="button"
                        onClick={() => copyText(createdSecret.secret, '已复制 API 密钥')}
                        className="pressable inline-flex items-center gap-1 rounded-[8px] bg-[var(--accent-soft)] px-2.5 py-1 text-[12px] font-semibold text-[var(--accent)]"
                      >
                        <Copy theme="outline" size="12" strokeWidth={3.5} />
                        复制密钥
                      </button>
                    </div>
                    <div className="select-all break-all rounded-[10px] bg-[var(--surface-2)] px-3 py-2.5 font-mono text-[12.5px] text-[var(--ink)]">
                      {createdSecret.secret}
                    </div>
                  </div>

                  {/* Quick Integration Snippets */}
                  <div className="icost-card space-y-2.5 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="icost-seg grid flex-1 grid-cols-3 text-[12px]">
                        {(
                          [
                            { id: 'mcp', label: 'MCP 配置' },
                            { id: 'cli', label: 'CLI 命令' },
                            { id: 'curl', label: 'curl 示例' },
                          ] as const
                        ).map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => setSnippetTab(t.id)}
                            className={`py-1 ${
                              snippetTab === t.id ? 'icost-seg-active' : 'text-[var(--ink-2)]'
                            }`}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => copyText(activeSnippet, '已复制配置代码')}
                        className="pressable shrink-0 rounded-[8px] bg-[var(--surface-2)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--accent)]"
                      >
                        复制
                      </button>
                    </div>
                    <pre className="sheet-scroll max-h-[200px] overflow-x-auto rounded-[10px] bg-[var(--surface-2)] p-3 font-mono text-[11.5px] leading-relaxed text-[var(--ink)]">
                      {activeSnippet}
                    </pre>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setCreateOpen(false);
                      setCreatedSecret(null);
                    }}
                    className="pressable w-full rounded-[12px] bg-[var(--accent)] py-2.5 text-[14.5px] font-semibold text-white"
                  >
                    我已保存，完成
                  </button>
                </div>
              )}
            </div>
          </div>,
          document.body
        )}

      <ConfirmActionModal
        open={Boolean(revokeTarget)}
        loading={revoking}
        title={revokeTarget ? `吊销密钥「${revokeTarget.name}」？` : ''}
        description="吊销后立即生效，使用该密钥的 MCP 客户端、CLI 或脚本将立刻失去访问权限，且无法恢复。"
        confirmLabel="确认吊销"
        onConfirm={handleRevoke}
        onClose={() => setRevokeTarget(null)}
      />
    </div>
  );
}
