import React, {useState} from 'react';
import {Scale, X} from 'lucide-react';
import {t} from '../i18n/translations';
import {Language, Product} from '../types';
import {formatINR} from '../utils/billing';

interface LooseItemModalProps {
  lang: Language;
  product: Product;
  onClose: () => void;
  onAddWeight: (product: Product, qtyInUnit: number, weightLabel: string) => void;
}

const KG_PRESETS = [
  {qty: 0.1, label: '100 g'},
  {qty: 0.25, label: '250 g'},
  {qty: 0.5, label: '500 g'},
  {qty: 1, label: '1 kg'},
  {qty: 2, label: '2 kg'},
  {qty: 5, label: '5 kg'},
];

const GENERIC_PRESETS = [
  {qty: 0.5, label: '0.5'},
  {qty: 1, label: '1'},
  {qty: 2, label: '2'},
  {qty: 5, label: '5'},
  {qty: 10, label: '10'},
];

export const LooseItemModal: React.FC<LooseItemModalProps> = ({
  lang,
  product,
  onClose,
  onAddWeight,
}) => {
  const isWeightKg = product.unit === 'kg';
  const presets = isWeightKg ? KG_PRESETS : GENERIC_PRESETS;
  const [selectedQty, setSelectedQty] = useState<number>(isWeightKg ? 0.5 : 1);
  const [selectedLabel, setSelectedLabel] = useState<string>(
    isWeightKg ? '500 g' : `1 ${product.unit}`
  );
  const [customGrams, setCustomGrams] = useState('');

  const handlePresetClick = (qty: number, label: string) => {
    setSelectedQty(qty);
    setSelectedLabel(isWeightKg ? label : `${label} ${product.unit}`);
    setCustomGrams('');
  };

  const handleCustomChange = (val: string) => {
    setCustomGrams(val);
    const num = parseFloat(val);
    if (!isNaN(num) && num > 0) {
      if (isWeightKg) {
        const kg = num / 1000;
        setSelectedQty(kg);
        setSelectedLabel(
          num >= 1000 ? `${(num / 1000).toFixed(2).replace(/\.00$/, '')} kg` : `${num} g`
        );
      } else {
        setSelectedQty(num);
        setSelectedLabel(`${num} ${product.unit}`);
      }
    }
  };

  const computedTotal = Number((selectedQty * product.price).toFixed(2));

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0F3D2E]/50 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full sm:max-w-md bg-white rounded-t-[22px] sm:rounded-[20px] border border-[#0F3D2E]/15 shadow-[0_24px_56px_rgba(15,61,46,0.2)] overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#0F3D2E]/12 bg-[#FAF6EE]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-[10px] border border-[#C9A24B]/45 bg-[#F4EEDF] flex items-center justify-center shrink-0">
              <Scale className="w-5 h-5 text-[#0F3D2E]" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-xl font-bold text-[#0F3D2E] truncate">
                {lang === 'mr' && product.nameMr ? product.nameMr : product.name}
              </h2>
              <p className="text-xs text-[#6B726F] font-mono-num">
                {formatINR(product.price)} / {product.unit} · {t(lang, 'stockLeftPrefix')}{' '}
                {product.stockQty} {product.unit}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-[10px] border border-[#0F3D2E]/15 bg-white text-[#0F3D2E] hover:bg-[#F4EEDF] transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          <div>
            <p className="text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-2.5">
              {t(lang, 'selectWeight')}
            </p>
            <div className="grid grid-cols-3 gap-2.5">
              {presets.map((p) => {
                const active = !customGrams && selectedQty === p.qty;
                return (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => handlePresetClick(p.qty, p.label)}
                    className={`min-h-[56px] rounded-[12px] border px-3 py-2 text-center transition ${
                      active
                        ? 'border-[#C9A24B] bg-[#F4EEDF] text-[#0F3D2E] shadow-sm'
                        : 'border-[#0F3D2E]/12 bg-white text-[#1E1E1E] hover:bg-[#FAF6EE]'
                    }`}
                  >
                    <div className="text-sm font-semibold">
                      {isWeightKg ? p.label : `${p.label} ${product.unit}`}
                    </div>
                    <div className="text-[11px] font-mono-num text-[#6B726F] tabular-nums">
                      {formatINR(p.qty * product.price)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-mono-num font-semibold uppercase tracking-[0.08em] text-[#6B726F] mb-1.5">
              {isWeightKg ? 'Or enter custom grams (e.g. 750)' : t(lang, 'customGrams')}
            </label>
            <input
              type="number"
              min="1"
              step="any"
              value={customGrams}
              onChange={(e) => handleCustomChange(e.target.value)}
              placeholder={isWeightKg ? '750 g' : `e.g. 3 ${product.unit}`}
              className="w-full min-h-[46px] px-4 rounded-[10px] border border-[#0F3D2E]/15 bg-white font-mono-num text-sm text-[#1E1E1E] focus:outline-none focus:border-[#0F3D2E] focus:bg-[#FAF6EE]/40"
            />
          </div>

          <div className="flex items-center justify-between px-4 py-3.5 rounded-[14px] bg-[#FAF6EE] border border-[#0F3D2E]/12">
            <div>
              <div className="text-xs font-mono-num font-semibold uppercase tracking-[0.04em] text-[#6B726F]">
                {selectedLabel}
              </div>
              <div className="text-xl font-bold font-mono-num text-[#0F3D2E] tabular-nums">
                {formatINR(computedTotal)}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                onAddWeight(product, selectedQty, selectedLabel);
                onClose();
              }}
              className="min-h-[48px] px-5 rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white text-xs font-mono-num font-semibold uppercase tracking-[0.05em] shadow-[0_6px_16px_rgba(15,61,46,0.18)] active:scale-[0.98] transition"
            >
              {t(lang, 'addToBill')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
