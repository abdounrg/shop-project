import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, Globe2, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { useStore } from '../context/StoreContext';
import type { Currency, StorePreferences } from '../services/preferences';

export function PreferenceControls({ className = '' }: { className?: string }) {
  const { preferences, setCurrency, t } = useStore();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<StorePreferences>(preferences);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const save = () => {
    setCurrency(draft.currency);
    setOpen(false);
  };

  return (
    <>
      <button
        type="button"
        className={'preference-trigger ' + className}
        onClick={() => {
          setDraft(preferences);
          setOpen(true);
        }}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t('Currency and language settings')}
      >
        <Globe2 className="w-3.5 h-3.5" />
        <b>{preferences.currency}</b>
        <span className="preference-language">{preferences.language.toUpperCase()}</span>
        <ChevronDown className="w-3 h-3" />
      </button>

      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              className="settings-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) setOpen(false);
              }}
            >
              <motion.section
                className="settings-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby="store-settings-title"
                initial={{ opacity: 0, y: 14, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.98 }}
              >
                <div className="settings-dialog-head">
                  <div>
                    <span className="eyebrow">{t('PIXEL JINX / PREFERENCES')}</span>
                    <h2 id="store-settings-title">{t('Update your settings')}</h2>
                    <p>{t('Choose your currency and language')}</p>
                  </div>
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => setOpen(false)}
                    aria-label={t('Close')}
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <label className="settings-field">
                  <span>{t('Currency')}</span>
                  <select
                    value={draft.currency}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        currency: event.target.value as Currency,
                      }))
                    }
                  >
                    <option value="DZD">Algerian dinar (DZD)</option>
                    <option value="EUR">Euro (EUR)</option>
                    <option value="USD">US dollar (USD)</option>
                  </select>
                </label>
                <div className="settings-field">
                  <span>{t('Language')}</span>
                  <div className="settings-value">English</div>
                </div>
                <div className="settings-actions">
                  <button type="button" className="primary-button" onClick={save}>
                    {t('Save settings')}
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => setOpen(false)}
                  >
                    {t('Cancel')}
                  </button>
                </div>
              </motion.section>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}
