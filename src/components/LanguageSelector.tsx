import React from 'react';
import {Globe} from 'lucide-react';
import {INDIAN_LANGUAGES} from '../i18n/translations';
import {Language} from '../types';

interface LanguageSelectorProps {
  lang: Language;
  onChange: (lang: Language) => void;
  compact?: boolean;
}

export const LanguageSelector: React.FC<LanguageSelectorProps> = ({
  lang,
  onChange,
  compact = false,
}) => {
  return (
    <div className="inline-flex items-center gap-2 rounded-full border border-[#0F3D2E]/12 bg-[#FAF6EE] px-3.5 min-h-[38px] hover:border-[#C9A24B]/60 transition-colors shrink-0">
      <Globe className="w-3.5 h-3.5 text-[#0F3D2E] shrink-0" />
      <select
        aria-label="Select Indian language"
        value={lang}
        onChange={(e) => onChange(e.target.value as Language)}
        className="bg-transparent font-sans text-xs font-medium text-[#1E1E1E] focus:outline-none cursor-pointer pr-1 max-w-[120px] sm:max-w-none"
      >
        {INDIAN_LANGUAGES.map((item) => (
          <option key={item.code} value={item.code}>
            {compact ? item.nativeName : `${item.nativeName} (${item.englishName})`}
          </option>
        ))}
      </select>
    </div>
  );
};
