import type { Env } from '../types';

interface SiteverifyResponse {
  success: boolean;
  'error-codes'?: string[];
  hostname?: string;
  challenge_ts?: string;
}

export function isTurnstileEnabled(env: Env): boolean {
  return Boolean(env.TURNSTILE_SITE_KEY?.trim() && env.TURNSTILE_SECRET_KEY?.trim());
}

/**
 * Verifies a Cloudflare Turnstile token against Cloudflare's official siteverify API.
 * Enforced whenever both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY are configured.
 */
export async function verifyTurnstileToken(
  env: Env,
  token: string | undefined,
  remoteIp?: string | null
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!isTurnstileEnabled(env)) {
    return { ok: true };
  }

  const trimmed = (token || '').trim();
  if (!trimmed) {
    return { ok: false, error: '请先完成人机验证' };
  }

  const body = new URLSearchParams();
  body.set('secret', env.TURNSTILE_SECRET_KEY!.trim());
  body.set('response', trimmed);
  if (remoteIp) {
    body.set('remoteip', remoteIp);
  }

  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) {
      return { ok: false, error: '人机验证服务暂不可用，请稍后重试' };
    }
    const data = (await res.json()) as SiteverifyResponse;
    if (!data.success) {
      const codes = data['error-codes'] || [];
      if (codes.includes('timeout-or-duplicate')) {
        return { ok: false, error: '人机验证已过期，请重新验证' };
      }
      return { ok: false, error: '人机验证未通过，请重试' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: '人机验证请求失败，请检查网络后重试' };
  }
}
