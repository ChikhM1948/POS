'use client';

import { useEffect, useState } from 'react';
import type { ProfitSummaryDTO, SalesSummaryDTO, StockAlertsDTO, StockBalanceDTO, StoreDTO, TopProductDTO } from '@pos-dz/shared';
import { adminFetch } from '../../lib/adminApi';
import type { AdminSession } from '../../lib/adminAuth';
import { formatCurrency } from '../../lib/format';
import { useTranslation } from '../../lib/i18n/LanguageContext';

const DAY = 86_400_000;
const ALGIERS_OFFSET = 3_600_000;

const COPY = {
  fr: {
    title: 'Bilan automatique', enable: 'Activer le bilan quotidien sur cet appareil',
    privacy: 'Le bilan s’actualise quand le back-office est ouvert. Les chiffres utiles sont envoyés à DeepSeek pour le résumé.',
    out: 'Ruptures', low: 'Stock sous le seuil', expired: 'Lots périmés', expiring: 'Lots à surveiller',
    sales: 'Ventes nettes', profit: 'Bénéfice brut', previous: '7 jours précédents', margin: 'Marge brute', top: 'Meilleures ventes par chiffre d’affaires',
    loading: 'Calcul du bilan…', error: 'Bilan indisponible. Réessayez.', retry: 'Actualiser',
    noAi: 'Le résumé IA est indisponible. Les chiffres du POS restent consultables.',
    noStore: 'Aucune boutique disponible.', noSales: 'Aucune vente sur la période.',
  },
  ar: {
    title: 'التقرير التلقائي', enable: 'تفعيل التقرير اليومي على هذا الجهاز',
    privacy: 'يُحدّث التقرير عند فتح لوحة الإدارة. تُرسل الأرقام اللازمة إلى DeepSeek لإعداد الملخص.',
    out: 'نفاد المخزون', low: 'مخزون دون الحد', expired: 'دفعات منتهية الصلاحية', expiring: 'دفعات للمراقبة',
    sales: 'صافي المبيعات', profit: 'الربح الإجمالي', previous: 'الأيام السبعة السابقة', margin: 'هامش الربح الإجمالي', top: 'الأكثر مبيعًا حسب الإيرادات',
    loading: 'جارٍ إعداد التقرير…', error: 'التقرير غير متاح. حاول مجددًا.', retry: 'تحديث',
    noAi: 'ملخص الذكاء الاصطناعي غير متاح. يمكنك الاطلاع على أرقام نقاط البيع.',
    noStore: 'لا يوجد متجر متاح.', noSales: 'لا توجد مبيعات في هذه الفترة.',
  },
};

async function loadBrief(session: AdminSession, locale: 'fr' | 'ar', day: number, signal: AbortSignal) {
  const get = <T,>(path: string) => adminFetch<T>(session.token, path, { signal });
  const canSeeSales = session.role === 'store_admin' || session.role === 'super_admin';
  const date = (time: number) => new Date(time + ALGIERS_OFFSET).toISOString().slice(0, 10);
  const query = (start: number, end: number) => new URLSearchParams({
    from: new Date(start).toISOString(), to: new Date(end).toISOString(),
  });
  const from = date(day - 7 * DAY);
  const to = date(day - 1);
  const current = query(day - 7 * DAY, day - 1);
  const previous = query(day - 14 * DAY, day - 7 * DAY - 1);
  const period = async (range: URLSearchParams) => {
    const [{ summary }, { profit }] = await Promise.all([
      get<{ summary: SalesSummaryDTO }>(`/reports/summary?${range}`),
      get<{ profit: ProfitSummaryDTO }>(`/reports/profit?${range}`),
    ]);
    return { ...summary, grossProfitCents: profit.grossProfitCents, marginPercent: profit.marginPercent };
  };
  const salesRequest = canSeeSales ? Promise.all([
    period(current), period(previous),
    get<{ products: TopProductDTO[] }>(`/reports/top-products?${current}&limit=5`),
  ]) : null;
  const storesRequest = get<{ stores: StoreDTO[] }>('/stores').then(async ({ stores }) => Promise.all(
    stores.map(async (store) => {
      const range = new URLSearchParams({ storeId: store.id });
      const [{ balances }, alerts] = await Promise.all([
        get<{ balances: StockBalanceDTO[] }>(`/stock/balances?${range}`),
        get<{ alerts: StockAlertsDTO }>(`/stock/alerts?${range}`).then((data) => data.alerts).catch(() => undefined),
      ]);
      const out = balances.filter((item) => item.quantity <= 0);
      const low = balances.filter((item) => item.quantity > 0 && item.quantity <= (item.lowStockThreshold ?? 0));
      return { name: store.name, out, low, alerts };
    }),
  ));
  const [stores, reports] = await Promise.all([storesRequest, salesRequest]);
  const name = (item: Pick<StockBalanceDTO, 'name'>) => locale === 'ar' ? item.name.ar || item.name.fr : item.name.fr;
  const top = reports?.[2].products.map((item) => ({
    name: name(item), quantity: item.quantity, revenueCents: item.revenueCents,
  }));
  const urgent = stores.flatMap((store) => [...store.out.slice(0, 6), ...store.low.slice(0, 6)].map((item) => ({
    name: name(item), quantity: item.quantity, unit: item.unit, threshold: item.lowStockThreshold, store: store.name,
  }))).slice(0, 12);
  const stockCounts = stores.length ? {
    outCount: stores.reduce((total, store) => total + store.out.length, 0),
    lowOrOutCount: stores.reduce((total, store) => total + store.out.length + store.low.length, 0),
    ...(stores.every((store) => store.alerts) ? {
      expiredCount: stores.reduce((total, store) => total + (store.alerts?.expiredCount ?? 0), 0),
      expiringSoonCount: stores.reduce((total, store) => total + (store.alerts?.expiringSoonCount ?? 0), 0),
    } : {}),
  } : undefined;

  const snapshot = {
    from, to, sales: reports?.[0], previous: reports?.[1], top,
    stores: stores.map((store) => ({
      name: store.name, out: store.out.length, low: store.low.length, alerts: store.alerts,
      items: [...store.out.slice(0, 3), ...store.low.slice(0, 3)].map((item) => ({
        name: name(item), quantity: item.quantity, unit: item.unit,
      })),
    })),
  };
  const advice = adminFetch<{ analysis: string }>(session.token, canSeeSales ? '/reports/insights' : '/stock/insights', {
    signal, method: 'POST', body: JSON.stringify({
      question: 'Résume les points prioritaires du bilan et propose trois actions concrètes à partir des chiffres fournis.',
      locale, from, to, stockScope: stores.length ? stores.map((store) => store.name).join(', ') : undefined, sales: reports?.[0], previous: reports?.[1], best: top, stock: urgent, stockCounts,
    }),
  }).then((result) => result.analysis).catch(() => '');
  return { snapshot, advice };
}

export function AutomaticBrief({ session }: { session: AdminSession }) {
  const { locale } = useTranslation();
  const copy = COPY[locale];
  const storageKey = `pos:daily-brief:${session.tenantId}:${session.userId}`;
  const [enabled, setEnabled] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<typeof loadBrief>>['snapshot']>();
  const [advice, setAdvice] = useState('');
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    try { setEnabled(localStorage.getItem(storageKey) === 'on'); } catch {}
    setLoaded(true);
  }, [storageKey]);

  useEffect(() => {
    if (!enabled) return;
    let lastDay: number | undefined;
    let inFlight = false;
    const controller = new AbortController();
    const run = async () => {
      const day = Math.floor((Date.now() + ALGIERS_OFFSET) / DAY) * DAY - ALGIERS_OFFSET;
      if (inFlight || day === lastDay) return;
      inFlight = true;
      setBusy(true);
      setError(false);
      setAdvice('');
      try {
        const result = await loadBrief(session, locale, day, controller.signal);
        if (controller.signal.aborted) return;
        setSnapshot(result.snapshot);
        const summary = await result.advice;
        if (controller.signal.aborted) return;
        setAdvice(summary);
        lastDay = day;
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        inFlight = false;
        if (!controller.signal.aborted) setBusy(false);
      }
    };
    void run();
    const interval = window.setInterval(run, 15 * 60_000);
    return () => { controller.abort(); window.clearInterval(interval); };
  }, [enabled, locale, refresh, session]);

  if (!loaded) return null;
  const money = (value: number) => formatCurrency(value, locale);
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 });
  const salesChange = snapshot?.sales && snapshot.previous && snapshot.previous.netRevenueCents > 0
    ? (snapshot.sales.netRevenueCents - snapshot.previous.netRevenueCents) / snapshot.previous.netRevenueCents
    : undefined;

  return (
    <details open={enabled} className="mb-5 rounded-xl border border-neutral-200 bg-white px-4 py-3 print:hidden">
      <summary className="cursor-pointer text-sm font-semibold text-neutral-900">{copy.title}</summary>
      <label className="mt-3 flex min-h-8 items-center gap-2 text-sm text-neutral-800">
        <input type="checkbox" checked={enabled} onChange={(event) => {
          const active = event.target.checked;
          setEnabled(active);
          if (!active) { setSnapshot(undefined); setAdvice(''); setBusy(false); }
          try { if (active) localStorage.setItem(storageKey, 'on'); else localStorage.removeItem(storageKey); } catch {}
        }} />
        {copy.enable}
      </label>
      <p className="text-xs text-neutral-600">{copy.privacy}</p>
      {enabled && (
        <div className="mt-3 grid gap-3 text-sm text-neutral-800">
          {busy && <p role="status">{copy.loading}</p>}
          {error && <p role="alert" className="text-red-700">{copy.error}</p>}
          {snapshot && (
            <>
              {snapshot.sales && snapshot.previous && (
                <div>
                  <p className="font-semibold"><bdi>{snapshot.from} – {snapshot.to}</bdi></p>
                  <p>{copy.sales} · {money(snapshot.sales.netRevenueCents)} ({copy.previous} · {money(snapshot.previous.netRevenueCents)}){salesChange !== undefined && <> · <bdi>{salesChange > 0 ? '+' : ''}{percent.format(salesChange)}</bdi></>}</p>
                  <p>{copy.profit} · {money(snapshot.sales.grossProfitCents)} ({copy.previous} · {money(snapshot.previous.grossProfitCents)})</p>
                  <p>{copy.margin} · {percent.format(snapshot.sales.marginPercent / 100)}</p>
                  <p className="mt-2 font-medium">{copy.top}</p>
                  {snapshot.top?.length ? <ol className="list-decimal ps-5">{snapshot.top.map((item, index) => (
                    <li key={index}>{item.name} · {money(item.revenueCents)}</li>
                  ))}</ol> : <p>{copy.noSales}</p>}
                </div>
              )}
              {!snapshot.stores.length && <p>{copy.noStore}</p>}
              <ul className="grid gap-2 sm:grid-cols-2">
                {snapshot.stores.map((store, index) => (
                  <li key={index} className="rounded-lg bg-neutral-100 p-3">
                    <p className="font-semibold">{store.name}</p>
                    <p>{copy.out} · {store.out} · {copy.low} · {store.low}</p>
                    {store.alerts && <p>{copy.expired} · {store.alerts.expiredCount} · {copy.expiring} · {store.alerts.expiringSoonCount}</p>}
                    {store.items.length > 0 && <ul className="mt-1 list-disc ps-5">{store.items.map((item, i) => (
                      <li key={i}>{item.name} · {item.quantity} {item.unit}</li>
                    ))}</ul>}
                  </li>
                ))}
              </ul>
              <p className="whitespace-pre-wrap">{advice || (!busy ? copy.noAi : '')}</p>
            </>
          )}
          <button type="button" disabled={busy} onClick={() => setRefresh((value) => value + 1)}
            className="min-h-9 w-fit rounded-lg border border-neutral-300 px-3 font-medium disabled:opacity-50">{copy.retry}</button>
        </div>
      )}
    </details>
  );
}
