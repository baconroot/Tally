import { getCurrencyInfo, getDefaultExchangeRate } from '@shared/currencies';
import type { ExchangeRateItem } from '@shared/types';

export function formatMoney(
  cents: number,
  currencyCode = 'CNY',
  options?: { showSymbol?: boolean; showSign?: boolean; compact?: boolean }
): string {
  const info = getCurrencyInfo(currencyCode);
  const showSymbol = options?.showSymbol ?? true;
  const showSign = options?.showSign ?? false;
  const absVal = Math.abs(cents) / 100;

  let formatted: string;
  if (options?.compact && absVal >= 10000) {
    formatted = (absVal / 10000).toFixed(2) + '万';
  } else {
    formatted = absVal.toLocaleString('zh-CN', {
      minimumFractionDigits: info.decimals,
      maximumFractionDigits: info.decimals,
    });
  }

  const sign = cents < 0 ? '-' : showSign && cents > 0 ? '+' : '';
  return `${sign}${showSymbol ? info.symbol : ''}${formatted}`;
}

/**
 * Convert an amount in org baseCurrency (in cents) to any selected display currency (in cents)
 */
export function convertFromBase(
  baseCents: number,
  baseCurrency: string,
  displayCurrency: string,
  exchangeRates: ExchangeRateItem[]
): number {
  if (displayCurrency === baseCurrency) return baseCents;
  // exchangeRates stores: 1 from_currency = rate * to_currency (baseCurrency)
  const direct = exchangeRates.find(
    (r) => r.from_currency === displayCurrency && r.to_currency === baseCurrency
  );
  const rateToBase = direct?.rate ?? getDefaultExchangeRate(displayCurrency, baseCurrency);
  if (!rateToBase || rateToBase <= 0) return baseCents;
  return Math.round(baseCents / rateToBase);
}

/**
 * Convert an amount in arbitrary currency (in cents) to org baseCurrency (in cents)
 */
export function getRateToBase(
  fromCurrency: string,
  baseCurrency: string,
  exchangeRates: ExchangeRateItem[]
): number {
  if (fromCurrency === baseCurrency) return 1;
  const direct = exchangeRates.find(
    (r) => r.from_currency === fromCurrency && r.to_currency === baseCurrency
  );
  return direct?.rate ?? getDefaultExchangeRate(fromCurrency, baseCurrency);
}

export function currentMonthStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function todayDateStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function nowLocalDateTimeStr(): string {
  const d = new Date();
  return `${todayDateStr()}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:00`;
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const dt = new Date(y, m - 1 + delta, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

export function formatMonthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${y}年${m}月`;
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function formatDayGroupLabel(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const today = todayDateStr();
  if (dateStr === today) return `${m}月${d}日 今天`;
  return `${m}月${d}日 ${WEEKDAYS[dt.getDay()]}`;
}

export function formatShortTime(iso: string): string {
  if (iso.length >= 16) return iso.slice(11, 16);
  return '';
}
