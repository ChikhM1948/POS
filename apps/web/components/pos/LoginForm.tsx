'use client';

import { BUSINESS_TYPES } from '@pos-dz/shared';
import { useEffect, useState } from 'react';
import { saveAdminSession } from '../../lib/adminAuth';
import { BrandMark } from '../BrandMark';
import { PasswordInput } from '../PasswordInput';
import { LanguageSwitcher } from '../LanguageSwitcher';
import { useTranslation } from '../../lib/i18n/LanguageContext';
import { LOCAL_MODE, fetchLocalInfo } from '../../lib/localMode';
import { clearRegisterConfig, loadRegisterConfig, saveRegisterConfig, type RegisterConfig } from '../../lib/registerConfig';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export interface Session {
  token: string;
  tenantId: string;
  storeId: string;
  cashierId: string;
  cashierName: string;
  canViewPurchasePrice?: boolean;
  /** Mode du commerce (Tenant.syncEnabled) — gate le SyncEngine côté caisse, voir app/page.tsx. */
  syncEnabled: boolean;
}

/**
 * Connexion caisse en deux étapes : configuration du poste (tenant + boutique, une seule fois par
 * appareil, enregistrée en local) puis connexion PIN à chaque prise de service — voir
 * POST /auth/login-pin (apps/api/src/modules/auth). Une fois le poste configuré, le caissier ne
 * voit plus jamais d'identifiants techniques : seul son PIN (créé par l'admin, voir /admin/team)
 * est demandé.
 */
type LoginMethod = 'pin' | 'password';

export function LoginForm({ onLogin }: { onLogin: (session: Session) => void }) {
  const { t } = useTranslation();
  const [config, setConfig] = useState<RegisterConfig | null | undefined>(undefined); // undefined = pas encore lu du localStorage
  const [tenantId, setTenantId] = useState('');
  const [storeId, setStoreId] = useState('');
  const [method, setMethod] = useState<LoginMethod>('pin');
  const [pinCode, setPinCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [localMissing, setLocalMissing] = useState(false);

  useEffect(() => {
    const saved = loadRegisterConfig();
    if (!LOCAL_MODE) {
      setConfig(saved);
      return;
    }
    // Poste local : le commerce et sa boutique principale sont connus du serveur embarqué — la
    // configuration du poste se fait seule, sans saisie d'identifiants techniques.
    fetchLocalInfo().then((info) => {
      if (info.configured && info.tenantId && info.storeId) {
        const next = { tenantId: info.tenantId, storeId: info.storeId };
        saveRegisterConfig(next);
        setConfig(next);
      } else {
        clearRegisterConfig();
        setLocalMissing(true);
        setConfig(null);
      }
    });
  }, []);

  async function handleLoginSubmit(e: React.FormEvent) {
    e.preventDefault();
    // Premier lancement : seuls email + mot de passe sont saisis, tenant et boutique viennent du compte caissier.
    const cfg: RegisterConfig | null = config ?? { tenantId: '', storeId: '' };
    if (!cfg) return;
    setError(null);
    setLoading(true);
    try {
      const usePin = !!config && method === 'pin';
      const path = usePin ? '/auth/login-pin' : '/auth/login';
      const body =
        usePin
          ? { tenantId: cfg.tenantId, storeId: cfg.storeId, pinCode }
          : { tenantId: cfg.tenantId || undefined, email, password };

      const res = await fetch(`${API_BASE_URL}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.error ?? t('login.errorDefault'));
      }
      const { token, user, tenantId, businessType } = await res.json();
      if (!usePin && user.role !== 'cashier') {
        saveAdminSession({ token, tenantId, businessType, userId: user.id, name: user.name,
          role: user.role, canViewPurchasePrice: user.canViewPurchasePrice });
        window.location.assign('/admin');
        return;
      }
      const storeId = user.storeId ?? config?.storeId;
      if (user.role !== 'cashier' || (!usePin && (!storeId ||
          (config && (user.tenantId !== config.tenantId || storeId !== config.storeId))))) {
        throw new Error(t('login.errorDefault'));
      }

      // Lu séparément (plutôt que retourné par /auth/login-pin ou /auth/login) : évite de dupliquer
      // la lecture du Tenant dans les 3 fonctions de login pour un champ que seule la caisse utilise.
      // Si l'appel échoue (réseau capricieux juste après la connexion), on suppose la synchro active
      // par défaut plutôt que de bloquer la connexion du caissier.
      let syncEnabled = true;
      try {
        const tenantRes = await fetch(`${API_BASE_URL}/tenant`, { headers: { Authorization: `Bearer ${token}` } });
        if (tenantRes.ok) {
          const { tenant } = await tenantRes.json();
          syncEnabled = tenant?.syncEnabled ?? true;
          const mode = BUSINESS_TYPES.indexOf(tenant?.businessType);
          if (mode >= 0) {
            localStorage.setItem(`mode:${user.tenantId ?? cfg.tenantId}:${user.storeId ?? cfg.storeId}`, String(mode));
          }
        }
      } catch {
        // hors-ligne juste après la connexion — voir commentaire ci-dessus
      }

      // Première configuration : le poste n'est mémorisé qu'une fois les identifiants validés.
      if (!config) {
        cfg.tenantId = user.tenantId ?? '';
        cfg.storeId = user.storeId ?? '';
        saveRegisterConfig(cfg);
        setConfig(cfg);
      }

      onLogin({ token, tenantId: cfg.tenantId, storeId: cfg.storeId, cashierId: user.id, cashierName: user.name, canViewPurchasePrice: user.canViewPurchasePrice === true, syncEnabled });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('login.errorGeneric'));
      setPinCode('');
      setPassword('');
    } finally {
      setLoading(false);
    }
  }

  function handleChangeStore() {
    if (LOCAL_MODE) return; // poste local : un seul commerce, pas de reconfiguration
    clearRegisterConfig();
    setConfig(null);
    setTenantId('');
    setStoreId('');
    setPinCode('');
    setEmail('');
    setPassword('');
    setError(null);
  }

  function switchMethod(next: LoginMethod) {
    setMethod(next);
    setError(null);
    setPinCode('');
    setPassword('');
  }

  // Avant lecture du localStorage, on ne sait pas encore si ce poste est déjà configuré — un
  // indicateur de chargement évite un flash de l'écran de configuration.
  if (config === undefined) {
    return (
      <div className="flex min-h-screen items-center justify-center auth-bg">
        <p className="text-sm text-neutral-400">{t('common.loading')}</p>
      </div>
    );
  }

  if (!config && LOCAL_MODE) {
    return (
      <div className="relative flex min-h-screen items-center justify-center auth-bg px-4 py-12">
        <div className="absolute top-4 end-4">
          <LanguageSwitcher />
        </div>
        <div className="flex w-full max-w-sm flex-col items-center gap-4 sheet rounded-3xl bg-white p-9 shadow-popover ring-1 ring-neutral-200 text-center shadow-card">
          <BrandMark size={60} />
          <a href="/admin" className="font-semibold text-brand-700 underline">{t('pos.backoffice')}</a>
          <p className="text-sm text-neutral-600">{localMissing ? t('login.localNotConfigured') : t('common.loading')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center auth-bg px-4 py-12">
      <div className="absolute top-4 end-4">
        <LanguageSwitcher />
      </div>
      <form
        onSubmit={handleLoginSubmit}
        className="flex w-full max-w-sm flex-col gap-4 sheet rounded-3xl bg-white p-9 shadow-popover ring-1 ring-neutral-200"
      >
        <div className="mb-1 flex flex-col items-center gap-3 text-center">
          <BrandMark size={60} />
          <div>
            <h1 className="text-2xl font-semibold tracking-[-0.025em] text-neutral-900">{config ? t('login.title') : t('login.setupTitle')}</h1>
            <p className="text-sm text-neutral-500">{config ? t('login.subtitle') : t('login.setupSubtitle')}</p>
          </div>
        </div>


        {config && (
        <div className="grid grid-cols-2 gap-0.5 rounded-[0.7rem] bg-black/[0.06] p-0.5">
          <button
            type="button"
            onClick={() => switchMethod('pin')}
            className={`rounded-lg py-1.5 text-sm font-semibold transition ${
              method === 'pin' ? 'bg-white text-neutral-900 shadow-card' : 'text-neutral-500 hover:text-neutral-700'
            }`}
          >
            {t('login.methodPin')}
          </button>
          <button
            type="button"
            onClick={() => switchMethod('password')}
            className={`rounded-lg py-1.5 text-sm font-semibold transition ${
              method === 'password' ? 'bg-white text-neutral-900 shadow-card' : 'text-neutral-500 hover:text-neutral-700'
            }`}
          >
            {t('login.methodPassword')}
          </button>
        </div>
        )}

        {config && method === 'pin' ? (
          <label className="flex flex-col gap-1 text-sm font-medium text-neutral-700">
            {t('login.pinLabel')}
            <input
              value={pinCode}
              onChange={(e) => setPinCode(e.target.value)}
              placeholder="••••"
              type="password"
              inputMode="numeric"
              maxLength={8}
              autoFocus
              className="rounded-xl border border-transparent bg-black/[0.05] px-3.5 py-3 text-center text-lg tracking-[0.6em] text-neutral-900 placeholder:tracking-normal placeholder:text-neutral-400 focus:bg-white focus:border-brand-500/40"
              required
            />
          </label>
        ) : (
          <>
            <label className="flex flex-col gap-1 text-sm font-medium text-neutral-700">
              {t('login.emailLabel')}
              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t('login.emailPlaceholder')}
                type="text"
                inputMode="email"
                autoCapitalize="none"
                autoComplete="username"
                autoFocus
                className="rounded-xl border border-transparent bg-black/[0.05] px-3.5 py-2.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:bg-white focus:border-brand-500/40"
                required
              />
            </label>
            <div className="flex flex-col gap-1 text-sm font-medium text-neutral-700">
              <label htmlFor="cashier-login-password">{t('login.passwordLabel')}</label>
              <PasswordInput
                id="cashier-login-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t('login.passwordPlaceholder')}
                autoComplete="current-password"
                className="rounded-xl border border-transparent bg-black/[0.05] px-3.5 py-2.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:bg-white focus:border-brand-500/40"
                required
              />
            </div>
          </>
        )}

        {error && (
          <p className="rounded-xl bg-red-50 px-3.5 py-2.5 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}

        <button
          disabled={loading}
          type="submit"
          className="mt-1 flex items-center justify-center rounded-xl bg-brand-600 py-3 text-[15px] font-semibold text-white shadow-card transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading ? t('login.submitting') : t('login.submit')}
        </button>

        {!config && <p className="text-center text-xs text-neutral-400">{t('login.setupFooter')}</p>}
        <p className="text-center text-xs text-neutral-400">Developed by DevLab</p>

        {!LOCAL_MODE && config && (
          <button
            type="button"
            onClick={handleChangeStore}
            className="text-center text-xs text-neutral-400 underline-offset-2 hover:text-neutral-600 hover:underline"
          >
            {t('login.changeStore')}
          </button>
        )}
      </form>
    </div>
  );
}
