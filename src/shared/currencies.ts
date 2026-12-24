export interface CurrencyInfo {
  code: string;
  symbol: string;
  name: string;
  decimals: number;
  /** Approximate default rate relative to 1 CNY (1 unit of currency = rateToCny CNY) */
  rateToCny: number;
}

export const CURRENCIES: CurrencyInfo[] = [
  { code: 'CNY', symbol: '¥', name: '人民币', decimals: 2, rateToCny: 1 },
  { code: 'USD', symbol: '$', name: '美元', decimals: 2, rateToCny: 7.25 },
  { code: 'HKD', symbol: 'HK$', name: '港币', decimals: 2, rateToCny: 0.93 },
  { code: 'JPY', symbol: 'JP¥', name: '日元', decimals: 0, rateToCny: 0.047 },
  { code: 'EUR', symbol: '€', name: '欧元', decimals: 2, rateToCny: 7.85 },
  { code: 'GBP', symbol: '£', name: '英镑', decimals: 2, rateToCny: 9.2 },
  { code: 'SGD', symbol: 'S$', name: '新加坡元', decimals: 2, rateToCny: 5.4 },
  { code: 'TWD', symbol: 'NT$', name: '新台币', decimals: 0, rateToCny: 0.223 },
  { code: 'KRW', symbol: '₩', name: '韩元', decimals: 0, rateToCny: 0.0052 },
  { code: 'AUD', symbol: 'A$', name: '澳元', decimals: 2, rateToCny: 4.72 },
  { code: 'CAD', symbol: 'C$', name: '加元', decimals: 2, rateToCny: 5.2 },
];

export const CURRENCY_MAP: Record<string, CurrencyInfo> = Object.fromEntries(
  CURRENCIES.map((c) => [c.code, c])
);

export function getCurrencyInfo(code: string): CurrencyInfo {
  return (
    CURRENCY_MAP[code] || {
      code,
      symbol: code + ' ',
      name: code,
      decimals: 2,
      rateToCny: 1,
    }
  );
}

/**
 * Default exchange rate from `fromCurrency` to `toCurrency`
 * Meaning: 1 fromCurrency = result * toCurrency
 */
export function getDefaultExchangeRate(fromCurrency: string, toCurrency: string): number {
  if (fromCurrency === toCurrency) return 1;
  const from = getCurrencyInfo(fromCurrency);
  const to = getCurrencyInfo(toCurrency);
  const raw = from.rateToCny / to.rateToCny;
  return Number(raw.toFixed(6));
}
