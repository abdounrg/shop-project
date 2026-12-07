import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, ImagePlus, Newspaper, Pencil, Plus, Save, Trash2, X } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { api } from '../services/api-client';
import { getStorefrontNews, saveStorefrontNews } from '../services/storefront-news';
import { compressImage } from '../utils/image';
import type { Product, StorefrontNewsItem } from '../types';

const emptyDraft = { title: '', subtitle: '', image: '', productId: '' };

export function AdminNewsManager({ products }: { products: Product[] }) {
  const { pushToast, t } = useStore();
  const [items, setItems] = useState<StorefrontNewsItem[]>(getStorefrontNews);
  const [draft, setDraft] = useState(emptyDraft);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const loadStories = async () => {
      try {
        let stories = await api.getAdminStorefrontNews();
        const cachedStories = getStorefrontNews();
        if (stories.length === 0 && cachedStories.length > 0) {
          stories = await api.importAdminStorefrontNews(
            cachedStories.map(({ title, subtitle, image, productId }) => ({
              title,
              subtitle,
              image,
              ...(productId ? { productId } : {}),
            })),
          );
        }
        if (active) {
          setItems(stories);
          if (stories.length > 0) saveStorefrontNews(stories);
        }
      } catch (error) {
        if (active) {
          pushToast(error instanceof Error ? error.message : t('Could not load storefront stories.'), 'error');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadStories();
    return () => {
      active = false;
    };
  }, [pushToast, t]);

  const linkedProduct = useMemo(
    () => products.find((product) => product.id === Number(draft.productId)),
    [draft.productId, products],
  );

  const startEditing = (item: StorefrontNewsItem) => {
    setEditingId(item.id);
    setDraft({
      title: item.title,
      subtitle: item.subtitle,
      image: item.image,
      productId: item.productId ? String(item.productId) : '',
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const resetDraft = () => {
    setEditingId(null);
    setDraft(emptyDraft);
  };

  const uploadCover = async (file?: File) => {
    if (!file) return;
    try {
      const image = await compressImage(file);
      if (image.length > 850_000) {
        pushToast(t('Choose a smaller cover image.'), 'error');
        return;
      }
      setDraft((current) => ({ ...current, image }));
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('Could not prepare this image.'), 'error');
    }
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    const image = draft.image.trim() || linkedProduct?.image || '';
    if (!image) {
      pushToast(t('Add a cover image or choose a product with a cover.'), 'error');
      return;
    }
    setSaving(true);
    try {
      const story = {
        title: draft.title.trim(),
        subtitle: draft.subtitle.trim(),
        image,
        ...(linkedProduct ? { productId: linkedProduct.id } : {}),
      };
      const item = editingId
        ? await api.updateAdminStorefrontNews(editingId, story)
        : await api.createAdminStorefrontNews(story);
      const next = editingId
        ? items.map((current) => current.id === editingId ? item : current)
        : [item, ...items];
      saveStorefrontNews(next);
      setItems(next);
      resetDraft();
      pushToast(t(editingId ? 'Storefront story updated.' : 'Storefront story added.'), 'success');
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('Could not save this story.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    if (saving) return;
    setSaving(true);
    try {
      await api.deleteAdminStorefrontNews(id);
      const next = items.filter((item) => item.id !== id);
      saveStorefrontNews(next);
      setItems(next);
      if (editingId === id) resetDraft();
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('Could not remove this story.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const move = async (index: number, offset: -1 | 1) => {
    if (saving) return;
    const target = index + offset;
    if (target < 0 || target >= items.length) return;
    const next = [...items];
    [next[index], next[target]] = [next[target], next[index]];
    setSaving(true);
    try {
      await api.reorderAdminStorefrontNews(next.map((item) => item.id));
      saveStorefrontNews(next);
      setItems(next);
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('Could not reorder these stories.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="admin-news-page">
      <div className="admin-welcome-row">
        <div>
          <div className="eyebrow">STOREFRONT CONTENT</div>
          <h1>{t('Latest news carousel')}</h1>
          <p>{t('Add and arrange the covers shown in the large storefront feature.')}</p>
        </div>
        <span className="admin-select-tag">{items.length} {t('stories')}</span>
      </div>

      <div className="news-manager-grid">
        <form className="admin-panel news-editor" onSubmit={save}>
          <div className="admin-panel-heading">
            <div><span className="eyebrow">{editingId ? t('EDIT STORY') : t('NEW STORY')}</span><h2>{editingId ? t('Edit storefront story') : t('Add storefront story')}</h2></div>
            {editingId && <button type="button" className="icon-button" onClick={resetDraft} aria-label={t('Cancel edit')}><X /></button>}
          </div>
          <label className="news-field">
            <span>{t('Headline')}</span>
            <input value={draft.title} onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))} maxLength={100} required placeholder={t('Story or featured game name')} />
          </label>
          <label className="news-field">
            <span>{t('Short line')}</span>
            <input value={draft.subtitle} onChange={(event) => setDraft((current) => ({ ...current, subtitle: event.target.value }))} maxLength={160} placeholder={t('Optional supporting text')} />
          </label>
          <label className="news-field">
            <span>{t('Link a store product')}</span>
            <select value={draft.productId} onChange={(event) => setDraft((current) => ({ ...current, productId: event.target.value, image: current.image || products.find((product) => product.id === Number(event.target.value))?.image || '' }))}>
              <option value="">{t('No product link')}</option>
              {products.filter((product) => product.category !== 'Lab Fixtures').map((product) => <option value={product.id} key={product.id}>{product.name}</option>)}
            </select>
          </label>
          <div className="news-field">
            <span>{t('Cover image')}</span>
            <div className="news-image-tools">
              <input type="url" value={draft.image.startsWith('data:image/') ? '' : draft.image} onChange={(event) => setDraft((current) => ({ ...current, image: event.target.value }))} placeholder={t('Paste an image URL')} />
              <label className="upload-control"><ImagePlus className="w-3.5 h-3.5" /> {t('Upload')}<input type="file" accept="image/*" onChange={(event) => void uploadCover(event.target.files?.[0])} /></label>
            </div>
            {draft.image && <img className="news-cover-preview" src={draft.image} alt={t('Story cover preview')} />}
          </div>
          <p className="news-storage-note">{t('Stories are saved to the store and shown to all shoppers.')}</p>
          <button type="submit" className="primary-button" disabled={saving}>{editingId ? <Save className="w-4 h-4" /> : <Plus className="w-4 h-4" />}{editingId ? t('Save changes') : t('Add to carousel')}</button>
        </form>

        <section className="admin-panel news-list-panel">
          <div className="admin-panel-heading">
            <div><span className="eyebrow">{t('STOREFRONT ORDER')}</span><h2>{t('Carousel stories')}</h2></div>
            <Newspaper className="news-heading-icon" />
          </div>
          {loading ? <div className="news-list-empty"><Newspaper /><span>{t('Loading stories...')}</span></div> : items.length ? <div className="news-list">{items.map((item, index) => {
            const product = products.find((candidate) => candidate.id === item.productId);
            return <article className="news-list-item" key={item.id}>
              <img src={item.image || product?.image} alt="" />
              <div className="news-list-copy"><strong>{item.title}</strong><span>{item.subtitle || product?.name || t('No supporting text')}</span>{product && <small>{product.name} · {product.price.toLocaleString()} DZD</small>}</div>
              <div className="news-list-actions">
                <button type="button" onClick={() => void move(index, -1)} disabled={saving || index === 0} aria-label={t('Move story up')}><ArrowUp /></button>
                <button type="button" onClick={() => void move(index, 1)} disabled={saving || index === items.length - 1} aria-label={t('Move story down')}><ArrowDown /></button>
                <button type="button" onClick={() => startEditing(item)} aria-label={t('Edit story')}><Pencil /></button>
                <button type="button" className="danger" onClick={() => void remove(item.id)} disabled={saving} aria-label={t('Remove story')}><Trash2 /></button>
              </div>
            </article>;
          })}</div> : <div className="news-list-empty"><Newspaper /><strong>{t('No custom stories yet')}</strong><span>{t('Add a story here to feature it on the storefront.')}</span></div>}
        </section>
      </div>
    </div>
  );
}
