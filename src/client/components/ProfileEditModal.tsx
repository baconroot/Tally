import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, Close, Delete } from '@icon-park/react';
import type { Organization } from '@shared/types';
import { api } from '@client/lib/api';
import { compressAvatarImage } from '@client/lib/image';
import { DynamicIcon, PICKABLE_COLORS } from '@client/lib/icons';
import { useAuth } from '@client/contexts/AuthContext';
import { useOrg } from '@client/contexts/OrgContext';
import { GroupAvatar, UserAvatar } from './GroupAvatar';
import { useToast } from './Toast';

const GROUP_ICON_KEYS = [
  'peoples',
  'home',
  'building',
  'bowl',
  'coffee',
  'airplane',
  'car',
  'shopping',
  'game',
  'heart',
  'star',
  'gift',
  'laptop',
  'camera',
  'music',
  'sports',
  'cat',
  'wallet',
  'notebook',
  'briefcase',
  'grad-cap',
  'ticket',
  'flag',
  'sparkles',
];

/**
 * Clean iCost-style modal for editing the current user's own avatar (R2 upload or color) & nickname.
 */
export function UserProfileModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { user, refetchAuth } = useAuth();
  const { refetchOrg } = useOrg();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState(user?.name || '');
  const [avatarColor, setAvatarColor] = useState(user?.avatar_color || '#DF6E5B');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(user?.avatar_url ?? null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !user) return;
    setName(user.name);
    setAvatarColor(user.avatar_color || '#DF6E5B');
    setAvatarUrl(user.avatar_url ?? null);
  }, [open, user]);

  if (!open || !user) return null;

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      const compressed = await compressAvatarImage(file);
      const fd = new FormData();
      fd.append('file', compressed);
      const res = await api.post<{ avatar_url: string }>('/api/avatars/me', fd);
      setAvatarUrl(res.avatar_url);
      await Promise.all([refetchAuth(), refetchOrg()]);
      toast('头像已更新', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast('请输入昵称', 'error');
      return;
    }
    setSaving(true);
    try {
      await api.patch('/api/auth/me', {
        name: name.trim(),
        avatar_color: avatarColor,
        avatar_url: avatarUrl,
      });
      await Promise.all([refetchAuth(), refetchOrg()]);
      toast('个人资料已保存', 'success');
      onClose();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-black/32 backdrop-blur-[2px] md:items-center md:p-4"
      onClick={onClose}
    >
      <div
        className="drawer-up md:modal-pop w-full max-w-[390px] overflow-hidden rounded-t-[22px] bg-[var(--bg)] shadow-[0_24px_60px_rgba(0,0,0,0.22)] md:rounded-[20px]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-4 pb-3">
          <span className="text-[16px] font-bold text-[var(--ink)]">编辑个人资料</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="pressable flex h-7 w-7 items-center justify-center rounded-full bg-[var(--surface)] text-[var(--ink-2)]"
          >
            <Close theme="outline" size="14" strokeWidth={3.5} />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-4 px-5 pb-5">
          {/* Avatar Picker */}
          <div className="flex flex-col items-center pt-1">
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
              className="pressable group relative rounded-full"
            >
              <UserAvatar
                name={name || user.name}
                avatarColor={avatarColor}
                avatarUrl={avatarUrl}
                size="xl"
                className="shadow-[0_2px_12px_rgba(0,0,0,0.08)] ring-[3px] ring-[var(--surface)]"
              />
              <span className="absolute right-0 bottom-0 flex h-7 w-7 items-center justify-center rounded-full bg-[var(--accent)] text-white shadow-sm ring-2 ring-[var(--bg)]">
                <Camera theme="outline" size="14" strokeWidth={3.4} />
              </span>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              onChange={handleUpload}
              className="hidden"
            />

            <div className="mt-3 flex items-center gap-2">
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileRef.current?.click()}
                className="pressable rounded-full bg-[var(--surface)] px-3 py-1 text-[12px] font-medium text-[var(--accent)]"
              >
                {uploading ? '上传中…' : '上传图片'}
              </button>
              {avatarUrl && (
                <button
                  type="button"
                  onClick={() => setAvatarUrl(null)}
                  className="pressable inline-flex items-center gap-1 rounded-full bg-[var(--surface)] px-3 py-1 text-[12px] font-medium text-[var(--ink-2)] hover:text-[var(--icost-coral)]"
                >
                  <Delete theme="outline" size="12" strokeWidth={3.4} />
                  移除图片
                </button>
              )}
            </div>
          </div>

          {/* Name & Color Card */}
          <div className="icost-card icost-inset-list overflow-hidden text-[14px]">
            <div className="flex items-center px-4 py-3.5">
              <span className="w-16 shrink-0 text-[var(--ink-2)]">昵称</span>
              <input
                required
                maxLength={40}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="输入你的昵称"
                className="flex-1 bg-transparent text-right font-medium text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
              />
            </div>

            <div className="px-4 py-3.5">
              <div className="mb-2.5 flex items-center justify-between text-[13px]">
                <span className="text-[var(--ink-2)]">头像底色</span>
                <span className="text-[11.5px] text-[var(--ink-3)]">
                  {avatarUrl ? '移除图片后生效' : '纯色首字头像'}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {PICKABLE_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => {
                      setAvatarColor(c);
                      if (avatarUrl) setAvatarUrl(null);
                    }}
                    className={`h-6 w-6 rounded-full transition-transform ${
                      !avatarUrl && avatarColor === c
                        ? 'scale-110 ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--surface)]'
                        : ''
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={saving || uploading || !name.trim()}
            className="pressable w-full rounded-[12px] bg-[var(--accent)] py-2.5 text-[14.5px] font-semibold text-white disabled:opacity-45"
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </form>
      </div>
    </div>,
    document.body
  );
}

/**
 * Clean iCost-style modal for editing any Multi-user Group (多人账本分组) avatar & name.
 * Supports: Custom R2 Photo, IconPark Icon + Color, or WeChat-style Member Collage.
 */
export function GroupEditModal({
  open,
  org,
  onClose,
}: {
  open: boolean;
  org: Organization | null;
  onClose: () => void;
}) {
  const { refetchAuth } = useAuth();
  const { refetchOrg } = useOrg();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [avatarColor, setAvatarColor] = useState('#007DFF');
  const [icon, setIcon] = useState('collage');
  const [avatarMode, setAvatarMode] = useState<'photo' | 'icon' | 'collage'>('collage');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !org) return;
    setName(org.name);
    setAvatarUrl(org.avatar_url ?? null);
    setAvatarColor(org.avatar_color || '#007DFF');
    const isDefaultCollage =
      !org.icon || org.icon === 'collage' || org.icon === 'peoples' || org.icon === 'building-2';
    setIcon(isDefaultCollage ? 'peoples' : org.icon);
    if (org.avatar_url) {
      setAvatarMode('photo');
    } else if (isDefaultCollage && (org.member_previews?.length ?? 0) >= 2) {
      setAvatarMode('collage');
    } else {
      setAvatarMode('icon');
    }
  }, [open, org]);

  if (!open || !org) return null;

  const previewOrg: Organization = {
    ...org,
    name: name || org.name,
    avatar_url: avatarMode === 'photo' ? avatarUrl : null,
    avatar_color: avatarColor,
    icon: avatarMode === 'collage' ? 'collage' : icon,
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      const compressed = await compressAvatarImage(file);
      const fd = new FormData();
      fd.append('file', compressed);
      const res = await api.post<{ avatar_url: string }>(`/api/orgs/${org.id}/avatar`, fd);
      setAvatarUrl(res.avatar_url);
      setAvatarMode('photo');
      await Promise.all([refetchAuth(), refetchOrg()]);
      toast('分组头像已更新', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast('请输入分组名称', 'error');
      return;
    }
    setSaving(true);
    try {
      await api.patch(`/api/orgs/${org.id}`, {
        name: name.trim(),
        avatar_url: avatarMode === 'photo' ? avatarUrl : null,
        avatar_color: avatarColor,
        icon: avatarMode === 'collage' ? 'collage' : icon,
      });
      await Promise.all([refetchAuth(), refetchOrg()]);
      toast('分组已更新', 'success');
      onClose();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-black/32 backdrop-blur-[2px] md:items-center md:p-4"
      onClick={onClose}
    >
      <div
        className="drawer-up md:modal-pop flex max-h-[88dvh] w-full max-w-[410px] flex-col overflow-hidden rounded-t-[22px] bg-[var(--bg)] shadow-[0_24px_60px_rgba(0,0,0,0.22)] md:rounded-[20px]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between px-5 pt-4 pb-3">
          <span className="text-[16px] font-bold text-[var(--ink)]">编辑分组</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="pressable flex h-7 w-7 items-center justify-center rounded-full bg-[var(--surface)] text-[var(--ink-2)]"
          >
            <Close theme="outline" size="14" strokeWidth={3.5} />
          </button>
        </div>

        <form onSubmit={handleSave} className="sheet-scroll space-y-3.5 px-5 pb-5">
          {/* Live Preview */}
          <div className="flex flex-col items-center pt-1">
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
              className="pressable relative rounded-[20px]"
            >
              <GroupAvatar org={previewOrg} size="xl" />
              <span className="absolute -right-1 -bottom-1 flex h-7 w-7 items-center justify-center rounded-full bg-[var(--accent)] text-white shadow-sm ring-2 ring-[var(--bg)]">
                <Camera theme="outline" size="14" strokeWidth={3.4} />
              </span>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              onChange={handleUpload}
              className="hidden"
            />
          </div>

          {/* Group Name */}
          <div className="icost-card flex items-center px-4 py-3.5 text-[14px]">
            <span className="w-20 shrink-0 text-[var(--ink-2)]">分组名称</span>
            <input
              required
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="输入分组名称"
              className="flex-1 bg-transparent text-right font-medium text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
            />
          </div>

          {/* Avatar Mode Switch */}
          <div className="icost-card space-y-3 p-3.5">
            <div className="icost-seg grid grid-cols-3 text-[12.5px]">
              <button
                type="button"
                onClick={() => setAvatarMode('photo')}
                className={`py-1.5 ${avatarMode === 'photo' ? 'icost-seg-active' : 'text-[var(--ink-2)]'}`}
              >
                图片头像
              </button>
              <button
                type="button"
                onClick={() => setAvatarMode('icon')}
                className={`py-1.5 ${avatarMode === 'icon' ? 'icost-seg-active' : 'text-[var(--ink-2)]'}`}
              >
                图标头像
              </button>
              <button
                type="button"
                onClick={() => setAvatarMode('collage')}
                className={`py-1.5 ${avatarMode === 'collage' ? 'icost-seg-active' : 'text-[var(--ink-2)]'}`}
              >
                成员拼图
              </button>
            </div>

            {avatarMode === 'photo' && (
              <div className="flex flex-col items-center gap-2 py-2 text-center">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileRef.current?.click()}
                  className="pressable rounded-[10px] bg-[var(--accent-soft)] px-4 py-2 text-[13px] font-medium text-[var(--accent)]"
                >
                  {uploading ? '上传中…' : avatarUrl ? '更换分组图片' : '选择图片上传'}
                </button>
                <span className="text-[11.5px] text-[var(--ink-3)]">
                  自动裁剪为方形头像并同步到所有成员
                </span>
              </div>
            )}

            {avatarMode === 'icon' && (
              <div className="space-y-3 pt-1">
                <div className="flex flex-wrap gap-2">
                  {PICKABLE_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setAvatarColor(c)}
                      className={`h-6 w-6 rounded-full transition-transform ${
                        avatarColor === c
                          ? 'scale-110 ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--surface)]'
                          : ''
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
                <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-8">
                  {GROUP_ICON_KEYS.map((key) => {
                    const active = icon === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setIcon(key)}
                        className={`flex h-9 w-9 items-center justify-center rounded-[10px] transition-colors ${
                          active
                            ? 'text-white'
                            : 'bg-[var(--surface-2)] text-[var(--ink)] hover:bg-[var(--surface-3)]'
                        }`}
                        style={active ? { backgroundColor: avatarColor } : undefined}
                      >
                        <DynamicIcon name={key} className="h-[18px] w-[18px]" />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {avatarMode === 'collage' && (
              <div className="py-2 text-center text-[12.5px] text-[var(--ink-3)]">
                {(org.member_previews?.length ?? 0) >= 2
                  ? '自动拼接成员头像，成员修改头像后会实时同步'
                  : '分组达到 2 位及以上成员后将自动展示成员拼图'}
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={saving || uploading || !name.trim()}
            className="pressable w-full rounded-[12px] bg-[var(--accent)] py-2.5 text-[14.5px] font-semibold text-white disabled:opacity-45"
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </form>
      </div>
    </div>,
    document.body
  );
}
