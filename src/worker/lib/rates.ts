import { CURRENCIES, getDefaultExchangeRate } from '@shared/currencies';
import type { ExchangeRateItem } from '@shared/types';
import type { Env } from '../types';

export interface LiveRatesSnapshot {
  base: string;
  /** Map of currencyCode -> rateToBase (1 currencyCode = rate * base) */
  rates: Record<string, number>;
  source: string;
  fetched_at: string;
  provider_updated_at?: string;
}

export interface RatesMeta {
  source: string;
  fetched_at: string;
  provider_updated_at?: string;
  custom_currencies: string[];
}

const LIVE_CACHE_TTL_SECONDS = 900; // 15 minutes
const FORCE_REFRESH_COOLDOWN_SECONDS = 15;

function roundRate(val: number): number {
  if (!Number.isFinite(val) || val <= 0) return 1;
  return Number(val.toFixed(6));
}

function buildRatesMapFromInverted(
  base: string,
  rawRatesFromBase: Record<string, number>
): Record<string, number> {
  const result: Record<string, number> = { [base]: 1 };
  for (const cur of CURRENCIES) {
    if (cur.code === base) continue;
    const raw =
      rawRatesFromBase[cur.code] ?? rawRatesFromBase[cur.code.toLowerCase()];
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      result[cur.code] = roundRate(1 / raw);
    } else {
      result[cur.code] = getDefaultExchangeRate(cur.code, base);
    }
  }
  return result;
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 4500): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'Tally/1.0' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches real-time market exchange rates from resilient free forex providers (zero API keys).
 * 1) open.er-api.com (160+ currencies including CNY/HKD/JPY/TWD/KRW/USD/EUR/GBP/SGD/AUD/CAD)
 * 2) fawazahmed0/currency-api on jsDelivr CDN (150+ currencies)
 * 3) api.frankfurter.dev (ECB reference rates)
 */
export async function fetchLiveRatesFromProviders(
  baseCurrency: string
): Promise<LiveRatesSnapshot> {
  const base = baseCurrency.toUpperCase();
  const now = new Date().toISOString();

  // Provider 1: open.er-api.com
  try {
    const data = (await fetchJsonWithTimeout(
      `https://open.er-api.com/v6/latest/${encodeURIComponent(base)}`
    )) as {
      result?: string;
      rates?: Record<string, number>;
      time_last_update_utc?: string;
    };
    if (data?.result === 'success' && data.rates && Object.keys(data.rates).length > 5) {
      return {
        base,
        rates: buildRatesMapFromInverted(base, data.rates),
        source: 'ExchangeRate-API',
        fetched_at: now,
        provider_updated_at: data.time_last_update_utc,
      };
    }
  } catch {
    // fall through to secondary provider
  }

  // Provider 2: jsDelivr @fawazahmed0/currency-api
  try {
    const lower = base.toLowerCase();
    const data = (await fetchJsonWithTimeout(
      `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/${encodeURIComponent(lower)}.json`
    )) as Record<string, unknown>;
    const rawMap = data?.[lower] as Record<string, number> | undefined;
    if (rawMap && Object.keys(rawMap).length > 5) {
      return {
        base,
        rates: buildRatesMapFromInverted(base, rawMap),
        source: 'Currency-API',
        fetched_at: now,
        provider_updated_at: typeof data.date === 'string' ? data.date : undefined,
      };
    }
  } catch {
    // fall through to tertiary provider
  }

  // Provider 3: Frankfurter (ECB)
  try {
    const data = (await fetchJsonWithTimeout(
      `https://api.frankfurter.dev/v1/latest?base=${encodeURIComponent(base)}`
    )) as { rates?: Record<string, number>; date?: string };
    if (data?.rates && Object.keys(data.rates).length > 3) {
      return {
        base,
        rates: buildRatesMapFromInverted(base, data.rates),
        source: 'ECB (Frankfurter)',
        fetched_at: now,
        provider_updated_at: data.date,
      };
    }
  } catch {
    // fall through to built-in defaults
  }

  const fallbackRates: Record<string, number> = { [base]: 1 };
  for (const cur of CURRENCIES) {
    if (cur.code !== base) {
      fallbackRates[cur.code] = getDefaultExchangeRate(cur.code, base);
    }
  }
  return {
    base,
    rates: fallbackRates,
    source: 'fallback',
    fetched_at: now,
  };
}

/**
 * Returns real-time exchange rates for `baseCurrency`, cached in Cloudflare KV for 15 minutes.
 */
export async function getLiveRatesForBase(
  env: Env,
  baseCurrency: string,
  options?: { forceRefresh?: boolean }
): Promise<LiveRatesSnapshot> {
  const base = baseCurrency.toUpperCase();
  const cacheKey = `live_rates:v1:${base}`;
  const cdKey = `live_rates_cd:${base}`;

  let cached: LiveRatesSnapshot | null = null;
  try {
    const raw = await env.APP_KV.get(cacheKey);
    if (raw) cached = JSON.parse(raw) as LiveRatesSnapshot;
  } catch {
    cached = null;
  }

  if (cached && !options?.forceRefresh) {
    return cached;
  }

  if (cached && options?.forceRefresh) {
    const inCooldown = await env.APP_KV.get(cdKey).catch(() => null);
    if (inCooldown) {
      return cached;
    }
  }

  const fresh = await fetchLiveRatesFromProviders(base);
  if (fresh.source !== 'fallback') {
    await Promise.all([
      env.APP_KV.put(cacheKey, JSON.stringify(fresh), {
        expirationTtl: LIVE_CACHE_TTL_SECONDS,
      }).catch(() => undefined),
      env.APP_KV.put(cdKey, '1', {
        expirationTtl: FORCE_REFRESH_COOLDOWN_SECONDS,
      }).catch(() => undefined),
    ]);
    return fresh;
  }

  // If upstream failed transiently, prefer previous cached live snapshot over hardcoded fallback
  return cached ?? fresh;
}

export async function getOrgCustomRateOverrides(
  env: Env,
  orgId: string,
  baseCurrency: string
): Promise<Record<string, { rate: number; updated_at: string }>> {
  try {
    const raw = await env.APP_KV.get(`rates_custom:${orgId}:${baseCurrency.toUpperCase()}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, { rate: number; updated_at: string }>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export async function setOrgCustomRateOverrides(
  env: Env,
  orgId: string,
  baseCurrency: string,
  overrides: Record<string, { rate: number; updated_at: string }>
): Promise<void> {
  const key = `rates_custom:${orgId}:${baseCurrency.toUpperCase()}`;
  if (Object.keys(overrides).length === 0) {
    await env.APP_KV.delete(key).catch(() => undefined);
    return;
  }
  await env.APP_KV.put(key, JSON.stringify(overrides)).catch(() => undefined);
}

export async function clearOrgCustomRateOverrides(
  env: Env,
  orgId: string,
  baseCurrency?: string
): Promise<void> {
  if (baseCurrency) {
    await env.APP_KV.delete(`rates_custom:${orgId}:${baseCurrency.toUpperCase()}`).catch(() => undefined);
    return;
  }
  await Promise.all(
    CURRENCIES.map((c) =>
      env.APP_KV.delete(`rates_custom:${orgId}:${c.code}`).catch(() => undefined)
    )
  );
}

/**
 * Resolves the active exchange rates for an organization by blending live real-time rates
 * with any explicit admin custom overrides, and keeps D1 `exchange_rates` in sync.
 */
export async function resolveOrgExchangeRates(
  env: Env,
  orgId: string,
  baseCurrency: string,
  existingRows: ExchangeRateItem[],
  options?: { forceRefresh?: boolean; persistToDb?: boolean }
): Promise<{ exchangeRates: ExchangeRateItem[]; ratesMeta: RatesMeta }> {
  const base = baseCurrency.toUpperCase();
  const [live, customMap] = await Promise.all([
    getLiveRatesForBase(env, base, { forceRefresh: options?.forceRefresh }),
    getOrgCustomRateOverrides(env, orgId, base),
  ]);

  const existingByFrom = new Map(
    existingRows
      .filter((r) => r.to_currency === base)
      .map((r) => [r.from_currency.toUpperCase(), r])
  );

  const merged: ExchangeRateItem[] = [];
  const toPersist: ExchangeRateItem[] = [];

  for (const cur of CURRENCIES) {
    if (cur.code === base) continue;
    const custom = customMap[cur.code];
    const liveRate = live.rates[cur.code] ?? getDefaultExchangeRate(cur.code, base);
    const prev = existingByFrom.get(cur.code);

    const item: ExchangeRateItem = custom
      ? {
          org_id: orgId,
          from_currency: cur.code,
          to_currency: base,
          rate: custom.rate,
          updated_at: custom.updated_at,
        }
      : {
          org_id: orgId,
          from_currency: cur.code,
          to_currency: base,
          rate: liveRate,
          updated_at: live.fetched_at,
        };

    merged.push(item);

    // Persist to D1 if forced, missing, or meaningfully diverged / stale (> 30 min)
    const prevTime = prev?.updated_at ? new Date(prev.updated_at).getTime() : 0;
    const stale = !prev || Date.now() - prevTime > 30 * 60_000;
    const changed = !prev || Math.abs(prev.rate - item.rate) > 1e-6;
    if (options?.persistToDb || options?.forceRefresh || (stale && changed)) {
      toPersist.push(item);
    }
  }

  if (toPersist.length > 0 && live.source !== 'fallback') {
    const stmts = toPersist.map((r) =>
      env.DB.prepare(
        `INSERT OR REPLACE INTO exchange_rates (org_id, from_currency, to_currency, rate, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      ).bind(orgId, r.from_currency, r.to_currency, r.rate, r.updated_at)
    );
    await env.DB.batch(stmts).catch(() => undefined);
  }

  return {
    exchangeRates: merged,
    ratesMeta: {
      source: live.source,
      fetched_at: live.fetched_at,
      provider_updated_at: live.provider_updated_at,
      custom_currencies: Object.keys(customMap),
    },
  };
}
