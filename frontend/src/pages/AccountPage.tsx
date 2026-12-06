import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Camera, Eye, EyeOff, Loader2, Shield, Sparkles, UserCheck } from 'lucide-react';
import { Brand } from '../components/Brand';
import { useStore } from '../context/StoreContext';
import { TEST_ACCOUNTS } from '../data/test-accounts';
import { compressImage } from '../utils/image';

export function AccountPage() {
  const {
    user,
    orders,
    signIn,
    updateUserProfile,
    signOut,
    navigate,
    pushToast,
    degradedReadOnly,
    t,
  } = useStore();

  // Login form state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  // Profile form state
  const [profileName, setProfileName] = useState(user?.name ?? '');
  const [profileEmail, setProfileEmail] = useState(user?.email ?? '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profilePhoto, setProfilePhoto] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      setProfileName(user.name);
      setProfileEmail(user.email);
      setProfilePhoto(localStorage.getItem(`pixel-jinx:profile-photo:${user.id}`));
    }
  }, [user]);

  const handlePhotoUpload = async (file?: File) => {
    if (!file || !user) return;
    try {
      const photo = await compressImage(file);
      if (photo.length > 850_000) {
        pushToast(t('Choose a smaller profile photo.'), 'error');
        return;
      }
      localStorage.setItem(`pixel-jinx:profile-photo:${user.id}`, photo);
      setProfilePhoto(photo);
      pushToast(t('Profile photo updated on this device.'), 'success');
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('Could not prepare this photo.'), 'error');
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSigningIn(true);
    try {
      await signIn(loginEmail.trim(), loginPassword);
    } finally {
      setSigningIn(false);
    }
  };

  const quickFillAndSignIn = async (role: 'customer' | 'admin') => {
    const acct = TEST_ACCOUNTS[role];
    setLoginEmail(acct.email);
    setLoginPassword(acct.password);
    setSigningIn(true);
    try {
      await signIn(acct.email, acct.password);
    } finally {
      setSigningIn(false);
    }
  };

  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      pushToast(t('Your new passwords do not match'), 'error');
      return;
    }
    setSavingProfile(true);
    try {
      const ok = await updateUserProfile({
        name: profileName.trim(),
        email: profileEmail.trim().toLowerCase(),
        currentPassword,
        newPassword: newPassword || undefined,
      });
      if (ok) {
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
      }
    } finally {
      setSavingProfile(false);
    }
  };

  return (
    <main className="login-page">
      <a
        href="#shop"
        className="login-back"
        onClick={(e) => {
          e.preventDefault();
          navigate('shop');
        }}
      >
        ← {t('Back to store')}
      </a>

      <motion.section
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.32 }}
        className={`login-card ${user ? 'profile-card' : ''}`}
      >
        <div className="login-brand">
          <Brand />
        </div>

        {user ? (
          <>
            <div className="eyebrow">PIXEL JINX / YOUR ACCOUNT</div>
            <h1>{t('Your profile')}</h1>
            <p>
              Manage your profile, password, and order history.
            </p>

            <div className="signed-in-card">
              <div className="profile-avatar-wrap">
                <div className="avatar large profile-photo-avatar">
                  {profilePhoto ? <img src={profilePhoto} alt={t('Profile photo')} /> : user.name.slice(0, 1).toUpperCase()}
                </div>
                <label className="profile-photo-picker" title={t('Change profile photo')}>
                  <Camera className="w-3.5 h-3.5" />
                  <input type="file" accept="image/*" onChange={(event) => void handlePhotoUpload(event.target.files?.[0])} />
                </label>
              </div>
              <div>
                <strong>{user.name}</strong>
                <span>
                  {user.email} · {user.role.toUpperCase()}
                </span>
              </div>
              {user.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => navigate('admin')}
                  className="ml-auto secondary-button !min-h-[32px] !text-[10px]"
                >
                  Open Admin Workspace →
                </button>
              )}
            </div>

            <section className="profile-section">
              <div className="profile-section-heading">
                <div>
                  <h2>{t('Account details')}</h2>
                  <p>Edit the name and email saved with your account.</p>
                </div>
              </div>

              <form onSubmit={handleProfileSave} className="auth-form">
                <label>
                  {t('Display name')}
                  <input
                    type="text"
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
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
                    value={profileEmail}
                    onChange={(e) => setProfileEmail(e.target.value)}
                    required
                    autoComplete="email"
                  />
                </label>

                <div className="profile-divider">
                  <span>{t('Security')}</span>
                </div>

                <label>
                  {t('Current password')}
                  <input
                    type="password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder={t('Enter your current password')}
                    required
                    autoComplete="current-password"
                  />
                </label>
                <label>
                  {t('New password (optional)')}
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder={t('Leave blank to keep your password')}
                    minLength={8}
                    autoComplete="new-password"
                  />
                </label>
                <label>
                  {t('Confirm new password')}
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder={t('Enter the new password again')}
                    minLength={8}
                    autoComplete="new-password"
                  />
                </label>

                <button
                  className="primary-button full-width"
                  type="submit"
                  disabled={savingProfile || degradedReadOnly}
                >
                  {savingProfile ? (
                    <>
                      Saving…
                      <Loader2 className="w-4 h-4 animate-spin" />
                    </>
                  ) : (
                    <>
                      {t('Save profile')} <span>→</span>
                    </>
                  )}
                </button>
              </form>
            </section>

            <div className="profile-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() => navigate('orders')}
              >
                {t('My order history')} <span>{orders.length}</span>
              </button>
              <button
                type="button"
                className="text-button"
                onClick={signOut}
              >
                {t('Sign out')}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="eyebrow">{t('PIXEL JINX / ACCOUNT ACCESS')}</div>
            <h1>{t('Sign in')}</h1>
            <p>
              {t(
                'Sign in to shop, follow your orders, or open your store dashboard. Your account type is recognized automatically.',
              )}
            </p>

            {/* 1-Click Live Defense Quick-Fill Pills */}
            <div className="mb-4 p-2.5 rounded-xl border border-white/10 bg-black/30 space-y-2">
              <div className="flex items-center gap-1.5 text-[9px] font-mono uppercase tracking-wider text-[#9d96a8]">
                <Sparkles className="w-3 h-3 text-pink-400" />
                  Store test accounts
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={signingIn}
                  onClick={() => void quickFillAndSignIn('customer')}
                  className="py-1.5 px-2.5 rounded-lg border border-pink-400/30 bg-pink-500/10 hover:bg-pink-500/20 text-pink-100 text-[10px] font-medium cursor-pointer transition-colors flex items-center justify-center gap-1.5"
                >
                  <UserCheck className="w-3.5 h-3.5 text-pink-300" />
                  Customer sign in
                </button>
                <button
                  type="button"
                  disabled={signingIn}
                  onClick={() => void quickFillAndSignIn('admin')}
                  className="py-1.5 px-2.5 rounded-lg border border-purple-400/30 bg-purple-500/10 hover:bg-purple-500/20 text-purple-100 text-[10px] font-medium cursor-pointer transition-colors flex items-center justify-center gap-1.5"
                >
                  <Shield className="w-3.5 h-3.5 text-purple-300" />
                  Admin sign in
                </button>
              </div>
              <div className="test-account-details">
                <p><b>Customer</b><span>{TEST_ACCOUNTS.customer.email}</span><span>{TEST_ACCOUNTS.customer.password}</span></p>
                <p><b>Admin</b><span>{TEST_ACCOUNTS.admin.email}</span><span>{TEST_ACCOUNTS.admin.password}</span></p>
              </div>
            </div>

            <form onSubmit={handleLogin} className="auth-form">
              <label>
                {t('Email address')}
                <input
                  type="text"
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="player@pixeljinx.com or user01"
                  required
                  autoComplete="username"
                />
              </label>

              <label>
                {t('Password')}
                <div className="relative flex items-center">
                  <input
                    type={showPass ? 'text' : 'password'}
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder={t('Enter your password')}
                    required
                    autoComplete="current-password"
                    className="w-full !pr-9"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    className="absolute right-2.5 text-[#8a8494] hover:text-white bg-transparent border-0 p-1 cursor-pointer"
                    aria-label={showPass ? 'Hide password' : 'Show password'}
                  >
                    {showPass ? (
                      <EyeOff className="w-3.5 h-3.5" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </label>

              <motion.button
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                className="primary-button full-width"
                type="submit"
                disabled={signingIn}
              >
                {signingIn ? (
                  <>
                    Authenticating…
                    <Loader2 className="w-4 h-4 animate-spin" />
                  </>
                ) : (
                  <>
                    {t('Sign in ')}
                    <span>→</span>
                  </>
                )}
              </motion.button>
            </form>

            <div className="register-prompt">
              <span>{t('New to Pixel Jinx?')}</span>
              <button
                type="button"
                className="text-button"
                onClick={() => navigate('register')}
              >
                {t('Create an account →')}
              </button>
            </div>
          </>
        )}
      </motion.section>
    </main>
  );
}
