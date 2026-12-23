import { useEffect, useMemo, useState } from 'react';
import type { StockBalanceDTO } from '@pos-dz/shared';
import { adminFetch } from '../../lib/adminApi';
import { formatCurrency } from '../../lib/format';
import { useTranslation } from '../../lib/i18n/LanguageContext';
import { stockOverview, type Activity } from '../../lib/stockOverview';

export function StockOverview({ balances, storeId, token }: {
  balances: StockBalanceDTO[]; storeId: string; token: string;
}) {
  const { t, locale } = useTranslation();
  const ar = locale === 'ar';
  const [activity, setActivity] = useState<Activity[]>();
  const [failed, setFailed] = useState(false);
  const [index, select] = useState(0);
  useEffect(() => {
    let active = true;
    const to = new Date();
    const from = new Date(to.getTime() - 30 * 86400000);
    const params = new URLSearchParams({ storeId, from: from.toISOString(), to: to.toISOString() });
    setFailed(false);
    setActivity(undefined);
    adminFetch<{ activity: Activity[] }>(token, '/reports/product-activity?' + params)
      .then(data => { if (active) setActivity(data.activity); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [token, storeId]);
  const groups = useMemo(() => stockOverview(balances, activity ?? []), [balances, activity]);
  if (failed) return <p role="alert">{t('common.errorLoading')}</p>;
  if (!activity) return <p>{t('common.loading')}</p>;
  const money = (n: number) => formatCurrency(n, locale);
  const labels = ar ? ['للشراء', 'نفاد خلال أسبوع', 'هامش موجب', 'هامش سالب', 'دون مبيعات']
    : ['À acheter', 'Rupture sous 7 j', 'Marges positives', 'Marges négatives', 'Sans vente'];
  const notes = ar ? [
    'كمية مقترحة لتغطية 14 يومًا أو بلوغ حد المخزون، أيهما أكبر. الكميات مقربة للأعلى.',
    'المدة المتبقية حسب متوسط صافي المبيعات. الصفر يشمل المنتجات النافدة.',
    'الهامش الإجمالي بعد خصم الضريبة وتكلفة الشراء والمرتجعات.',
    'الهامش السالب يشمل المرتجعات ولا يشمل التلف أو السرقة.',
    'قيمة المخزون الحالي بسعر الشراء للمنتجات دون مبيعات، بما فيها المنتجات الجديدة.',
  ] : [
    'Quantité à acheter pour couvrir 14 jours de ventes nettes ou atteindre le seuil si supérieur, arrondie au-dessus.',
    'Autonomie selon les ventes nettes moyennes. Les ruptures actuelles apparaissent à zéro.',
    'Marge brute hors TVA après coût d’achat historique et retours.',
    'Marges négatives, retours compris. Les pertes physiques ne sont pas incluses.',
    'Stock actuel au coût d’achat des produits sans vente, nouveautés comprises.',
  ];
  return <section className="space-y-4 text-sm text-neutral-900">
    <h2 className="font-semibold">{ar ? 'آخر 30 يومًا' : '30 derniers jours'}</h2>
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
      {groups.map((rows, i) => <button key={i} aria-pressed={index === i} onClick={() => select(i)}
        className={`rounded-xl border p-3 text-start ${index === i ? 'border-brand-600 bg-brand-50' : 'border-neutral-200 bg-white'}`}>
        {labels[i]}
        <strong className="mt-2 block text-lg">{i < 2 ? rows.length : money(rows.reduce((sum,r) => sum + (i === 4 ? r.value : r.margin), 0))}</strong>
      </button>)}
    </div>
    <p>{notes[index]}</p>
    <p className="text-xs text-neutral-600">{ar ? 'تُستبعد التكاليف المجهولة أو الصفرية من الهوامش والقيم.' : 'Coûts absents ou nuls exclus des marges et valorisations.'}</p>
    <div className="max-h-96 overflow-auto rounded-xl bg-white shadow-card">
      {groups[index].map(({ b, buy, days, margin, value }) =>
        <div key={b.productId} className="flex items-center justify-between gap-3 border-b border-neutral-100 p-3">
          <div>{ar ? b.name.ar || b.name.fr : b.name.fr}
            <p className="text-xs text-neutral-500">{b.sku} · {t('inventory.tabStock')} {b.quantity} {b.unit}</p>
          </div>
          <strong className="shrink-0">{index === 0 ? '+' + buy + ' ' + b.unit :
            index === 1 ? days.toFixed(1) + (ar ? ' يوم' : ' j') :
            index === 4 ? b.costPriceCents ? money(value) : '—' : money(margin)}</strong>
        </div>)}
      {!groups[index].length && <p className="p-4">{ar ? 'لا توجد منتجات مطابقة' : 'Aucun produit correspondant'}</p>}
    </div>
  </section>;
}
