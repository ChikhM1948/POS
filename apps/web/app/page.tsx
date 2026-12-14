'use client';

import { Service } from '../components/pos/Service';
import { Options } from '../components/pos/Options';
import { v4 as uuid } from 'uuid';
import { defaults, describe, lineKey, signature, type Settings } from '../lib/service';
import { useKitchen } from '../components/pos/useKitchen';
import { LicenseGate } from '../components/LicenseGate';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useDeviceId } from '../hooks/useDeviceId';
import { getOfflineDB, type HeldCart, type LocalProduct } from '../lib/db/offline-db';
import { SyncEngine } from '../lib/sync/sync-engine';
import { LOCAL_MODE } from '../lib/localMode';
import { LoginForm, type Session } from '../components/pos/LoginForm';
import { PurchasePrice } from '../components/pos/PurchasePrice';
import { ProductName } from '../components/pos/ProductName';
import { AccountSettingsDialog } from '../components/AccountSettingsForm';
import { OfflineBanner } from '../components/pos/OfflineBanner';
import { SaleCheckout, type SaleCheckoutHandle } from '../components/pos/SaleCheckout';
import { HeldCartsModal } from '../components/pos/HeldCartsModal';
import { daysUntilExpiry, EXPIRY_WARNING_DAYS } from '../lib/expiry';
import { WeightModal } from '../components/pos/WeightModal';
import { effectivePriceCents, isPromoActive, lineTotalCents, parseScaleBarcode, roundQty } from '../lib/pricing';
import { DiscountEditor } from '../components/pos/DiscountEditor';
import { Receipt, type CompletedSale } from '../components/pos/Receipt';
import { BrandMark } from '../components/BrandMark';
import { clearSession, loadSession, purchasePriceCacheScope, saveSession } from '../lib/session';
import { useBranding, useLoadBranding } from '../lib/branding';
import { LanguageSwitcher } from '../components/LanguageSwitcher';
import { useTranslation } from '../lib/i18n/LanguageContext';
import { formatCurrency } from '../lib/format';
import { IconBarcode, IconCart, IconLogout, IconMinus, IconPlus, IconTrash, IconX } from '../components/icons';
import type { SaleLine } from '@pos-dz/shared';

// Valeurs internes fixes (pas des libellés affichés) : ALL_CATEGORIES sert de sentinelle pour "pas
// de filtre" et UNCATEGORIZED regroupe les produits sans catégorie — voir t('pos.categoryAll'/'pos.categoryOther')
// pour leur affichage traduit.
const ALL_CATEGORIES = '__all__';
const UNCATEGORIZED = '__uncategorized__';
const OPEN_MODAL = 'dialog[open], .fixed.inset-0.z-50';
const EMPTY_PRODUCTS: LocalProduct[] = [];

export default function PosPage() {
  const { t, locale } = useTranslation();
  const formatDZD = (cents: number) => formatCurrency(cents, locale);
  const deviceId = useDeviceId();
  const [session, setSessionState] = useState<Session | null>(null);
  const [sessionRestored, setSessionRestored] = useState(false);
  const setSession = useCallback((s: Session | null) => {
    setSessionState(s);
    if (LOCAL_MODE) return; // le poste bureau garde sa connexion PIN à chaque prise de service
    if (s) saveSession(s);
    else clearSession();
  }, []);
  // Reprend la session du caissier après rechargement (utile hors-ligne, où la reconnexion est impossible).
  useEffect(() => {
    if (!LOCAL_MODE) setSessionState(loadSession());
    setSessionRestored(true);
  }, []);
  const [cart, setCart] = useState<SaleLine[]>([]);
  const [clearedCart, setClearedCart] = useState<SaleLine[] | null>(null);
  const [catalogSync, setCatalogSync] = useState<{ session: Session; success: boolean } | null>(null);
  const [lastSale, setLastSale] = useState<CompletedSale | null>(null);
  const [selectedCategory, setSelectedCategory] = useState(ALL_CATEGORIES);
  const [query, setQuery] = useState('');
  const [scanFeedback, setScanFeedback] = useState<string | null>(null);
  const scanInputRef = useRef<HTMLInputElement>(null);
  const checkoutRef = useRef<SaleCheckoutHandle>(null);
  const cartListRef = useRef<HTMLUListElement>(null);
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const [discountTrigger, setDiscountTrigger] = useState({ productId: '', n: 0 });
  const [showHeld, setShowHeld] = useState(false);
  const [weighTarget, setWeighTarget] = useState<{ product: LocalProduct; replace: boolean } | null>(null);
  const [showLegend, setShowLegend] = useState(true);
  const [showAccountSettings, setShowAccountSettings] = useState(false);

  useLoadBranding(session?.token);
  const { branding } = useBranding();
  const tenantBranding = useMemo(
    () => ({ nameFr: branding.name || 'Épicerie Demo', logoUrl: branding.logoUrl, footer: t('pos.demoFooter') }),
    [branding.name, branding.logoUrl, t],
  );

  const db = useMemo(() => (deviceId ? getOfflineDB(deviceId) : null), [deviceId]);

  useEffect(() => {
    if (!db || !deviceId || !session || !(session.syncEnabled || LOCAL_MODE)) return;
    const engine = new SyncEngine(db, session.tenantId, deviceId, session.token, purchasePriceCacheScope(session), (success) => {
      setCatalogSync({ session, success });
    });
    engine.start();
    return () => engine.stop();
  }, [db, deviceId, session]);

  const kitchen = useKitchen(session ? `mode:${session.tenantId}:${session.storeId}` : '', locale === 'ar', session?.cashierName ?? '', lastSale?.lines ?? cart, db);
  const [serviceOpen,setServiceOpen] = useState(false);
  const [options,setOptions] = useState<SaleLine | null>(null);
  const serviceKey = 'service:' + kitchen.scope;
  const settings = useLiveQuery(async () => {
    const saved = await db?.meta.get(serviceKey);
    return saved ? JSON.parse(saved.value) as Settings : defaults;
  }, [db,serviceKey]);
  async function saveSettings(patch: Partial<Settings>) {
    if (!db) return;
    await db.transaction('rw',db.meta,async()=>{
      const row=await db.meta.get(serviceKey);
      await db.meta.put({key:serviceKey,value:JSON.stringify({...defaults,...(row && JSON.parse(row.value)),...patch})});
    });
  }

  const heldCount = useLiveQuery(() => (db ? db.heldCarts.filter(c=>!c.kitchen?.scope || c.kitchen.scope===kitchen.scope).count() : Promise.resolve(0)), [db,kitchen.scope]) ?? 0;
  const catalog = useLiveQuery(async () => {
    if (!db) return;
    try {
      return { products: await db.products.toArray() };
    } catch {
      return { error: true };
    }
  }, [db]);
  const products = catalog?.products ?? EMPTY_PRODUCTS;
  const syncResult = catalogSync?.session === session ? catalogSync?.success : undefined;
  const catalogMessage = !catalog ? t('common.loading')
    : catalog.error ? t('pos.catalogReadFailed')
    : products.length > 0 ? t('pos.noSearchResults')
    : (session?.syncEnabled || LOCAL_MODE) && syncResult !== true
      ? t(syncResult === false ? 'pos.catalogSyncFailed' : 'pos.catalogSyncing')
      : t('pos.noProductsSynced');
  const showProductCount = !!catalog && !catalog.error &&
    (products.length > 0 || !(session?.syncEnabled || LOCAL_MODE) || syncResult === true);
  const priceScope = useLiveQuery(() => db?.meta.get('purchasePriceScope'), [db]);
  const canViewPurchasePrice = session?.canViewPurchasePrice === true && priceScope?.value === purchasePriceCacheScope(session);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) set.add(p.category?.trim() || UNCATEGORIZED);
    return [ALL_CATEGORIES, ...Array.from(set).sort((a, b) => a.localeCompare(b, locale))];
  }, [products]);

  // Douchette code-barres (émulation clavier) : les chiffres sont lus via `event.code` (touche physique)
  // car sur un clavier AZERTY/arabe `event.key` donne « &é"' » ou des lettres arabes ; et si le
  // champ a perdu le focus (clic sur un produit, fermeture d'un modal) la saisie est redirigée vers lui.
  useEffect(() => {
    if (!session) return;
    function onKeyDown(e: KeyboardEvent) {
      const input = scanInputRef.current;
      if (!input || e.ctrlKey || e.altKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      const typingElsewhere = target && target !== input && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
      if (typingElsewhere || document.querySelector(OPEN_MODAL)) return;
      const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1];
      if (!digit && !(e.key.length === 1 && target !== input)) return;
      if (digit) {
        e.preventDefault();
        input.focus();
        setQuery((q) => q + digit);
      } else {
        input.focus(); // la touche est alors tapée normalement dans le champ
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [session]);

  const filteredProducts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter((p) => {
      const category = p.category?.trim() || UNCATEGORIZED;
      if (selectedCategory !== ALL_CATEGORIES && category !== selectedCategory) return false;
      if (!q) return true;
      return (
        p.nameFr.toLowerCase().includes(q) ||
        (p.nameAr ?? '').includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode ?? '').includes(q)
      );
    });
  }, [products, selectedCategory, query]);

  function flash(message: string) {
    setScanFeedback(message);
    setTimeout(() => setScanFeedback(null), 3500);
  }

  function addToCart(product: LocalProduct, weightQty?: number) {
    // Produit au poids : on demande la pesée (sauf si le code-barres balance l'a déjà donnée).
    if (product.soldByWeight && weightQty === undefined) {
      setWeighTarget({ product, replace: false });
      return;
    }
    setClearedCart(null);
    const addQty = weightQty ?? 1;
    const unitPriceCents = effectivePriceCents(product);
    setSelectedLineId(product.id);
    if (product.nearestExpiry && daysUntilExpiry(product.nearestExpiry) < 0) {
      flash(t('expiry.expiredWarning', { name: product.nameFr }));
    }
    setCart((prev) => {
      const existing = prev.find((l) => lineKey(l) === product.id);
      if (existing) {
        return prev.map((l) => {
          if (lineKey(l) !== product.id) return l;
          const quantity = roundQty(l.quantity + addQty);
          return { ...l, quantity, lineTotalCents: lineTotalCents(l.unitPriceCents, quantity, l.discountCents) };
        });
      }
      const line: SaleLine = {
        productId: product.id,
        name: { fr: product.nameFr, ar: product.nameAr },
        quantity: addQty,
        unitPriceCents,
        costPriceCents: product.costPriceCents,
        taxRate: product.taxRate,
        discountCents: 0,
        lineTotalCents: lineTotalCents(unitPriceCents, addQty, 0),
      };
      return [...prev, line];
    });
  }

  /** Remplace la quantité (pesée) d'une ligne au poids. */
  function setLineQuantity(product: LocalProduct, quantity: number) {
    setCart((prev) => prev.map((l) => (lineKey(l) === product.id ? { ...l, quantity, lineTotalCents: lineTotalCents(l.unitPriceCents, quantity, l.discountCents) } : l)));
  }

  function changeQuantity(productId: string, delta: number) {
    setCart((prev) =>
      prev
        .map((l) =>
          lineKey(l) === productId
            ? { ...l, quantity: l.quantity + delta, lineTotalCents: lineTotalCents(l.unitPriceCents, l.quantity + delta, l.discountCents) }
            : l,
        )
        .filter((l) => l.quantity > 0),
    );
  }

  function removeLine(productId: string) {
    setCart((prev) => prev.filter((l) => lineKey(l) !== productId));
  }

  function applyDiscount(productId: string, discountCents: number) {
    setCart((prev) =>
      prev.map((l) => (lineKey(l) === productId ? { ...l, discountCents, lineTotalCents: lineTotalCents(l.unitPriceCents, l.quantity, discountCents) } : l)),
    );
  }

  function handleScanSubmit(e: React.FormEvent) {
    e.preventDefault();
    const value = query.trim();
    if (!value) return;
    const scale = parseScaleBarcode(value, products);
    if (scale) {
      addToCart(scale.product, scale.quantity);
      setQuery('');
      setScanFeedback(null);
      scanInputRef.current?.focus();
      return;
    }
    const match = products.find((p) => p.barcode === value || p.sku.toLowerCase() === value.toLowerCase());
    if (match) {
      addToCart(match);
      setQuery('');
      setScanFeedback(null);
    } else {
      setScanFeedback(t('pos.noProductFound', { value }));
      setTimeout(() => setScanFeedback(null), 2000);
    }
    scanInputRef.current?.focus();
  }

  /** Suspend la vente en cours (le client va chercher un autre article) : persistée localement, reprise à tout moment. */
  const holdCurrentCart = useCallback(async () => {
    if (!db || cart.length === 0) return;
    await db.heldCarts.add({ kitchen: kitchen.order, lines: cart, heldAt: new Date().toISOString() });
    kitchen.restore();
    setCart([]);
    setQuery('');
    scanInputRef.current?.focus();
  }, [db, cart, kitchen.order]);

  async function resumeCart(held: HeldCart) {
    if (!db) return;
    // Un panier déjà en cours n'est jamais perdu : il passe lui-même en attente (échange).
    const current = cart;
    await db.transaction('rw', db.heldCarts, async () => {
      if (!await db.heldCarts.get(held.id!)) throw new Error('Table indisponible');
      await db.heldCarts.delete(held.id!);
      if (current.length > 0) await db.heldCarts.add({ kitchen: kitchen.order, lines: current, heldAt: new Date().toISOString() });
    });
    if (current.length > 0) flash(t('hold.swapped'));
    setClearedCart(null);
    kitchen.restore(held.kitchen);
    setCart(held.lines);
    setSelectedLineId(held.lines.length ? lineKey(held.lines[held.lines.length - 1]) : null);
    setShowHeld(false);
    scanInputRef.current?.focus();
  }

  async function mergeTable(held: HeldCart) {
    if (!db || !held.kitchen) return;
    const a=kitchen.order;
    const b=held.kitchen;
    const bothSent=kitchen.sent && b.sent===signature(b,held.lines);
    if ((a.id || b.id) && !bothSent) {
      alert(locale==='ar'?'أرسل الطلبين قبل الدمج':'Envoyez les deux commandes avant de les fusionner.');
      return;
    }
    const combined=[...cart];
    for (const item of held.lines) {
      const existing=combined.find(l=>lineKey(l)===lineKey(item));
      if (!existing) combined.push(item);
      else if (existing.unitPriceCents===item.unitPriceCents) {
        const quantity=roundQty(existing.quantity+item.quantity);
        const discountCents=existing.discountCents+item.discountCents;
        combined[combined.indexOf(existing)]={...existing,quantity,discountCents,lineTotalCents:lineTotalCents(item.unitPriceCents,quantity,discountCents)};
      } else combined.push({...item,optionId:uuid()});
    }
    const merged={...a,table:a.table??b.table,service:0,label:[a.label,b.label,b.id && '#'+b.id].filter(Boolean).join(' · ')};
    if (bothSent) merged.sent=signature(merged,combined);
    await db.transaction('rw',db.heldCarts,async()=>{
      if (!await db.heldCarts.get(held.id!)) throw new Error('Table indisponible');
      await db.heldCarts.delete(held.id!);
    });
    kitchen.restore(merged);
    setCart(combined);
    setClearedCart(null);
  }

  const activeLineId = cart.some((l) => lineKey(l) === selectedLineId) ? selectedLineId : cart.length ? lineKey(cart[cart.length - 1]) : null;

  const cartQuantities = useMemo(() => cart.reduce((counts,line)=>counts.set(line.productId,(counts.get(line.productId)??0)+line.quantity),new Map<string,number>()), [cart]);

  useEffect(() => {
    const list = cartListRef.current;
    const row = list?.querySelector<HTMLElement>('[data-active="true"]');
    const scroller = list?.parentElement;
    // Only scroll the desktop cart pane; keep the catalogue in view on small screens.
    if (!row || !scroller || !window.matchMedia('(min-width: 1024px)').matches) return;
    const bounds = scroller.getBoundingClientRect();
    const item = row.getBoundingClientRect();
    if (item.top < bounds.top) scroller.scrollTop += item.top - bounds.top;
    else if (item.bottom > bounds.bottom) scroller.scrollTop += Math.min(item.bottom - bounds.bottom, item.top - bounds.top);
  }, [activeLineId, cart.length]);

  const [clearedKitchen, setClearedKitchen] = useState<typeof kitchen.order>();
  const clearCart = useCallback(() => {
    if (cart.length === 0) return;
    setClearedKitchen(kitchen.order);
    kitchen.restore();
    setClearedCart(cart);
    setCart([]);
    scanInputRef.current?.focus();
  }, [cart, kitchen.order]);

  useEffect(() => {
    if (!clearedCart) return;
    const timer = setTimeout(() => setClearedCart(null), 10_000);
    return () => clearTimeout(timer);
  }, [clearedCart]);

  // Mode clavier : F1 scan · F2 espèces · F3 CIB · F4 crédit · F5 attente · F6 paniers en attente ·
  // F7 remise · F8 vider · ↑/↓ ligne · +/− quantité · Suppr retirer (champ de saisie vide).
  // Ignoré quand un modal est ouvert (chacun gère ses propres touches).
  useEffect(() => {
    if (!session) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.ctrlKey || e.altKey || e.metaKey || document.querySelector(OPEN_MODAL)) return;
      const input = scanInputRef.current;
      const target = e.target as HTMLElement | null;
      const typingElsewhere = !!target && target !== input && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);

      const fKey: Record<string, () => void> = {
        F1: () => input?.focus(),
        F2: () => checkoutRef.current?.payCash(),
        F3: () => checkoutRef.current?.payCib(),
        F4: () => checkoutRef.current?.payCredit(),
        F5: () => void holdCurrentCart(),
        F6: () => setShowHeld(true),
        F7: () => activeLineId && setDiscountTrigger((d) => ({ productId: activeLineId, n: d.n + 1 })),
        F8: clearCart,
      };
      if (fKey[e.key]) {
        if (typingElsewhere && e.key !== 'F1') return;
        e.preventDefault();
        fKey[e.key]();
        return;
      }

      if (typingElsewhere || (input && input.value !== '')) return; // le champ de scan sert d'abord à saisir
      if (cart.length === 0 || !activeLineId) return;
      const i = cart.findIndex((l) => lineKey(l) === activeLineId);
      if (e.key === 'ArrowDown') setSelectedLineId(lineKey(cart[Math.min(i + 1, cart.length - 1)]));
      else if (e.key === 'ArrowUp') setSelectedLineId(lineKey(cart[Math.max(i - 1, 0)]));
      else if (e.key === '+' || e.key === 'Add') changeQuantity(activeLineId, 1);
      else if (e.key === '-' || e.key === 'Subtract') changeQuantity(activeLineId, -1);
      else if (e.key === 'Delete') removeLine(activeLineId);
      else return;
      e.preventDefault();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, cart, activeLineId, holdCurrentCart, clearCart]);

  function handleSaleComplete(sale: CompletedSale) {
    void kitchen.send(sale.number);
    setLastSale(sale);
    setCart([]);
    setQuery('');
  }

  if (!sessionRestored) return null;

  if (!session) {
    return <LoginForm onLogin={setSession} />;
  }

  return (
    <div className="flex min-h-dvh flex-col bg-neutral-50 lg:h-dvh lg:overflow-hidden">
      {kitchen.busy && <div className="fixed inset-0 z-50 cursor-wait bg-black/10" />}
      <OfflineBanner localMode={LOCAL_MODE || !session.syncEnabled} />
      <LicenseGate token={session.token} tenantId={session.tenantId} canActivate={false} />
      <header className="relative z-10 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-neutral-200 bg-white px-4 py-2.5 lg:px-6">
        <div className="flex items-center gap-3">
          <BrandMark size={40} />
          <div>
            <h1 className="font-display text-xl font-bold leading-tight text-neutral-900">{t('pos.title')}</h1>
            <p className="text-xs text-neutral-500">{session.cashierName}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1 text-sm sm:gap-2">
          <button
            onClick={() => setShowHeld(true)}
            className="flex items-center gap-1.5 min-h-11 rounded-lg px-3 text-sm font-semibold text-neutral-700 transition hover:bg-brand-50 hover:text-brand-800"
          >
            {t('hold.title')}
            {heldCount > 0 && <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-amber-800">{heldCount}</span>}
            <kbd className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] font-semibold text-neutral-500">F6</kbd>
          </button>
          {kitchen.selector}
          {kitchen.enabled && <button disabled={!settings} onClick={()=>setServiceOpen(true)} className="min-h-11 rounded-lg bg-brand-700 px-4 font-bold text-white">
            {locale==='ar'?'القاعة والمطبخ':'Salle & cuisine'}
          </button>}
          <LanguageSwitcher />
          <button onClick={() => setShowAccountSettings(true)} className="min-h-11 rounded-lg px-3 text-sm font-semibold text-neutral-700 hover:bg-brand-50">
            {t('settings.title')}
          </button>
          <a
            href="/admin"
            className="rounded-xl px-4 py-3 text-base font-semibold text-neutral-700 transition hover:bg-brand-50 hover:text-brand-800"
          >
            {t('pos.backoffice')}
          </a>
          <button
            onClick={async () => { if (kitchen.enabled && cart.length) await holdCurrentCart(); setClearedCart(null); setSession(null); }}
            className="flex items-center gap-1.5 rounded-xl px-4 py-3 text-base font-semibold text-neutral-700 transition hover:bg-brand-50 hover:text-brand-800"
          >
            <IconLogout className="h-4 w-4" />
            {t('pos.logout')}
          </button>
        </div>
      </header>

      <main className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(380px,42%)] lg:overflow-hidden xl:grid-cols-[minmax(0,1fr)_460px] 2xl:grid-cols-[minmax(0,1fr)_500px]">
        <section aria-label={t('pos.searchPlaceholder')} className="flex min-h-0 min-w-0 flex-col lg:overflow-hidden">
          <div className="relative z-[1] flex shrink-0 flex-col gap-2 border-b border-neutral-200 bg-white px-4 pt-4 lg:px-6 lg:pt-5">
            <form onSubmit={handleScanSubmit} className="relative">
              <IconBarcode className="pointer-events-none absolute start-5 top-1/2 h-6 w-6 -translate-y-1/2 text-brand-500" />
              <input
                ref={scanInputRef}
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('pos.searchPlaceholder')}
                aria-label={t('pos.searchPlaceholder')}
                className="w-full rounded-xl border border-brand-300 bg-brand-50/60 py-3.5 ps-14 pe-14 text-base text-neutral-900 placeholder:text-neutral-600 focus:border-brand-700 focus:bg-white"
              />
              {!query && (
                <kbd aria-hidden className="pointer-events-none absolute end-3 top-1/2 hidden -translate-y-1/2 rounded border border-brand-200 bg-white px-2 py-1 text-xs font-semibold text-brand-800 sm:block">F1</kbd>
              )}
              {query && (
                <button type="button" onClick={() => { setQuery(''); setScanFeedback(null); scanInputRef.current?.focus(); }} aria-label={t('pos.clearSearch')} className="absolute end-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-xl text-neutral-500 hover:bg-neutral-100">
                  <IconX className="h-5 w-5" />
                </button>
              )}
            </form>
            {scanFeedback && <p role="status" className="text-sm font-medium text-red-600">{scanFeedback}</p>}
            <div className="flex gap-1 overflow-x-auto px-1 pt-1 scrollbar-thin">
              {categories.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setSelectedCategory(cat)}
                  aria-pressed={selectedCategory === cat}
                  className={`min-h-11 shrink-0 rounded-t-md border-b-2 px-3 text-sm font-semibold transition-colors ${
                    selectedCategory === cat
                      ? 'border-brand-700 bg-brand-50 text-brand-800'
                      : 'border-transparent text-neutral-700 hover:bg-brand-50'
                  }`}
                >
                  {cat === ALL_CATEGORIES ? t('pos.categoryAll') : cat === UNCATEGORIZED ? t('pos.categoryOther') : cat}
                </button>
              ))}
            </div>
          </div>

          <div className="max-h-[55dvh] min-h-0 flex-1 overflow-y-auto bg-neutral-100 p-4 scrollbar-thin lg:max-h-none lg:px-6 lg:py-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm text-neutral-600">
              {showProductCount && <p role="status">{t('pos.results', { n: filteredProducts.length })}</p>}
              {(query || selectedCategory !== ALL_CATEGORIES) && (
                <button onClick={() => { setQuery(''); setSelectedCategory(ALL_CATEGORIES); setScanFeedback(null); scanInputRef.current?.focus(); }} className="min-h-11 rounded-lg px-2 font-semibold text-brand-700 hover:bg-brand-50">{t('pos.resetFilters')}</button>
              )}
            </div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,154px),1fr))] items-stretch gap-3">
              {filteredProducts.map((product) => (
                <button
                  key={product.id}
                  onClick={() => addToCart(product)}
                  aria-label={t('pos.addProduct', { name: locale === 'ar' ? product.nameAr || product.nameFr : product.nameFr })}
                  className={`group flex min-w-0 flex-col rounded-xl border text-start transition-colors hover:border-brand-500 focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2 ${cartQuantities.has(product.id) ? 'border-brand-600 bg-brand-50/40' : 'border-neutral-200 bg-white'}`}
                >
                  {product.imageUrl && (
                    <div className="flex h-28 w-full shrink-0 items-center justify-center overflow-hidden rounded-t-xl border-b border-neutral-100 bg-neutral-50 p-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={product.imageUrl} alt="" className="h-full w-full object-contain" loading="lazy" />
                    </div>
                  )}
                  <div className="flex w-full min-w-0 flex-1 flex-col gap-1.5 p-3">
                    {product.category && (
                      <span className="max-w-full text-xs font-medium text-neutral-600 [overflow-wrap:anywhere]">
                        {product.category}
                      </span>
                    )}
                    <ProductName nameFr={product.nameFr} nameAr={product.nameAr} locale={locale} />
                    <ExpiryBadge nearestExpiry={product.nearestExpiry} />
                    <div className="mt-auto flex items-end justify-between gap-2 border-t border-neutral-200 pt-2">
                      <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 font-display text-lg font-bold tabular-nums text-brand-800 [overflow-wrap:anywhere]">
                        {formatDZD(effectivePriceCents(product))}
                        {product.soldByWeight && <span className="text-xs font-normal text-neutral-500">/ {product.unit}</span>}
                        {isPromoActive(product) && (
                          <>
                            <span className="text-xs font-normal text-neutral-600 line-through">{formatDZD(product.sellingPriceCents)}</span>
                            <span className="rounded bg-red-100 px-1.5 py-0.5 text-xs font-semibold text-red-700">{t('pos.promoBadge')}</span>
                          </>
                        )}
                      </p>
                      <IconPlus aria-hidden className="h-5 w-5 shrink-0 text-brand-700 group-hover:text-brand-900" />
                    </div>
                    {cartQuantities.has(product.id) && <span className="text-xs font-semibold text-brand-700">{t('pos.inCart', { n: cartQuantities.get(product.id)! })}{product.soldByWeight ? ` · ${product.unit}` : ''}</span>}
                    <PurchasePrice allowed={canViewPurchasePrice} cents={product.costPriceCents} locale={locale} unit={product.soldByWeight ? product.unit : undefined} />
                  </div>
                </button>
              ))}
              {filteredProducts.length === 0 && (
                <p role="status" className="col-span-full rounded-xl border border-dashed border-neutral-300 bg-white p-6 text-center text-sm text-neutral-500">
                  {catalogMessage}
                </p>
              )}
            </div>
          </div>
        </section>

        <section aria-labelledby="cart-title" className="flex min-h-0 min-w-0 flex-col border-t border-neutral-200 bg-white lg:overflow-y-auto lg:border-s lg:border-t-0">
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-neutral-200 px-4 py-3 lg:px-5">
            <IconCart className="h-5 w-5 text-brand-600" />
            <h2 id="cart-title" className="font-display text-lg font-bold text-neutral-900">
              {t('pos.cart.title')}
            </h2>
            {cart.length > 0 && (
              <span className="rounded-md bg-neutral-100 px-2 py-0.5 text-xs font-medium tabular-nums text-neutral-700">
                {t('pos.cart.productCount', { n: cart.length })}
              </span>
            )}
            {cart.length > 0 && (
              <div className="ms-auto flex items-center gap-1">
                <button
                  onClick={() => void holdCurrentCart()}
                  className="rounded-lg px-3 py-2 text-sm font-semibold text-neutral-600 transition hover:bg-amber-50 hover:text-amber-700"
                >
                  {t('hold.button')} <kbd className="ms-1 rounded bg-neutral-100 px-1 text-[10px]">F5</kbd>
                </button>
                <button
                  onClick={clearCart}
                  className="rounded-lg px-3 py-2 text-sm font-semibold text-neutral-600 transition hover:bg-red-50 hover:text-red-600"
                >
                  {t('pos.cart.clear')} <kbd className="ms-1 rounded bg-neutral-100 px-1 text-[10px]">F8</kbd>
                </button>
              </div>
            )}
          </div>

          {clearedCart && cart.length === 0 && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-neutral-200 bg-brand-50 px-4 py-2">
              <span role="status" className="text-sm text-neutral-800">{t('pos.cart.cleared')}</span>
              <button
                onClick={() => {
                  kitchen.restore(clearedKitchen);
                  setCart(clearedCart);
                  setClearedCart(null);
                  scanInputRef.current?.focus();
                }}
                className="min-h-11 rounded-lg px-2 text-sm font-semibold text-brand-800 hover:bg-brand-100"
              >
                {t('pos.cart.undoClear')}
              </button>
            </div>
          )}

          <div className={`flex-1 lg:overflow-y-auto scrollbar-thin ${kitchen.enabled ? "min-h-32" : "min-h-0"}`}>
            {cart.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
                <IconCart aria-hidden className="h-10 w-10 text-brand-600" />
                <p className="max-w-[18rem] text-base text-neutral-500">{t('pos.cart.empty')}</p>
              </div>
            ) : (
              <ul ref={cartListRef} className="divide-y divide-neutral-200">
                {cart.map((line) => {
                  const product = products.find((p) => p.id === line.productId);
                  return (
                  <li
                    key={`${lineKey(line)}-${line.variantSku ?? ''}`}
                    data-active={lineKey(line) === activeLineId}
                    onClick={() => setSelectedLineId(lineKey(line))}
                    onFocus={() => setSelectedLineId(lineKey(line))}
                    className={`relative border-s-4 px-3 py-4 ${lineKey(line) === activeLineId ? 'border-brand-500 bg-brand-50/60' : 'border-transparent'}`}
                  >
                    <div className="flex items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <ProductName nameFr={line.name.fr} nameAr={line.name.ar} locale={locale} />
                        {kitchen.enabled && !product?.soldByWeight && !line.optionId && <button className="mt-1 rounded-lg bg-brand-50 px-2 py-1 text-sm font-semibold text-brand-800" onClick={()=>setOptions(line)}>
                          + {locale==='ar'?'خيارات وإضافات':'Options et extras'}
                        </button>}
                        {product?.sku && <p dir="auto" className="mt-1 text-xs text-neutral-500 [overflow-wrap:anywhere]">{product.sku}</p>}
                        <p className="mt-1 text-sm text-neutral-600">
                          {formatDZD(line.unitPriceCents)} {product?.soldByWeight ? `/ ${product.unit}` : t('pos.cart.perUnit')}
                        </p>
                        <PurchasePrice allowed={canViewPurchasePrice} cents={product?.costPriceCents} locale={locale} unit={product?.soldByWeight ? product.unit : undefined} />
                      </div>
                      <button
                        onClick={(e) => { e.stopPropagation(); removeLine(lineKey(line)); }}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-neutral-500 transition hover:bg-red-50 hover:text-red-600"
                        aria-label={`${t('pos.cart.remove')} : ${locale === 'ar' ? line.name.ar || line.name.fr : line.name.fr}`}
                      >
                        <IconTrash className="h-5 w-5" />
                      </button>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex min-w-0 flex-wrap items-center gap-3">
                        {product?.soldByWeight ? (
                          <button
                            onClick={() => setWeighTarget({ product, replace: true })}
                            className="min-h-11 rounded-xl border border-brand-200 bg-white px-3 py-2 text-sm font-semibold tabular-nums text-brand-800 transition hover:bg-brand-100"
                          >
                            {line.quantity.toFixed(3)} {product.unit}
                          </button>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() => changeQuantity(lineKey(line), -1)}
                              className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-50 text-brand-700 transition hover:bg-brand-100"
                              aria-label={t('pos.cart.decrease')}
                            >
                              <IconMinus className="h-5 w-5" />
                            </button>
                            <span className="min-w-8 text-center text-lg font-bold tabular-nums text-neutral-900">{line.quantity}</span>
                            <button
                              onClick={() => changeQuantity(lineKey(line), 1)}
                              className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-50 text-brand-700 transition hover:bg-brand-100"
                              aria-label={t('pos.cart.increase')}
                            >
                              <IconPlus className="h-5 w-5" />
                            </button>
                          </div>
                        )}
                        <DiscountEditor
                          quantity={line.quantity}
                          unitPriceCents={line.unitPriceCents}
                          minSellingPriceCents={product?.minSellingPriceCents}
                          discountCents={line.discountCents}
                          onApply={(discountCents) => applyDiscount(lineKey(line), discountCents)}
                          openSignal={discountTrigger.productId === lineKey(line) ? discountTrigger.n : 0}
                        />
                      </div>
                      <span className="ms-auto text-end text-lg font-bold tabular-nums text-brand-800">{formatDZD(line.lineTotalCents)}</span>
                    </div>
                  </li>
                  );
                })}
              </ul>
            )}
          </div>

          {!lastSale && kitchen.enabled && <button onClick={()=>setServiceOpen(true)} className="truncate bg-brand-50 px-3 py-1 text-start text-sm font-semibold text-brand-800">
            {describe(kitchen.order,locale==='ar')} ↗
          </button>}
          {!lastSale && kitchen.controls}
          {(!kitchen.enabled || settings) && <SaleCheckout
            dining={kitchen.enabled ? kitchen.order : undefined}
            recipes={kitchen.enabled ? settings?.recipes : undefined}
            ref={checkoutRef}
            deviceId={deviceId!}
            storeId={session.storeId}
            storeCode="ALG01"
            registerId="R1"
            cashierId={session.cashierId}
            cartLines={cart}
            tenantBranding={tenantBranding}
            onSaleComplete={handleSaleComplete}
          />}
        </section>
      </main>

      {showLegend && (
        <footer className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-neutral-200 bg-white px-4 py-2 text-xs text-neutral-600 lg:px-6">
          {([
            ['F1', 'shortcuts.scan'], ['F2', 'shortcuts.cash'], ['F3', 'shortcuts.cib'], ['F4', 'shortcuts.credit'],
            ['F5', 'shortcuts.hold'], ['F6', 'shortcuts.recall'], ['F7', 'shortcuts.discount'], ['F8', 'shortcuts.clear'],
            ['↑↓', 'shortcuts.select'], ['+ −', 'shortcuts.qty'], ['Suppr', 'shortcuts.remove'],
          ] as const).map(([key, label]) => (
            <span key={key} className="flex items-center gap-1">
              <kbd className="rounded border border-neutral-200 bg-neutral-50 px-1.5 py-0.5 font-semibold text-neutral-700">{key}</kbd>
              {t(label)}
            </span>
          ))}
          <span className="ms-auto text-neutral-400">Developed by DevLab</span>
          <button onClick={() => setShowLegend(false)} className="grid h-6 w-6 place-items-center rounded text-base text-neutral-600 hover:bg-neutral-100" aria-label={t('shortcuts.toggle')}>
            ×
          </button>
        </footer>
      )}
      {!showLegend && (
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-neutral-200 bg-white px-4 py-1 text-xs text-neutral-600 lg:px-6">
          <span>Developed by DevLab</span>
          <button onClick={() => setShowLegend(true)} className="min-h-8 rounded-md px-2 font-semibold hover:bg-brand-50 hover:text-brand-800">
            {t('shortcuts.title')}
          </button>
        </footer>
      )}

      {showHeld && db && (
        <HeldCartsModal
          scope={kitchen.scope}
          db={db}
          onResume={(c) => void resumeCart(c)}
          onClose={() => {
            setShowHeld(false);
            scanInputRef.current?.focus();
          }}
        />
      )}

      {serviceOpen && settings && db && kitchen.enabled && <Service db={db} order={kitchen.order} products={products} cart={cart}
        settings={settings} save={saveSettings} change={kitchen.restore} resume={resumeCart} hold={holdCurrentCart} merge={mergeTable} close={()=>setServiceOpen(false)}/>}
      {options && <Options line={options} ar={locale==='ar'} close={()=>setOptions(null)} apply={updated=>{
        setCart(prev=>prev.map(l=>l===options?updated:l));
        setSelectedLineId(lineKey(updated));
        setOptions(null);
      }}/>}
      {weighTarget && (
        <WeightModal
          name={locale === 'ar' ? weighTarget.product.nameAr || weighTarget.product.nameFr : weighTarget.product.nameFr}
          unit={weighTarget.product.unit}
          unitPriceCents={effectivePriceCents(weighTarget.product)}
          initialQuantity={weighTarget.replace ? cart.find((l) => l.productId === weighTarget.product.id)?.quantity : undefined}
          onCancel={() => {
            setWeighTarget(null);
            scanInputRef.current?.focus();
          }}
          onConfirm={(quantity) => {
            const { product, replace } = weighTarget;
            setWeighTarget(null);
            if (replace) setLineQuantity(product, quantity);
            else addToCart(product, quantity);
            scanInputRef.current?.focus();
          }}
        />
      )}

      {showAccountSettings && (
        <AccountSettingsDialog token={session.token} onTokenChange={(token) => setSession({ ...session, token })} onClose={() => setShowAccountSettings(false)} />
      )}

      {lastSale && (
        <Receipt
          kitchenStatus={kitchen.error || kitchen.busy ? kitchen.controls : null}
          sale={lastSale}
          tenantBranding={tenantBranding}
          onClose={() => {
            if (kitchen.busy) return;
            kitchen.restore();
            setLastSale(null);
            scanInputRef.current?.focus();
          }}
        />
      )}
    </div>
  );
}

/** Pastille de péremption d'un produit : rouge si un lot périmé est encore en stock, ambre s'il expire bientôt. */
function ExpiryBadge({ nearestExpiry }: { nearestExpiry?: string }) {
  const { t } = useTranslation();
  if (!nearestExpiry) return null;
  const days = daysUntilExpiry(nearestExpiry);
  if (days > EXPIRY_WARNING_DAYS) return null;
  const expired = days < 0;
  return (
    <span className={`w-fit rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${expired ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'}`}>
      {expired ? t('expiry.expired') : t('expiry.daysLeft', { n: days })}
    </span>
  );
}
