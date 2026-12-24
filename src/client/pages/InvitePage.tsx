import { useEffect, useState } from 'react';
import { api } from '@client/lib/api';
import { DynamicIcon } from '@client/lib/icons';
import { useAuth } from '@client/contexts/AuthContext';
import { useOrg } from '@client/contexts/OrgContext';
import { useToast } from '@client/components/Toast';
import { AuthPage } from './AuthPage';

interface InviteLookup {
  valid: boolean;
  reason: string | null;
  invite: {
    token: string;
    org_id: string;
    org_name: string;
    org_icon: string;
    base_currency: string;
    member_count: number;
    role: string;
    expires_at: string;
  };
}

const ROLE_LABELS: Record<string, string> = {
  owner: '所有者',
  admin: '管理员',
  member: '成员',
  viewer: '只读',
};

export function InvitePage({
  token,
  onDone,
}: {
  token: string;
  onDone: () => void;
}) {
  const { user, refetchAuth } = useAuth();
  const { setActiveOrgId } = useOrg();
  const { toast } = useToast();

  const [info, setInfo] = useState<InviteLookup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    api
      .get<InviteLookup>(`/api/invites/${token}`)
      .then(setInfo)
      .catch((err) => setError((err as Error).message));
  }, [token]);

  const handleJoin = async () => {
    setJoining(true);
    try {
      const res = await api.post<{ orgId: string }>(`/api/invites/${token}/accept`);
      await refetchAuth();
      setActiveOrgId(res.orgId);
      toast('已加入多人账本分组', 'success');
      onDone();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setJoining(false);
    }
  };

  if (error) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-[var(--bg)] px-6">
        <div className="icost-card w-full max-w-xs p-6 text-center">
          <div className="text-[16px] font-semibold text-[var(--ink)]">{error}</div>
          <button
            type="button"
            onClick={onDone}
            className="pressable mt-5 w-full rounded-[12px] bg-[#F2AE24] py-2.5 text-[14px] font-semibold text-[#FFFDF7] hover:bg-[#E7A31A]"
          >
            返回
          </button>
        </div>
      </div>
    );
  }

  if (!info) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[var(--bg)] text-[14px] text-[var(--ink-3)]">
        加载中…
      </div>
    );
  }

  if (!info.valid) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-[var(--bg)] px-6">
        <div className="icost-card w-full max-w-xs p-6 text-center">
          <div className="text-[16px] font-semibold">邀请链接{info.reason || '已失效'}</div>
          <button
            type="button"
            onClick={onDone}
            className="pressable mt-5 w-full rounded-[12px] bg-[#F2AE24] py-2.5 text-[14px] font-semibold text-[#FFFDF7] hover:bg-[#E7A31A]"
          >
            返回首页
          </button>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthPage
        inviteToken={token}
        inviteOrgName={info.invite.org_name}
        onSuccess={onDone}
      />
    );
  }

  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-[var(--bg)] px-6">
      <div className="icost-card w-full max-w-xs p-6 text-center">
        <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-[#FEC41E] text-white">
          <DynamicIcon name={info.invite.org_icon} className="h-7 w-7" />
        </div>
        <div className="text-[18px] font-bold text-[var(--ink)]">{info.invite.org_name}</div>
        <div className="num mt-1 text-[13px] text-[var(--ink-3)]">
          {info.invite.member_count} 位成员 · 角色：{ROLE_LABELS[info.invite.role] || info.invite.role}
        </div>
        <div className="mt-6 flex gap-2">
          <button
            type="button"
            onClick={onDone}
            className="pressable flex-1 rounded-[12px] bg-[var(--surface-2)] py-2.5 text-[14px] font-medium text-[var(--ink)]"
          >
            取消
          </button>
          <button
            type="button"
            disabled={joining}
            onClick={handleJoin}
            className="pressable flex-1 rounded-[12px] bg-[#F2AE24] py-2.5 text-[14px] font-semibold text-[#FFFDF7] hover:bg-[#E7A31A] disabled:opacity-50"
          >
            {joining ? '加入中…' : '加入分组'}
          </button>
        </div>
      </div>
    </div>
  );
}
