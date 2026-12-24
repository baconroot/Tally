import { useState } from 'react';
import { api } from '@client/lib/api';
import { useAuth } from '@client/contexts/AuthContext';
import { useOrg } from '@client/contexts/OrgContext';
import { useToast } from '@client/components/Toast';

interface AuthPageProps {
  inviteToken?: string | null;
  inviteOrgName?: string | null;
  onSuccess?: () => void;
}

export function AuthPage({ inviteToken, inviteOrgName, onSuccess }: AuthPageProps) {
  const { refetchAuth } = useAuth();
  const { setActiveOrgId } = useOrg();
  const { toast } = useToast();

  const [mode, setMode] = useState<'login' | 'register'>(inviteToken ? 'register' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      if (mode === 'register') {
        const res = await api.post<{ activeOrgId?: string }>('/api/auth/register', {
          email,
          password,
          name,
          inviteToken: inviteToken || undefined,
        });
        await refetchAuth();
        if (res.activeOrgId) setActiveOrgId(res.activeOrgId);
        toast('欢迎使用', 'success');
      } else {
        await api.post('/api/auth/login', { email, password });
        if (inviteToken) {
          const joined = await api
            .post<{ orgId: string }>(`/api/invites/${inviteToken}/accept`)
            .catch(() => null);
          await refetchAuth();
          if (joined?.orgId) setActiveOrgId(joined.orgId);
        } else {
          await refetchAuth();
        }
        toast('已登录', 'success');
      }
      onSuccess?.();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-[var(--bg)] px-5 py-10">
      <div className="w-full max-w-[360px]">
        <div className="mb-7 flex flex-col items-center">
          <img
            src="/icon-192.png"
            alt="Tally"
            className="mb-3 h-[68px] w-[68px] drop-shadow-[0_8px_20px_rgba(240,157,22,0.30)]"
          />
          <h1 className="text-[23px] font-bold tracking-tight text-[var(--ink)]">Tally</h1>
          {inviteOrgName && (
            <div className="mt-2 rounded-full bg-[var(--surface)] px-3 py-1 text-[13px] font-medium text-[var(--accent)]">
              受邀加入「{inviteOrgName}」
            </div>
          )}
        </div>

        <div className="icost-seg mb-4 grid grid-cols-2">
          <button
            type="button"
            onClick={() => setMode('login')}
            className={`pressable py-2 text-[14px] ${
              mode === 'login' ? 'icost-seg-active' : 'font-medium text-[var(--ink-2)]'
            }`}
          >
            登录
          </button>
          <button
            type="button"
            onClick={() => setMode('register')}
            className={`pressable py-2 text-[14px] ${
              mode === 'register' ? 'icost-seg-active' : 'font-medium text-[var(--ink-2)]'
            }`}
          >
            注册
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="icost-card divide-y divide-[var(--border)] overflow-hidden">
            {mode === 'register' && (
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="昵称"
                autoComplete="name"
                className="w-full bg-transparent px-4 py-3.5 text-[15px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
              />
            )}
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="邮箱"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              className="w-full bg-transparent px-4 py-3.5 text-[15px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
            />
            <input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="密码（至少 6 位）"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              className="w-full bg-transparent px-4 py-3.5 text-[15px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="pressable w-full rounded-[12px] bg-[var(--accent)] py-3 text-[15px] font-semibold text-white disabled:opacity-45"
          >
            {loading ? '请稍候…' : mode === 'login' ? '登录' : '创建账号'}
          </button>
        </form>
      </div>
    </div>
  );
}
