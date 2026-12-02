'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAdminAuth } from '../../../lib/adminAuth';
import { adminFetch } from '../../../lib/adminApi';
import { ProductForm } from '../../../components/admin/ProductForm';
import { useTranslation } from '../../../lib/i18n/LanguageContext';
import { formatCurrency } from '../../../lib/format';
import { IconPlus, IconSearch } from '../../../components/icons';
import type { ProductDTO, ProductInput } from '@pos-dz/shared';

export default function ProductsPage() {
  const { t, locale } = useTranslation();
  const formatDZD = (cents: number) => formatCurrency(cents, locale);
  const { session } = useAdminAuth();
  const canViewCostPrice = session ? session.role !== 'cashier' || Boolean(session.canViewPurchasePrice) : true;
  const [products, setProducts] = useState<ProductDTO[]>([]);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<ProductDTO | 'new' | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Confirmation intégrée : window.confirm() est peu fiable dans Electron (peut retourner false sans s'afficher).
  const [pending, setPending] = useState<{ kind: 'deactivate' | 'delete'; product: ProductDTO } | null>(null);

  const load = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    try {
      const { products } = await adminFetch<{ products: ProductDTO[] }>(
        session.token,
        `/products${search ? `?search=${encodeURIComponent(search)}` : ''}`,
      );
      setProducts(products);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.errorLoading'));
    } finally {
      setLoading(false);
    }
  }, [session, search]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleSubmit(input: ProductInput, initialStock?: { quantity: number; expiryDate?: string }) {
    if (!session) return;
    let productId: string | undefined;
    if (editing === 'new') {
      const { product } = await adminFetch<{ product: ProductDTO }>(session.token, '/products', { method: 'POST', body: JSON.stringify(input) });
      productId = product.id;
    } else if (editing) {
      await adminFetch(session.token, `/products/${editing.id}`, { method: 'PATCH', body: JSON.stringify(input) });
      productId = editing.id;
    }
    // Quantité saisie dans le formulaire : ajoutée au stock de la première boutique (stock initial à la création).
    if (productId && initialStock && initialStock.quantity > 0) {
      const { stores } = await adminFetch<{ stores: { id: string }[] }>(session.token, '/stores');
      if (stores[0]) {
        await adminFetch(session.token, '/stock/movements', {
          method: 'POST',
          body: JSON.stringify({
            productId,
            storeId: stores[0].id,
            type: 'adjustment',
            quantityDelta: initialStock.quantity,
            expiryDate: initialStock.expiryDate,
            note: editing === 'new' ? 'Stock initial' : 'Ajout de stock',
          }),
        });
      }
    }
    setEditing(null);
    await load();
  }

  async function handleDeactivate(product: ProductDTO) {
    if (!session) return;
    await adminFetch(session.token, `/products/${product.id}`, { method: 'DELETE' });
    await load();
  }

  async function handleDeletePermanently(product: ProductDTO) {
    if (!session) return;
    try {
      await adminFetch(session.token, `/products/${product.id}?permanent=true`, { method: 'DELETE' });
      setError(null);
      setPending(null);
      await load();
    } catch (err) {
      // 409 : le produit a un historique (ventes, documents, mouvements) — le message du serveur propose de le désactiver.
      setError(err instanceof Error ? err.message : t('common.errorLoading'));
    }
  }

  async function handleReactivate(product: ProductDTO) {
    if (!session) return;
    await adminFetch(session.token, `/products/${product.id}`, { method: 'PATCH', body: JSON.stringify({ active: true }) });
    await load();
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-3xl font-bold text-neutral-900 sm:text-4xl">{t('products.title')}</h1>
        <button
          onClick={() => setEditing('new')}
          className="flex min-h-11 items-center gap-2 rounded-lg bg-brand-700 px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-800"
        >
          <IconPlus className="h-4 w-4" />
          {t('products.newProduct')}
        </button>
      </div>

      <div className="relative w-full max-w-md">
        <IconSearch className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('products.searchPlaceholder')}
          aria-label={t('products.searchPlaceholder')}
          className="min-h-11 w-full rounded-lg border border-neutral-300 bg-white ps-10 pe-3 text-base text-neutral-900 placeholder:text-neutral-600 focus:border-brand-700"
        />
      </div>

      {editing && (
        <ProductForm
          initial={editing === 'new' ? null : editing}
          onSubmit={handleSubmit}
          onCancel={() => setEditing(null)}
          canViewCostPrice={canViewCostPrice}
          assistantToken={session?.role === 'cashier' ? undefined : session?.token}
        />
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}

      {pending && (
        <div className="fixed inset-0 z-50 flex items-center justify-center scrim p-4" onClick={() => setPending(null)}>
          <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <p className="text-sm text-neutral-800">
              {pending.kind === 'delete'
                ? t('products.confirmDeletePermanently', { name: pending.product.name.fr })
                : t('products.confirmDeactivate', { name: pending.product.name.fr })}
            </p>
            {error && <p className="mt-3 rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setPending(null)} className="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm">
                {t('common.cancel')}
              </button>
              <button
                autoFocus
                onClick={() => {
                  const { kind, product } = pending;
                  if (kind === 'delete') void handleDeletePermanently(product);
                  else {
                    setPending(null);
                    void handleDeactivate(product);
                  }
                }}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium text-white ${pending.kind === 'delete' ? 'bg-red-600 hover:bg-red-700' : 'bg-amber-600 hover:bg-amber-700'}`}
              >
                {pending.kind === 'delete' ? t('products.deletePermanently') : t('common.deactivate')}
              </button>
            </div>
          </div>
        </div>
      )}

      <div role="region" aria-label={t('products.title')} tabIndex={0} className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
        <table className="w-full text-sm">
          <thead className="border-b border-neutral-200 bg-brand-50 text-start text-xs font-medium text-brand-900">
            <tr>
              <th scope="col" className="px-4 py-3 text-start"></th>
              <th scope="col" className="px-4 py-3 text-start">{t('products.tableProduct')}</th>
              <th scope="col" className="px-4 py-3 text-start">{t('products.tableSku')}</th>
              <th scope="col" className="px-4 py-3 text-start">{t('products.tableBarcode')}</th>
              <th scope="col" className="px-4 py-3 text-start">{t('products.tableCategory')}</th>
              <th scope="col" className="px-4 py-3 text-end">{t('products.tablePrice')}</th>
              <th scope="col" className="px-4 py-3 text-start">{t('products.tableTax')}</th>
              <th scope="col" className="px-4 py-3 text-start">{t('products.tableStatus')}</th>
              <th scope="col" className="px-4 py-3 text-start"></th>
            </tr>
          </thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.id} className="border-b border-neutral-100 last:border-0 hover:bg-neutral-50">
                <td className="px-4 py-2.5">
                  <div className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-lg border border-neutral-200 bg-neutral-50">
                    {p.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={p.imageUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <span className="text-xs text-neutral-400">-</span>
                    )}
                  </div>
                </td>
                <td className="px-4 py-2.5">
                  <p className="font-medium text-neutral-900">{p.name.fr}</p>
                  {p.name.ar && (
                    <p dir="rtl" className="text-neutral-500">
                      {p.name.ar}
                    </p>
                  )}
                </td>
                <td className="px-4 py-2.5 font-mono text-xs text-neutral-500">{p.sku}</td>
                <td className="px-4 py-2.5 font-mono text-xs text-neutral-500">{p.barcode ?? '—'}</td>
                <td className="px-4 py-2.5 text-neutral-600">{p.category ?? '—'}</td>
                <td className="px-4 py-2.5 whitespace-nowrap text-end font-semibold tabular-nums text-brand-900">{formatDZD(p.sellingPriceCents)}</td>
                <td className="px-4 py-2.5 text-neutral-600">{p.taxRate}%</td>
                <td className="px-4 py-2.5">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-600">
                    <span className={`h-1.5 w-1.5 rounded-full ${p.active ? 'bg-emerald-500' : 'bg-neutral-300'}`} />
                    {p.active ? t('common.active') : t('common.inactive')}
                  </span>
                </td>
                <td className="px-4 py-2.5 text-end">
                  <button onClick={() => setEditing(p)} className="me-3 text-sm font-medium text-brand-600 hover:text-brand-700 hover:underline">
                    {t('common.edit')}
                  </button>
                  {p.active ? (
                    <button onClick={() => setPending({ kind: 'deactivate', product: p })} className="me-3 text-sm font-medium text-amber-600 hover:text-amber-700 hover:underline">
                      {t('common.deactivate')}
                    </button>
                  ) : (
                    <button onClick={() => handleReactivate(p)} className="me-3 text-sm font-medium text-emerald-600 hover:text-emerald-700 hover:underline">
                      {t('common.reactivate')}
                    </button>
                  )}
                  <button onClick={() => { setError(null); setPending({ kind: 'delete', product: p }); }} className="text-sm font-medium text-red-600 hover:text-red-700 hover:underline">
                    {t('products.deletePermanently')}
                  </button>
                </td>
              </tr>
            ))}
            {loading && products.length === 0 && (
              <tr>
                <td colSpan={9} className="px-4 py-6 text-center text-neutral-400">
                  {t('common.loading')}
                </td>
              </tr>
            )}
            {!loading && products.length === 0 && (
              <tr>
                <td colSpan={9} className="px-4 py-6 text-center text-neutral-500">
                  {t('products.empty')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
