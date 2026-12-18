'use client';

import { businessLabels } from '../../lib/business';
import { useState } from 'react';
import { BUSINESS_TYPES, type BusinessType } from '@pos-dz/shared';
import { useAdminAuth } from '../../lib/adminAuth';
import { adminFetch } from '../../lib/adminApi';
import { useTranslation } from '../../lib/i18n/LanguageContext';
import { LanguageSwitcher } from '../LanguageSwitcher';

export function BusinessChoice() {
  const { session, login, logout } = useAdminAuth();
  const { locale } = useTranslation();
  const ar = locale === 'ar';
  const labels = businessLabels(ar);
  const [choice, setChoice] = useState<BusinessType>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function save() {
    if (!session || !choice) return;
    setBusy(true);
    setError(false);
    try {
      const result = await adminFetch<{ businessType: BusinessType }>(session.token, '/tenant/business-type', {
        method: 'PATCH', body: JSON.stringify({ businessType: choice }),
      });
      login({ ...session, businessType: result.businessType });
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return <main className="grid min-h-screen place-items-center bg-neutral-100 p-4">
    <section className="w-full max-w-lg rounded-3xl bg-white p-7 shadow-sm">
      <div className="mb-6 flex items-center justify-between">
        <LanguageSwitcher />
        <button disabled={busy} onClick={logout}>{ar ? 'تسجيل الخروج' : 'Déconnexion'}</button>
      </div>
      <h1 className="text-2xl font-bold">{ar ? 'ما نوع نشاطك؟' : 'Quel est votre type de commerce ?'}</h1>
      <p className="mt-2 text-sm text-neutral-600">{ar ? 'سيُطبّق هذا الاختيار على أجهزة البيع عند تسجيل الدخول.' : 'Ce choix s’appliquera aux caisses à leur prochaine connexion.'}</p>
      <div className="my-6 grid grid-cols-2 gap-3">
        {BUSINESS_TYPES.map((type) => <button key={type} disabled={busy} aria-pressed={choice === type}
          onClick={() => setChoice(type)}
          className={`rounded-xl border py-5 font-semibold ${choice === type ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-neutral-200'}`}>
          {labels[type]}
        </button>)}
      </div>
      {error && <p role="alert" className="mb-3 text-red-700">{ar ? 'تعذر الحفظ. حاول مجدداً.' : 'Enregistrement impossible. Réessayez.'}</p>}
      <button disabled={!choice || busy} onClick={save} className="w-full rounded-xl bg-brand-700 py-3 font-bold text-white disabled:opacity-50">
        {ar ? 'تأكيد ومتابعة' : 'Confirmer et continuer'}
      </button>
    </section>
  </main>;
}
