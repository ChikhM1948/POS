'use client';

import { useCallback, useEffect, useState } from 'react';
import { LOCAL_MODE } from '../lib/localMode';
import { useTranslation } from '../lib/i18n/LanguageContext';
import { LICENSE_EXPIRED_EVENT, activateLicense, fetchDeviceId, fetchLicensePrice, fetchLicenseStatus, renewLicense, startLicenseCheckout, verifyLicenseCheckout, verifyDesktopCheckout, type LicensePrice } from '../lib/license';
import type { LicenseStatusDTO } from '@pos-dz/shared';

const TEXT = {
  fr: {
    trialLeft: (n: number) => `Période d'essai : ${n} jour${n > 1 ? 's' : ''} restant${n > 1 ? 's' : ''}`,
    paidLeft: (n: number) => `Licence : ${n} jour${n > 1 ? 's' : ''} restant${n > 1 ? 's' : ''}`,
    enterKey: "Saisir une clé d'activation",
    expiredTitle: 'Licence expirée',
    expiredTrial: "Votre période d'essai de 30 jours est terminée.",
    expiredPaid: 'Votre licence a expiré.',
    expiredBody: "Renouvelez votre abonnement ou saisissez une clé d'activation. Vos données sont conservées.",
    cashierBody: "Demandez à l'administrateur du commerce de saisir une clé d'activation.",
    keyLabel: "Clé d'activation",
    activate: 'Activer',
    activating: 'Activation…',
    close: 'Fermer',
    ok: 'Licence activée.',
    payOnline: (p: string) => `Payer ${p} en ligne (CIB / Dahabia)`,
    redirecting: 'Redirection…',
    paidOk: 'Paiement confirmé. Abonnement activé.',
    verifyPayment: 'Vérifier mon paiement',
    returnFromPayment: 'Après le paiement dans votre navigateur, revenez ici et cliquez sur Vérifier mon paiement.',
    paymentDetails: 'Coordonnées de paiement',
    paymentName: 'Nom complet',
    paymentEmail: 'E-mail',
    paymentPhone: 'Téléphone',
    paidPending: "Paiement non encore confirmé. Réessayez dans un instant.",
    or: 'ou',
    needsOnline: 'Ce poste doit se connecter à Internet pour renouveler sa licence. Vos données sont conservées.',
    denied: "Cette clé n'est plus valide sur ce poste (révoquée ou déplacée vers un autre poste). Contactez votre fournisseur ou saisissez une autre clé.",
    renew: 'Renouveler maintenant',
    renewing: 'Renouvellement…',
    deviceLabel: "ID de ce poste (à communiquer pour une activation sans Internet)",
    offlineHint: "Sans Internet : envoyez l'ID du poste à votre fournisseur, puis collez ici le code reçu.",
  },
  ar: {
    trialLeft: (n: number) => `فترة تجريبية: ${n} يوم متبقٍ`,
    paidLeft: (n: number) => `الترخيص: ${n} يوم متبقٍ`,
    enterKey: 'أدخل مفتاح التفعيل',
    expiredTitle: 'انتهى الترخيص',
    expiredTrial: 'انتهت فترتك التجريبية (30 يومًا).',
    expiredPaid: 'انتهى ترخيصك.',
    expiredBody: 'جدّد اشتراكك أو أدخل مفتاح تفعيل. بياناتك محفوظة.',
    cashierBody: 'اطلب من مدير المتجر إدخال مفتاح التفعيل.',
    keyLabel: 'مفتاح التفعيل',
    activate: 'تفعيل',
    activating: 'جارٍ التفعيل…',
    close: 'إغلاق',
    ok: 'تم تفعيل الترخيص.',
    payOnline: (p: string) => `ادفع ${p} عبر الإنترنت (CIB / الذهبية)`,
    redirecting: 'جارٍ التحويل…',
    paidOk: 'تم تأكيد الدفع وتفعيل الاشتراك.',
    verifyPayment: 'التحقق من الدفع',
    returnFromPayment: 'بعد الدفع في المتصفح، عُد إلى هنا واضغط على التحقق من الدفع.',
    paymentDetails: 'بيانات الدفع',
    paymentName: 'الاسم الكامل',
    paymentEmail: 'البريد الإلكتروني',
    paymentPhone: 'الهاتف',
    paidPending: 'لم يتم تأكيد الدفع بعد. أعد المحاولة بعد لحظات.',
    or: 'أو',
    needsOnline: 'يجب ربط هذا الجهاز بالإنترنت لتجديد الترخيص. بياناتك محفوظة.',
    denied: 'هذا المفتاح لم يعد صالحًا على هذا الجهاز (ملغى أو منقول إلى جهاز آخر). اتصل بالمورّد أو أدخل مفتاحًا آخر.',
    renew: 'جدّد الآن',
    renewing: 'جارٍ التجديد…',
    deviceLabel: 'معرّف هذا الجهاز (أرسله للمورّد للتفعيل بدون إنترنت)',
    offlineHint: 'بدون إنترنت: أرسل معرّف الجهاز إلى المورّد ثم الصق هنا الرمز المستلم.',
  },
} as const;

interface Props {
  /** JWT de la session (le statut cloud est lié au commerce) ; absent sur le poste local, où l'API de licence est publique. */
  token?: string;
  tenantId: string;
  /** false pour un caissier : seul un admin peut activer (voir POST /license/activate). */
  canActivate: boolean;
}

/**
 * Bandeau « jours restants » pendant l'essai (30 j) + écran bloquant à l'expiration. Ne bloque jamais
 * sur une erreur réseau seule. Le web conserve la dernière échéance confirmée pour la caisse hors ligne.
 */
export function LicenseGate({ token, tenantId, canActivate }: Props) {
  const { locale } = useTranslation();
  const tx = TEXT[locale];
  const [status, setStatus] = useState<LicenseStatusDTO | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [customer, setCustomer] = useState({ name: '', email: '', phone: '' });
  const [showPayment, setShowPayment] = useState(false);
  const [webOrder, setWebOrder] = useState<string | null>(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [price, setPrice] = useState<LicensePrice | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deviceId, setDeviceId] = useState<string | null>(null);

  const cacheKey = !LOCAL_MODE && tenantId ? `pos:license-status:${tenantId}` : null;
  const saveStatus = useCallback((next: LicenseStatusDTO) => {
    setStatus(next);
    if (!cacheKey) return;
    try {
      localStorage.setItem(cacheKey, JSON.stringify(next));
    } catch {
      // The browser may disable storage.
    }
  }, [cacheKey]);

  const refresh = useCallback(async () => {
    if (!token) return;
    const next = await fetchLicenseStatus(token);
    if (next) saveStatus(next);
  }, [token, saveStatus]);

  useEffect(() => {
    void fetchLicensePrice().then(setPrice);
    if (LOCAL_MODE || !token) void fetchDeviceId().then(setDeviceId);
  }, []);

  // Retour de SofizPay (?license_order=...) : on confirme auprès du serveur puis on nettoie l'URL.
  useEffect(() => {
    if (!token || !canActivate || LOCAL_MODE) return;
    const orderId = new URLSearchParams(window.location.search).get('license_order');
    if (!orderId) return;
    setWebOrder(orderId);
    void verifyLicenseCheckout(token, orderId).then((r) => {
      if (r.paid && r.license) saveStatus(r.license);
      setNotice(r.paid ? tx.paidOk : tx.paidPending);
      if (r.paid) {
        window.history.replaceState(null, '', window.location.pathname);
        setWebOrder(null);
      } else setFormOpen(true);
    }).catch(() => {
      setNotice(tx.paidPending);
      setFormOpen(true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, canActivate]);

  async function payOnline() {
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      if (LOCAL_MODE) {
        // Electron opens HTTPS popups in the default browser.
        const url = await startLicenseCheckout(token, customer);
        window.open(url, '_blank', 'noopener,noreferrer');
        setShowPayment(false);
        setNotice(tx.returnFromPayment);
      } else {
        window.location.href = await startLicenseCheckout(token, customer);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function verifyPayment() {
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      const result = LOCAL_MODE
        ? await verifyDesktopCheckout(token)
        : webOrder ? await verifyLicenseCheckout(token, webOrder) : { paid: false };
      if (result.paid && result.license) {
        saveStatus(result.license);
        setFormOpen(false);
        if (!LOCAL_MODE) {
          window.history.replaceState(null, '', window.location.pathname);
          setWebOrder(null);
        }
      }
      setNotice(result.paid ? tx.paidOk : tx.paidPending);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    const checkExpiry = (value: LicenseStatusDTO | null) => {
      if (!value?.expiresAt || value.expired || Date.parse(value.expiresAt) > Date.now()) return value;
      return { ...value, expired: true, daysLeft: 0 };
    };
    if (cacheKey) {
      try {
        const cached = localStorage.getItem(cacheKey);
        if (cached) setStatus(checkExpiry(JSON.parse(cached)));
      } catch {
        // The server status will replace missing or unreadable browser data.
      }
    }
    void refresh();
    const expiryTimer = setInterval(() => setStatus(checkExpiry), 30_000);
    const timer = setInterval(refresh, 10 * 60_000);
    const onExpired = () => setStatus((s) => ({ activated: s?.activated ?? true, kind: s?.kind, expiresAt: s?.expiresAt, expired: true }));
    window.addEventListener(LICENSE_EXPIRED_EVENT, onExpired);
    return () => {
      clearInterval(timer);
      clearInterval(expiryTimer);
      window.removeEventListener(LICENSE_EXPIRED_EVENT, onExpired);
    };
  }, [refresh, cacheKey]);

  async function renewNow() {
    setBusy(true);
    setError(null);
    try {
      saveStatus(await renewLicense(token));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      saveStatus(await activateLicense(token, key));
      setKey('');
      setFormOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (!status) return null;

  const payButton = price?.onlinePayment && token && (!LOCAL_MODE || (status.expired && !status.needsOnline)) ? (
    <>
      <button type="button" disabled={busy} onClick={() => setShowPayment((shown) => !shown)} aria-expanded={showPayment}
        className="rounded-lg bg-amber-500 py-2 text-sm font-medium text-white hover:bg-amber-600 disabled:opacity-50">
        {tx.payOnline(`${price.monthly.amount.toLocaleString('fr-DZ')} ${price.monthly.currency}`)}
      </button>
      {showPayment && <fieldset className="grid gap-2 rounded-lg border border-neutral-200 p-3">
        <legend className="px-1 text-sm font-medium">{tx.paymentDetails}</legend>
        {([
          ['name', tx.paymentName, 'text', 'name'],
          ['email', tx.paymentEmail, 'email', 'email'],
          ['phone', tx.paymentPhone, 'tel', 'tel'],
        ] as const).map(([field, label, type, autoComplete]) => (
          <label key={field} className="flex flex-col gap-1 text-sm">
            {label}
            <input type={type} autoComplete={autoComplete} maxLength={254} value={customer[field]}
              onChange={(event) => setCustomer({ ...customer, [field]: event.target.value })}
              className="rounded-lg border border-neutral-300 px-3 py-2" />
          </label>
        ))}
        <button type="button" disabled={busy || Object.values(customer).some((value) => !value.trim())}
          onClick={payOnline} className="rounded-lg bg-amber-500 py-2 text-sm font-medium text-white disabled:opacity-50">
          {busy ? tx.redirecting : tx.payOnline(`${price.monthly.amount.toLocaleString('fr-DZ')} ${price.monthly.currency}`)}
        </button>
      </fieldset>}
      {(LOCAL_MODE || webOrder) && <button type="button" disabled={busy} onClick={verifyPayment} className="rounded-lg border border-neutral-300 py-2 text-sm">
        {tx.verifyPayment}
      </button>}
      <p className="text-center text-xs text-neutral-400">{tx.or}</p>
    </>
  ) : null;

  const keyForm = (
    <form onSubmit={submit} className="flex flex-col gap-3">
      {payButton}
      <label className="flex flex-col gap-1 text-sm font-medium text-neutral-700">
        {tx.keyLabel}
        <input
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="POS-XXXX-XXXX-XXXX-XXXX"
          autoCapitalize="characters"
          spellCheck={false}
          dir="ltr"
          className="rounded-lg border border-neutral-300 px-3 py-2 font-mono text-sm text-neutral-900"
          required
        />
      </label>
      {deviceId && (
        <div className="rounded-lg bg-neutral-50 px-3 py-2 text-xs text-neutral-600">
          <p>{tx.offlineHint}</p>
          <p className="mt-1">{tx.deviceLabel}</p>
          <code dir="ltr" className="mt-0.5 block select-all break-all font-mono text-neutral-900">{deviceId}</code>
        </div>
      )}
      {notice && <p className="rounded-lg bg-neutral-50 px-3 py-2 text-sm text-neutral-800" role="status">{notice}</p>}
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>}
      <div className="flex gap-2">
        <button disabled={busy} type="submit" className="flex-1 rounded-lg bg-brand-600 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">
          {busy ? tx.activating : tx.activate}
        </button>
        {!status.expired && (
          <button type="button" onClick={() => setFormOpen(false)} className="rounded-lg px-3 py-2 text-sm text-neutral-600 hover:bg-neutral-100">
            {tx.close}
          </button>
        )}
      </div>
    </form>
  );

  if (status.expired) {
    return (
      <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto scrim px-4 py-6" role="dialog" aria-modal="true">
        <div className="flex w-full max-w-sm flex-col gap-4 rounded-2xl bg-white p-8">
          <div>
            <h2 className="text-lg font-semibold text-neutral-900">{tx.expiredTitle}</h2>
            <p className="mt-1 text-sm text-neutral-600">
              {status.denied ? tx.denied : status.needsOnline ? tx.needsOnline : status.kind === 'trial' ? tx.expiredTrial : tx.expiredPaid}
            </p>
          </div>
          {canActivate ? (
            <>
              {status.needsOnline && (
                <button type="button" disabled={busy} onClick={renewNow} className="rounded-lg bg-brand-600 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">
                  {busy ? tx.renewing : tx.renew}
                </button>
              )}
              {error && status.needsOnline && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>}
              {!status.needsOnline && <p className="text-sm text-neutral-500">{tx.expiredBody}</p>}
              {!status.needsOnline && keyForm}
            </>
          ) : (
            <>
              <p className="text-sm text-neutral-500">{tx.cashierBody}</p>
              {deviceId && (
                <div className="rounded-lg bg-neutral-50 px-3 py-2 text-xs text-neutral-600">
                  <p>{tx.deviceLabel}</p>
                  <code dir="ltr" className="mt-0.5 block select-all break-all font-mono text-neutral-900">{deviceId}</code>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    );
  }

  // Bandeau : visible pendant l'essai, et pour une licence payante seulement dans ses 14 derniers jours.
  const days = status.daysLeft ?? 0;
  if (status.kind === 'lifetime' || (status.kind === 'paid' && days > 14 && !notice)) return null;
  const urgent = days <= 3;
  return (
    <div className={`print:hidden border-b px-4 py-2 text-sm ${urgent ? 'border-red-200 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium">{status.kind === 'paid' ? tx.paidLeft(days) : tx.trialLeft(days)}</span>
        {notice && !formOpen && <span role="status">{notice}</span>}
        {canActivate && !formOpen && (
          <button onClick={() => setFormOpen(true)} className="underline underline-offset-2">{tx.enterKey}</button>
        )}
      </div>
      {formOpen && <div className="mt-2 max-w-sm">{keyForm}</div>}
    </div>
  );
}
