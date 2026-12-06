export type Currency = 'DZD' | 'USD' | 'EUR';
export type Language = 'en' | 'fr' | 'ar';
export interface StorePreferences { currency: Currency; language: Language }

const KEY = 'pixel-jinx:preferences:v1';
const defaults: StorePreferences = { currency: 'DZD', language: 'en' };

// Bank of Algeria official commercial opening rates, published 04 Dec 2026.
// Catalog values are stored in DZD; these rates are only used for display conversion.
export const exchangeRates = {
  asOf: '04 Dec 2026',
  source: 'https://www.bank-of-algeria.dz/taux-de-change-journalier/',
  dzdPerUnit: { DZD: 1, USD: 138.6313, EUR: 150.0407 } satisfies Record<Currency, number>,
};

export function getPreferences(): StorePreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<StorePreferences> | null;
    return {
      currency: saved?.currency && ['DZD', 'USD', 'EUR'].includes(saved.currency) ? saved.currency : defaults.currency,
      language: defaults.language,
    };
  } catch { return { ...defaults }; }
}

export function savePreferences(preferences: StorePreferences): void {
  localStorage.setItem(KEY, JSON.stringify(preferences));
}
