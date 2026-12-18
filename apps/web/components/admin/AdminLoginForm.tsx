'use client';

import { useEffect, useState } from 'react';
import { useAdminAuth } from '../../lib/adminAuth';
import { BrandMark } from '../BrandMark';
import { PasswordInput } from '../PasswordInput';
import { LanguageSwitcher } from '../LanguageSwitcher';
import { useTranslation } from '../../lib/i18n/LanguageContext';
import { LOCAL_MODE, fetchLocalInfo } from '../../lib/localMode';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

interface Props {
  onSwitchToSetup: () => void;
}

/** Login back-office standard (email + mot de passe) — distinct du login PIN de la caisse. */
export function AdminLoginForm({ onSwitchToSetup }: Props) {
  const { t, locale } = useTranslation();
  const ar = locale === 'ar';
  const [importCloud, setImportCloud] = useState(false);
  const [needsUrl, setNeedsUrl] = useState(false);
  const [serverUrl, setServerUrl] = useState('');
  const [ready, setReady] = useState(!LOCAL_MODE);
  const { login } = useAdminAuth();
  const [tenantId, setTenantId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!LOCAL_MODE) {
      const id = new URLSearchParams(window.location.search).get('commerce');
      if (id && /^[a-f0-9]{24}$/i.test(id)) setTenantId(id);
      return;
    }
    fetchLocalInfo().then((info) => {
      if (info.tenantId) setTenantId(info.tenantId);
      setImportCloud(!info.configured);
      setNeedsUrl(!info.configured && !info.serverConfigured);
      setReady(true);
    });
  }, []);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // Lire aussi les valeurs remplies par un gestionnaire de mots de passe.
    const form = new FormData(e.currentTarget);
    const email = String(form.get('email') ?? '').trim();
    const password = String(form.get('password') ?? '');
    setError(null);
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE_URL}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId: tenantId || undefined, email, password, ...(importCloud ? { importCloud, serverUrl } : {}) }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? t('adminLogin.errorDefault'));
      }
      const { businessType, token, user, tenantId: resolvedTenantId } = await res.json();
      login({ businessType, token, tenantId: resolvedTenantId ?? tenantId, userId: user.id, name: user.name, role: user.role, canViewPurchasePrice: user.canViewPurchasePrice });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('adminLogin.errorGeneric'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center auth-bg px-4 py-12">
      <div className="absolute top-4 end-4">
        <LanguageSwitcher />
      </div>
      <form
        onSubmit={handleSubmit}
        className="flex w-full max-w-sm flex-col gap-4 sheet rounded-3xl bg-white p-9 shadow-popover ring-1 ring-neutral-200"
      >
        <div className="mb-1 flex flex-col items-center gap-3 text-center">
          <BrandMark size={60} />
          <div>
            <h1 className="text-2xl font-semibold tracking-[-0.025em] text-neutral-900">{t('adminLogin.title')}</h1>
            <p className="text-sm text-neutral-500">{t('adminLogin.subtitle')}</p>
          </div>
        </div>

        {importCloud && <p className="text-sm text-neutral-600">
          {ar ? 'سجّل الدخول بحساب المدير المفعّل لاستيراد متجرك. يلزم الإنترنت في المرة الأولى.' : 'Connectez-vous avec le compte administrateur activé pour importer votre commerce. Internet est requis la première fois.'}
        </p>}
        {needsUrl && <label className="flex flex-col gap-1 text-sm font-medium">
          {ar ? 'عنوان خادم المتجر الموثوق' : 'Adresse du serveur API de confiance'}
          <input required type="url" dir="ltr" placeholder="https://api.exemple.dz" value={serverUrl}
            onChange={e => setServerUrl(e.target.value)} className="rounded-xl bg-neutral-100 px-3 py-2" />
        </label>}
        <label className="flex flex-col gap-1 text-sm font-medium text-neutral-700">
          {t('adminLogin.emailLabel')}
          <input
            name="email"
            placeholder={t('adminLogin.emailPlaceholder')}
            type="text"
            inputMode="email"
            autoCapitalize="none"
            autoComplete="username"
            className="rounded-xl border border-transparent bg-black/[0.05] px-3.5 py-2.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:bg-white focus:border-brand-500/40"
            required
          />
        </label>
        <div className="flex flex-col gap-1 text-sm font-medium text-neutral-700">
          <label htmlFor="admin-login-password">{t('adminLogin.passwordLabel')}</label>
          <PasswordInput
            id="admin-login-password"
            name="password"
            placeholder={t('adminLogin.passwordPlaceholder')}
            autoComplete="current-password"
            className="rounded-xl border border-transparent bg-black/[0.05] px-3.5 py-2.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:bg-white focus:border-brand-500/40"
            required
          />
        </div>

        {!LOCAL_MODE && (error || tenantId) && (
          <label className="flex flex-col gap-1 text-sm">
            {ar ? 'معرّف المتجر عند استخدام نفس الحساب في عدة متاجر (اختياري)' : 'Si plusieurs commerces partagent cet identifiant, indiquez le code du commerce (facultatif).'}
            <input name="commerce" dir="ltr" autoComplete="off" value={tenantId} pattern="[a-fA-F0-9]{24}"
              onChange={e => setTenantId(e.target.value.trim())} className="rounded-xl bg-neutral-100 px-3 py-2" />
          </label>
        )}
        {error && (
          <p className="rounded-xl bg-red-50 px-3.5 py-2.5 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}

        <button
          disabled={loading || !ready}
          type="submit"
          className="mt-1 flex items-center justify-center rounded-xl bg-brand-600 py-3 text-[15px] font-semibold text-white shadow-card transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading ? t('adminLogin.submitting') : t('adminLogin.submit')}
        </button>

        {(!LOCAL_MODE || importCloud) && (
        <button
          type="button"
          onClick={onSwitchToSetup}
          className="text-center text-xs text-neutral-400 underline-offset-2 hover:text-neutral-600 hover:underline"
        >
          {t('adminLogin.switchToSetup')}
        </button>
        )}

        <a href="/" className="text-center text-xs text-neutral-400 underline-offset-2 hover:text-neutral-600 hover:underline">
          {t('adminLogin.backToPos')}
        </a>
      </form>
    </div>
  );
}
