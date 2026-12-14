import React, {useEffect, useRef, useState} from 'react';
import {Mic, MicOff} from 'lucide-react';
import {t} from '../i18n/translations';
import {Language} from '../types';
import {isVoiceSupported, startVoiceRecognition} from '../utils/voice';

interface VoiceMicButtonProps {
  lang: Language;
  onTranscript: (text: string) => void;
  label?: string;
  compact?: boolean;
  onUnsupported?: () => void;
}

export const VoiceMicButton: React.FC<VoiceMicButtonProps> = ({
  lang,
  onTranscript,
  label,
  compact = true,
  onUnsupported,
}) => {
  const [listening, setListening] = useState(false);
  const [unsupportedHint, setUnsupportedHint] = useState(false);
  const stopRef = useRef<(() => void) | null>(null);
  const supported = isVoiceSupported();

  useEffect(() => {
    return () => {
      stopRef.current?.();
    };
  }, []);

  const handleToggle = () => {
    if (listening) {
      stopRef.current?.();
      setListening(false);
      return;
    }
    if (!supported) {
      setUnsupportedHint(true);
      onUnsupported?.();
      setTimeout(() => setUnsupportedHint(false), 3000);
      return;
    }
    setListening(true);
    stopRef.current = startVoiceRecognition({
      lang,
      onResult: (text) => {
        onTranscript(text);
      },
      onError: () => {
        setListening(false);
      },
      onEnd: () => {
        setListening(false);
      },
    });
  };

  return (
    <button
      type="button"
      onClick={handleToggle}
      title={
        !supported
          ? 'Voice mic works in Chrome/Android/Edge browsers — type order if unsupported'
          : listening
          ? t(lang, 'listeningLabel')
          : 'Voice input'
      }
      className={`min-h-[44px] ${compact ? 'min-w-[44px] px-3' : 'px-4'} rounded-[10px] border inline-flex items-center justify-center gap-2 font-mono-num text-xs font-semibold transition-all whitespace-nowrap shrink-0 shadow-[0_2px_6px_rgba(15,61,46,0.04)] active:scale-[0.97] ${
        !supported
          ? 'border-[#0F3D2E]/12 bg-[#FAF6EE] text-[#6B726F]'
          : listening
          ? 'border-[#D9694A] bg-[#D9694A] text-white'
          : 'border-[#0F3D2E]/15 bg-white text-[#0F3D2E] hover:border-[#C9A24B] hover:bg-[#F4EEDF]'
      }`}
    >
      {listening || !supported ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
      {!compact && (
        <span>
          {!supported
            ? unsupportedHint
              ? 'Type Order'
              : label || 'Mic N/A'
            : listening
            ? t(lang, 'listeningLabel')
            : label || 'Speak'}
        </span>
      )}
      {compact && listening && <span className="text-[11px]">{t(lang, 'listeningLabel')}</span>}
    </button>
  );
};
