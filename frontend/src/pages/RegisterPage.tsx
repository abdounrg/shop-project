import { useState } from 'react';
import { motion } from 'framer-motion';
import { Loader2 } from 'lucide-react';
import { Brand } from '../components/Brand';
import { useStore } from '../context/StoreContext';

export function RegisterPage() {
  const { registerAccount, navigate, pushToast, degradedReadOnly, t } =
    useStore();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirmPassword) {
      pushToast('Your passwords do not match', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await registerAccount(name.trim(), email.trim().toLowerCase(), password);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="login-page">
      <a
        href="#account"
        className="login-back"
        onClick={(e) => {
          e.preventDefault();
          navigate('account');
        }}
      >
        ← {t('Back to sign in')}
      </a>

      <motion.section
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        className="login-card"
      >
        <div className="login-brand">
          <Brand />
        </div>
        <div className="eyebrow">{t('PIXEL JINX / JOIN THE COMMUNITY')}</div>
        <h1>{t('Create your account')}</h1>
        <p>{t('Save your details and keep your orders together.')}</p>

        <form onSubmit={handleSubmit} className="auth-form">
          <label>
            {t('Your name')}
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('Full name')}
              minLength={2}
              maxLength={60}
              required
              autoComplete="name"
            />
          </label>
          <label>
            {t('Email address')}
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              required
              autoComplete="email"
            />
          </label>
          <label>
            {t('Password')}
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t('At least 8 characters')}
              minLength={8}
              required
              autoComplete="new-password"
            />
          </label>
          <label>
            {t('Confirm password')}
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder={t('Enter your password again')}
              minLength={8}
              required
              autoComplete="new-password"
            />
          </label>

          <button
            className="primary-button full-width"
            type="submit"
            disabled={submitting || degradedReadOnly}
          >
            {submitting ? (
              <>
                Creating account…
                <Loader2 className="w-4 h-4 animate-spin" />
              </>
            ) : (
              <>
                {t('Create account ')}
                <span>→</span>
              </>
            )}
          </button>
        </form>

        <div className="register-prompt">
          <span>{t('Already have an account?')}</span>
          <button
            type="button"
            className="text-button"
            onClick={() => navigate('account')}
          >
            {t('Sign in →')}
          </button>
        </div>
      </motion.section>
    </main>
  );
}
