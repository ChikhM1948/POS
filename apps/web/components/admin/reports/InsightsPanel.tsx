'use client';

import { useEffect, useRef, useState } from 'react';
import type { DebtsSummaryDTO, ProfitSummaryDTO, SalesSummaryDTO, StockBalanceDTO, TopProductDTO } from '@pos-dz/shared';
import { findMentionedProducts } from '../../../lib/stock';
import { adminFetch } from '../../../lib/adminApi';
import { useTranslation } from '../../../lib/i18n/LanguageContext';

const COPY = {
  fr: {
    title: 'Assistant POS',
    label: 'Votre question',
    placeholder: 'Combien de café reste-t-il en stock ?',
    stockPrompt: 'Quels produits sont en rupture ?',
    salesPrompt: 'Quels produits se vendent le mieux ?',
    revenuePrompt: 'Comment évolue le chiffre d’affaires ?',
    send: 'Envoyer',
    reset: 'Nouvelle conversation',
    busy: 'L’assistant prépare sa réponse…',
    data: 'Les questions et les données utiles sont envoyées à DeepSeek. Connexion Internet requise.',
    stock: 'Stock',
    sales: 'Ventes',
    allStores: 'Toutes les boutiques',
    you: 'Vous',
    error: 'Réponse indisponible. Vous pouvez renvoyer la question.',
  },
  ar: {
    title: 'مساعد نقاط البيع',
    label: 'سؤالك',
    placeholder: 'كم تبقى من القهوة في المخزون؟',
    stockPrompt: 'ما المنتجات النافدة من المخزون؟',
    salesPrompt: 'ما المنتجات الأكثر مبيعًا؟',
    revenuePrompt: 'كيف تطور رقم الأعمال؟',
    send: 'إرسال',
    reset: 'محادثة جديدة',
    busy: 'المساعد يحضّر الرد…',
    data: 'تُرسل الأسئلة والبيانات اللازمة إلى DeepSeek. يلزم اتصال بالإنترنت.',
    stock: 'المخزون',
    sales: 'المبيعات',
    allStores: 'جميع المتاجر',
    you: 'أنت',
    error: 'الرد غير متاح. يمكنك إعادة إرسال السؤال.',
  },
};

interface Turn {
  question: string;
  answer?: string;
  error?: string;
  productIds?: string[];
}

interface Props {
  token: string;
  from?: string;
  to?: string;
  storeId: string;
  stockStores: { id: string; name: string }[];
  storesLoading?: boolean;
}

export function InsightsPanel({ token, from, to, storeId, stockStores, storesLoading }: Props) {
  const { locale } = useTranslation();
  const copy = COPY[locale];
  const stockOnly = !from || !to;
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const transcript = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLInputElement>(null);
  const stockScope = stockStores.length === 1 ? stockStores[0].name : stockStores.length > 1 ? copy.allStores : undefined;
  const prompts = stockOnly ? [copy.stockPrompt] : [copy.salesPrompt, copy.stockPrompt, copy.revenuePrompt];

  useEffect(() => {
    if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [turns, busy]);

  async function analyze(text: string) {
    const submitted = text.trim();
    if (busy || storesLoading || !submitted) return;
    const completed = turns.filter((turn) => turn.answer).slice(-4);
    setBusy(true);
    setQuestion('');
    composer.current?.focus();
    setTurns((current) => [...current, { question: submitted }]);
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
        return { ...summary, grossProfitCents: profit.grossProfitCents, marginPercent: profit.marginPercent };
      };
      const stockRequest = Promise.all(stockStores.map(async (store) => {
        const { balances } = await adminFetch<{ balances: StockBalanceDTO[] }>(token,
          `/stock/balances?${new URLSearchParams({ storeId: store.id })}`);
        return balances.map((balance) => ({ ...balance, store: store.name }));
      }));
      const reportsRequest = async () => {
        if (stockOnly) return null;
        const current = params(start, end);
        const [sales, previous, best, slow, mostSold, { debts }] = await Promise.all([
          period(current), period(params(start - duration, start - 1)),
          adminFetch<{ products: TopProductDTO[] }>(token, `/reports/top-products?${current}&limit=10`),
          adminFetch<{ products: TopProductDTO[] }>(token, `/reports/top-products?${current}&limit=10&order=low`),
          adminFetch<{ products: TopProductDTO[] }>(token, `/reports/top-products?${current}&limit=10&rankBy=quantity`),
          adminFetch<{ debts: DebtsSummaryDTO }>(token, '/reports/debts'),
        ]);
        return { sales, previous, best, slow, mostSold, debts };
      };
      const [reports, stockByStore] = await Promise.all([reportsRequest(), stockRequest]);
      const name = (item: TopProductDTO | StockBalanceDTO) => locale === 'ar' ? item.name.ar || item.name.fr : item.name.fr;
      const inventory = stockByStore.flat();
      const stockRow = (item: typeof inventory[number]) => ({
        name: name(item), quantity: item.quantity, threshold: item.lowStockThreshold,
        unit: item.unit, store: item.store, sellingPriceCents: item.sellingPriceCents,
      });
      const catalogById = new Map(inventory.map((item) => [item.productId, item]));
      const catalog = [...catalogById.values()];
      const sold = ({ products }: { products: TopProductDTO[] }) => products.map((item) => ({
        name: name(item), quantity: item.quantity, revenueCents: item.revenueCents, unit: catalogById.get(item.productId)?.unit,
      }));
      const mentioned = findMentionedProducts(catalog, submitted);
      const previousTurn = completed[completed.length - 1];
      const previousIds = previousTurn?.productIds?.length
        ? previousTurn.productIds
        : findMentionedProducts(catalog, previousTurn?.answer ?? '').map((item) => item.productId);
      const productIds = (mentioned.length ? mentioned.map((item) => item.productId) : previousIds).slice(0, 12);
      const matchedInventory = productIds.flatMap((productId) => inventory.filter((item) => item.productId === productId));
      const matchedSales = new Map<string, TopProductDTO>();
      if (!stockOnly && productIds.length) {
        const query = params(start, end);
        query.set('limit', '12');
        query.set('productIds', productIds.join(','));
        const { products } = await adminFetch<{ products: TopProductDTO[] }>(token, `/reports/top-products?${query}`);
        for (const product of products) matchedSales.set(product.productId, product);
      }
      const matches = productIds.flatMap((productId) => {
        const item = catalogById.get(productId);
        if (!item) return [];
        const sales = matchedSales.get(productId);
        const stores = matchedInventory.filter((balance) => balance.productId === productId);
        return [{
          name: name(item), sku: item.sku, unit: item.unit, sellingPriceCents: item.sellingPriceCents,
          quantity: stores.reduce((total, balance) => total + balance.quantity, 0),
          ...(stockOnly ? {} : { soldQuantity: sales?.quantity ?? 0, revenueCents: sales?.revenueCents ?? 0 }),
        }];
      });
      const critical = inventory.filter((item) => item.quantity <= (item.lowStockThreshold ?? 0))
        .sort((a, b) => a.quantity - b.quantity);
      const stockCounts = stockStores.length ? {
        catalogCount: catalog.length,
        lowOrOutCount: critical.length,
        outCount: inventory.filter((item) => item.quantity <= 0).length,
        stockValueCents: inventory.reduce((total, item) => total + Math.round(item.quantity * item.sellingPriceCents), 0),
      } : undefined;
      const result = await adminFetch<{ analysis: string }>(token, stockOnly ? '/stock/insights' : '/reports/insights', {
        method: 'POST',
        body: JSON.stringify({
          question: submitted, history: completed.map(({ question, answer }) => ({ question, answer })),
          locale, from, to, stockScope, salesStore: storeId ? stockScope : copy.allStores,
          stock: critical.slice(0, 12).map(stockRow), stockCounts, matches,
          matchedStock: matchedInventory.slice(0, 12).map(stockRow),
          ...(reports ? {
            sales: reports.sales, previous: reports.previous, best: sold(reports.best), slow: sold(reports.slow),
            mostSold: sold(reports.mostSold), payments: reports.sales.revenueByPaymentMethod, debts: reports.debts,
          } : {}),
        }),
      });
      setTurns((current) => [...current.slice(0, -1), { question: submitted, answer: result.analysis, productIds }]);
    } catch (err) {
      setTurns((current) => [...current.slice(0, -1), { question: submitted, error: err instanceof Error ? err.message : copy.error }]);
      setQuestion((draft) => draft || submitted);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label={copy.title} className="rounded-xl border border-neutral-200 bg-white shadow-card">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 px-4 py-3">
        <div>
          <h2 className="font-semibold text-neutral-900">{copy.title}</h2>
          <p className="text-sm text-neutral-600">
            {stockScope && <span>{copy.stock} · {stockScope}</span>}
            {!stockOnly && <span className="block">{copy.sales} · {storeId ? stockScope : copy.allStores} · <bdi>{from} – {to}</bdi></span>}
          </p>
        </div>
        {turns.length > 0 && <button type="button" disabled={busy} onClick={() => {
          setTurns([]);
          setQuestion('');
          composer.current?.focus();
        }} className="min-h-9 rounded-lg px-2 text-sm font-medium text-brand-700 hover:bg-neutral-100 disabled:opacity-50">{copy.reset}</button>}
      </header>
      {turns.length === 0 && (
        <div className="flex flex-wrap gap-2 px-4 pt-4">
          {prompts.map((prompt) => <button key={prompt} type="button" disabled={storesLoading}
            onClick={() => void analyze(prompt)}
            className="min-h-9 rounded-lg border border-neutral-300 px-3 text-start text-sm text-neutral-800 hover:bg-neutral-100 disabled:opacity-50">
            {prompt}
          </button>)}
        </div>
      )}
      <div ref={transcript} role="log" aria-label={copy.title} tabIndex={turns.length ? 0 : undefined}
        className="max-h-96 space-y-3 overflow-y-auto px-4 empty:hidden">
        {turns.map((turn, index) => (
          <div key={index} className="flex flex-col gap-2 py-2 first:pt-4">
            <p dir="auto" className="max-w-[85%] self-end break-words rounded-xl bg-brand-700 px-3 py-2 text-sm text-white">
              <span className="sr-only">{copy.you}. </span>{turn.question}
            </p>
            {turn.answer && <p dir="auto" className="max-w-[85%] self-start whitespace-pre-wrap break-words rounded-xl bg-neutral-100 px-3 py-2 text-sm leading-relaxed text-neutral-900">
              <span className="sr-only">{copy.title}. </span>{turn.answer}
            </p>}
            {turn.error && <p role="alert" className="text-sm text-red-700">{turn.error}</p>}
          </div>
        ))}
      </div>
      <div className="px-4 pb-4 pt-3">
        <p role="status" className="mb-2 text-sm text-neutral-600 empty:hidden">{busy ? copy.busy : ''}</p>
        <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void analyze(question); }}>
          <label className="min-w-0 flex-1">
            <span className="sr-only">{copy.label}</span>
            <input ref={composer} dir="auto" value={question} onChange={(event) => setQuestion(event.target.value)} maxLength={300}
              className="w-full rounded-lg border border-neutral-400 px-3 py-2 text-sm text-neutral-900" placeholder={copy.placeholder} />
          </label>
          <button className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            disabled={busy || storesLoading || !question.trim()}>{copy.send}</button>
        </form>
        <p className="mt-2 text-xs text-neutral-600">{copy.data}</p>
      </div>
    </section>
  );
}
