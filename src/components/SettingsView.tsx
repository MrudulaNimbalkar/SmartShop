import React, {useEffect, useState} from 'react';
import {CheckCircle2, Download, LogOut, Save, Smartphone, Volume2, VolumeX} from 'lucide-react';
import {CATEGORY_LABELS, t} from '../i18n/translations';
import {usePWAInstall} from '../hooks/usePWAInstall';
import {Language, ShopCategory, ShopSettings} from '../types';
import {
  AudioAlertPrefs,
  playStockExpiryAlertChime,
  readAudioAlertPrefs,
  saveAudioAlertPrefs,
  unlockAudioContext,
} from '../utils/audioAlert';
import {LanguageSelector} from './LanguageSelector';

interface SettingsViewProps {
  lang: Language;
  settings: ShopSettings;
  onChangeLang: (lang: Language) => void;
  onSaveSettings: (updated: ShopSettings) => void;
  onLogout: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  lang,
  settings,
  onChangeLang,
  onSaveSettings,
  onLogout,
}) => {
  const [form, setForm] = useState<ShopSettings>(settings);
  const [savedBanner, setSavedBanner] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [audioPrefs, setAudioPrefs] = useState<AudioAlertPrefs>(() => readAudioAlertPrefs());
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();

  const updateAudioPrefs = (next: AudioAlertPrefs, testSeverity?: 'warning' | 'urgent') => {
    unlockAudioContext();
    setAudioPrefs(next);
    saveAudioAlertPrefs(next);
    if (testSeverity) {
      playStockExpiryAlertChime(testSeverity);
    }
  };

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveSettings({
      ...form,
      shopName: form.shopName.trim() || settings.shopName,
      address: form.address.trim(),
      upiId: form.upiId.trim(),
      bankName: form.bankName.trim(),
      accountNumber: form.accountNumber.trim(),
      ifscCode: form.ifscCode.trim().toUpperCase(),
      gstPercent: Math.max(0, Math.min(28, Number(form.gstPercent) || 0)),
    });
    setSavedBanner(true);
    setTimeout(() => setSavedBanner(false), 2600);
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6 pb-20 lg:pb-8">
      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-[20px] border border-[#0F3D2E]/12 shadow-[0_14px_34px_rgba(15,61,46,0.06),0_2px_8px_rgba(15,61,46,0.03)] p-5 sm:p-8 space-y-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#0F3D2E]/12">
          <h2 className="font-display text-3xl font-bold text-[#0F3D2E]">
            {t(lang, 'settingsTitle')}
          </h2>

          <LanguageSelector lang={lang} onChange={onChangeLang} />
        </div>

        {/* Shop Identity */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1.5">
              {t(lang, 'shopNameLabel')}
            </label>
            <input
              type="text"
              required
              value={form.shopName}
              onChange={(e) => setForm({...form, shopName: e.target.value})}
              className="w-full min-h-[48px] px-4 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-sm font-medium text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E] focus:bg-[#FAF6EE]/40"
            />
          </div>

          <div>
            <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1.5">
              Shop Category
            </label>
            <select
              value={form.category}
              onChange={(e) => setForm({...form, category: e.target.value as ShopCategory})}
              className="w-full min-h-[48px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-sm font-medium text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
            >
              {(Object.keys(CATEGORY_LABELS) as ShopCategory[]).map((cat) => (
                <option key={cat} value={cat}>
                  {CATEGORY_LABELS[cat][lang]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1.5">
              {t(lang, 'gstPercentLabel')}
            </label>
            <input
              type="number"
              min="0"
              max="28"
              step="0.5"
              value={form.gstPercent}
              onChange={(e) => setForm({...form, gstPercent: Number(e.target.value) || 0})}
              className="w-full min-h-[48px] px-4 rounded-[10px] border border-[#0F3D2E]/15 bg-white font-mono-num text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E] focus:bg-[#FAF6EE]/40"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1.5">
              {t(lang, 'shopAddressLabel')}
            </label>
            <input
              type="text"
              value={form.address}
              onChange={(e) => setForm({...form, address: e.target.value})}
              placeholder={t(lang, 'shopAddressPlaceholder')}
              className="w-full min-h-[48px] px-4 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E] focus:bg-[#FAF6EE]/40"
            />
          </div>
        </div>

        {/* UPI & Bank Settings */}
        <div className="pt-4 border-t border-[#0F3D2E]/10 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1.5">
              {t(lang, 'upiIdLabel')}
            </label>
            <input
              type="text"
              value={form.upiId}
              onChange={(e) => setForm({...form, upiId: e.target.value})}
              placeholder="shopname@okicici / 98xxxxxxxx@ybl"
              className="w-full min-h-[48px] px-4 rounded-[10px] border border-[#0F3D2E]/15 bg-white font-mono-num text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E] focus:bg-[#FAF6EE]/40"
            />
          </div>

          <div>
            <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1.5">
              {t(lang, 'upiAppLabel')}
            </label>
            <select
              value={form.upiApp}
              onChange={(e) =>
                setForm({...form, upiApp: e.target.value as ShopSettings['upiApp']})
              }
              className="w-full min-h-[48px] px-3.5 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-sm font-medium text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E]"
            >
              <option value="Google Pay">Google Pay (GPay)</option>
              <option value="PhonePe">PhonePe</option>
              <option value="Paytm">Paytm</option>
              <option value="BHIM">BHIM UPI</option>
              <option value="Any UPI">Any UPI App</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1.5">
              {t(lang, 'bankNameLabel')}
            </label>
            <input
              type="text"
              value={form.bankName}
              onChange={(e) => setForm({...form, bankName: e.target.value})}
              placeholder="e.g. State Bank of India"
              className="w-full min-h-[48px] px-4 rounded-[10px] border border-[#0F3D2E]/15 bg-white text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E] focus:bg-[#FAF6EE]/40"
            />
          </div>

          <div>
            <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1.5">
              {t(lang, 'accountNumberLabel')}
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={form.accountNumber}
              onChange={(e) => setForm({...form, accountNumber: e.target.value})}
              placeholder="XXXXXXXXXXXX"
              className="w-full min-h-[48px] px-4 rounded-[10px] border border-[#0F3D2E]/15 bg-white font-mono-num text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E] focus:bg-[#FAF6EE]/40"
            />
          </div>

          <div>
            <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1.5">
              {t(lang, 'ifscLabel')}
            </label>
            <input
              type="text"
              value={form.ifscCode}
              onChange={(e) => setForm({...form, ifscCode: e.target.value.toUpperCase()})}
              placeholder="SBIN0001234"
              className="w-full min-h-[48px] px-4 rounded-[10px] border border-[#0F3D2E]/15 bg-white font-mono-num text-sm uppercase text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E] focus:bg-[#FAF6EE]/40"
            />
          </div>
        </div>

        {savedBanner && (
          <div className="flex items-center gap-2 p-3.5 rounded-[12px] bg-[#E8EFEA] border border-[#0F3D2E]/25 text-sm font-medium text-[#0F3D2E]">
            <CheckCircle2 className="w-4 h-4 text-[#0F3D2E] shrink-0" />
            <span>{t(lang, 'settingsSavedMsg')}</span>
          </div>
        )}

        <button
          type="submit"
          className="w-full min-h-[50px] inline-flex items-center justify-center gap-2 rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white font-mono-num font-semibold uppercase text-xs tracking-[0.06em] shadow-[0_6px_16px_rgba(15,61,46,0.18)] transition"
        >
          <Save className="w-4 h-4 text-[#C9A24B]" />
          <span>{t(lang, 'saveSettingsBtn')}</span>
        </button>
      </form>

      {/* Dedicated Inventory Audio Chime Alerts Card */}
      <section
        aria-label="Inventory audio chime alerts"
        className="bg-white rounded-[20px] border border-[#0F3D2E]/12 shadow-[0_14px_34px_rgba(15,61,46,0.06),0_2px_8px_rgba(15,61,46,0.03)] p-5 sm:p-7 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#0F3D2E]/12">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-[10px] bg-[#F4EEDF] border border-[#C9A24B]/45 flex items-center justify-center text-[#0F3D2E] shrink-0">
              {audioPrefs.lowStockEnabled || audioPrefs.expiringEnabled ? (
                <Volume2 className="w-5 h-5" />
              ) : (
                <VolumeX className="w-5 h-5 text-[#6B726F]" />
              )}
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-2xl font-bold text-[#0F3D2E]">
                Inventory Audio Chime Alerts
              </h3>
              <p className="text-xs text-[#6B726F] mt-0.5">
                Sound alerts when scanning or billing low-stock and expiring items.
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={audioPrefs.lowStockEnabled && audioPrefs.expiringEnabled}
            onClick={() => {
              const allOn = audioPrefs.lowStockEnabled && audioPrefs.expiringEnabled;
              const nextVal = !allOn;
              updateAudioPrefs(
                {lowStockEnabled: nextVal, expiringEnabled: nextVal},
                nextVal ? 'warning' : undefined
              );
            }}
            className={`min-h-[44px] px-4 rounded-[10px] border text-xs font-mono-num font-semibold uppercase tracking-[0.04em] inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition ${
              audioPrefs.lowStockEnabled || audioPrefs.expiringEnabled
                ? 'bg-[#0F3D2E] border-[#0F3D2E] text-[#C9A24B]'
                : 'bg-[#FAF6EE] border-[#0F3D2E]/15 text-[#6B726F] hover:text-[#0F3D2E]'
            }`}
          >
            {audioPrefs.lowStockEnabled && audioPrefs.expiringEnabled ? (
              <>
                <Volume2 className="w-4 h-4 shrink-0" />
                <span>All Alerts On</span>
              </>
            ) : audioPrefs.lowStockEnabled || audioPrefs.expiringEnabled ? (
              <>
                <Volume2 className="w-4 h-4 shrink-0" />
                <span>Enable All</span>
              </>
            ) : (
              <>
                <VolumeX className="w-4 h-4 shrink-0" />
                <span>Muted</span>
              </>
            )}
          </button>
        </div>

        <div className="divide-y divide-[#0F3D2E]/10">
          {/* Low & Out-of-Stock Alert Chime */}
          <div className="py-3.5 first:pt-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#0F3D2E]">
                Low &amp; Out-of-Stock Items
              </div>
              <p className="text-xs text-[#6B726F] mt-0.5">
                Chime when a scanned or added product is at or below its minimum stock alert level.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  unlockAudioContext();
                  playStockExpiryAlertChime('warning');
                }}
                className="min-h-[40px] px-3 rounded-[10px] border border-[#0F3D2E]/15 bg-[#FAF6EE] hover:border-[#C9A24B] hover:bg-[#F4EEDF] text-xs font-mono-num font-semibold text-[#0F3D2E] whitespace-nowrap transition"
              >
                Test
              </button>
              <button
                type="button"
                role="switch"
                aria-label="Toggle low stock audio chime alerts"
                aria-checked={audioPrefs.lowStockEnabled}
                onClick={() => {
                  const next = !audioPrefs.lowStockEnabled;
                  updateAudioPrefs(
                    {...audioPrefs, lowStockEnabled: next},
                    next ? 'warning' : undefined
                  );
                }}
                className={`min-h-[44px] px-3.5 rounded-[10px] border text-xs font-mono-num font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition ${
                  audioPrefs.lowStockEnabled
                    ? 'bg-[#0F3D2E] border-[#0F3D2E] text-[#C9A24B]'
                    : 'bg-white border-[#0F3D2E]/15 text-[#6B726F] hover:text-[#0F3D2E]'
                }`}
              >
                {audioPrefs.lowStockEnabled ? (
                  <Volume2 className="w-4 h-4 shrink-0" />
                ) : (
                  <VolumeX className="w-4 h-4 shrink-0" />
                )}
                <span>{audioPrefs.lowStockEnabled ? 'On' : 'Off'}</span>
              </button>
            </div>
          </div>

          {/* Expiring Soon & Expired Inventory Alert Chime */}
          <div className="py-3.5 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#0F3D2E]">
                Expiring &amp; Expired Inventory
              </div>
              <p className="text-xs text-[#6B726F] mt-0.5">
                Play an urgent chime when a scanned or added product is expiring within 15 days or expired.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  unlockAudioContext();
                  playStockExpiryAlertChime('urgent');
                }}
                className="min-h-[40px] px-3 rounded-[10px] border border-[#0F3D2E]/15 bg-[#FAF6EE] hover:border-[#C9A24B] hover:bg-[#F4EEDF] text-xs font-mono-num font-semibold text-[#0F3D2E] whitespace-nowrap transition"
              >
                Test
              </button>
              <button
                type="button"
                role="switch"
                aria-label="Toggle expiring inventory audio chime alerts"
                aria-checked={audioPrefs.expiringEnabled}
                onClick={() => {
                  const next = !audioPrefs.expiringEnabled;
                  updateAudioPrefs(
                    {...audioPrefs, expiringEnabled: next},
                    next ? 'urgent' : undefined
                  );
                }}
                className={`min-h-[44px] px-3.5 rounded-[10px] border text-xs font-mono-num font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition ${
                  audioPrefs.expiringEnabled
                    ? 'bg-[#0F3D2E] border-[#0F3D2E] text-[#C9A24B]'
                    : 'bg-white border-[#0F3D2E]/15 text-[#6B726F] hover:text-[#0F3D2E]'
                }`}
              >
                {audioPrefs.expiringEnabled ? (
                  <Volume2 className="w-4 h-4 shrink-0" />
                ) : (
                  <VolumeX className="w-4 h-4 shrink-0" />
                )}
                <span>{audioPrefs.expiringEnabled ? 'On' : 'Off'}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Android App Package Info + Install & Logout */}
      <div className="bg-white rounded-[20px] border border-[#0F3D2E]/12 shadow-[0_14px_34px_rgba(15,61,46,0.06),0_2px_8px_rgba(15,61,46,0.03)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-[10px] bg-[#F4EEDF] border border-[#C9A24B]/45 flex items-center justify-center text-[#0F3D2E] shrink-0">
            <Smartphone className="w-5 h-5" />
          </div>
          <div>
            <div className="font-display text-lg font-bold text-[#0F3D2E]">
              SmartShop
            </div>
            <div className="text-xs font-mono-num text-[#6B726F]">com.dukaansathi.pos</div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {!isInstalled && isInstallable && (
            <button
              type="button"
              onClick={install}
              className="min-h-[44px] px-4 rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase tracking-[0.04em] inline-flex items-center gap-2 transition"
            >
              <Download className="w-4 h-4 text-[#C9A24B]" />
              <span>{t(lang, 'installAppBtn')}</span>
            </button>
          )}
          {!isInstalled && isIOS && (
            <button
              type="button"
              onClick={() => setShowIOSGuide(true)}
              className="min-h-[44px] px-4 rounded-[10px] border border-[#0F3D2E]/15 bg-[#FAF6EE] text-xs font-mono-num font-semibold uppercase text-[#0F3D2E] hover:bg-[#F4EEDF] transition"
            >
              Install on iOS
            </button>
          )}

          <button
            type="button"
            onClick={onLogout}
            className="min-h-[44px] px-4 rounded-[10px] border border-[#D9694A]/35 bg-[#FBF0ED] text-[#D9694A] text-xs font-mono-num font-semibold uppercase inline-flex items-center gap-1.5 hover:bg-[#D9694A] hover:text-white transition"
          >
            <LogOut className="w-4 h-4" />
            <span>{t(lang, 'logoutBtn')}</span>
          </button>
        </div>
      </div>

      {showIOSGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F3D2E]/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-[20px] bg-white p-6 space-y-3 border border-[#0F3D2E]/15 shadow-[0_24px_56px_rgba(15,61,46,0.2)]">
            <h3 className="font-display font-bold text-2xl text-[#0F3D2E]">
              Install on iPhone / iPad
            </h3>
            <p className="text-sm text-[#6B726F]">
              1. Tap the <strong className="text-[#0F3D2E]">Share</strong> icon in Safari.
              <br />
              2. Tap <strong className="text-[#0F3D2E]">Add to Home Screen</strong>.
            </p>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full min-h-[44px] rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase transition"
            >
              OK
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
