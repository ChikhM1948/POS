import type { StockBalanceDTO } from '@pos-dz/shared';

export interface Activity {
  productId: string;
  type: 'sale' | 'refund';
  quantity: number;
  margin: number;
  missing: number;
}

export function stockOverview(stock: StockBalanceDTO[], activity: Activity[]) {
  const totals = new Map<string, { sold: number; net: number; margin: number; missing: boolean }>();
  for (const a of activity) {
    const row = totals.get(a.productId) ?? { sold: 0, net: 0, margin: 0, missing: false };
    const sign = a.type === 'sale' ? 1 : -1;
    if (sign === 1) row.sold += a.quantity;
    row.net += sign * a.quantity;
    row.margin += sign * a.margin;
    row.missing ||= !!a.missing;
    totals.set(a.productId, row);
  }
  const rows = stock.map(b => {
    const a = totals.get(b.productId);
    const daily = Math.max(0, a?.net ?? 0) / 30;
    const days = b.quantity <= 0 ? 0 : daily ? b.quantity / daily : Infinity;
    const target = Math.max(b.lowStockThreshold ?? 0, daily * 14);
    const buy = target > 0 ? Math.max(0, Math.ceil(target - b.quantity)) : 0;
    const idle = b.quantity > 0 && !a?.sold;
    return { b, days, buy, idle, margin: a?.missing ? 0 : Math.round(a?.margin ?? 0),
      value: Math.round(b.quantity * (b.costPriceCents ?? 0)) };
  });
  return [
    rows.filter(r => r.buy).sort((a,b) => a.days - b.days),
    rows.filter(r => r.days <= 7).sort((a,b) => a.days - b.days),
    rows.filter(r => r.margin > 0).sort((a,b) => b.margin - a.margin),
    rows.filter(r => r.margin < 0).sort((a,b) => a.margin - b.margin),
    rows.filter(r => r.idle).sort((a,b) => b.value - a.value),
  ];
}
