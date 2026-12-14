'use client';

import { forwardRef, useImperativeHandle, useState } from 'react';
import { useCreateSale } from '../../hooks/useCreateSale';
import { renderReceiptToImageData } from '../../lib/print/receipt-renderer';
import { imageDataToEscPosRaster, buildPrintJob } from '../../lib/print/escpos-raster';
import { useTranslation } from '../../lib/i18n/LanguageContext';
import { formatCurrency, formatDateTime } from '../../lib/format';
import { CashPaymentModal } from './CashPaymentModal';
import { CustomerCreditModal } from './CustomerCreditModal';
import type { CompletedSale } from './Receipt';
import { IconBanknote, IconCreditCard, IconWallet } from '../icons';
import type { SaleLine, SalePayment, SaleTotals } from '@pos-dz/shared';

import { splitPayments, type Recipes } from '../../lib/service';
import type { KitchenOrder } from '../../lib/db/offline-db';

interface Props {
  dining?: KitchenOrder;
  recipes?: Recipes;
  deviceId: string;
  storeId: string;
  storeCode: string;
  registerId: string;
  cashierId: string;
  cartLines: SaleLine[];
  tenantBranding: { nameFr: string; nameAr?: string; logoUrl?: string; header?: string; footer?: string };
  onSaleComplete: (sale: CompletedSale) => void;
}

/** Actions déclenchables au clavier (F2/F3/F4) depuis la page caisse. */
export interface SaleCheckoutHandle {
  payCash: () => void;
  payCib: () => void;
  payCredit: () => void;
}

/** Flux caisse : calcule les totaux, encaisse (espèces avec monnaie, ou CIB), écrit la vente en local, imprime le ticket. */
export const SaleCheckout = forwardRef<SaleCheckoutHandle, Props>(function SaleCheckout(
  { dining, recipes, deviceId, storeId, storeCode, registerId, cashierId, cartLines, tenantBranding, onSaleComplete },
  ref,
) {
  const { t, locale } = useTranslation();
  const formatDZD = (cents: number) => formatCurrency(cents, locale);
  const { createSale } = useCreateSale(deviceId);
  const [showCashModal, setShowCashModal] = useState(false);
  const [showCreditModal, setShowCreditModal] = useState(false);
  const [processingMethod, setProcessingMethod] = useState<SalePayment['method'] | null>(null);
  const [cashError, setCashError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [shares, setShares] = useState<SalePayment['method'][]>([]);
  const ar = locale === 'ar';
  const totals = computeTotals(cartLines);
  const isBusy = processingMethod !== null;

  async function finalize(payments: SalePayment[]) {
    setError(null);
    try {
      const sale = await createSale({ dining, recipes, storeId, storeCode, registerId, cashierId, lines: cartLines, payments, totals });

      // L'impression thermique (Electron) est facultative : son échec ne doit jamais bloquer la vente,
      // déjà actée localement — voir docs/SYNC_STRATEGY.md.
      try {
        if (typeof window !== 'undefined' && window.posBridge) {
          const imageData = await renderReceiptToImageData({
            widthMm: 80,
            header: tenantBranding.header ?? tenantBranding.nameFr,
            logoUrl: tenantBranding.logoUrl,
            footer: tenantBranding.footer,
            saleNumber: sale.number,
            shares: shares.length ? payments : undefined,
            lines: cartLines,
            totals,
            dateLabel: formatDateTime(sale.createdAtLocal, locale),
            locale,
          });
          const raster = imageDataToEscPosRaster(imageData);
          const job = buildPrintJob(raster);
          await window.posBridge.printThermal(job);
        }
      } catch (printErr) {
        console.error('Impression thermique échouée :', printErr);
      }

      setShowCashModal(false);
      setShowCreditModal(false);
      setShares([]);
      onSaleComplete({ number: sale.number, createdAtLocal: sale.createdAtLocal, lines: cartLines, totals, payments });
    } catch (err) {
      if (payments.length === 1 && payments[0]?.method === 'cash') setCashError(t('saleCheckout.errorGeneric'));
      else setError(err instanceof Error ? err.message : t('saleCheckout.errorGeneric'));
    } finally {
      setProcessingMethod(null);
    }
  }

  async function handleCib() {
    setProcessingMethod('cib');
    await finalize([{ method: 'cib', amountCents: totals.grandTotalCents }]);
  }

  async function handleCashConfirm(tenderedCents: number) {
    setCashError(null);
    setProcessingMethod('cash');
    await finalize([
      {
        method: 'cash',
        amountCents: totals.grandTotalCents,
        tenderedCents,
        changeCents: Math.max(0, tenderedCents - totals.grandTotalCents),
      },
    ]);
  }

  async function handleCreditConfirm(customerId: string, paidNowCents: number) {
    setProcessingMethod('credit');
    const payments: SalePayment[] = [];
    if (paidNowCents > 0) payments.push({ method: 'cash', amountCents: paidNowCents });
    const remainingCents = totals.grandTotalCents - paidNowCents;
    if (remainingCents > 0) payments.push({ method: 'credit', amountCents: remainingCents, customerId });
    await finalize(payments);
  }

  useImperativeHandle(ref, () => ({
    payCash: () => {
      if (!isBusy && cartLines.length > 0) setShowCashModal(true);
    },
    payCib: () => {
      if (!isBusy && cartLines.length > 0) handleCib();
    },
    payCredit: () => {
      if (!isBusy && cartLines.length > 0) setShowCreditModal(true);
    },
  }));

  return (
    <div className="flex shrink-0 flex-col gap-3 border-t border-brand-900 bg-brand-950 p-4 text-white lg:p-5">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm text-white/80">
          <span>{t('common.subtotal')}</span>
          <span>{formatDZD(totals.subtotalCents)}</span>
        </div>
        {totals.discountTotalCents > 0 && (
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm text-signal-300">
            <span>{t('pos.discountTotal')}</span>
            <span className="tabular-nums">−{formatDZD(totals.discountTotalCents)}</span>
          </div>
        )}
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm text-white/80">
          <span>{t('common.tax')}</span>
          <span>{formatDZD(totals.taxTotalCents)}</span>
        </div>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-t border-dashed border-white/[0.35] pt-2 font-display text-4xl font-bold tracking-tight text-white">
          <span className="font-sans text-base font-medium text-signal-300">{t('common.total')}</span>
          <span className="ms-auto tabular-nums [overflow-wrap:anywhere]">{formatDZD(totals.grandTotalCents)}</span>
        </div>
      </div>

      {dining && totals.grandTotalCents >= 2 && <button disabled={isBusy} className="rounded-lg border border-white/30 py-2" onClick={() => setShares(['cash','cash'])}>
        {ar ? 'تقسيم الفاتورة' : 'Partager la note'}
      </button>}
      {shares.length > 0 && dining && totals.grandTotalCents >= shares.length && (
        <div className="fixed inset-0 z-50 grid place-items-center scrim p-4 text-neutral-900">
          <div className="max-h-[90vh] w-full max-w-md overflow-auto rounded-xl bg-white p-5">
            <h2 className="text-xl font-bold">{ar ? 'حصص متساوية' : 'Parts égales'} · {formatDZD(totals.grandTotalCents)}</h2>
            <select className="my-3 w-full rounded border p-2" value={shares.length} onChange={e=>setShares(Array(Number(e.target.value)).fill('cash'))}>
              {Array.from({length: Math.min(20, totals.grandTotalCents)-1},(_,i)=><option key={i} value={i+2}>{i+2} {ar ? 'أشخاص' : 'personnes'}</option>)}
            </select>
            {splitPayments(totals.grandTotalCents,shares).map((part,i)=><label key={i} className="flex items-center justify-between border-t py-2">
              {i+1} · {formatDZD(part.amountCents)}
              <select className="rounded border p-2" value={part.method} onChange={e=>setShares(shares.map((v,j)=>i===j ? e.target.value as SalePayment['method'] : v))}>
                <option value="cash">{ar ? 'نقدا' : 'Espèces'}</option><option value="cib">CIB</option>
              </select>
            </label>)}
            {error && <p role="alert">{error}</p>}
            <div className="mt-3 flex justify-between">
              <button disabled={isBusy} onClick={()=>setShares([])}>{ar ? 'إلغاء' : 'Annuler'}</button>
              <button disabled={isBusy} className="rounded-lg bg-brand-700 p-3 text-white" onClick={()=>{
                setProcessingMethod(shares[0]); void finalize(splitPayments(totals.grandTotalCents,shares));
              }}>{ar ? 'تأكيد كل الدفعات' : 'Valider tous les règlements'}</button>
            </div>
          </div>
        </div>
      )}
      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700" role="alert">
          {error}
        </p>
      )}

      <div className="flex flex-col gap-2">
        <button
          disabled={isBusy || cartLines.length === 0}
          onClick={() => setShowCashModal(true)}
          className="flex items-center justify-center gap-2 rounded-lg bg-signal-500 py-3 text-lg font-bold text-ink transition hover:bg-signal-400 disabled:cursor-not-allowed focus-visible:outline-white disabled:opacity-30"
        >
          <IconBanknote className="h-6 w-6" />
          {t('saleCheckout.cash')}
          <kbd className="rounded bg-ink/15 px-1.5 py-0.5 text-xs font-semibold">F2</kbd>
        </button>
        <div className="grid grid-cols-2 gap-2">
        <button
          disabled={isBusy || cartLines.length === 0}
          onClick={handleCib}
          className="flex flex-wrap items-center justify-center gap-2 rounded-lg border border-white/30 bg-white/5 px-2 py-3 text-sm font-semibold text-white transition-colors hover:bg-white/[0.15] disabled:cursor-not-allowed focus-visible:outline-white disabled:opacity-40"
        >
          <IconCreditCard className="h-5 w-5" />
          {processingMethod === 'cib' ? t('saleCheckout.processing') : 'CIB / Edahabia'}
          <kbd className="rounded border border-white/20 px-1.5 py-0.5 text-[10px] font-semibold text-white/90">F3</kbd>
        </button>
        <button
          disabled={isBusy || cartLines.length === 0}
          onClick={() => setShowCreditModal(true)}
          className="flex flex-wrap items-center justify-center gap-2 rounded-lg border border-white/30 bg-white/5 px-2 py-3 text-sm font-semibold text-white transition-colors hover:bg-white/[0.15] disabled:cursor-not-allowed focus-visible:outline-white disabled:opacity-40"
        >
          <IconWallet className="h-5 w-5" />
          {t('saleCheckout.credit')}
          <kbd className="rounded border border-white/20 px-1.5 py-0.5 text-[10px] font-semibold text-white/90">F4</kbd>
        </button>
        </div>
      </div>

      {showCashModal && (
        <CashPaymentModal
          totalCents={totals.grandTotalCents}
          submitting={processingMethod === 'cash'}
          error={cashError}
          onCancel={() => { setCashError(null); setShowCashModal(false); }}
          onConfirm={handleCashConfirm}
        />
      )}

      {showCreditModal && (
        <CustomerCreditModal
          deviceId={deviceId}
          totalCents={totals.grandTotalCents}
          submitting={processingMethod === 'credit'}
          onCancel={() => setShowCreditModal(false)}
          onConfirm={handleCreditConfirm}
        />
      )}
    </div>
  );
});

function computeTotals(lines: SaleLine[]): SaleTotals {
  const subtotalCents = lines.reduce((sum, l) => sum + l.unitPriceCents * l.quantity, 0);
  const discountTotalCents = lines.reduce((sum, l) => sum + l.discountCents, 0);
  const taxTotalCents = lines.reduce((sum, l) => sum + Math.round((l.lineTotalCents * l.taxRate) / (100 + l.taxRate)), 0);
  const grandTotalCents = lines.reduce((sum, l) => sum + l.lineTotalCents, 0);
  return { subtotalCents, taxTotalCents, stampDutyCents: 0, discountTotalCents, grandTotalCents };
}

declare global {
  interface Window {
    posBridge?: {
      kitchenPrinters?: () => Promise<string[]>;
      printKitchen?: (name: string, ticket: string) => Promise<void>;
      printThermal: (job: Uint8Array) => Promise<void>;
      openCashDrawer?: () => Promise<void>;
      pickBackupFolder?: () => Promise<string | null>;
      pickBackupFile?: () => Promise<string | null>;
    };
  }
}
