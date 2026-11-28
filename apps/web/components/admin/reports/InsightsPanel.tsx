'use client';

import { useState } from 'react';
import type { ProfitSummaryDTO, SalesSummaryDTO, StockBalanceDTO, TopProductDTO } from '@pos-dz/shared';
import { formatCurrency } from '../../../lib/format';
import { filterStockBalances } from '../../../lib/stock';
import { adminFetch } from '../../../lib/adminApi';
import { useTranslation } from '../../../lib/i18n/LanguageContext';

const COPY = {
  fr: {
    title: 'Analyse DeepSeek · Bêta',
    label: 'Question ou mots-clés',
    placeholder: 'Ex. café, baisse des ventes, stock faible',
    stockSummary: 'Résumer le stock',
    summary: 'Résumer les ventes et le stock',
    search: 'Rechercher et analyser',
    busy: 'Analyse en cours…',
    data: 'Les indicateurs et les noms de produits sont envoyés à DeepSeek. Connexion Internet requise.',
    stock: 'Stock actuel',
    matches: 'Produits trouvés',
    noMatches: 'Aucun produit ne correspond aux mots-clés.',
    error: 'Analyse indisponible. Réessayez.',
  },
  ar: {
    title: 'تحليل DeepSeek · تجريبي',
    label: 'سؤال أو كلمات مفتاحية',
    placeholder: 'مثال: قهوة، انخفاض المبيعات، نقص المخزون',
    stockSummary: 'تلخيص المخزون',
    summary: 'تلخيص المبيعات والمخزون',
    search: 'بحث وتحليل',
    busy: 'جارٍ التحليل…',
    data: 'تُرسل المؤشرات وأسماء المنتجات إلى DeepSeek. يلزم اتصال بالإنترنت.',
    stock: 'المخزون الحالي',
    matches: 'المنتجات المطابقة',
    noMatches: 'لا توجد منتجات تطابق الكلمات المفتاحية.',
    error: 'التحليل غير متاح. حاول مجددًا.',
  },
};

interface ProductMatch {
  name: string;
  quantity: number;
  unit: string;
  revenueCents?: number;
}

interface Props {
  token: string;
  from?: string;
  to?: string;
  storeId: string;
  stockStore?: { id: string; name: string };
}

export function InsightsPanel({ token, from, to, storeId, stockStore }: Props) {
  const { locale } = useTranslation();
  const copy = COPY[locale];
  const stockOnly = !from || !to;
  const summaryLabel = stockOnly ? copy.stockSummary : copy.summary;
  const [question, setQuestion] = useState('');
  const [matchedProducts, setMatchedProducts] = useState<ProductMatch[] | null>(null);
  const [analysis, setAnalysis] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function analyze(search: boolean) {
    if (busy) return;
    setBusy(true);
    setAnalysis('');
    setMatchedProducts(null);
    setError('');
    try {
      const start = Date.parse(`${from}T00:00:00+01:00`);
      const end = Date.parse(`${to}T23:59:59.999+01:00`);
      const duration = end - start + 1;
      const params = (a: number, b: number) => new URLSearchParams({
        from: new Date(a).toISOString(), to: new Date(b).toISOString(), ...(storeId ? { storeId } : {}),
      });
      const period = async (query: URLSearchParams) => {
        const [{ summary }, { profit }] = await Promise.all([
          adminFetch<{ summary: SalesSummaryDTO }>(token, `/reports/summary?${query}`),
          adminFetch<{ profit: ProfitSummaryDTO }>(token, `/reports/profit?${query}`),
        ]);
        return { ...summary, grossProfitCents: profit.grossProfitCents };
      };
      const stockRequest = stockStore
        ? adminFetch<{ balances: StockBalanceDTO[] }>(token, `/stock/balances?${new URLSearchParams({ storeId: stockStore.id })}`)
        : null;
      const reportsRequest = async () => {
        if (stockOnly) return null;
        const current = params(start, end);
        const [sales, previous, best, slow] = await Promise.all([
          period(current), period(params(start - duration, start - 1)),
          adminFetch<{ products: TopProductDTO[] }>(token, `/reports/top-products?${current}&limit=10`),
          adminFetch<{ products: TopProductDTO[] }>(token, `/reports/top-products?${current}&limit=10&order=low`),
        ]);
        return { sales, previous, best, slow };
      };
      const [reports, stockResponse] = await Promise.all([reportsRequest(), stockRequest]);
      const name = (item: TopProductDTO | StockBalanceDTO) => locale === 'ar' ? item.name.ar || item.name.fr : item.name.fr;
      const sold = ({ products }: { products: TopProductDTO[] }) =>
        products.map((item) => ({ name: name(item), quantity: item.quantity, revenueCents: item.revenueCents }));
      const inventory = stockResponse?.balances ?? [];
      const stockRow = (item: StockBalanceDTO) =>
        ({ name: name(item), quantity: item.quantity, threshold: item.lowStockThreshold, unit: item.unit });
      const matchedInventory = search ? filterStockBalances(inventory, question, false).slice(0, 12) : [];
      const matchedSales = new Map<string, TopProductDTO>();
      if (!stockOnly && matchedInventory.length) {
        const query = params(start, end);
        query.set('limit', '12');
        query.set('productIds', matchedInventory.map((item) => item.productId).join(','));
        const { products } = await adminFetch<{ products: TopProductDTO[] }>(token, `/reports/top-products?${query}`);
        for (const product of products) matchedSales.set(product.productId, product);
      }
      const matches = matchedInventory.map((item) => ({
        ...stockRow(item),
        ...(stockOnly ? {} : {
          soldQuantity: matchedSales.get(item.productId)?.quantity ?? 0,
          revenueCents: matchedSales.get(item.productId)?.revenueCents ?? 0,
        }),
      }));
      if (search && stockResponse) setMatchedProducts(matches);
      const critical = inventory.filter((item) => item.quantity <= (item.lowStockThreshold ?? 0))
        .sort((a, b) => a.quantity - b.quantity);
      const stockCounts = stockResponse ? {
        catalogCount: inventory.length,
        lowOrOutCount: critical.length,
        outCount: inventory.filter((item) => item.quantity <= 0).length,
      } : undefined;
      const result = await adminFetch<{ analysis: string }>(token, stockOnly ? '/stock/insights' : '/reports/insights', {
        method: 'POST',
        body: JSON.stringify({
          question: search ? question.trim() : summaryLabel, locale, from, to, stock: critical.slice(0, 12).map(stockRow), stockCounts, matches,
          ...(reports ? { sales: reports.sales, previous: reports.previous, best: sold(reports.best), slow: sold(reports.slow) } : {}),
        }),
      });
      setAnalysis(result.analysis);
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label={copy.title} className="rounded-xl bg-white p-4 shadow-card">
      <h2 className="text-sm font-semibold text-neutral-900">{copy.title}</h2>
      <p className="mt-1 text-xs text-neutral-600">{copy.data}</p>
      {stockStore && <p className="mt-1 text-xs text-neutral-600">{copy.stock} · {stockStore.name}</p>}
      <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void analyze(true); }}>
        <label className="flex min-w-48 flex-1 flex-col gap-1 text-sm font-medium text-neutral-700">
          {copy.label}
          <input value={question} onChange={(event) => setQuestion(event.target.value)} maxLength={300}
            className="rounded-lg border border-neutral-300 px-3 py-2" placeholder={copy.placeholder} />
        </label>
        <button className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
          disabled={busy || !question.trim()}>{copy.search}</button>
        <button type="button" className="rounded-lg border border-neutral-300 px-3 py-2 text-sm font-semibold disabled:opacity-50"
          disabled={busy} onClick={() => void analyze(false)}>{summaryLabel}</button>
      </form>
      <div aria-live="polite">
        {matchedProducts && (
          <div className="mt-3 text-sm text-neutral-700">
            <h3 className="font-medium">{copy.matches}</h3>
            {matchedProducts.length === 0 ? <p>{copy.noMatches}</p> : (
              <ul className="mt-1 grid gap-1">
                {matchedProducts.map((item, index) => (
                  <li key={index}>{item.name} · {item.quantity} {item.unit}
                    {item.revenueCents !== undefined && <> · {formatCurrency(item.revenueCents, locale)}</>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {busy && <p className="mt-3 text-sm text-neutral-600">{copy.busy}</p>}
        {analysis && <p className="mt-3 whitespace-pre-wrap text-sm text-neutral-800">{analysis}</p>}
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
    </section>
  );
}
