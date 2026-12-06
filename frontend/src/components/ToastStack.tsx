import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useStore } from '../context/StoreContext';

export function ToastStack() {
  const { toasts, dismissToast } = useStore();

  return (
    <div
      className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[80] flex flex-col items-center gap-2 pointer-events-none max-w-[calc(100vw-24px)]"
      aria-live="polite"
    >
      <AnimatePresence mode="popLayout">
        {toasts.map((item) => {
          const Icon =
            item.tone === 'error'
              ? XCircle
              : item.tone === 'warning'
                ? AlertTriangle
                : item.tone === 'info'
                  ? Info
                  : CheckCircle2;
          const iconColor =
            item.tone === 'error'
              ? 'text-rose-400'
              : item.tone === 'warning'
                ? 'text-amber-300'
                : item.tone === 'info'
                  ? 'text-purple-300'
                  : 'text-emerald-400';

          return (
            <motion.div
              key={item.id}
              layout
              initial={{ opacity: 0, y: 16, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.95 }}
              transition={{ type: 'spring', stiffness: 460, damping: 30 }}
              className="pointer-events-auto flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border border-white/15 bg-[#1e1b24]/95 backdrop-blur-xl text-[#f5f1f6] shadow-[0_14px_45px_rgba(0,0,0,0.65)] text-[11.5px]"
            >
              <Icon className={`w-4 h-4 shrink-0 ${iconColor}`} />
              {item.badge && (
                <span className="px-1.5 py-0.5 rounded bg-pink-500/20 border border-pink-400/35 text-pink-200 font-mono text-[9px] font-semibold tracking-wider">
                  {item.badge}
                </span>
              )}
              <span className="leading-snug">{item.message}</span>
              <button
                type="button"
                onClick={() => dismissToast(item.id)}
                className="ml-1 text-white/45 hover:text-white bg-transparent border-0 p-0.5 cursor-pointer"
                aria-label="Dismiss notification"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
