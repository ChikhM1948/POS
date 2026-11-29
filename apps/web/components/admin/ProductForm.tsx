'use client';

import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { adminFetch } from '../../lib/adminApi';
import { generateInternalEan13 } from '../../lib/print/code128';
import { useTranslation } from '../../lib/i18n/LanguageContext';
import type { ProductDTO, ProductInput, TaxRate } from '@pos-dz/shared';

const centsToInput = (cents?: number) => (cents !== undefined ? (cents / 100).toFixed(2) : '0.00');
const inputToCents = (value: string) => Math.round(parseFloat(value.replace(',', '.') || '0') * 100);
const marginPercent = (sellingPriceCents: number, costPriceCents: number) =>
  sellingPriceCents > 0 ? Math.round(((sellingPriceCents - costPriceCents) / sellingPriceCents) * 1000) / 10 : 0;

const MAX_IMAGE_DIMENSION = 480;

/** Redimensionne côté client avant stockage (data URL) — évite des documents produit trop lourds. */
function resizeImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Image invalide.'));
      img.onload = () => {
        const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Rendu image indisponible.'));
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
}

interface Props {
  initial?: ProductDTO | null;
  assistantToken?: string;
  onSubmit: (input: ProductInput, initialStock?: { quantity: number; expiryDate?: string }) => Promise<void>;
  onCancel: () => void;
  /** false pour un caissier sans la permission "voir le prix d'achat" — masque le coût et la marge. */
  canViewCostPrice?: boolean;
}

const UNITS = [
  { value: 'unité', ar: 'وحدة' },
  { value: 'pièce', ar: 'قطعة' },
  { value: 'kg', ar: 'كغ' },
  { value: 'g', ar: 'غ' },
  { value: 'litre', ar: 'لتر' },
  { value: 'ml', ar: 'مل' },
  { value: 'boîte', ar: 'علبة' },
  { value: 'carton', ar: 'كرتون' },
  { value: 'paquet', ar: 'علبة صغيرة' },
  { value: 'sachet', ar: 'كيس صغير' },
  { value: 'bouteille', ar: 'قارورة' },
  { value: 'mètre', ar: 'متر' },
];

/** Formulaire création/édition — les montants sont saisis en DZD et convertis en centimes à la soumission. */
export function ProductForm({ initial, onSubmit, onCancel, canViewCostPrice = true, assistantToken }: Props) {
  const { t, locale } = useTranslation();
  const [sku, setSku] = useState(initial?.sku ?? '');
  const [barcode, setBarcode] = useState(initial?.barcode ?? '');
  const [nameFr, setNameFr] = useState(initial?.name.fr ?? '');
  const [nameAr, setNameAr] = useState(initial?.name.ar ?? '');
  const [category, setCategory] = useState(initial?.category ?? '');
  const [imageUrl, setImageUrl] = useState(initial?.imageUrl ?? '');
  const [imageError, setImageError] = useState<string | null>(null);
  const initialUnit = initial?.unit ?? 'unité';
  const [unit, setUnit] = useState(initialUnit);
  const [customUnit, setCustomUnit] = useState(false);
  const unitEdited = useRef(false);
  const [initialQty, setInitialQty] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [priceInput, setPriceInput] = useState(initial ? centsToInput(initial.sellingPriceCents) : '');
  const [costPriceInput, setCostPriceInput] = useState(initial ? centsToInput(initial.costPriceCents) : '');
  const [minSellingPriceInput, setMinSellingPriceInput] = useState(
    initial?.minSellingPriceCents !== undefined ? centsToInput(initial.minSellingPriceCents) : '',
  );
  const [promoPriceInput, setPromoPriceInput] = useState(initial?.promoPriceCents != null ? centsToInput(initial.promoPriceCents) : '');
  const [promoStart, setPromoStart] = useState(initial?.promoStart?.slice(0, 10) ?? '');
  const [promoEnd, setPromoEnd] = useState(initial?.promoEnd?.slice(0, 10) ?? '');
  const [soldByWeight, setSoldByWeight] = useState(initial?.soldByWeight ?? false);
  const [taxRate, setTaxRate] = useState<TaxRate>(initial?.taxRate ?? 19);
  const [isPerishable, setIsPerishable] = useState(initial?.isPerishable ?? false);
  const [threshold, setThreshold] = useState(initial?.lowStockThreshold?.toString() ?? '');
  const [active, setActive] = useState(initial?.active ?? true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [description, setDescription] = useState('');
  const [assistantBusy, setAssistantBusy] = useState(false);
  const [assistantMessage, setAssistantMessage] = useState('');
  const [assistantError, setAssistantError] = useState('');
  const barcodeInput = useRef<HTMLInputElement>(null);
  const assistant = locale === 'ar' ? {
    title: 'إعداد المنتج بالذكاء الاصطناعي', description: 'وصف المنتج', example: 'مثال: قهوة مطحونة 250 غ بسعر 450 دج',
    draft: 'ملء الحقول الفارغة', generate: 'توليد رمز شريطي داخلي', working: 'جارٍ الإعداد…',
    privacy: 'يُرسل الوصف إلى DeepSeek. راجع البيانات قبل الحفظ.',
    review: 'راجع الحقول المقترحة وأكمل البيانات الناقصة.', error: 'تعذّر إعداد المنتج.',
  } : {
    title: 'Préparer la fiche avec l’IA', description: 'Description du produit', example: 'Ex. Café moulu 250 g à 450 DA',
    draft: 'Remplir les champs vides', generate: 'Générer un code-barres interne', working: 'Préparation en cours…',
    privacy: 'La description est envoyée à DeepSeek. Vérifiez la fiche avant de l’enregistrer.',
    review: 'Vérifiez les valeurs proposées et complétez les champs manquants.', error: 'Impossible de préparer la fiche.',
  };

  async function prepareDraft() {
    if (!assistantToken || !description.trim() || assistantBusy) return;
    setAssistantBusy(true);
    setAssistantError('');
    setAssistantMessage('');
    try {
      const { analysis } = await adminFetch<{ analysis: string }>(assistantToken, '/stock/insights', {
        method: 'POST', body: JSON.stringify({ mode: 'productDraft', question: description.trim(), locale }),
      });
      const draft: unknown = JSON.parse(analysis);
      if (!draft || typeof draft !== 'object' || Array.isArray(draft)) throw new Error(assistant.error);
      const data = draft as Record<string, unknown>;
      const text = (key: string, max: number) => typeof data[key] === 'string' ? data[key].trim().slice(0, max) : '';
      const price = (key: string) => {
        const amount = data[key];
        return typeof amount === 'number' && amount >= 0 && amount <= 100_000_000 ? amount.toFixed(2) : '';
      };
      setNameFr((value) => value || text('nameFr', 180));
      setNameAr((value) => value || text('nameAr', 180));
      setSku((value) => value || text('sku', 64));
      setCategory((value) => value || text('category', 100));
      const proposedUnit = text('unit', 24);
      if (proposedUnit && !unitEdited.current) {
        setUnit(proposedUnit);
        setCustomUnit(!UNITS.some(({ value }) => value === proposedUnit));
      }
      setPriceInput((value) => value || price('sellingPriceDzd'));
      if (canViewCostPrice) setCostPriceInput((value) => value || price('costPriceDzd'));
      setAssistantMessage(assistant.review);
    } catch (err) {
      setAssistantError(err instanceof SyntaxError ? assistant.error : err instanceof Error ? err.message : assistant.error);
    } finally {
      setAssistantBusy(false);
    }
  }

  async function generateBarcode() {
    if (!assistantToken || barcode.trim() || assistantBusy) return;
    setAssistantBusy(true);
    setAssistantError('');
    try {
      const { products } = await adminFetch<{ products: ProductDTO[] }>(assistantToken, '/products');
      const used = new Set(products.flatMap((product) => [
        product.barcode, product.sku, ...product.variants.flatMap((variant) => [variant.barcode, variant.sku]),
      ]).filter((value): value is string => Boolean(value)));
      const code = generateInternalEan13(used);
      setBarcode((value) => value.trim() ? value : code);
      barcodeInput.current?.focus();
    } catch (err) {
      setAssistantError(err instanceof Error ? err.message : assistant.error);
    } finally {
      setAssistantBusy(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (assistantBusy) return;
    setError(null);
    setSubmitting(true);
    try {
      await onSubmit({
        sku: sku.trim(),
        barcode: barcode.trim() || undefined,
        name: { fr: nameFr.trim(), ar: nameAr.trim() || undefined },
        category: category.trim() || undefined,
        imageUrl: imageUrl || undefined,
        unit: unit.trim() || 'unité',
        variants: initial?.variants ?? [],
        sellingPriceCents: inputToCents(priceInput),
        costPriceCents: inputToCents(costPriceInput),
        minSellingPriceCents: minSellingPriceInput ? inputToCents(minSellingPriceInput) : undefined,
        promoPriceCents: promoPriceInput ? inputToCents(promoPriceInput) : null,
        promoStart: promoPriceInput && promoStart ? new Date(`${promoStart}T00:00:00`).toISOString() : null,
        // fin de journée incluse
        promoEnd: promoPriceInput && promoEnd ? new Date(`${promoEnd}T23:59:59`).toISOString() : null,
        soldByWeight,
        taxRate,
        isPerishable,
        lowStockThreshold: threshold ? parseFloat(threshold.replace(',', '.')) : undefined,
        active,
      }, (initialQty || expiryDate)
        ? { quantity: parseFloat(initialQty.replace(',', '.')) || 0, expiryDate: expiryDate || undefined }
        : undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('productForm.errorSave'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleImageChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setImageError(t('productForm.errorImageType'));
      return;
    }
    try {
      setImageError(null);
      setImageUrl(await resizeImageToDataUrl(file));
    } catch {
      setImageError(t('productForm.errorImageLoad'));
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4 rounded-xl bg-white shadow-card p-5">
      <h3 className="text-base font-semibold text-neutral-900">{initial ? t('productForm.titleEdit') : t('productForm.titleNew')}</h3>

      {assistantToken && !initial && (
        <fieldset className="grid gap-2 rounded-lg border border-neutral-200 px-3 pb-3">
          <legend className="px-1 text-sm font-semibold text-neutral-900">{assistant.title}</legend>
          <label className="grid gap-1 text-sm text-neutral-700">
            {assistant.description}
            <textarea rows={2} maxLength={300} value={description} onChange={(event) => setDescription(event.target.value)}
              placeholder={assistant.example} className="rounded-lg border border-neutral-400 px-3 py-2" />
          </label>
          <button type="button" disabled={assistantBusy || submitting || !description.trim()} onClick={() => void prepareDraft()}
            className="min-h-9 w-fit rounded-lg border border-brand-700 px-3 text-sm font-medium text-brand-700 disabled:opacity-50">{assistant.draft}</button>
          <p className="text-xs text-neutral-600">{assistant.privacy}</p>
        </fieldset>
      )}
      <p role="status" className="text-sm text-neutral-700 empty:hidden">{assistantBusy ? assistant.working : assistantMessage}</p>
      {assistantError && <p role="alert" className="text-sm text-red-700">{assistantError}</p>}

      <div className="flex items-center gap-4">
        <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-dashed border-neutral-300 bg-neutral-50">
          {imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={imageUrl} alt="" className="h-full w-full object-cover" />
          ) : (
            <span className="text-xs text-neutral-400">{t('productForm.photoPlaceholder')}</span>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="w-fit cursor-pointer rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-700 transition hover:bg-neutral-50">
            {imageUrl ? t('productForm.changeImage') : t('productForm.addImage')}
            <input type="file" accept="image/*" onChange={handleImageChange} className="hidden" />
          </label>
          {imageUrl && (
            <button type="button" onClick={() => setImageUrl('')} className="text-start text-xs font-medium text-red-600 hover:underline">
              {t('productForm.removeImage')}
            </button>
          )}
          {imageError && <p className="text-xs text-red-600">{imageError}</p>}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label className="flex flex-col gap-1 text-sm font-medium text-neutral-700">
          {t('productForm.sku')}
          <input value={sku} onChange={(e) => setSku(e.target.value)} required className="rounded-lg border border-neutral-300 px-3 py-1.5 text-neutral-900 placeholder:text-neutral-400 focus:border-brand-500" />
        </label>
        <div className="flex flex-col gap-1">
        <label className="flex flex-col gap-1 text-sm font-medium text-neutral-700">
          {t('productForm.barcode')}
          <input ref={barcodeInput} value={barcode} onChange={(e) => setBarcode(e.target.value)} onKeyDown={(e) => {
            // Douchette sur clavier AZERTY/arabe : on lit la touche physique, pas le caractère produit.
            const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1];
            if (digit && !e.ctrlKey && !e.altKey && !e.metaKey) { e.preventDefault(); setBarcode((b) => b + digit); }
          }} className="rounded-lg border border-neutral-300 px-3 py-1.5 text-neutral-900 placeholder:text-neutral-400 focus:border-brand-500" />
        </label>
        {assistantToken && !barcode.trim() && (
          <button type="button" disabled={assistantBusy || submitting} onClick={() => void generateBarcode()}
            className="min-h-9 self-start rounded-lg border border-neutral-300 px-3 text-start text-sm text-brand-700 disabled:opacity-50">{assistant.generate}</button>
        )}
        </div>
        <label className="flex flex-col gap-1 text-sm font-medium text-neutral-700">
          {t('productForm.nameFr')}
          <input value={nameFr} onChange={(e) => setNameFr(e.target.value)} required className="rounded-lg border border-neutral-300 px-3 py-1.5 text-neutral-900 placeholder:text-neutral-400 focus:border-brand-500" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-neutral-700">
          {t('productForm.nameAr')}
          <input dir="rtl" value={nameAr} onChange={(e) => setNameAr(e.target.value)} className="rounded-lg border border-neutral-300 px-3 py-1.5 text-neutral-900 placeholder:text-neutral-400 focus:border-brand-500" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-neutral-700">
          {t('productForm.category')}
          <input value={category} onChange={(e) => setCategory(e.target.value)} className="rounded-lg border border-neutral-300 px-3 py-1.5 text-neutral-900 placeholder:text-neutral-400 focus:border-brand-500" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-neutral-700">
          {t('productForm.unit')}
          <select
            value={customUnit || !UNITS.some((u) => u.value === unit) ? '__other__' : unit}
            onChange={(e) => {
              unitEdited.current = true;
              if (e.target.value === '__other__') {
                setCustomUnit(true);
                setUnit('');
              } else {
                setCustomUnit(false);
                setUnit(e.target.value);
              }
            }}
            className="rounded-lg border border-neutral-300 px-3 py-1.5 text-neutral-900 focus:border-brand-500"
          >
            {UNITS.map((u) => (
              <option key={u.value} value={u.value}>
                {locale === 'ar' ? u.ar : u.value}
              </option>
            ))}
            <option value="__other__">{t('productForm.unitOther')}</option>
          </select>
          {(customUnit || !UNITS.some((u) => u.value === unit)) && (
            <input
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              placeholder={t('productForm.unitCustomPlaceholder')}
              className="rounded-lg border border-neutral-300 px-3 py-1.5 text-neutral-900 placeholder:text-neutral-400 focus:border-brand-500"
            />
          )}
        </label>
        {(
          <label className="flex flex-col gap-1 text-sm font-medium text-neutral-700">
            {initial ? t('productForm.addQuantity') : t('productForm.initialQuantity')} ({unit || 'unité'})
            <input
              value={initialQty}
              onChange={(e) => setInitialQty(e.target.value)}
              inputMode="decimal"
              className="rounded-lg border border-neutral-300 px-3 py-1.5 text-neutral-900 focus:border-brand-500"
            />
            <span className="text-xs font-normal text-neutral-500">{t('productForm.initialQuantityHint')}</span>
          </label>
        )}
        {(
          <label className="flex flex-col gap-1 text-sm font-medium text-neutral-700">
            {t('productForm.expiryDate')}
            <input
              type="date"
              value={expiryDate}
              onChange={(e) => {
                setExpiryDate(e.target.value);
                if (e.target.value) setIsPerishable(true);
              }}
              className="rounded-lg border border-neutral-300 px-3 py-1.5 text-neutral-900 focus:border-brand-500"
            />
          </label>
        )}
        <label className="flex flex-col gap-1 text-sm font-medium text-neutral-700">
          {t('productForm.price')}
          <input value={priceInput} onChange={(e) => setPriceInput(e.target.value)} inputMode="decimal" required className="rounded-lg border border-neutral-300 px-3 py-1.5 text-neutral-900 placeholder:text-neutral-400 focus:border-brand-500" />
          {canViewCostPrice && inputToCents(priceInput) > 0 && (
            <span className="text-xs text-neutral-500">
              {t('productForm.marginHint', { percent: marginPercent(inputToCents(priceInput), inputToCents(costPriceInput)) })}
            </span>
          )}
        </label>
        {canViewCostPrice && (
          <label className="flex flex-col gap-1 text-sm font-medium text-neutral-700">
            {t('productForm.costPrice')}
            <input
              value={costPriceInput}
              onChange={(e) => setCostPriceInput(e.target.value)}
              inputMode="decimal"
              className="rounded-lg border border-neutral-300 px-3 py-1.5 text-neutral-900 placeholder:text-neutral-400 focus:border-brand-500"
            />
          </label>
        )}
        <label className="flex flex-col gap-1 text-sm font-medium text-neutral-700">
          {t('productForm.minSellingPrice')}
          <input
            value={minSellingPriceInput}
            onChange={(e) => setMinSellingPriceInput(e.target.value)}
            inputMode="decimal"
            placeholder={t('productForm.minSellingPricePlaceholder')}
            className="rounded-lg border border-neutral-300 px-3 py-1.5 text-neutral-900 placeholder:text-neutral-400 focus:border-brand-500"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-neutral-700">
          {t('productForm.taxRate')}
          <select value={taxRate} onChange={(e) => setTaxRate(Number(e.target.value) as TaxRate)} className="rounded-lg border border-neutral-300 px-3 py-1.5 text-neutral-900 placeholder:text-neutral-400 focus:border-brand-500">
            <option value={19}>19%</option>
            <option value={9}>9%</option>
            <option value={0}>{t('productForm.taxExempt')}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-neutral-700">
          {t('productForm.threshold')}
          <input
            value={threshold}
            onChange={(e) => setThreshold(e.target.value)}
            inputMode="numeric"
            placeholder={t('productForm.thresholdPlaceholder')}
            className="rounded-lg border border-neutral-300 px-3 py-1.5 text-neutral-900 placeholder:text-neutral-400 focus:border-brand-500"
          />
        </label>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <label className="flex flex-col gap-1 text-sm font-medium text-neutral-700">
          {t('productForm.promoPrice')}
          <input value={promoPriceInput} onChange={(e) => setPromoPriceInput(e.target.value)} inputMode="decimal" className="rounded-lg border border-neutral-300 px-3 py-1.5 text-neutral-900 focus:border-brand-500" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-neutral-700">
          {t('productForm.promoStart')}
          <input type="date" value={promoStart} onChange={(e) => setPromoStart(e.target.value)} disabled={!promoPriceInput} className="rounded-lg border border-neutral-300 px-3 py-1.5 text-neutral-900 focus:border-brand-500 disabled:opacity-50" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-neutral-700">
          {t('productForm.promoEnd')}
          <input type="date" value={promoEnd} onChange={(e) => setPromoEnd(e.target.value)} disabled={!promoPriceInput} className="rounded-lg border border-neutral-300 px-3 py-1.5 text-neutral-900 focus:border-brand-500 disabled:opacity-50" />
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm text-neutral-700">
        <input
          type="checkbox"
          checked={soldByWeight}
          onChange={(e) => setSoldByWeight(e.target.checked)}
          className="h-4 w-4 rounded border-neutral-300 text-brand-600 focus:ring-brand-500"
        />
        {t('productForm.soldByWeight')}
      </label>
      <label className="flex items-center gap-2 text-sm text-neutral-700">
        <input
          type="checkbox"
          checked={isPerishable}
          onChange={(e) => setIsPerishable(e.target.checked)}
          className="h-4 w-4 rounded border-neutral-300 text-brand-600 focus:ring-brand-500"
        />
        {t('productForm.perishable')}
      </label>
      {initial && (
        <label className="flex items-center gap-2 text-sm text-neutral-700">
          <input
            type="checkbox"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
            className="h-4 w-4 rounded border-neutral-300 text-brand-600 focus:ring-brand-500"
          />
          {t('productForm.active')}
        </label>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button disabled={submitting || assistantBusy} type="submit" className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50">
          {submitting ? t('common.saving') : t('common.save')}
        </button>
        <button type="button" onClick={onCancel} className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-medium text-neutral-700 transition hover:bg-neutral-50">
          {t('common.cancel')}
        </button>
      </div>
    </form>
  );
}
