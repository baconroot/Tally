import type { Env } from '../types';

const DEFAULT_FROM_EMAIL = 'Tally <noreply@baconroot.com>';

export function isEmailVerificationEnabled(env: Env): boolean {
  return Boolean(env.RESEND_API_KEY?.trim());
}

/**
 * Generates an unbiased 6-digit numeric OTP using Web Crypto CSPRNG.
 */
export function generateVerificationCode(): string {
  const limit = 4_294_000_000; // Largest multiple of 1,000,000 below 2^32
  const buf = new Uint32Array(1);
  let val = 0;
  do {
    crypto.getRandomValues(buf);
    val = buf[0];
  } while (val >= limit);
  return String(val % 1_000_000).padStart(6, '0');
}

function buildVerificationEmailHtml(code: string): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Tally 注册验证码</title>
</head>
<body style="margin:0;padding:0;background-color:#F6F5F1;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','PingFang SC','Helvetica Neue',Arial,sans-serif;color:#1C1C1E;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#F6F5F1;padding:36px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:460px;background-color:#FFFFFF;border-radius:20px;border:1px solid #ECEAE4;overflow:hidden;">
          <tr>
            <td style="padding:32px 32px 28px;">
              <div style="display:inline-block;padding:5px 11px;border-radius:999px;background-color:#FFF6DA;color:#A86B00;font-size:12px;font-weight:600;letter-spacing:0.02em;">
                Tally
              </div>
              <h1 style="margin:16px 0 8px;font-size:21px;line-height:1.35;font-weight:700;color:#1C1C1E;">
                邮箱验证码
              </h1>
              <p style="margin:0 0 22px;font-size:14px;line-height:1.6;color:#6E6E73;">
                你正在注册 Tally 账号，请在页面中输入以下 6 位验证码完成验证：
              </p>
              <div style="margin:0 0 22px;padding:18px 20px;border-radius:14px;background-color:#F7F6F2;border:1px solid #EFECE3;text-align:center;">
                <span style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:0.28em;padding-left:0.28em;color:#1C1C1E;">
                  ${code}
                </span>
              </div>
              <p style="margin:0;font-size:12.5px;line-height:1.6;color:#8E8E93;">
                验证码 10 分钟内有效，请勿向他人泄露。如非本人操作，请忽略此邮件。
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:14px 32px;background-color:#FAF9F6;border-top:1px solid #F0EEE8;font-size:12px;color:#AEAEB2;">
              Tally · tally.baconroot.com
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export async function sendVerificationCodeEmail(
  env: Env,
  toEmail: string,
  code: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return { ok: false, error: '邮件服务未配置' };
  }

  const from = env.RESEND_FROM_EMAIL?.trim() || DEFAULT_FROM_EMAIL;

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [toEmail],
        subject: `Tally 注册验证码：${code}`,
        text: `你的 Tally 注册验证码为：${code}，10 分钟内有效。如非本人操作，请忽略此邮件。`,
        html: buildVerificationEmailHtml(code),
      }),
    });

    if (!res.ok) {
      if (res.status === 429) {
        return { ok: false, error: '今日邮件发送额度已达上限或过于频繁，请稍后再试' };
      }
      return { ok: false, error: '验证码发送失败，请检查邮箱地址或稍后重试' };
    }

    return { ok: true };
  } catch {
    return { ok: false, error: '邮件服务连接失败，请稍后重试' };
  }
}
