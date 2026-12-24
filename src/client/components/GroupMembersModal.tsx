import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Close, Delete, Logout, Peoples } from '@icon-park/react';
import type { FriendItem, Organization, OrgMember, OrgRole } from '@shared/types';
import { api } from '@client/lib/api';
import { useAuth } from '@client/contexts/AuthContext';
import { useOrg } from '@client/contexts/OrgContext';
import { GroupAvatar, UserAvatar } from './GroupAvatar';
import { ConfirmActionModal, ICostSelect } from './ICostPickers';
import { useToast } from './Toast';

const ROLE_LABELS: Record<OrgRole, string> = {
  owner: '创建者',
  admin: '管理员',
  member: '成员',
  viewer: '只读',
};

interface OrgMembersResponse {
  members: OrgMember[];
  role: OrgRole;
  kind: 'personal' | 'group';
}

export function GroupMembersModal({
  open,
  org,
  onClose,
  onGroupRemoved,
}: {
  open: boolean;
  org: Organization | null;
  onClose: () => void;
  onGroupRemoved?: (removedOrgId: string) => void;
}) {
  const { user, refetchAuth } = useAuth();
  const { activeOrgId, refetchOrg } = useOrg();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [confirmState, setConfirmState] = useState<
    | { kind: 'kick'; userId: string; name: string }
    | { kind: 'leave' }
    | { kind: 'delete' }
    | null
  >(null);
  const [submitting, setSubmitting] = useState(false);

  const orgId = org?.id ?? null;

  const { data, isLoading, refetch } = useQuery<OrgMembersResponse>({
    queryKey: ['org-members', orgId],
    queryFn: () => api.get<OrgMembersResponse>(`/api/orgs/${orgId}/members`),
    enabled: Boolean(open && orgId),
  });

  const myRole: OrgRole = data?.role || org?.role || 'member';
  const isOwner = myRole === 'owner';
  const isAdmin = myRole === 'owner' || myRole === 'admin';
  const members = data?.members ?? [];

  const { data: friendsData } = useQuery<{ friends: FriendItem[] }>({
    queryKey: ['friends'],
    queryFn: () => api.get('/api/friends'),
    enabled: Boolean(open && isAdmin && org?.kind !== 'personal'),
  });

  const invitableFriends = (friendsData?.friends ?? []).filter(
    (f) => !members.some((m) => m.user_id === f.user_id)
  );

  if (!open || !org) return null;

  const syncAfterChange = async () => {
    await Promise.all([
      refetch(),
      refetchAuth(),
      activeOrgId === org.id ? refetchOrg() : Promise.resolve(),
    ]);
    queryClient.invalidateQueries({ queryKey: ['bootstrap', org.id] });
  };

  const canKick = (m: OrgMember) => {
    if (m.user_id === user?.id || m.role === 'owner') return false;
    if (isOwner) return true;
    if (isAdmin && m.role !== 'admin') return true;
    return false;
  };

  const handleConfirm = async () => {
    if (!confirmState) return;
    setSubmitting(true);
    try {
      if (confirmState.kind === 'kick') {
        await api.delete(`/api/orgs/${org.id}/members/${confirmState.userId}`);
        await syncAfterChange();
        toast(`已将「${confirmState.name}」移出分组`, 'success');
        setConfirmState(null);
      } else if (confirmState.kind === 'leave') {
        await api.post(`/api/orgs/${org.id}/leave`);
        queryClient.removeQueries({ queryKey: ['bootstrap', org.id] });
        queryClient.removeQueries({ queryKey: ['org-members', org.id] });
        onGroupRemoved?.(org.id);
        await refetchAuth();
        toast(`已退出分组「${org.name}」`, 'success');
        setConfirmState(null);
        onClose();
      } else if (confirmState.kind === 'delete') {
        await api.delete(`/api/orgs/${org.id}`);
        queryClient.removeQueries({ queryKey: ['bootstrap', org.id] });
        queryClient.removeQueries({ queryKey: ['org-members', org.id] });
        onGroupRemoved?.(org.id);
        await refetchAuth();
        toast(`已删除分组「${org.name}」`, 'success');
        setConfirmState(null);
        onClose();
      }
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return createPortal(
    <>
      <div
        className="fixed inset-0 z-[105] flex items-end justify-center bg-black/36 backdrop-blur-[2px] md:items-center md:p-4"
        onClick={onClose}
      >
        <div
          className="drawer-up md:modal-pop flex max-h-[84dvh] w-full max-w-[460px] flex-col overflow-hidden rounded-t-[24px] bg-[var(--bg)] shadow-[0_24px_64px_rgba(0,0,0,0.26)] md:rounded-[20px]"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <GroupAvatar org={org} size="sm" />
              <div className="min-w-0">
                <div className="truncate text-[15.5px] font-semibold text-[var(--ink)]">
                  {org.name} · 成员
                </div>
                <div className="num text-[12px] text-[var(--ink-3)]">
                  共 {members.length || org.member_count || 1} 位成员
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              className="pressable flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--ink-2)]"
            >
              <Close theme="outline" size="14" strokeWidth={3.5} />
            </button>
          </div>

          {/* Body */}
          <div className="sheet-scroll flex-1 space-y-3.5 p-4">
            <div className="icost-card icost-inset-list-avatar overflow-hidden">
              {isLoading ? (
                <div className="py-10 text-center text-[13px] text-[var(--ink-3)]">
                  加载成员列表中…
                </div>
              ) : members.length === 0 ? (
                <div className="flex flex-col items-center gap-1.5 py-10 text-center text-[13px] text-[var(--ink-3)]">
                  <Peoples theme="outline" size="22" strokeWidth={3} />
                  暂无成员
                </div>
              ) : (
                members.map((m) => {
                  const isMe = m.user_id === user?.id;
                  const kickable = canKick(m);
                  const roleEditable = isAdmin && m.role !== 'owner' && !isMe && (isOwner || m.role !== 'admin');
                  return (
                    <div
                      key={m.user_id}
                      className="flex items-center justify-between gap-2 px-4 py-3"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <UserAvatar
                          name={m.nickname || m.name}
                          avatarColor={m.avatar_color}
                          avatarUrl={m.avatar_url}
                          size="md"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[14px] font-semibold text-[var(--ink)]">
                              {m.nickname || m.name}
                            </span>
                            {isMe && (
                              <span className="shrink-0 rounded bg-[var(--accent-soft)] px-1.5 py-[1px] text-[10.5px] font-medium text-[var(--accent)]">
                                我
                              </span>
                            )}
                          </div>
                          <div className="truncate text-[12px] text-[var(--ink-3)]">{m.email}</div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {roleEditable ? (
                          <ICostSelect
                            variant="pill"
                            align="right"
                            value={m.role}
                            onChange={async (nextRole) => {
                              try {
                                await api.patch(`/api/orgs/${org.id}/members/${m.user_id}`, {
                                  role: nextRole,
                                });
                                await syncAfterChange();
                                toast('成员角色已更新', 'success');
                              } catch (err) {
                                toast((err as Error).message, 'error');
                              }
                            }}
                            menuWidth={124}
                            options={[
                              { value: 'admin', label: '管理员' },
                              { value: 'member', label: '成员' },
                              { value: 'viewer', label: '只读' },
                            ]}
                          />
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

                        {kickable && (
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmState({
                                kind: 'kick',
                                userId: m.user_id,
                                name: m.nickname || m.name,
                              })
                            }
                            className="pressable rounded-[8px] bg-[var(--icost-coral)]/10 px-2.5 py-1 text-[12px] font-medium text-[var(--icost-coral-bright)] hover:bg-[var(--icost-coral)]/18"
                          >
                            移出
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Quick pull friends into this group */}
            {isAdmin && invitableFriends.length > 0 && (
              <div className="icost-card space-y-2.5 p-3.5">
                <div className="text-[12.5px] font-semibold text-[var(--ink)]">
                  拉好友加入该分组
                </div>
                <div className="flex flex-wrap gap-2">
                  {invitableFriends.map((f) => (
                    <button
                      key={f.user_id}
                      type="button"
                      onClick={async () => {
                        try {
                          await api.post(`/api/orgs/${org.id}/members/add-friends`, {
                            user_ids: [f.user_id],
                          });
                          await syncAfterChange();
                          toast(`已拉入 ${f.name}`, 'success');
                        } catch (err) {
                          toast((err as Error).message, 'error');
                        }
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

            {/* Owner delete / Member leave */}
            {org.kind !== 'personal' && (
              <div>
                {isOwner ? (
                  <button
                    type="button"
                    onClick={() => setConfirmState({ kind: 'delete' })}
                    className="icost-card hover-row pressable flex w-full items-center justify-center gap-2 py-3 text-[14px] font-medium text-[var(--icost-coral-bright)]"
                  >
                    <Delete theme="outline" size="15" strokeWidth={3.4} />
                    删除分组
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmState({ kind: 'leave' })}
                    className="icost-card hover-row pressable flex w-full items-center justify-center gap-2 py-3 text-[14px] font-medium text-[var(--icost-coral-bright)]"
                  >
                    <Logout theme="outline" size="15" strokeWidth={3.4} />
                    退出分组
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <ConfirmActionModal
        open={Boolean(confirmState)}
        loading={submitting}
        title={
          confirmState?.kind === 'kick'
            ? `移出成员「${confirmState.name}」？`
            : confirmState?.kind === 'delete'
              ? `删除分组「${org.name}」？`
              : confirmState?.kind === 'leave'
                ? `退出分组「${org.name}」？`
                : ''
        }
        description={
          confirmState?.kind === 'kick'
            ? '移出后该成员将无法再查看或记录本分组账单，历史账单记录仍会保留。'
            : confirmState?.kind === 'delete'
              ? '删除后该分组内的所有账本、账单流水、账户与成员关系将被永久清除，且无法恢复。'
              : '退出后你将无法再查看或记录该分组账单，如需重新加入需由管理员再次邀请。'
        }
        confirmLabel={
          confirmState?.kind === 'kick'
            ? '确认移出'
            : confirmState?.kind === 'delete'
              ? '确认删除'
              : '确认退出'
        }
        onConfirm={handleConfirm}
        onClose={() => setConfirmState(null)}
      />
    </>,
    document.body
  );
}
