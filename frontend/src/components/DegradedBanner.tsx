import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, Database, ServerOff } from 'lucide-react';
import { useStore } from '../context/StoreContext';

export function DegradedBanner() {
  const { degradedReadOnly, backendConnected, telemetry, setNocOpen, user } =
    useStore();

  const standbyId = telemetry?.standby_node?.id ?? 'pg-2';
  const standbyIp = telemetry?.standby_node?.ip ?? '10.10.30.22';

  return (
    <AnimatePresence>
      {degradedReadOnly && backendConnected && user?.role === 'admin' && (
        <motion.div
          key="degraded"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          className="overflow-hidden border-b border-amber-500/30 bg-gradient-to-r from-amber-950/80 via-[#24161c] to-amber-950/80 backdrop-blur-md"
        >
          <div className="max-w-[1220px] mx-auto px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-[11px] text-amber-200">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-amber-500/20 border border-amber-400/40 text-amber-300 shrink-0">
                <AlertTriangle className="w-3.5 h-3.5" />
              </span>
              <div>
                <strong className="font-semibold text-amber-100 tracking-wide uppercase text-[10px] mr-2">
                  Degraded Read-Only Mode
                </strong>
                <span className="text-amber-200/90">
                  Primary database offline — Catalogue, Sign-In &amp; Order
                  History remain 100% online via Hot Standby (
                  <code className="font-mono text-amber-100">
                    {standbyId} · {standbyIp}
                  </code>
                  ). Checkout resumes automatically upon standby promotion.
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setNocOpen(true)}
              className="px-2.5 py-1 rounded-md border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-100 text-[10px] font-semibold cursor-pointer transition-colors flex items-center gap-1.5"
            >
              <Database className="w-3 h-3" />
              Inspect Failover in NOC →
            </button>
          </div>
        </motion.div>
      )}

      {degradedReadOnly && backendConnected && user?.role !== 'admin' && (
        <motion.div
          key="store-read-only"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          className="overflow-hidden border-b border-amber-500/30 bg-[#24161c]"
        >
          <div className="max-w-[1220px] mx-auto px-5 py-2 text-[11px] text-amber-100">
            Checkout is temporarily unavailable while store service is restored. You can still browse the catalog and review your orders.
          </div>
        </motion.div>
      )}

      {!backendConnected && user?.role === 'admin' && (
        <motion.div
          key="offline-preview"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          className="overflow-hidden border-b border-purple-500/25 bg-[#171321]"
        >
          <div className="max-w-[1220px] mx-auto px-5 py-2 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-purple-200/90">
            <div className="flex items-center gap-2">
              <ServerOff className="w-3.5 h-3.5 text-pink-400 shrink-0" />
              <span>
                <strong>Standalone UI Preview:</strong> Distributed Docker
                backend not detected on{' '}
                <code className="font-mono text-pink-300">localhost:8080</code>.
                Run{' '}
                <code className="font-mono bg-white/10 px-1.5 py-0.5 rounded text-white">
                  docker compose up -d --build
                </code>{' '}
                to activate HAProxy + VRRP + Express + Replicated PostgreSQL.
              </span>
            </div>
          </div>
        </motion.div>
      )}

      {!backendConnected && user?.role !== 'admin' && (
        <motion.div
          key="store-services-unavailable"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          className="overflow-hidden border-b border-purple-500/25 bg-[#171321]"
        >
          <div className="max-w-[1220px] mx-auto px-5 py-2 text-[10.5px] text-purple-100/90">
            Some store services are temporarily unavailable. You can browse the catalog, but please try again later to sign in or place an order.
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
