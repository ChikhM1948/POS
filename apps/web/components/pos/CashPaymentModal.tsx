'use client';

import { useEffect, useRef, useState } from 'react';
import { IconBanknote, IconX } from '../icons';
import { useTranslation } from '../../lib/i18n/LanguageContext';
import { formatCurrency } from '../../lib/format';

interface Props {
  totalCents: number;
  onCancel: () => void;
  onConfirm: (tenderedCents: number) => void;
  submitting: boolean;
  error: string | null;
}

const QUICK_NOTES_DZD = [500, 1000, 2000, 5000];

/** Saisie du montant reçu en espèces + calcul de la monnaie à rendre — flux standard caisse physique. */
export function CashPaymentModal({ totalCents, onCancel, onConfirm, submitting, error }: Props) {
  const { t, locale } = useTranslation();
  const formatDZD = (cents: number) => formatCurrency(cents, locale);
  const [digits, setDigits] = useState(''); // montant en DZD (unité entière), saisi chiffre par chiffre

  const [isExact, setIsExact] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const tenderedCents = isExact ? totalCents : Number(digits) * 100;
  const changeCents = Math.max(0, tenderedCents - totalCents);
  const isSufficient = tenderedCents >= totalCents;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    dialog.showModal();
    headingRef.current?.focus();
    return () => dialog.close();
  }, []);

  function pressDigit(digit: string) {
    setIsExact(false);
    setDigits((previous) => {
      const next = (isExact ? '' : previous) + digit;
      return next.length <= 9 ? next : previous;
    });
  }

  function backspace() {
    setIsExact(false);
    setDigits((previous) => (isExact ? '' : previous.slice(0, -1)));
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="cash-dialog-title"
      className="fixed inset-0 z-50 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-sm flex-col overflow-y-auto rounded-2xl bg-white text-neutral-900 shadow-popover open:flex backdrop:bg-[var(--color-scrim)]"
      onCancel={(event) => {
        event.preventDefault();
        if (!submitting) onCancel();
      }}
      onKeyDown={(event) => {
        if (event.ctrlKey || event.altKey || event.metaKey || submitting) return;
        if (/^[0-9٠-٩]$/.test(event.key)) {
          const digit = '٠١٢٣٤٥٦٧٨٩'.indexOf(event.key);
          pressDigit(digit < 0 ? event.key : String(digit));
        } else if (event.key === 'Backspace') {
          backspace();
        } else if (event.key === 'Enter' && isSufficient && !(event.target instanceof HTMLButtonElement)) {
          onConfirm(tenderedCents);
        } else {
          return;
        }
        event.preventDefault();
      }}
    >
      <div className="flex shrink-0 items-center justify-between border-b border-neutral-100 px-4 py-2">
        <h2 ref={headingRef} tabIndex={-1} id="cash-dialog-title" className="flex items-center gap-2 text-base font-semibold">
          <IconBanknote className="h-5 w-5" />
          {t('cashModal.title')}
        </h2>
        <button disabled={submitting} onClick={onCancel} aria-label={t('common.close')} className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-neutral-600 hover:bg-neutral-100">
          <IconX className="h-5 w-5" />
        </button>
      </div>

      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-4 py-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-neutral-200 pb-2">
          <span className="text-sm font-medium text-neutral-600">{t('cashModal.totalToPay')}</span>
          <span className="text-xl font-bold tabular-nums">{formatDZD(totalCents)}</span>
        </div>

        <div className="flex flex-wrap items-baseline justify-between gap-x-3" aria-live="polite">
          <span className="text-sm font-medium text-neutral-600">{t('cashModal.amountReceived')}</span>
          <span className="text-2xl font-semibold tabular-nums">{formatDZD(tenderedCents)}</span>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            disabled={submitting}
            onClick={() => { setIsExact(true); setDigits(''); }}
            className="min-h-11 flex-1 rounded-lg border border-neutral-300 px-1 text-sm font-semibold text-neutral-800 hover:bg-neutral-50"
          >
            {t('cashModal.exact')}
          </button>
          {QUICK_NOTES_DZD.map((amount) => (
            <button
              key={amount}
              disabled={submitting}
              onClick={() => { setIsExact(false); setDigits(String(amount)); }}
              className="min-h-11 flex-1 rounded-lg border border-neutral-300 px-1 text-sm font-semibold text-neutral-700 transition hover:bg-neutral-50"
            >
              {amount}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-3 gap-2">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', '000', '0', '⌫'].map((key) => (
            <button
              key={key}
              disabled={submitting}
              aria-label={key === '⌫' ? t('cashModal.backspace') : undefined}
              onClick={() => (key === '⌫' ? backspace() : pressDigit(key))}
              className="min-h-11 rounded-lg bg-neutral-50 text-lg font-medium text-neutral-900 transition hover:bg-neutral-100 active:bg-neutral-200"
            >
              {key}
            </button>
          ))}
        </div>

        {tenderedCents > 0 && (
          <div className={`flex items-center justify-between rounded-xl px-4 py-3 ${isSufficient ? 'bg-emerald-50' : 'bg-red-50'}`}>
            <span className={`text-sm font-medium ${isSufficient ? 'text-emerald-700' : 'text-red-700'}`}>
              {isSufficient ? t('cashModal.changeDue') : t('cashModal.insufficientAmount')}
            </span>
            <span className={`text-lg font-bold ${isSufficient ? 'text-emerald-700' : 'text-red-700'}`}>
              {isSufficient ? formatDZD(changeCents) : formatDZD(totalCents - tenderedCents)}
            </span>
          </div>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap gap-2 border-t border-neutral-100 p-3">
        {error && <p role="alert" className="w-full rounded-lg bg-red-50 p-2 text-sm text-red-800">{error}</p>}
        <button
          disabled={submitting}
          onClick={onCancel}
          className="flex-1 rounded-2xl border-2 border-brand-200 py-3 text-base font-bold text-neutral-700 transition hover:bg-neutral-50"
        >
          {t('common.cancel')}
        </button>
        <button
          disabled={!isSufficient || submitting}
          onClick={() => onConfirm(tenderedCents)}
          className="flex-1 rounded-xl bg-brand-700 py-3 text-base font-bold text-white transition hover:bg-brand-800 disabled:cursor-not-allowed disabled:opacity-30"
        >
          {submitting ? t('cashModal.confirming') : t('cashModal.confirm')}
        </button>
      </div>
    </dialog>
  );
}
