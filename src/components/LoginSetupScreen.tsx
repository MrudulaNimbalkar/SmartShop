import React, {useEffect, useState} from 'react';
import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  updateProfile,
} from 'firebase/auth';
import {
  ArrowRight,
  BookOpen,
  Loader2,
  Lock,
  Mail,
  Pill,
  ShoppingBag,
  Store,
  Wrench,
} from 'lucide-react';
import {auth} from '../firebase';
import {CATEGORY_LABELS, t} from '../i18n/translations';
import {AdminUser, Language, ShopCategory, ShopSettings} from '../types';
import {LanguageSelector} from './LanguageSelector';
import {VoiceMicButton} from './VoiceMicButton';

interface LoginSetupScreenProps {
  lang: Language;
  onChangeLang: (lang: Language) => void;
  firebaseUid: string | null;
  firebaseEmail: string | null;
  existingAdmin: AdminUser | null;
  existingSettings: ShopSettings | null;
  onPrepareAuth: () => void;
  onAuthSuccess: (uid: string, email: string, draft?: Partial<AdminUser>) => Promise<boolean>;
  onComplete: (admin: AdminUser, settings: ShopSettings) => Promise<void>;
  onSignOutAuth?: () => Promise<void>;
}

const SHOP_CATEGORIES: {id: ShopCategory; icon: React.FC<{className?: string}>}[] = [
  {id: 'grocery', icon: ShoppingBag},
  {id: 'medical', icon: Pill},
  {id: 'hardware', icon: Wrench},
  {id: 'stationery', icon: BookOpen},
  {id: 'other', icon: Store},
];

function formatAuthError(err: unknown): string {
  const code = (err as {code?: string})?.code || '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Please check and try again.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Please Sign In instead.';
    case 'auth/weak-password':
      return 'Password should be at least 6 characters long.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.';
    case 'auth/operation-not-allowed':
      return 'Email/Password login is not enabled in Firebase Authentication.';
    case 'auth/network-request-failed':
      return 'You appear to be offline. Connect to the internet once to sign in—after that, SmartShop works offline.';
    default:
      return err instanceof Error ? err.message : 'Authentication failed. Please try again.';
  }
}

export const LoginSetupScreen: React.FC<LoginSetupScreenProps> = ({
  lang,
  onChangeLang,
  firebaseUid,
  firebaseEmail,
  existingAdmin,
  existingSettings,
  onPrepareAuth,
  onAuthSuccess,
  onComplete,
  onSignOutAuth,
}) => {
  const [step, setStep] = useState<'login' | 'shop'>(firebaseUid ? 'shop' : 'login');
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');

  const [email, setEmail] = useState(firebaseEmail || existingAdmin?.email || '');
  const [password, setPassword] = useState('');
  const [ownerName, setOwnerName] = useState(existingAdmin?.name || '');
  const [phone, setPhone] = useState(existingAdmin?.phone || '');
  const [pin, setPin] = useState(existingAdmin?.pin || '');
  const [loginError, setLoginError] = useState('');
  const [resetMessage, setResetMessage] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  const [category, setCategory] = useState<ShopCategory>(existingSettings?.category || 'grocery');
  const [customCategoryName, setCustomCategoryName] = useState(
    existingSettings?.customCategoryName || ''
  );
  const [shopName, setShopName] = useState(existingSettings?.shopName || '');
  const [address, setAddress] = useState(existingSettings?.address || '');
  const [shopError, setShopError] = useState('');
  const [savingShop, setSavingShop] = useState(false);

  useEffect(() => {
    if (firebaseUid) {
      setStep('shop');
      if (firebaseEmail) setEmail(firebaseEmail);
    } else {
      setStep('login');
    }
  }, [firebaseUid, firebaseEmail]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    setResetMessage('');

    const cleanEmail = email.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setLoginError('Please enter a valid email address');
      return;
    }
    if (password.length < 6) {
      setLoginError('Password must be at least 6 characters');
      return;
    }

    if (authMode === 'signup') {
      if (!ownerName.trim()) {
        setLoginError('Please enter your name');
        return;
      }
      const cleanPhone = phone.replace(/\D/g, '');
      if (cleanPhone.length < 10) {
        setLoginError('Enter a valid 10-digit mobile number');
        return;
      }
    }

    setAuthLoading(true);
    onPrepareAuth();
    try {
      if (authMode === 'signin') {
        const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
        const autoEntered = await onAuthSuccess(
          cred.user.uid,
          cred.user.email || cleanEmail,
          cred.user.displayName ? {name: cred.user.displayName} : undefined
        );
        if (!autoEntered) {
          if (cred.user.displayName && !ownerName) {
            setOwnerName(cred.user.displayName);
          }
          setStep('shop');
        }
      } else {
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
        await updateProfile(cred.user, {displayName: ownerName.trim()});
        const autoEntered = await onAuthSuccess(cred.user.uid, cred.user.email || cleanEmail, {
          name: ownerName.trim(),
          phone: phone.replace(/\D/g, '').slice(-10),
          pin: pin.trim().slice(0, 4),
        });
        if (!autoEntered) {
          setStep('shop');
        }
      }
    } catch (err) {
      setLoginError(formatAuthError(err));
    } finally {
      setAuthLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    setLoginError('');
    setResetMessage('');
    const cleanEmail = email.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setLoginError('Enter your email address first to receive a password reset link.');
      return;
    }
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      setResetMessage(`Password reset link sent to ${cleanEmail}. Check your inbox.`);
    } catch (err) {
      setLoginError(formatAuthError(err));
    }
  };

  const handleShopSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shopName.trim()) {
      setShopError('Please enter your shop name');
      return;
    }
    setShopError('');
    setSavingShop(true);
    try {
      const admin: AdminUser = {
        uid: firebaseUid || existingAdmin?.uid,
        email: (firebaseEmail || email).trim(),
        name: (ownerName || existingAdmin?.name || email.split('@')[0] || 'Shop Owner').trim(),
        phone: (phone || existingAdmin?.phone || '').replace(/\D/g, '').slice(-10),
        pin: (pin || existingAdmin?.pin || '').trim().slice(0, 4),
        isFirstAdmin: true,
        loggedInAt: new Date().toISOString(),
      };
      const settings: ShopSettings = {
        shopName: shopName.trim(),
        category,
        customCategoryName: category === 'other' ? customCategoryName.trim() : '',
        address: address.trim(),
        upiId: existingSettings?.upiId || '',
        upiApp: existingSettings?.upiApp || 'Google Pay',
        bankName: existingSettings?.bankName || '',
        accountNumber: existingSettings?.accountNumber || '',
        ifscCode: existingSettings?.ifscCode || '',
        gstPercent: existingSettings?.gstPercent ?? 5,
      };
      await onComplete(admin, settings);
    } catch (err) {
      setShopError(err instanceof Error ? err.message : 'Could not save shop settings.');
    } finally {
      setSavingShop(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col justify-between">
      {/* Boutique Header — Variation 3 */}
      <header className="px-4 sm:px-8 lg:px-16 py-4 sm:py-5 flex items-center justify-between gap-4 border-b border-[#0F3D2E]/12 bg-white">
        <div className="flex items-baseline gap-3 whitespace-nowrap shrink-0">
          <span className="font-display font-bold text-2xl sm:text-[2rem] tracking-[-0.02em] text-[#0F3D2E]">
            {t(lang, 'appName')}
          </span>
          <span className="hidden sm:inline font-mono-num text-[11px] uppercase tracking-[0.12em] text-[#C9A24B] font-semibold">
            Harvest Edition
          </span>
        </div>
        <LanguageSelector lang={lang} onChange={onChangeLang} compact />
      </header>

      {/* Main Two-Column Editorial Split */}
      <main className="flex-1 w-full max-w-[1350px] mx-auto px-4 sm:px-8 lg:px-16 py-8 lg:py-12 grid grid-cols-1 lg:grid-cols-[1fr_480px] items-center gap-8 lg:gap-16">
        <div className="space-y-5 lg:pr-4">
          <span className="inline-block font-mono-num text-xs uppercase tracking-[0.12em] bg-[#F4EEDF] text-[#0F3D2E] px-3.5 py-1.5 border border-[#C9A24B]/40 rounded-full font-semibold">
            {step === 'login' ? 'Step 1 of 2' : 'Step 2 of 2'}
          </span>

          <h1 className="font-display text-4xl sm:text-6xl xl:text-[4.6rem] leading-[0.98] font-bold tracking-[-0.02em] text-[#0F3D2E] [text-wrap:balance]">
            {step === 'login' ? t(lang, 'loginTitle') : t(lang, 'chooseShopTitle')}
          </h1>

          <p className="text-base sm:text-lg leading-relaxed font-normal text-[#6B726F] max-w-[460px]">
            {step === 'login' ? t(lang, 'loginSubtitle') : t(lang, 'chooseShopSubtitle')}
          </p>
        </div>

        <div className="flex justify-center w-full">
          <div className="w-full bg-white border border-[#0F3D2E]/12 p-6 sm:p-9 shadow-[0_14px_34px_rgba(15,61,46,0.06),0_2px_8px_rgba(15,61,46,0.03)] rounded-[20px]">
            {step === 'login' ? (
              <form onSubmit={handleAuthSubmit} className="space-y-5">
                {/* Segmented Mode Tabs */}
                <div className="grid grid-cols-2 gap-1.5 bg-[#FAF6EE] p-1 border border-[#0F3D2E]/12 rounded-[12px]">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('signin');
                      setLoginError('');
                      setResetMessage('');
                    }}
                    className={`min-h-[42px] px-2 rounded-[9px] font-mono-num text-xs font-semibold transition ${
                      authMode === 'signin'
                        ? 'bg-white text-[#0F3D2E] border border-[#0F3D2E]/12 shadow-[0_2px_8px_rgba(15,61,46,0.06)]'
                        : 'border border-transparent text-[#6B726F] hover:text-[#0F3D2E]'
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('signup');
                      setLoginError('');
                      setResetMessage('');
                    }}
                    className={`min-h-[42px] px-2 rounded-[9px] font-mono-num text-xs font-semibold transition ${
                      authMode === 'signup'
                        ? 'bg-white text-[#0F3D2E] border border-[#0F3D2E]/12 shadow-[0_2px_8px_rgba(15,61,46,0.06)]'
                        : 'border border-transparent text-[#6B726F] hover:text-[#0F3D2E]'
                    }`}
                  >
                    Create Account
                  </button>
                </div>

                {authMode === 'signup' && (
                  <div className="space-y-4">
                    <div>
                      <label className="block font-mono-num text-[11px] font-semibold uppercase tracking-[0.08em] text-[#0F3D2E] mb-1.5">
                        {t(lang, 'ownerName')}
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={ownerName}
                          onChange={(e) => setOwnerName(e.target.value)}
                          placeholder={t(lang, 'ownerNamePlaceholder')}
                          className="flex-1 min-h-[48px] px-4 py-3 rounded-[10px] border border-[#0F3D2E]/15 bg-[#FAF6EE]/50 text-sm font-medium text-[#1E1E1E] placeholder:text-[#98A19D] focus:outline-none focus:bg-white focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#C9A24B]/20 transition"
                        />
                        <VoiceMicButton lang={lang} onTranscript={(txt) => setOwnerName(txt)} />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="block font-mono-num text-[11px] font-semibold uppercase tracking-[0.08em] text-[#0F3D2E] mb-1.5">
                          {t(lang, 'mobileNumber')}
                        </label>
                        <input
                          type="tel"
                          inputMode="numeric"
                          maxLength={10}
                          value={phone}
                          onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
                          placeholder="98XXXXXXXX"
                          className="w-full min-h-[48px] px-4 py-3 rounded-[10px] border border-[#0F3D2E]/15 bg-[#FAF6EE]/50 font-mono-num text-sm font-medium text-[#1E1E1E] placeholder:text-[#98A19D] focus:outline-none focus:bg-white focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#C9A24B]/20 transition"
                        />
                      </div>

                      <div>
                        <label className="block font-mono-num text-[11px] font-semibold uppercase tracking-[0.08em] text-[#0F3D2E] mb-1.5">
                          {t(lang, 'pinLabel')} (Opt)
                        </label>
                        <input
                          type="password"
                          inputMode="numeric"
                          maxLength={4}
                          value={pin}
                          onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                          placeholder="••••"
                          className="w-full min-h-[48px] px-4 py-3 rounded-[10px] border border-[#0F3D2E]/15 bg-[#FAF6EE]/50 font-mono-num text-sm font-medium text-[#1E1E1E] placeholder:text-[#98A19D] focus:outline-none focus:bg-white focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#C9A24B]/20 transition"
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div>
                  <label className="block font-mono-num text-[11px] font-semibold uppercase tracking-[0.08em] text-[#0F3D2E] mb-1.5">
                    Email ID
                  </label>
                  <div className="relative flex items-center">
                    <Mail className="w-[18px] h-[18px] text-[#6B726F] absolute left-4 pointer-events-none" />
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="owner@example.com"
                      className="w-full min-h-[50px] pl-12 pr-4 py-3 rounded-[10px] border border-[#0F3D2E]/15 bg-[#FAF6EE]/50 text-sm font-medium text-[#1E1E1E] placeholder:text-[#98A19D] focus:outline-none focus:bg-white focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#C9A24B]/20 transition"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="font-mono-num text-[11px] font-semibold uppercase tracking-[0.08em] text-[#0F3D2E]">
                      Password
                    </label>
                    {authMode === 'signin' && (
                      <button
                        type="button"
                        onClick={handleForgotPassword}
                        className="font-mono-num text-[11px] font-semibold text-[#D9694A] hover:underline"
                      >
                        Forgot Password?
                      </button>
                    )}
                  </div>
                  <div className="relative flex items-center">
                    <Lock className="w-[18px] h-[18px] text-[#6B726F] absolute left-4 pointer-events-none" />
                    <input
                      type="password"
                      required
                      minLength={6}
                      autoComplete={authMode === 'signin' ? 'current-password' : 'new-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 6 characters"
                      className="w-full min-h-[50px] pl-12 pr-4 py-3 rounded-[10px] border border-[#0F3D2E]/15 bg-[#FAF6EE]/50 text-sm font-medium text-[#1E1E1E] placeholder:text-[#98A19D] focus:outline-none focus:bg-white focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#C9A24B]/20 transition"
                    />
                  </div>
                </div>

                {resetMessage && (
                  <p className="text-xs font-mono-num font-medium text-[#0F3D2E] bg-[#F4EEDF] border border-[#C9A24B]/45 rounded-[10px] px-4 py-2.5">
                    {resetMessage}
                  </p>
                )}

                {loginError && (
                  <p className="text-xs font-mono-num font-medium text-[#D9694A] bg-[#FBF0ED] border border-[#D9694A]/35 rounded-[10px] px-4 py-2.5">
                    {loginError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={authLoading}
                  className="w-full min-h-[52px] inline-flex items-center justify-center gap-2.5 rounded-[10px] bg-[#0F3D2E] text-white font-mono-num text-xs sm:text-sm font-semibold uppercase tracking-[0.06em] shadow-[0_8px_18px_rgba(15,61,46,0.18)] hover:bg-[#164E3B] active:scale-[0.98] transition disabled:opacity-60"
                >
                  {authLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-[#C9A24B]" />
                      <span>{authMode === 'signin' ? 'Signing In...' : 'Creating Account...'}</span>
                    </>
                  ) : (
                    <>
                      <span>{authMode === 'signin' ? 'Sign In & Continue' : t(lang, 'continueBtn')}</span>
                      <ArrowRight className="w-[18px] h-[18px] text-[#C9A24B]" />
                    </>
                  )}
                </button>
              </form>
            ) : (
              <form onSubmit={handleShopSubmit} className="space-y-5">
                {firebaseEmail && (
                  <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#0F3D2E]/12">
                    <span className="font-mono-num text-xs font-medium text-[#0F3D2E] truncate">
                      {firebaseEmail}
                    </span>
                    {onSignOutAuth && (
                      <button
                        type="button"
                        onClick={() => void onSignOutAuth()}
                        className="font-mono-num text-xs font-semibold text-[#D9694A] hover:underline shrink-0"
                      >
                        Switch Account
                      </button>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {SHOP_CATEGORIES.map(({id, icon: Icon}) => {
                    const active = category === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setCategory(id)}
                        className={`min-h-[58px] flex items-center gap-3 px-3.5 py-3 rounded-[12px] border text-left transition ${
                          active
                            ? 'bg-[#F4EEDF] border-[#C9A24B] text-[#0F3D2E] shadow-sm'
                            : 'bg-white border-[#0F3D2E]/12 text-[#1E1E1E] hover:border-[#C9A24B]/50 hover:bg-[#FAF6EE]/60'
                        }`}
                      >
                        <div
                          className={`w-9 h-9 rounded-[9px] flex items-center justify-center shrink-0 transition-colors ${
                            active ? 'bg-[#0F3D2E] text-[#C9A24B]' : 'bg-[#FAF6EE] text-[#0F3D2E]'
                          }`}
                        >
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold truncate">
                            {CATEGORY_LABELS[id][lang]}
                          </div>
                          <div className="font-mono-num text-[11px] text-[#6B726F] truncate">
                            {lang === 'en' ? CATEGORY_LABELS[id].mr : CATEGORY_LABELS[id].en}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {category === 'other' && (
                  <div>
                    <label className="block font-mono-num text-[11px] font-semibold uppercase tracking-[0.08em] text-[#0F3D2E] mb-1.5">
                      {t(lang, 'customShopLabel')}
                    </label>
                    <input
                      type="text"
                      value={customCategoryName}
                      onChange={(e) => setCustomCategoryName(e.target.value)}
                      placeholder="e.g. Bakery, Mobile Shop, Garments"
                      className="w-full min-h-[48px] px-4 py-3 rounded-[10px] border border-[#0F3D2E]/15 bg-[#FAF6EE]/50 text-sm font-medium text-[#1E1E1E] focus:outline-none focus:bg-white focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#C9A24B]/20"
                    />
                  </div>
                )}

                <div className="space-y-3.5 pt-3 border-t border-[#0F3D2E]/12">
                  <div>
                    <label className="block font-mono-num text-[11px] font-semibold uppercase tracking-[0.08em] text-[#0F3D2E] mb-1.5">
                      {t(lang, 'shopNameLabel')}
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={shopName}
                        onChange={(e) => setShopName(e.target.value)}
                        placeholder={t(lang, 'shopNamePlaceholder')}
                        className="flex-1 min-h-[48px] px-4 py-3 rounded-[10px] border border-[#0F3D2E]/15 bg-[#FAF6EE]/50 text-sm font-medium text-[#1E1E1E] focus:outline-none focus:bg-white focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#C9A24B]/20"
                      />
                      <VoiceMicButton lang={lang} onTranscript={(txt) => setShopName(txt)} />
                    </div>
                  </div>

                  <div>
                    <label className="block font-mono-num text-[11px] font-semibold uppercase tracking-[0.08em] text-[#0F3D2E] mb-1.5">
                      {t(lang, 'shopAddressLabel')}
                    </label>
                    <input
                      type="text"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder={t(lang, 'shopAddressPlaceholder')}
                      className="w-full min-h-[48px] px-4 py-3 rounded-[10px] border border-[#0F3D2E]/15 bg-[#FAF6EE]/50 text-sm font-medium text-[#1E1E1E] focus:outline-none focus:bg-white focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#C9A24B]/20"
                    />
                  </div>
                </div>

                {shopError && (
                  <p className="text-xs font-mono-num font-medium text-[#D9694A] bg-[#FBF0ED] border border-[#D9694A]/35 rounded-[10px] px-4 py-2.5">
                    {shopError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={savingShop}
                  className="w-full min-h-[52px] inline-flex items-center justify-center gap-2.5 rounded-[10px] bg-[#0F3D2E] text-white font-mono-num text-xs sm:text-sm font-semibold uppercase tracking-[0.06em] shadow-[0_8px_18px_rgba(15,61,46,0.18)] hover:bg-[#164E3B] active:scale-[0.98] transition disabled:opacity-60"
                >
                  {savingShop ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-[#C9A24B]" />
                      <span>Setting up your shop...</span>
                    </>
                  ) : (
                    <>
                      <span>{t(lang, 'startShopBtn')}</span>
                      <ArrowRight className="w-[18px] h-[18px] text-[#C9A24B]" />
                    </>
                  )}
                </button>
              </form>
            )}
          </div>
        </div>
      </main>

      {/* Boutique Footer */}
      <footer className="border-t border-[#0F3D2E]/12 px-4 sm:px-8 lg:px-16 py-4 flex flex-col sm:flex-row justify-between items-center gap-2 font-mono-num text-[11px] uppercase bg-white text-[#98A19D] tracking-[0.05em]">
        <div className="text-center sm:text-left">
          Grocery · Medical · Hardware · Stationery · All Indian Languages
        </div>
        <div>SmartShop Atelier — Harvest Edition</div>
      </footer>
    </div>
  );
};
