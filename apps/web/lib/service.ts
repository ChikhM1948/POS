import type { SaleLine, SalePayment } from '@pos-dz/shared';
import type { KitchenOrder, OfflineDB } from './db/offline-db';
import { roundQty } from './pricing';

export type Recipes = Record<string, { productId: string; quantity: number }[]>;
export type Booking = { table: number; time: string; name: string; seats: number };
export type Settings = { tables: number; waiters: string[]; bookings: Booking[]; recipes: Recipes; menu: string[] };
export const defaults: Settings = { tables: 12, waiters: [], bookings: [], recipes: {}, menu: [] };
export type Ticket = { id: string; text: string; stage: number; signature: string; time: number };
export const lineKey = (l: SaleLine) => l.optionId || l.productId;
export const services = (ar: boolean) => ar ? ['في المطعم','للأخذ','توصيل'] : ['Sur place','À emporter','Livraison'];
export function describe(o: KitchenOrder, ar: boolean) {
  return [services(ar)[o.service ?? 0], o.table && (ar ? 'طاولة ' : 'Table ') + o.table, o.waiter, o.label].filter(Boolean).join(' · ');
}
export function signature(o: KitchenOrder, lines: SaleLine[]) {
  return JSON.stringify([o.mode,o.service,o.table,o.waiter,o.label,lines.map(l => [l.productId,l.variantSku,l.quantity,l.optionId])]);
}
export async function queueTicket(db: OfflineDB, scope: string, ticket: Ticket) {
  const key = 'ticket:' + scope + ':' + ticket.id;
  await db.transaction('rw', db.meta, async () => {
    const old = await db.meta.get(key);
    if (old && JSON.parse(old.value).signature === ticket.signature) return;
    await db.meta.put({ key, value: JSON.stringify(ticket) });
  });
}
export function splitPayments(total: number, methods: SalePayment['method'][]): SalePayment[] {
  if (!methods.length || total < methods.length) throw new Error('Invalid shares');
  return methods.map((method,i) => ({method, amountCents: Math.floor(total / methods.length) + Number(i < total % methods.length)}));
}
export function stockUsage(lines: SaleLine[], recipes: Recipes = {}) {
  return lines.flatMap(line => {
    const recipe = recipes[line.productId];
    if (!recipe?.length) return [{productId:line.productId, variantSku:line.variantSku, quantity:line.quantity}];
    return recipe.map(item => {
      const quantity = roundQty(item.quantity * line.quantity);
      if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('Quantité ingrédient invalide');
      return {productId:item.productId, quantity, variantSku:undefined};
    });
  });
}
