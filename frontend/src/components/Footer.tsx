import { Activity } from 'lucide-react';
import { useStore } from '../context/StoreContext';

export function Footer() {
  const { t, setNocOpen, telemetry, backendConnected, user, navigate } = useStore();
  return (
    <footer className="footer">
      <div className="footer-brand">
        PIXEL <span>JINX</span>
      </div>
      <p>{t('Games, gear and digital gift cards.')}</p>
      <a href="#support" onClick={(event) => { event.preventDefault(); navigate('support'); }}>{t('Contact support')}</a>
      <span>© {new Date().getFullYear()}</span>
      {false && user?.role === 'admin' && <button
        type="button"
        onClick={() => setNocOpen(true)}
        className="ml-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-white/10 bg-white/[0.03] hover:bg-white/[0.07] text-[9.5px] font-mono text-[#aba5b4] cursor-pointer transition-colors"
      >
        <Activity className="w-3 h-3 text-pink-400" />
        {backendConnected
          ? `Cluster: ${telemetry?.primary_node?.id ?? 'standby-only'} · WAL ${telemetry?.primary_node?.wal_lsn ?? telemetry?.standby_node?.wal_lsn ?? 'streaming'}`
          : 'Open Architecture X-Ray'}
      </button>}
    </footer>
  );
}
