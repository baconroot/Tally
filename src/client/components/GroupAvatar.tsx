import type { MemberPreview, Organization } from '@shared/types';
import { User } from '@icon-park/react';
import { DynamicIcon } from '@client/lib/icons';

/**
 * Reusable User Avatar supporting custom uploaded R2 photo or crisp colored initial.
 */
export function UserAvatar({
  name,
  avatarColor = '#DF6E5B',
  avatarUrl,
  size = 'md',
  shape = 'circle',
  className = '',
}: {
  name?: string | null;
  avatarColor?: string;
  avatarUrl?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  shape?: 'circle' | 'rounded';
  className?: string;
}) {
  const sizeCls =
    size === 'xs'
      ? 'h-5 w-5 text-[10px]'
      : size === 'sm'
        ? 'h-8 w-8 text-[13px]'
        : size === 'lg'
          ? 'h-11 w-11 text-[16px]'
          : size === 'xl'
            ? 'h-[74px] w-[74px] text-[27px]'
            : 'h-9 w-9 text-[14px]';

  const radiusCls =
    shape === 'circle'
      ? 'rounded-full'
      : size === 'sm'
        ? 'rounded-[9px]'
        : size === 'lg'
          ? 'rounded-[12px]'
          : size === 'xl'
            ? 'rounded-[20px]'
            : 'rounded-[10px]';

  if (avatarUrl) {
    return (
      <img
        src={avatarUrl}
        alt={name || '头像'}
        className={`shrink-0 object-cover ${sizeCls} ${radiusCls} ${className}`}
      />
    );
  }

  return (
    <span
      className={`flex shrink-0 items-center justify-center font-bold text-white ${sizeCls} ${radiusCls} ${className}`}
      style={{ backgroundColor: avatarColor || '#DF6E5B' }}
    >
      {name ? (
        name.slice(0, 1)
      ) : (
        <User theme="outline" size="54%" fill="#ffffff" strokeWidth={3.2} />
      )}
    </span>
  );
}

/**
 * Avatar for Personal space (shows user's own avatar) or Multi-user Group (分组):
 * 1) Custom uploaded R2 image (`org.avatar_url`)
 * 2) WeChat-style 2x2 member collage (when `icon` is `'collage'` / default `'peoples'` / `'building-2'` and >= 2 members)
 * 3) Custom IconPark icon + custom `org.avatar_color`
 */
export function GroupAvatar({
  org,
  userColor = '#DF6E5B',
  userName = '我',
  userAvatarUrl,
  size = 'md',
}: {
  org: Pick<
    Organization,
    'name' | 'kind' | 'icon' | 'avatar_url' | 'avatar_color' | 'member_previews' | 'member_count'
  > | null;
  userColor?: string;
  userName?: string;
  userAvatarUrl?: string | null;
  size?: 'sm' | 'rail' | 'md' | 'lg' | 'xl';
}) {
  const boxCls =
    size === 'sm'
      ? 'h-8 w-8 rounded-[9px]'
      : size === 'rail'
        ? 'h-9 w-9 rounded-[10px] ring-1 ring-black/[0.06] dark:ring-white/10'
        : size === 'lg'
          ? 'h-11 w-11 rounded-[12px]'
          : size === 'xl'
            ? 'h-[76px] w-[76px] rounded-[20px]'
            : 'h-10 w-10 rounded-[11px]';

  if (!org || org.kind === 'personal') {
    const circleCls =
      size === 'sm'
        ? 'h-8 w-8 text-[13px]'
        : size === 'rail'
          ? 'h-9 w-9 text-[14px] ring-1 ring-black/[0.06] dark:ring-white/10'
          : size === 'lg'
            ? 'h-11 w-11 text-[16px]'
            : size === 'xl'
              ? 'h-[76px] w-[76px] text-[28px]'
              : 'h-10 w-10 text-[15px]';

    if (userAvatarUrl) {
      return (
        <img
          src={userAvatarUrl}
          alt={userName || '个人'}
          className={`shrink-0 rounded-full object-cover shadow-xs ${circleCls}`}
        />
      );
    }

    return (
      <span
        className={`flex shrink-0 items-center justify-center rounded-full font-bold text-white shadow-xs ${circleCls}`}
        style={{ backgroundColor: userColor }}
      >
        {userName ? (
          userName.slice(0, 1)
        ) : (
          <User theme="outline" size="55%" fill="#ffffff" strokeWidth={3.2} />
        )}
      </span>
    );
  }

  // 1. Custom uploaded group photo from R2
  if (org.avatar_url) {
    return (
      <img
        src={org.avatar_url}
        alt={org.name || '分组头像'}
        className={`shrink-0 object-cover shadow-xs ${boxCls}`}
      />
    );
  }

  const previews: MemberPreview[] = org.member_previews ?? [];
  const wantsCollage =
    !org.icon || org.icon === 'collage' || org.icon === 'peoples' || org.icon === 'building-2';

  // 2. WeChat-style 2×2 tiled member collage (supports individual member photos too!)
  if (wantsCollage && previews.length >= 2) {
    const tiles = previews.slice(0, 4);
    const tileFont =
      size === 'sm'
        ? 'text-[8px]'
        : size === 'lg'
          ? 'text-[10px]'
          : size === 'xl'
            ? 'text-[15px]'
            : 'text-[9px]';
    const tileRadius = size === 'xl' ? 'rounded-[6px]' : 'rounded-[3px]';
    return (
      <span
        className={`grid shrink-0 grid-cols-2 gap-[2px] overflow-hidden bg-[var(--surface-3)] p-[2px] ${boxCls}`}
      >
        {tiles.map((m) =>
          m.avatar_url ? (
            <img
              key={m.user_id}
              src={m.avatar_url}
              alt={m.name}
              className={`h-full w-full object-cover ${tileRadius}`}
            />
          ) : (
            <span
              key={m.user_id}
              className={`flex items-center justify-center font-bold text-white leading-none ${tileFont} ${tileRadius}`}
              style={{ backgroundColor: m.avatar_color || '#3B74F6' }}
            >
              {m.name.slice(0, 1)}
            </span>
          )
        )}
        {tiles.length === 2 && (
          <>
            <span className={`${tileRadius} bg-[var(--surface)]/70`} />
            <span className={`${tileRadius} bg-[var(--surface)]/70`} />
          </>
        )}
        {tiles.length === 3 && <span className={`${tileRadius} bg-[var(--surface)]/70`} />}
      </span>
    );
  }

  // 3. Custom IconPark icon + custom color badge
  const iconKey = org.icon && org.icon !== 'collage' ? org.icon : 'peoples';
  return (
    <span
      className={`flex shrink-0 items-center justify-center text-white shadow-xs ${boxCls}`}
      style={{ backgroundColor: org.avatar_color || '#007DFF' }}
    >
      <DynamicIcon name={iconKey} className="h-[52%] w-[52%]" />
    </span>
  );
}
