import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AddUser,
  Check,
  Close,
  Delete,
  Edit,
  Logout,
  PeoplePlusOne,
  Peoples,
  PeoplesTwo,
  Plus,
  Search,
  User,
} from '@icon-park/react';
import { CURRENCIES } from '@shared/currencies';
import type {
  FriendItem,
  FriendRequestItem,
  Organization,
  UserSearchResult,
} from '@shared/types';
import { api } from '@client/lib/api';
import { useAuth } from '@client/contexts/AuthContext';
import { useOrg } from '@client/contexts/OrgContext';
import { GroupAvatar, UserAvatar } from '@client/components/GroupAvatar';
import { GroupMembersModal } from '@client/components/GroupMembersModal';
import { ConfirmActionModal, ICostSelect } from '@client/components/ICostPickers';
import { GroupEditModal, UserProfileModal } from '@client/components/ProfileEditModal';
import { useToast } from '@client/components/Toast';

interface FriendsResponse {
  friends: FriendItem[];
  incoming: FriendRequestItem[];
  outgoing: FriendRequestItem[];
}

export function SpacesPage({ onEnterLedger }: { onEnterLedger: () => void }) {
  const { user, organizations, refetchAuth } = useAuth();
  const { activeOrgId, setActiveOrgId, org: currentOrg, refetchOrg } = useOrg();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [mobileTab, setMobileTabState] = useState<'groups' | 'friends'>(() => {
    try {
      return sessionStorage.getItem('tally_spaces_tab') === 'friends' ? 'friends' : 'groups';
    } catch {
      return 'groups';
    }
  });
  const setMobileTab = (next: 'groups' | 'friends') => {
    setMobileTabState(next);
    try {
      sessionStorage.setItem('tally_spaces_tab', next);
    } catch {
      // ignore
    }
  };
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<UserSearchResult[] | null>(null);

  // WeChat-style multi-select friends to pull a group
  const [selectedFriendIds, setSelectedFriendIds] = useState<string[]>([]);
  const [groupName, setGroupName] = useState('');
  const [groupCurrency, setGroupCurrency] = useState('CNY');
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [editingGroup, setEditingGroup] = useState<Organization | null>(null);
  const [membersModalGroup, setMembersModalGroup] = useState<Organization | null>(null);
  const [editingProfile, setEditingProfile] = useState(false);
  const [groupAction, setGroupAction] = useState<{
    kind: 'delete' | 'leave';
    group: Organization;
  } | null>(null);
  const [actionLoading, setActionLoading] = useState(false);

  const { data: friendsData, refetch: refetchFriends } = useQuery<FriendsResponse>({
    queryKey: ['friends'],
    queryFn: () => api.get<FriendsResponse>('/api/friends'),
  });

  const friends = friendsData?.friends ?? [];
  const incoming = friendsData?.incoming ?? [];
  const outgoing = friendsData?.outgoing ?? [];

  const personalSpaces = useMemo(
    () => organizations.filter((o) => o.kind === 'personal'),
    [organizations]
  );
  const groupSpaces = useMemo(
    () => organizations.filter((o) => o.kind !== 'personal'),
    [organizations]
  );

  const handleSearchUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (q.length < 2) {
      toast('请输入完整邮箱或至少 2 个字的昵称', 'error');
      return;
    }
    setSearching(true);
    try {
      const res = await api.get<{ users: UserSearchResult[] }>(
        `/api/users/search?q=${encodeURIComponent(q)}`
      );
      setSearchResults(res.users);
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSearching(false);
    }
  };

  const handleSendFriendRequest = async (target: { user_id?: string; email?: string }) => {
    try {
      const res = await api.post<{ message: string }>('/api/friends/request', target);
      toast(res.message || '已发送好友申请', 'success');
      await refetchFriends();
      if (searchQuery.trim().length >= 2) {
        const refreshed = await api.get<{ users: UserSearchResult[] }>(
          `/api/users/search?q=${encodeURIComponent(searchQuery.trim())}`
        );
        setSearchResults(refreshed.users);
      }
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const handleRespondRequest = async (id: string, action: 'accept' | 'reject') => {
    try {
      await api.post(`/api/friends/requests/${id}/respond`, { action });
      await refetchFriends();
      toast(action === 'accept' ? '已添加好友' : '已忽略', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const toggleSelectFriend = (uid: string) => {
    setSelectedFriendIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const handlePullGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    const pickedFriends = friends.filter((f) => selectedFriendIds.includes(f.user_id));
    const defaultName =
      pickedFriends.length > 0
        ? `${[user?.name || '我', ...pickedFriends.slice(0, 2).map((f) => f.name)].join('、')}的分组`
        : '新建分组';
    const finalName = groupName.trim() || defaultName;

    setCreatingGroup(true);
    try {
      const res = await api.post<{ organization: Organization }>('/api/orgs', {
        name: finalName,
        kind: 'group',
        base_currency: groupCurrency,
        member_user_ids: selectedFriendIds,
      });
      await refetchAuth();
      if (res.organization) {
        setActiveOrgId(res.organization.id);
      }
      setSelectedFriendIds([]);
      setGroupName('');
      toast(`已创建分组「${finalName}」`, 'success');
      onEnterLedger();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setCreatingGroup(false);
    }
  };

  const handleAddSelectedToCurrentGroup = async () => {
    if (!currentOrg || currentOrg.kind === 'personal' || selectedFriendIds.length === 0) return;
    try {
      await api.post(`/api/orgs/${currentOrg.id}/members/add-friends`, {
        user_ids: selectedFriendIds,
      });
      await Promise.all([refetchOrg(), refetchAuth()]);
      queryClient.invalidateQueries({ queryKey: ['bootstrap', currentOrg.id] });
      setSelectedFriendIds([]);
      toast(`已拉入当前分组「${currentOrg.name}」`, 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const switchAndOpen = (orgId: string) => {
    setActiveOrgId(orgId);
    onEnterLedger();
  };

  const handleConfirmGroupAction = async () => {
    if (!groupAction) return;
    const { kind, group } = groupAction;
    setActionLoading(true);
    try {
      if (kind === 'delete') {
        await api.delete(`/api/orgs/${group.id}`);
      } else {
        await api.post(`/api/orgs/${group.id}/leave`);
      }
      queryClient.removeQueries({ queryKey: ['bootstrap', group.id] });
      if (activeOrgId === group.id) {
        const fallback =
          personalSpaces[0] || organizations.find((o) => o.id !== group.id);
        if (fallback) setActiveOrgId(fallback.id);
      }
      await refetchAuth();
      toast(
        kind === 'delete' ? `已删除分组「${group.name}」` : `已退出分组「${group.name}」`,
        'success'
      );
      setGroupAction(null);
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div className="flex min-h-full w-full flex-col md:h-full md:overflow-hidden">
      {/* Desktop Full-Bleed Continuous Pure-White Top Bar (Aligned 46% / 54% Split!) */}
      <header className="hidden h-[46px] shrink-0 items-center border-b border-[var(--border)] bg-[var(--surface)] md:grid md:grid-cols-[46%_54%]">
        <div className="flex items-center px-5">
          <h1 className="text-[15.5px] font-semibold tracking-tight text-[var(--ink)]">个人与多人账本</h1>
        </div>
        <div className="flex items-center justify-between px-6">
          <span className="text-[15.5px] font-semibold tracking-tight text-[var(--ink)]">
            好友通讯录
          </span>
          {selectedFriendIds.length > 0 && (
            <span className="num text-[12.5px] font-medium text-[var(--accent)]">
              已选 {selectedFriendIds.length} 位好友
            </span>
          )}
        </div>
      </header>

      {/* Mobile Tab Switch */}
      <div className="px-3.5 pt-3.5 md:hidden">
        <div className="icost-seg grid grid-cols-2 text-[13px]">
          <button
            type="button"
            onClick={() => setMobileTab('groups')}
            className={`py-1.5 ${mobileTab === 'groups' ? 'icost-seg-active' : 'text-[var(--ink-2)]'}`}
          >
            多人账本 ({organizations.length})
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('friends')}
            className={`py-1.5 ${mobileTab === 'friends' ? 'icost-seg-active' : 'text-[var(--ink-2)]'}`}
          >
            好友通讯录 {incoming.length > 0 ? `(${incoming.length}新)` : `(${friends.length})`}
          </button>
        </div>
      </div>

      {/* Full-Bleed Independent 2-Pane Split (ZERO max-w voids!) */}
      <div className="flex-1 md:grid md:min-h-0 md:grid-cols-[46%_54%]">
        {/* LEFT PANE: Personal Book + Multi-user Groups List */}
        <div
          className={`space-y-4 px-3.5 pt-3.5 pb-8 md:h-full md:overflow-y-auto md:overscroll-contain md:border-r md:border-[var(--border)] md:px-5 md:py-5 md:pb-12 ${
            mobileTab === 'friends' ? 'hidden md:block' : 'block'
          }`}
        >
            {/* Personal Space Card */}
            <div>
              <div className="mb-1.5 flex items-center justify-between px-1 text-[12px]">
                <span className="font-semibold text-[var(--ink)]">个人账本</span>
                <span className="text-[var(--ink-3)]">独立多账本 · 仅自己可见</span>
              </div>
              <div className="icost-card icost-inset-list-avatar overflow-hidden">
                {personalSpaces.map((space) => {
                  const active = space.id === activeOrgId;
                  return (
                    <div
                      key={space.id}
                      onClick={() => switchAndOpen(space.id)}
                      role="button"
                      tabIndex={0}
                      className={`pressable flex w-full cursor-pointer items-center justify-between px-4 py-3.5 text-left transition-colors ${
                        active ? 'bg-[#F4F7FC] dark:bg-white/[0.06]' : 'hover-row'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <GroupAvatar
                          org={space}
                          userColor={user?.avatar_color}
                          userName={user?.name}
                          userAvatarUrl={user?.avatar_url}
                          size="lg"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[15px] font-semibold text-[var(--ink)]">
                              {space.name}
                            </span>
                            <span className="rounded-[5px] bg-[var(--surface-2)] px-1.5 py-[1px] text-[10.5px] font-medium text-[var(--ink-2)]">
                              个人
                            </span>
                          </div>
                          <div className="num mt-0.5 text-[12px] text-[var(--ink-3)]">
                            {space.ledger_count || 1} 个账本 · {space.base_currency}
                          </div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          title="编辑个人头像和昵称"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingProfile(true);
                          }}
                          className="pressable flex h-7 w-7 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--ink-3)] hover:text-[var(--accent)]"
                        >
                          <Edit theme="outline" size="13" strokeWidth={3.4} />
                        </button>
                        <span
                          className={`rounded-full px-2.5 py-1 text-[12px] font-medium ${
                            active
                              ? 'bg-[var(--accent)] text-white'
                              : 'bg-[var(--surface-2)] text-[var(--ink-2)]'
                          }`}
                        >
                          {active ? '当前' : '进入'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Multi-user Groups List */}
            <div>
              <div className="mb-1.5 flex items-center justify-between px-1 text-[12px]">
                <span className="font-semibold text-[var(--ink)]">
                  多人账本 · 分组 ({groupSpaces.length})
                </span>
                <span className="text-[var(--ink-3)]">多人实时同步 · 报销 / AA</span>
              </div>

              {groupSpaces.length === 0 ? (
                <div className="icost-card py-12 text-center">
                  <div className="mx-auto mb-2.5 flex h-11 w-11 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--ink-3)]">
                    <PeoplesTwo theme="outline" size="22" strokeWidth={3} />
                  </div>
                  <div className="text-[13.5px] text-[var(--ink-3)]">
                    还没有多人账本分组，从右侧勾选好友即可一键新建
                  </div>
                </div>
              ) : (
                <div className="icost-card icost-inset-list-avatar overflow-hidden">
                  {groupSpaces.map((group) => {
                    const active = group.id === activeOrgId;
                    const canEdit = group.role === 'owner' || group.role === 'admin';
                    const previewNames = (group.member_previews ?? []).map((p) => p.name);
                    const totalMembers = group.member_count || previewNames.length || 1;
                    return (
                      <div
                        key={group.id}
                        onClick={() => switchAndOpen(group.id)}
                        role="button"
                        tabIndex={0}
                        className={`pressable flex w-full cursor-pointer items-center justify-between gap-2 px-4 py-3.5 text-left transition-colors ${
                          active ? 'bg-[#F4F7FC] dark:bg-white/[0.06]' : 'hover-row'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <GroupAvatar org={group} size="lg" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-[15px] font-semibold text-[var(--ink)]">
                                {group.name}
                              </span>
                              {group.role === 'owner' && (
                                <span className="shrink-0 rounded-[5px] bg-[var(--brand-soft)] px-1.5 py-[1px] text-[10px] font-medium text-[var(--brand)]">
                                  创建者
                                </span>
                              )}
                            </div>
                            <div className="num mt-0.5 truncate text-[12px] text-[var(--ink-3)]">
                              {totalMembers} 人 · {group.ledger_count || 1} 个账本 ·{' '}
                              {group.base_currency}
                            </div>
                            {previewNames.length > 0 && (
                              <div className="mt-1 flex items-center gap-1.5">
                                <div className="flex -space-x-1.5">
                                  {(group.member_previews ?? []).slice(0, 4).map((p) => (
                                    <span
                                      key={p.user_id}
                                      className="inline-flex rounded-full ring-[1.5px] ring-[var(--surface)]"
                                    >
                                      <UserAvatar
                                        name={p.name}
                                        avatarColor={p.avatar_color}
                                        avatarUrl={p.avatar_url}
                                        size="xs"
                                        className="!h-4 !w-4 !text-[9px]"
                                      />
                                    </span>
                                  ))}
                                </div>
                                <span className="truncate text-[11.5px] text-[var(--ink-2)]">
                                  {previewNames.slice(0, 3).join('、')}
                                  {totalMembers > 3 ? ` 等 ${totalMembers} 人` : ''}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            title="查看与管理分组成员"
                            onClick={(e) => {
                              e.stopPropagation();
                              setMembersModalGroup(group);
                            }}
                            className="pressable inline-flex h-7 items-center gap-1 rounded-full bg-[var(--surface-2)] px-2.5 text-[12px] font-medium text-[var(--ink-2)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                          >
                            <Peoples theme="outline" size="13" strokeWidth={3.4} />
                            <span>成员</span>
                          </button>
                          {canEdit && (
                            <button
                              type="button"
                              title="修改分组头像和名称"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingGroup(group);
                              }}
                              className="pressable flex h-7 w-7 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--ink-3)] hover:text-[var(--accent)]"
                            >
                              <Edit theme="outline" size="13" strokeWidth={3.4} />
                            </button>
                          )}
                          {group.role === 'owner' ? (
                            <button
                              type="button"
                              title="删除分组"
                              onClick={(e) => {
                                e.stopPropagation();
                                setGroupAction({ kind: 'delete', group });
                              }}
                              className="pressable flex h-7 w-7 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--ink-3)] hover:bg-[var(--icost-coral)]/12 hover:text-[var(--icost-coral-bright)]"
                            >
                              <Delete theme="outline" size="13" strokeWidth={3.4} />
                            </button>
                          ) : (
                            <button
                              type="button"
                              title="退出分组"
                              onClick={(e) => {
                                e.stopPropagation();
                                setGroupAction({ kind: 'leave', group });
                              }}
                              className="pressable flex h-7 w-7 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--ink-3)] hover:bg-[var(--icost-coral)]/12 hover:text-[var(--icost-coral-bright)]"
                            >
                              <Logout theme="outline" size="13" strokeWidth={3.4} />
                            </button>
                          )}
                          <span
                            className={`rounded-full px-2.5 py-1 text-[12px] font-medium ${
                              active
                                ? 'bg-[var(--accent)] text-white'
                                : 'bg-[var(--surface-2)] text-[var(--ink-2)]'
                            }`}
                          >
                            {active ? '当前' : '进入'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

        {/* RIGHT PANE: WeChat-Style Friends List + Pull Group Creator */}
        <div
          className={`space-y-4 px-3.5 pt-3.5 pb-8 md:h-full md:overflow-y-auto md:overscroll-contain md:px-6 md:py-5 md:pb-12 ${
            mobileTab === 'groups' ? 'hidden md:block' : 'block'
          }`}
        >
            {/* Add Friend Search Bar */}
            <div className="icost-card p-4">
              <div className="mb-2.5 flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-[7px] bg-[var(--icost-green)] text-white">
                  <AddUser theme="outline" size="14" strokeWidth={3.5} />
                </span>
                <span className="text-[14px] font-semibold text-[var(--ink)]">添加好友</span>
                <span className="ml-auto text-[11.5px] text-[var(--ink-3)]">
                  输入对方注册邮箱或昵称
                </span>
              </div>

              <form onSubmit={handleSearchUser} className="flex gap-2">
                <div className="flex flex-1 items-center gap-2 rounded-[10px] bg-[var(--surface-2)] px-3 py-2">
                  <Search theme="outline" size="15" fill="var(--ink-3)" strokeWidth={3.2} />
                  <input
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      if (!e.target.value.trim()) setSearchResults(null);
                    }}
                    placeholder="搜索好友邮箱 / 昵称"
                    className="w-full bg-transparent text-[13.5px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setSearchResults(null);
                      }}
                      className="text-[var(--ink-3)]"
                    >
                      <Close theme="outline" size="13" strokeWidth={3.5} />
                    </button>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={searching}
                  className="pressable rounded-[10px] bg-[var(--accent)] px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-50"
                >
                  {searching ? '查找中' : '查找'}
                </button>
              </form>

              {searchResults !== null && (
                <div className="mt-3 divide-y divide-[var(--border)] rounded-[10px] bg-[var(--surface-2)]">
                  {searchResults.length === 0 ? (
                    <div className="py-4 text-center text-[12.5px] text-[var(--ink-3)]">
                      未找到匹配用户（对方需先注册账号）
                    </div>
                  ) : (
                    searchResults.map((u) => (
                      <div key={u.id} className="flex items-center justify-between px-3 py-2.5">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <UserAvatar
                            name={u.name}
                            avatarColor={u.avatar_color}
                            avatarUrl={u.avatar_url}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <div className="truncate text-[13.5px] font-semibold">{u.name}</div>
                            <div className="truncate text-[11.5px] text-[var(--ink-3)]">{u.email}</div>
                          </div>
                        </div>
                        {u.relation === 'self' ? (
                          <span className="text-[12px] text-[var(--ink-3)]">我自己</span>
                        ) : u.relation === 'friend' ? (
                          <span className="rounded-full bg-[#52BC6C]/15 px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--icost-green)]">
                            已是好友
                          </span>
                        ) : u.relation === 'pending_out' ? (
                          <span className="text-[12px] text-[var(--ink-3)]">已申请</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleSendFriendRequest({ user_id: u.id })}
                            className="pressable rounded-lg bg-[var(--accent)] px-3 py-1 text-[12px] font-semibold text-white"
                          >
                            {u.relation === 'pending_in' ? '通过' : '加好友'}
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Incoming Friend Requests ("新的朋友") */}
            {incoming.length > 0 && (
              <div className="icost-card overflow-hidden">
                <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-2.5">
                  <span className="text-[13px] font-semibold text-[var(--ink)]">
                    新的朋友 ({incoming.length})
                  </span>
                </div>
                <div className="icost-inset-list-avatar">
                  {incoming.map((req) => (
                    <div key={req.id} className="flex items-center justify-between gap-2 px-4 py-3">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <UserAvatar
                          name={req.name}
                          avatarColor={req.avatar_color}
                          avatarUrl={req.avatar_url}
                          size="md"
                        />
                        <div className="min-w-0">
                          <div className="truncate text-[14px] font-semibold">{req.name}</div>
                          <div className="truncate text-[12px] text-[var(--ink-3)]">{req.email}</div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleRespondRequest(req.id, 'reject')}
                          className="pressable rounded-lg bg-[var(--surface-2)] px-2.5 py-1 text-[12px] font-medium text-[var(--ink-2)]"
                        >
                          忽略
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRespondRequest(req.id, 'accept')}
                          className="pressable rounded-lg bg-[var(--icost-green)] px-3 py-1 text-[12px] font-semibold text-white"
                        >
                          同意
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* WeChat Contacts List + Pull Group Action */}
            <div className="icost-card overflow-hidden">
              <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
                <div className="flex items-center gap-2">
                  <span className="flex h-6 w-6 items-center justify-center rounded-[7px] bg-[var(--accent)] text-white">
                    <User theme="outline" size="14" strokeWidth={3.5} />
                  </span>
                  <span className="text-[14px] font-semibold text-[var(--ink)]">
                    好友通讯录 ({friends.length})
                  </span>
                </div>
                {selectedFriendIds.length > 0 && (
                  <span className="num text-[12px] font-medium text-[var(--accent)]">
                    已选 {selectedFriendIds.length} 人（共 {selectedFriendIds.length + 1} 人）
                  </span>
                )}
              </div>

              {friends.length === 0 ? (
                <div className="px-4 py-10 text-center text-[13px] text-[var(--ink-3)]">
                  暂无好友，在上方输入好友邮箱即可添加；添加后勾选 1 位及以上好友即可新建多人账本分组
                </div>
              ) : (
                <div className="icost-inset-list-avatar">
                  {friends.map((f) => {
                    const checked = selectedFriendIds.includes(f.user_id);
                    return (
                      <button
                        key={f.user_id}
                        type="button"
                        onClick={() => toggleSelectFriend(f.user_id)}
                        className="hover-row pressable flex w-full items-center gap-3 px-4 py-3 text-left"
                      >
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
                            checked
                              ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                              : 'border-[var(--border-strong)]'
                          }`}
                        >
                          {checked && <Check theme="outline" size="12" strokeWidth={4} />}
                        </span>
                        <UserAvatar
                          name={f.name}
                          avatarColor={f.avatar_color}
                          avatarUrl={f.avatar_url}
                          size="md"
                          shape="rounded"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[14px] font-semibold text-[var(--ink)]">
                            {f.name}
                          </div>
                          <div className="truncate text-[12px] text-[var(--ink-3)]">{f.email}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Create Group Bar */}
              <form
                onSubmit={handlePullGroup}
                className="space-y-2.5 border-t border-[var(--border)] bg-[var(--surface-2)]/70 p-3.5"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={groupName}
                    onChange={(e) => setGroupName(e.target.value)}
                    placeholder={
                      selectedFriendIds.length > 0
                        ? '分组名称（留空自动以成员命名）'
                        : '输入分组名称，或先勾选上方好友新建分组'
                    }
                    className="min-w-[180px] flex-1 rounded-[10px] bg-[var(--surface)] px-3 py-2 text-[13.5px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
                  />
                  <ICostSelect
                    variant="pill"
                    align="right"
                    value={groupCurrency}
                    onChange={setGroupCurrency}
                    menuWidth={195}
                    className="num bg-[var(--surface)] py-2"
                    options={CURRENCIES.map((c) => ({
                      value: c.code,
                      label: c.code,
                      sublabel: c.name,
                      badge: c.symbol,
                    }))}
                  />
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={creatingGroup}
                    className="pressable flex flex-1 items-center justify-center gap-1.5 rounded-[10px] bg-[var(--accent)] py-2.5 text-[13.5px] font-semibold text-white disabled:opacity-50"
                  >
                    <PeoplePlusOne theme="outline" size="16" strokeWidth={3.5} />
                    {creatingGroup
                      ? '创建中…'
                      : selectedFriendIds.length > 0
                        ? `拉 ${selectedFriendIds.length} 位好友新建分组`
                        : '新建分组'}
                  </button>

                  {selectedFriendIds.length > 0 &&
                    currentOrg &&
                    currentOrg.kind !== 'personal' &&
                    (currentOrg.role === 'owner' || currentOrg.role === 'admin') && (
                      <button
                        type="button"
                        onClick={handleAddSelectedToCurrentGroup}
                        className="pressable flex items-center justify-center gap-1 rounded-[10px] bg-[var(--surface)] px-3.5 py-2.5 text-[13px] font-semibold text-[var(--accent)]"
                      >
                        <Plus theme="outline" size="14" strokeWidth={3.5} />
                        拉入当前分组
                      </button>
                    )}
                </div>
              </form>
            </div>

            {outgoing.length > 0 && (
              <div className="icost-card overflow-hidden">
                <div className="border-b border-[var(--border)] px-4 py-2 text-[12px] text-[var(--ink-3)]">
                  等待对方通过 ({outgoing.length})
                </div>
                <div className="divide-y divide-[var(--border)]">
                  {outgoing.map((req) => (
                    <div key={req.id} className="flex items-center justify-between px-4 py-2.5 text-[13px]">
                      <span className="font-medium text-[var(--ink)]">
                        {req.name} <span className="text-[var(--ink-3)]">({req.email})</span>
                      </span>
                      <span className="text-[12px] text-[var(--ink-3)]">已发送</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
        </div>
      </div>

      <UserProfileModal open={editingProfile} onClose={() => setEditingProfile(false)} />
      <GroupEditModal
        open={Boolean(editingGroup)}
        org={editingGroup}
        onClose={() => setEditingGroup(null)}
      />
      <GroupMembersModal
        open={Boolean(membersModalGroup)}
        org={membersModalGroup}
        onClose={() => setMembersModalGroup(null)}
        onGroupRemoved={(removedId) => {
          if (activeOrgId === removedId) {
            const fallback =
              personalSpaces[0] || organizations.find((o) => o.id !== removedId);
            if (fallback) setActiveOrgId(fallback.id);
          }
        }}
      />
      <ConfirmActionModal
        open={Boolean(groupAction)}
        loading={actionLoading}
        title={
          groupAction?.kind === 'delete'
            ? `删除分组「${groupAction.group.name}」？`
            : groupAction?.kind === 'leave'
              ? `退出分组「${groupAction.group.name}」？`
              : ''
        }
        description={
          groupAction?.kind === 'delete'
            ? '删除后该分组内的所有账本、账单流水、账户与成员关系将被永久清除，且无法恢复。'
            : '退出后你将无法再查看或记录该分组账单，如需重新加入需由管理员再次邀请。'
        }
        confirmLabel={groupAction?.kind === 'delete' ? '确认删除' : '确认退出'}
        onConfirm={handleConfirmGroupAction}
        onClose={() => setGroupAction(null)}
      />
    </div>
  );
}
