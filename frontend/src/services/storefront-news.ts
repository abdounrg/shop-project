export interface StorefrontNewsItem {
  id: string;
  title: string;
  subtitle: string;
  image: string;
  productId?: number;
}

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
    ).slice(0, 4);
  } catch {
    return [];
  }
}

export function saveStorefrontNews(items: StorefrontNewsItem[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, 4)));
  window.dispatchEvent(new Event(STOREFRONT_NEWS_EVENT));
}
