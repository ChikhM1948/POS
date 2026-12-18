'use client';

import { useState, type ReactNode } from 'react';
import { AdminSessionProvider, useAdminAuth } from '../../lib/adminAuth';
import { AdminLoginForm } from '../../components/admin/AdminLoginForm';
import { AdminSetupForm } from '../../components/admin/AdminSetupForm';
import { BusinessChoice } from '../../components/admin/BusinessChoice';
import { AdminShell } from '../../components/admin/AdminShell';
import { useTranslation } from '../../lib/i18n/LanguageContext';


function Gate({ children }: { children: ReactNode }) {
  const { session, ready } = useAdminAuth();
  const { t } = useTranslation();
  const [mode, setMode] = useState<'login' | 'setup'>('login');
  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-neutral-50">
        <p className="text-sm text-neutral-400">{t('common.loading')}</p>
      </div>
    );
  }
  if (!session) {
    return mode === 'login' ? (
      <AdminLoginForm onSwitchToSetup={() => setMode('setup')} />
    ) : (
      <AdminSetupForm onSwitchToLogin={() => setMode('login')} />
    );
  }
  if (session.role === 'store_admin' && session.businessType === 'pending') return <BusinessChoice />;
  return <AdminShell>{children}</AdminShell>;
}

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <AdminSessionProvider>
      <Gate>{children}</Gate>
    </AdminSessionProvider>
  );
}
