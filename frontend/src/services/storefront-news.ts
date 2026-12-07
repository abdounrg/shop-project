import type { StorefrontNewsItem } from '../types';

const STORAGE_KEY = 'pixel-jinx:storefront-news:v1';
export const STOREFRONT_NEWS_EVENT = 'pixel-jinx:storefront-news-updated';

export function getStorefrontNews(): StorefrontNewsItem[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is StorefrontNewsItem =>
      item && typeof item === 'object' &&
      typeof item.id === 'string' && typeof item.title === 'string' &&
      typeof item.subtitle === 'string' && typeof item.image === 'string',
    );
  } catch {
    return [];
  }
}

export function saveStorefrontNews(items: StorefrontNewsItem[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch (error) {
    console.warn('Could not cache storefront stories in local storage.', error);
  }
  window.dispatchEvent(new Event(STOREFRONT_NEWS_EVENT));
}
