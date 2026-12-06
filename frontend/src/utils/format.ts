import {
  getPreferences,
  exchangeRates,
  type StorePreferences,
} from '../services/preferences';

export function formatMoney(
  valueDzd: number,
  prefs: StorePreferences = getPreferences(),
): string {
  const { currency, language } = prefs;
  const locale =
    language === 'ar' ? 'ar-DZ' : language === 'fr' ? 'fr-DZ' : 'en-US';
  const converted = valueDzd / exchangeRates.dzdPerUnit[currency];
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    maximumFractionDigits: currency === 'DZD' ? 0 : 2,
    minimumFractionDigits: currency === 'DZD' ? 0 : 2,
  }).format(converted);
}

export function formatCents(
  cents: number,
  prefs: StorePreferences = getPreferences(),
): string {
  return formatMoney(cents / 100, prefs);
}

export function formatDate(
  value: string,
  prefs: StorePreferences = getPreferences(),
): string {
  const { language } = prefs;
  const locale =
    language === 'ar' ? 'ar-DZ' : language === 'fr' ? 'fr-DZ' : 'en-US';
  return new Date(value).toLocaleDateString(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function formatTime(value: string): string {
  return new Date(value).toLocaleTimeString('en-GB', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}
