import { motion } from 'framer-motion';
import { useStore } from '../context/StoreContext';

export function Brand({ compact = false }: { compact?: boolean }) {
  const { navigate } = useStore();
  return (
    <motion.a
      whileHover={{ scale: 1.03 }}
      whileTap={{ scale: 0.97 }}
      className={`pixel-brand ${compact ? 'compact' : ''}`}
      href="#shop"
      onClick={(e) => {
        e.preventDefault();
        navigate('shop');
      }}
      aria-label="Pixel Jinx home"
    >
      <span className="pixel-wordmark">
        <span>PIXEL</span>
        <b>JINX</b>
      </span>
      <img
        className="pixel-mascot"
        src="/images/pixel-jinx-mascot.png"
        alt="Pixel Jinx blue-haired mascot"
      />
    </motion.a>
  );
}
