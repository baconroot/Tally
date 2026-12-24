import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Close, Down, PeoplePlusOne, Plus } from '@icon-park/react';
import { CURRENCIES } from '@shared/currencies';
import type { Organization } from '@shared/types';
import { api } from '@client/lib/api';
import { useAuth } from '@client/contexts/AuthContext';
import { useOrg } from '@client/contexts/OrgContext';
import { GroupAvatar } from './GroupAvatar';
import { ICostSelect } from './ICostPickers';
import { useToast } from './Toast';

export function OrgSwitcher({
  variant = 'pill',
  onOpenSpaces,
}: {
  variant?: 'rail' | 'pill';
  onOpenSpaces?: () => void;
}) {
  const { user, organizations, refetchAuth } = useAuth();
  const { org, activeOrgId, setActiveOrgId, onlineUsers } = useOrg();
  const { toast } = useToast();

  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [currency, setCurrency] = useState('CNY');
  const [submitting, setSubmitting] = useState(false);

  const personalSpaces = organizations.filter((o) => o.kind === 'personal');
  const groupSpaces = organizations.filter((o) => o.kind !== 'personal');

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    try {
      const res = await api.post<{ organization: Organization }>('/api/orgs', {
        name: name.trim(),
        kind: 'group',
        base_currency: currency,
      });
      await refetchAuth();
      if (res.organization) setActiveOrgId(res.organization.id);
      setName('');
      setCreating(false);
      setOpen(false);
      toast('已创建多人账本分组', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const modal = open
    ? createPortal(
        <div
          className="fixed inset-0 z-[80] flex items-end justify-center bg-black/32 backdrop-blur-[2px] p-0 md:items-center md:p-4"
          onClick={() => {
            setOpen(false);
            setCreating(false);
          }}
        >
          <div
            className="drawer-up md:modal-pop flex max-h-[85dvh] w-full max-w-[390px] flex-col overflow-hidden rounded-t-[22px] bg-[var(--bg)] shadow-[0_24px_60px_rgba(0,0,0,0.22)] md:rounded-[20px]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-5 pt-4 pb-3">
              <div className="flex items-baseline gap-2">
                <span className="text-[16px] font-bold text-[var(--ink)]">
                  {creating ? '新建分组' : '切换个人 / 多人账本'}
                </span>
                {!creating && org?.kind !== 'personal' && onlineUsers.length > 0 && (
                  <span className="text-[12px] text-[var(--ink-3)]">
                    当前 {onlineUsers.length} 人在线
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setCreating(false);
                }}
                aria-label="关闭"
                className="pressable flex h-7 w-7 items-center justify-center rounded-full bg-[var(--surface)] text-[var(--ink-2)]"
              >
                <Close theme="outline" size="14" strokeWidth={3.5} />
              </button>
            </div>

            {!creating ? (
              <div className="sheet-scroll space-y-3.5 px-4 pb-5">
                {/* Personal Space Section */}
                {personalSpaces.length > 0 && (
                  <div>
                    <div className="mb-1.5 px-1 text-[11.5px] font-medium text-[var(--ink-3)]">
                      个人账本（独立多账本）
                    </div>
                    <div className="icost-card icost-inset-list-avatar overflow-hidden">
                      {personalSpaces.map((item) => {
                        const active = item.id === activeOrgId;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              setActiveOrgId(item.id);
                              setOpen(false);
                            }}
                            className="hover-row pressable flex w-full items-center justify-between px-3.5 py-3 text-left"
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              <GroupAvatar
                                org={item}
                                userColor={user?.avatar_color}
                                userName={user?.name}
                                userAvatarUrl={user?.avatar_url}
                                size="sm"
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="truncate text-[14.5px] font-semibold text-[var(--ink)]">
                                    {item.name}
                                  </span>
                                  <span className="rounded-[5px] bg-[var(--surface-2)] px-1.5 py-[1px] text-[10px] font-medium text-[var(--ink-2)]">
                                    个人
                                  </span>
                                </div>
                                <div className="num text-[12px] text-[var(--ink-3)]">
                                  {item.base_currency} · {item.ledger_count || 1} 个账本
                                </div>
                              </div>
                            </div>
                            {active && (
                              <Check theme="outline" size="17" fill="var(--accent)" strokeWidth={4} />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Multi-user Group Spaces Section */}
                <div>
                  <div className="mb-1.5 px-1 text-[11.5px] font-medium text-[var(--ink-3)]">
                    多人账本 · 分组 ({groupSpaces.length})
                  </div>
                  {groupSpaces.length === 0 ? (
                    <div className="icost-card py-6 text-center text-[13px] text-[var(--ink-3)]">
                      暂无多人账本分组，点击下方拉好友新建分组
                    </div>
                  ) : (
                    <div className="icost-card icost-inset-list-avatar overflow-hidden">
                      {groupSpaces.map((item) => {
                        const active = item.id === activeOrgId;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              setActiveOrgId(item.id);
                              setOpen(false);
                            }}
                            className="hover-row pressable flex w-full items-center justify-between px-3.5 py-3 text-left"
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              <GroupAvatar org={item} size="sm" />
                              <div className="min-w-0">
                                <div className="truncate text-[14.5px] font-semibold text-[var(--ink)]">
                                  {item.name}
                                </div>
                                <div className="num truncate text-[12px] text-[var(--ink-3)]">
                                  {item.base_currency} · {item.member_count || 1}人
                                  {item.member_previews && item.member_previews.length > 0
                                    ? `（${item.member_previews
                                        .slice(0, 3)
                                        .map((p) => p.name)
                                        .join('、')}${(item.member_count || 0) > 3 ? '等' : ''}）`
                                    : ''}
                                </div>
                              </div>
                            </div>
                            {active && (
                              <Check theme="outline" size="17" fill="var(--accent)" strokeWidth={4} />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Bottom Action Buttons (Generous spacing, zero clipping!) */}
                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  {onOpenSpaces && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onOpenSpaces();
                      }}
                      className="pressable flex items-center justify-center gap-1.5 rounded-[12px] bg-[var(--accent)] py-2.5 text-[13.5px] font-semibold text-white"
                    >
                      <PeoplePlusOne theme="outline" size="16" strokeWidth={3.5} />
                      拉好友建分组
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setCreating(true)}
                    className={`pressable flex items-center justify-center gap-1.5 rounded-[12px] py-2.5 text-[13.5px] font-semibold ${
                      onOpenSpaces
                        ? 'bg-[var(--surface)] text-[var(--ink)]'
                        : 'col-span-2 bg-[var(--accent)] text-white'
                    }`}
                  >
                    <Plus theme="outline" size="15" strokeWidth={3.5} />
                    空白建分组
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleCreate} className="space-y-3.5 px-4 pb-5">
                <div className="icost-card divide-y divide-[var(--border)] overflow-hidden">
                  <div className="flex items-center px-3.5 py-3">
                    <span className="w-16 shrink-0 text-[13.5px] text-[var(--ink-2)]">分组名</span>
                    <input
                      autoFocus
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="如：工作室公账 / 室友合租 / 旅游小分队"
                      className="w-full bg-transparent text-[14.5px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
                    />
                  </div>
                  <div className="flex items-center justify-between px-3.5 py-2.5">
                    <span className="w-16 shrink-0 text-[13.5px] text-[var(--ink-2)]">本位币</span>
                    <ICostSelect
                      variant="inline"
                      align="right"
                      value={currency}
                      onChange={setCurrency}
                      menuWidth={210}
                      options={CURRENCIES.map((c) => ({
                        value: c.code,
                        label: `${c.code} · ${c.name}`,
                        badge: c.symbol,
                      }))}
                    />
                  </div>
                </div>
                <div className="flex gap-2.5">
                  <button
                    type="button"
                    onClick={() => setCreating(false)}
                    className="pressable flex-1 rounded-[12px] bg-[var(--surface)] py-2.5 text-[14px] font-medium text-[var(--ink)]"
                  >
                    返回
                  </button>
                  <button
                    type="submit"
                    disabled={submitting || !name.trim()}
                    className="pressable flex-1 rounded-[12px] bg-[var(--accent)] py-2.5 text-[14px] font-semibold text-white disabled:opacity-40"
                  >
                    {submitting ? '创建中…' : '创建分组'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>,
        document.body
      )
    : null;

  return (
    <>
      {variant === 'rail' ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          title={`当前：${org?.name || '切换账本'}（点击切换个人/多人账本）`}
          className="pressable group flex w-[52px] flex-col items-center gap-1.5 rounded-[12px] py-1.5 transition-colors hover:bg-[var(--surface-2)]"
        >
          <GroupAvatar
            org={org}
            userColor={user?.avatar_color}
            userName={user?.name}
            userAvatarUrl={user?.avatar_url}
            size="rail"
          />
          <span className="flex max-w-[48px] items-center justify-center gap-0.5 text-[10.5px] leading-none font-medium text-[var(--ink-2)] transition-colors group-hover:text-[var(--ink)]">
            <span className="truncate">
              {org?.kind === 'personal' ? '个人' : org?.name ? org.name.slice(0, 3) : '多人'}
            </span>
            <Down
              theme="outline"
              size="9"
              fill="currentColor"
              strokeWidth={4}
              className="shrink-0 opacity-60"
            />
          </span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="pressable flex items-center gap-1.5 rounded-full bg-[var(--surface-2)] py-1 pr-2.5 pl-1 text-[13px] font-semibold text-[var(--ink)]"
        >
          <GroupAvatar
            org={org}
            userColor={user?.avatar_color}
            userName={user?.name}
            userAvatarUrl={user?.avatar_url}
            size="sm"
          />
          <span className="max-w-[120px] truncate">{org?.name || '切换账本'}</span>
          <Down theme="outline" size="13" fill="var(--ink-3)" strokeWidth={3.5} />
        </button>
      )}
      {modal}
    </>
  );
}
