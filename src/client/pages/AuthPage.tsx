import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  CheckOne,
  Lock,
  Mail,
  Peoples,
  PreviewClose,
  PreviewOpen,
  User,
} from '@icon-park/react';
import { api } from '@client/lib/api';
import { useAuth } from '@client/contexts/AuthContext';
import { useOrg } from '@client/contexts/OrgContext';
import { useToast } from '@client/components/Toast';
import { TurnstileWidget } from '@client/components/TurnstileWidget';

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
  const [verificationCode, setVerificationCode] = useState('');
  const [sendingCode, setSendingCode] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [codeSentEmail, setCodeSentEmail] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetNonce, setTurnstileResetNonce] = useState(0);

  const emailInputRef = useRef<HTMLInputElement>(null);
  const codeInputRef = useRef<HTMLInputElement>(null);

  const { data: authConfig } = useQuery<{
    turnstileEnabled: boolean;
    turnstileSiteKey: string | null;
    emailVerificationEnabled: boolean;
  }>({
    queryKey: ['auth', 'config'],
    queryFn: () => api.get('/api/auth/config'),
    staleTime: 5 * 60_000,
    retry: false,
  });

  const turnstileSiteKey = authConfig?.turnstileEnabled ? authConfig.turnstileSiteKey : null;
  const emailVerificationEnabled = Boolean(authConfig?.emailVerificationEnabled);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const switchMode = (next: 'login' | 'register') => {
    setMode(next);
    setVerificationCode('');
    setCodeSentEmail('');
    setTurnstileToken('');
    setTurnstileResetNonce((n) => n + 1);
  };

  const handleTurnstileVerify = useCallback((token: string) => {
    setTurnstileToken(token);
  }, []);

  const handleTurnstileExpire = useCallback(() => {
    setTurnstileToken('');
  }, []);

  const isRegister = mode === 'register';
  const passwordReady = password.length >= 6;
  const normalizedEmail = email.trim().toLowerCase();
  const emailLooksValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail);
  const registerNeedsEmailCode = isRegister && emailVerificationEnabled;
  const codeReady = /^\d{6}$/.test(verificationCode.trim());

  const handleSendCode = async () => {
    if (!emailLooksValid) {
      toast('请先输入有效的邮箱地址', 'error');
      emailInputRef.current?.focus();
      return;
    }
    if (turnstileSiteKey && !turnstileToken) {
      toast('请先完成下方人机验证', 'error');
      return;
    }
    setSendingCode(true);
    try {
      const res = await api.post<{ ok: boolean; cooldown?: number }>('/api/auth/send-code', {
        email: normalizedEmail,
        turnstileToken: turnstileToken || undefined,
      });
      setCooldown(res.cooldown ?? 60);
      setCodeSentEmail(normalizedEmail);
      toast('验证码已发送至邮箱，10 分钟内有效', 'success');
      if (turnstileSiteKey) {
        setTurnstileToken('');
        setTurnstileResetNonce((n) => n + 1);
      }
      window.setTimeout(() => codeInputRef.current?.focus(), 60);
    } catch (err) {
      toast((err as Error).message, 'error');
      if (turnstileSiteKey) {
        setTurnstileToken('');
        setTurnstileResetNonce((n) => n + 1);
      }
    } finally {
      setSendingCode(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (registerNeedsEmailCode) {
      if (!codeReady) {
        toast('请输入 6 位邮箱验证码', 'error');
        codeInputRef.current?.focus();
        return;
      }
    } else if (turnstileSiteKey && !turnstileToken) {
      toast('请先完成人机验证', 'error');
      return;
    }
    setLoading(true);
    try {
      if (isRegister) {
        const res = await api.post<{ activeOrgId?: string }>('/api/auth/register', {
          email: normalizedEmail,
          password,
          name,
          verificationCode: registerNeedsEmailCode ? verificationCode.trim() : undefined,
          inviteToken: inviteToken || undefined,
          turnstileToken: !registerNeedsEmailCode ? turnstileToken || undefined : undefined,
        });
        await refetchAuth();
        if (res.activeOrgId) setActiveOrgId(res.activeOrgId);
        toast('欢迎使用 Tally', 'success');
      } else {
        await api.post('/api/auth/login', {
          email: normalizedEmail,
          password,
          turnstileToken: turnstileToken || undefined,
        });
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
      if (!registerNeedsEmailCode && turnstileSiteKey) {
        setTurnstileToken('');
        setTurnstileResetNonce((n) => n + 1);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative flex min-h-[100dvh] w-full flex-col items-center justify-center overflow-x-hidden overflow-y-auto bg-[#F6F5F1] px-5 py-8 text-[var(--ink)] dark:bg-[#111113]">
      {/* Whisper-subtle warm ambient light behind the card */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 opacity-100 dark:opacity-25"
        style={{
          background:
            'radial-gradient(640px 420px at 50% 24%, rgba(254, 196, 30, 0.14), transparent 72%)',
        }}
      />

      <div className="relative z-10 w-full max-w-[404px]">
        {/* Brand Header */}
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="flex items-center justify-center gap-2.5">
            <img
              src="/icon-192.png"
              alt="Tally"
              className="h-[42px] w-[42px] shrink-0 drop-shadow-[0_8px_18px_rgba(244,162,22,0.26)]"
            />
            <h1 className="text-[30px] leading-none font-bold tracking-[-0.03em] text-[#F2AE24] dark:text-[#FEC41E]">
              Tally
            </h1>
          </div>
          <p className="mt-2 text-[13px] text-[var(--ink-2)]">个人及多人共享记账本</p>
        </div>

        <div className="rounded-[24px] border border-black/[0.06] bg-[var(--surface)] p-6 shadow-[0_24px_60px_-16px_rgba(15,23,42,0.10),0_4px_16px_-4px_rgba(15,23,42,0.05)] sm:p-7 dark:border-white/[0.08] dark:shadow-[0_24px_60px_rgba(0,0,0,0.45)]">
          {/* Invite Banner if joining via group invite link */}
          {inviteOrgName && (
            <div className="mb-4 flex items-center gap-2.5 rounded-[13px] bg-[#FFF8E6] px-3.5 py-2.5 text-[13px] font-medium text-[#9A6300] dark:bg-[#FEC41E]/14 dark:text-[#FFD666]">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#FEC41E] text-white">
                <Peoples theme="outline" size="13" strokeWidth={3.6} />
              </span>
              <span className="truncate">受邀加入分组「{inviteOrgName}」</span>
            </div>
          )}

          {/* Smooth Sliding Segmented Control */}
          <div className="relative mb-5 grid grid-cols-2 rounded-[11px] bg-[var(--surface-3)] p-[3px]">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-[3px] bottom-[3px] left-[3px] w-[calc(50%-3px)] rounded-[8.5px] bg-[var(--surface)] shadow-[0_1px_3px_rgba(0,0,0,0.08)] transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]"
              style={{
                transform: isRegister ? 'translateX(100%)' : 'translateX(0%)',
              }}
            />
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={`relative z-10 py-[7px] text-[13.5px] transition-colors duration-150 ${
                !isRegister ? 'font-semibold text-[var(--ink)]' : 'font-medium text-[var(--ink-2)]'
              }`}
            >
              登录
            </button>
            <button
              type="button"
              onClick={() => switchMode('register')}
              className={`relative z-10 py-[7px] text-[13.5px] transition-colors duration-150 ${
                isRegister ? 'font-semibold text-[var(--ink)]' : 'font-medium text-[var(--ink-2)]'
              }`}
            >
              注册
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3">
            {isRegister && (
              <div>
                <label
                  htmlFor="auth-name"
                  className="mb-1.5 block text-[12.5px] font-medium text-[var(--ink-2)]"
                >
                  昵称
                </label>
                <div className="flex h-[44px] items-center gap-2.5 rounded-[12px] border border-transparent bg-[var(--surface-2)] px-3.5 transition-colors duration-150 focus-within:border-[#FEC41E] focus-within:bg-[var(--surface)] focus-within:ring-[3px] focus-within:ring-[#FEC41E]/22">
                  <User theme="outline" size="16" fill="var(--ink-3)" strokeWidth={3.2} />
                  <input
                    id="auth-name"
                    type="text"
                    required
                    maxLength={40}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="大家怎么称呼你"
                    autoComplete="name"
                    className="min-w-0 flex-1 bg-transparent text-[14.5px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
                  />
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="auth-email"
                className="mb-1.5 block text-[12.5px] font-medium text-[var(--ink-2)]"
              >
                邮箱
              </label>
              <div className="flex h-[44px] items-center gap-2.5 rounded-[12px] border border-transparent bg-[var(--surface-2)] px-3.5 transition-colors duration-150 focus-within:border-[#FEC41E] focus-within:bg-[var(--surface)] focus-within:ring-[3px] focus-within:ring-[#FEC41E]/22">
                <Mail theme="outline" size="16" fill="var(--ink-3)" strokeWidth={3.2} />
                <input
                  ref={emailInputRef}
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  className="min-w-0 flex-1 bg-transparent text-[14.5px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
                />
              </div>
            </div>

            {registerNeedsEmailCode && (
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label
                    htmlFor="auth-code"
                    className="text-[12.5px] font-medium text-[var(--ink-2)]"
                  >
                    邮箱验证码
                  </label>
                  {codeSentEmail && codeSentEmail === normalizedEmail && (
                    <span className="text-[11.5px] text-[var(--ink-3)]">已发送至该邮箱</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex h-[44px] min-w-0 flex-1 items-center gap-2.5 rounded-[12px] border border-transparent bg-[var(--surface-2)] px-3.5 transition-colors duration-150 focus-within:border-[#FEC41E] focus-within:bg-[var(--surface)] focus-within:ring-[3px] focus-within:ring-[#FEC41E]/22">
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="var(--ink-3)"
                      strokeWidth="1.9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="shrink-0"
                      aria-hidden="true"
                    >
                      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                      <path d="m9 12 2 2 4-4" />
                    </svg>
                    <input
                      ref={codeInputRef}
                      id="auth-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      required
                      maxLength={6}
                      value={verificationCode}
                      onChange={(e) =>
                        setVerificationCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                      }
                      placeholder="6 位验证码"
                      className={`num min-w-0 flex-1 bg-transparent text-[14.5px] text-[var(--ink)] outline-none placeholder:font-normal placeholder:tracking-normal placeholder:text-[var(--ink-3)] ${
                        verificationCode ? 'font-semibold tracking-[0.22em]' : ''
                      }`}
                    />
                  </div>
                  <button
                    type="button"
                    disabled={sendingCode || cooldown > 0}
                    onClick={handleSendCode}
                    className="pressable flex h-[44px] shrink-0 items-center justify-center rounded-[12px] bg-[#FFF4D6] px-3.5 text-[13px] font-semibold text-[#A86B00] transition-colors duration-150 hover:bg-[#FFE9B3] disabled:opacity-45 dark:bg-[#FEC41E]/18 dark:text-[#FFD666] dark:hover:bg-[#FEC41E]/26"
                  >
                    {sendingCode
                      ? '发送中…'
                      : cooldown > 0
                        ? `${cooldown}s`
                        : codeSentEmail
                          ? '重新获取'
                          : '获取验证码'}
                  </button>
                </div>
              </div>
            )}

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label
                  htmlFor="auth-password"
                  className="text-[12.5px] font-medium text-[var(--ink-2)]"
                >
                  密码
                </label>
                {isRegister && password.length > 0 && (
                  <span
                    className={`inline-flex items-center gap-1 text-[11.5px] font-medium ${
                      passwordReady ? 'text-[#2EC04F]' : 'text-[var(--ink-3)]'
                    }`}
                  >
                    {passwordReady && <CheckOne theme="filled" size="12" fill="#2EC04F" />}
                    {passwordReady ? '强度符合要求' : '至少 6 位字符'}
                  </span>
                )}
              </div>
              <div className="flex h-[44px] items-center gap-2.5 rounded-[12px] border border-transparent bg-[var(--surface-2)] px-3.5 transition-colors duration-150 focus-within:border-[#FEC41E] focus-within:bg-[var(--surface)] focus-within:ring-[3px] focus-within:ring-[#FEC41E]/22">
                <Lock theme="outline" size="16" fill="var(--ink-3)" strokeWidth={3.2} />
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={isRegister ? '设置至少 6 位密码' : '输入登录密码'}
                  autoComplete={isRegister ? 'new-password' : 'current-password'}
                  className="min-w-0 flex-1 bg-transparent text-[14.5px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--ink-3)] transition-colors hover:text-[var(--ink)]"
                >
                  {showPassword ? (
                    <PreviewOpen theme="outline" size="15" strokeWidth={3.2} />
                  ) : (
                    <PreviewClose theme="outline" size="15" strokeWidth={3.2} />
                  )}
                </button>
              </div>
            </div>

            {turnstileSiteKey && (
              <div className="pt-0.5">
                <TurnstileWidget
                  siteKey={turnstileSiteKey}
                  action={mode}
                  resetNonce={turnstileResetNonce}
                  onVerify={handleTurnstileVerify}
                  onExpire={handleTurnstileExpire}
                />
              </div>
            )}

            <button
              type="submit"
              disabled={
                loading ||
                (registerNeedsEmailCode
                  ? !codeReady
                  : Boolean(turnstileSiteKey && !turnstileToken))
              }
              className="pressable mt-1.5 flex h-[45px] w-full items-center justify-center gap-2 rounded-[12px] bg-[#F2AE24] text-[15px] font-semibold text-[#FFFDF7] transition-colors duration-150 hover:bg-[#E7A31A] disabled:opacity-45"
            >
              {loading && (
                <svg
                  className="h-4 w-4 animate-spin"
                  viewBox="0 0 24 24"
                  fill="none"
                  aria-hidden="true"
                >
                  <circle
                    className="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="3"
                  />
                  <path
                    className="opacity-90"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                  />
                </svg>
              )}
              {loading ? '正在处理…' : isRegister ? '创建账号' : '登录'}
            </button>
          </form>

          {/* Quick Mode Switch Footer */}
          <div className="mt-4 text-center text-[13px] text-[var(--ink-3)]">
            {isRegister ? '已有账号？' : '还没有账号？'}
            <button
              type="button"
              onClick={() => switchMode(isRegister ? 'login' : 'register')}
              className="ml-1 font-medium text-[#D99100] hover:underline dark:text-[#FEC41E]"
            >
              {isRegister ? '直接登录' : '免费注册'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
