'use client';

import Link from 'next/link';
import { businessLabels } from '../../lib/business';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { adminFetch } from '../../lib/adminApi';
import { useAdminAuth } from '../../lib/adminAuth';
import { AutomaticBrief } from './AutomaticBrief';
import { BrandMark } from '../BrandMark';
import { useLoadBranding } from '../../lib/branding';
import { LicenseGate } from '../LicenseGate';
import { LanguageSwitcher } from '../LanguageSwitcher';
import { useTranslation } from '../../lib/i18n/LanguageContext';
import { IconBarcode, IconBox, IconChart, IconLayers, IconLogout, IconReceipt, IconSettings, IconTruck, IconUsers, IconWallet } from '../icons';
import type { StockAlertsDTO, StoreDTO, UserRole } from '@pos-dz/shared';

interface NavItem {
  href: string;
  labelKey: 'products' | 'stock' | 'sales' | 'reports' | 'taxes' | 'zakat' | 'documents' | 'accounting' | 'suppliers' | 'barcodes' | 'customers' | 'team' | 'settings';
  icon: (props: { className?: string }) => JSX.Element;
  roles?: UserRole[]; // omis = visible pour tous les rôles admis en back-office
}

const NAV: NavItem[] = [
  { href: '/admin/products', labelKey: 'products', icon: IconBox },
  { href: '/admin/stock', labelKey: 'stock', icon: IconLayers },
  { href: '/admin/barcodes', labelKey: 'barcodes', icon: IconBarcode, roles: ['store_admin', 'stock_manager', 'super_admin'] },
  // Ventes/Rapports exposent des données financières — réservés aux mêmes rôles que côté API
  // (voir server.ts), pour ne pas afficher un lien qui renverrait systématiquement un 403.
  { href: '/admin/sales', labelKey: 'sales', icon: IconReceipt, roles: ['store_admin', 'super_admin'] },
  { href: '/admin/reports', labelKey: 'reports', icon: IconChart, roles: ['store_admin', 'super_admin'] },
  { href: '/admin/zakat', labelKey: 'zakat', icon: IconWallet, roles: ['store_admin', 'super_admin'] },
  { href: '/admin/documents', labelKey: 'documents', icon: IconReceipt, roles: ['store_admin', 'super_admin'] },
  { href: '/admin/taxes', labelKey: 'taxes', icon: IconReceipt, roles: ['store_admin', 'super_admin'] },
  { href: '/admin/accounting', labelKey: 'accounting', icon: IconChart, roles: ['store_admin', 'super_admin'] },
  // Fournisseurs : mêmes rôles que /stock/purchases côté API (ceux qui font les achats).
  { href: '/admin/suppliers', labelKey: 'suppliers', icon: IconTruck, roles: ['store_admin', 'stock_manager', 'super_admin'] },
  // Clients/dettes : données financières, réservées aux admins — voir customers.controller.ts.
  { href: '/admin/customers', labelKey: 'customers', icon: IconWallet, roles: ['store_admin', 'super_admin'] },
  // Provisionnement de l'équipe et branding — mêmes rôles que /users et /tenant côté API.
  { href: '/admin/team', labelKey: 'team', icon: IconUsers, roles: ['store_admin', 'super_admin'] },
  { href: '/admin/settings', labelKey: 'settings', icon: IconSettings },
];

export function AdminShell({ children }: { children: ReactNode }) {
  const { session, logout } = useAdminAuth();
  const { t, locale } = useTranslation();
  const activity = session?.businessType;
  const pathname = usePathname();
  const [alerts, setAlerts] = useState<StockAlertsDTO | null>(null);

  // Pastille « à traiter » sur Stock : produits sous leur seuil + lots périmés / bientôt périmés (boutique principale).
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    const load = async () => {
      try {
        const { stores } = await adminFetch<{ stores: StoreDTO[] }>(session.token, '/stores');
        const store = stores.find((s) => s.isMainStore) ?? stores[0];
        if (!store) return;
        const { alerts } = await adminFetch<{ alerts: StockAlertsDTO }>(session.token, `/stock/alerts?storeId=${store.id}`);
        if (!cancelled) setAlerts(alerts);
      } catch {
        /* la pastille est facultative */
      }
    };
    load();
    const timer = setInterval(load, 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [session, pathname]);
  const stockBadge = alerts ? alerts.lowStockCount + alerts.expiringSoonCount + alerts.expiredCount : 0;
  const stockBadgeTitle = alerts
    ? [
        alerts.lowStockCount > 0 && t('inventory.alertsLow', { n: alerts.lowStockCount }),
        alerts.expiredCount > 0 && t('inventory.alertsExpired', { n: alerts.expiredCount }),
        alerts.expiringSoonCount > 0 && t('inventory.alertsExpiring', { n: alerts.expiringSoonCount }),
      ].filter(Boolean).join(' · ')
    : '';
  useLoadBranding(session?.token);
  const visibleNav = NAV.filter((item) => !item.roles || (session && item.roles.includes(session.role)));

  return (
    <div className="flex min-h-dvh flex-col bg-neutral-100 lg:flex-row print:block print:min-h-0">
      <aside className="panel-dark flex min-w-0 shrink-0 flex-col bg-brand-950 bg-none p-3 lg:sticky lg:top-0 lg:h-dvh lg:w-56 lg:overflow-y-auto lg:p-4 print:hidden">
        <div className="mb-2 flex items-center gap-2.5 px-1 lg:mb-5 lg:border-b lg:border-white/[0.15] lg:pb-4">
          <BrandMark size={38} />
          <div>
            <p className="font-display text-lg font-bold leading-tight text-white">POS Algérie</p>
            <p className="text-xs text-white/75">{t('adminShell.subtitle')}</p>
          </div>
        </div>
        <nav aria-label={t('adminShell.subtitle')} className="flex gap-1 overflow-x-auto p-1 lg:flex-col lg:overflow-visible">
          {visibleNav.map((item) => {
            const isActive = pathname === item.href;
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? 'page' : undefined}
                className={`flex min-h-11 shrink-0 items-center gap-2.5 rounded-lg border-s-2 px-3 text-sm font-semibold transition-colors ${
                  isActive ? 'border-s-signal-500 bg-white/[0.14] text-white' : 'border-transparent text-white/75 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-signal-400' : ''}`} />
                {t(`adminShell.nav.${item.labelKey}`)}
                {item.labelKey === 'stock' && stockBadge > 0 && (
                  <span
                    title={stockBadgeTitle}
                    className={`ms-auto rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${alerts && alerts.expiredCount > 0 ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'}`}
                  >
                    {stockBadge}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col print:block">
        <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 bg-white px-4 py-2.5 sm:px-6 print:hidden">
          <div className="text-sm">
            <p className="font-medium text-neutral-900">{session?.name}</p>
            <p className="text-xs text-neutral-600">{session ? t(`roles.${session.role}`) : ''}{activity && activity !== 'pending' && ' · ' + businessLabels(locale === 'ar')[activity]}</p>
          </div>
          <div className="flex items-center gap-2">
            <LanguageSwitcher />
            <button
              onClick={logout}
              className="flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-neutral-600 transition hover:bg-black/[0.05] hover:text-neutral-900"
            >
              <IconLogout className="h-4 w-4" />
              {t('common.logout')}
            </button>
          </div>
        </header>
        {session && <LicenseGate token={session.token} tenantId={session.tenantId} canActivate={session.role === 'store_admin' || session.role === 'super_admin'} />}
        <main className="w-full max-w-[100rem] flex-1 self-center p-4 sm:p-6 xl:p-8 print:max-w-none print:p-0">
          {session && session.role !== 'cashier' && <AutomaticBrief key={JSON.stringify([session.tenantId, session.userId, session.role])} session={session} />}
          {children}
        </main>
      </div>
    </div>
  );
}
