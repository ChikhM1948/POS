import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stockOverview } from './stockOverview';

const item = { productId: '1', sku: 'A', name: { fr: 'A' }, unit: 'u', isPerishable: false,
  quantity: 5, costPriceCents: 200, sellingPriceCents: 300 };
const sale = { productId: '1', type: 'sale' as const, quantity: 32, margin: 3200, missing: 0 };

test('returns reduce daily demand and gross margin', () => {
  const [buy, risk, profit, loss, idle] = stockOverview([item], [sale,
    { ...sale, type: 'refund', quantity: 2, margin: 200 }]);
  assert.equal(buy[0].buy, 9);
  assert.equal(risk[0].days, 5);
  assert.equal(profit[0].margin, 3000);
  assert.deepEqual([loss, idle], [[], []]);
});

test('idle stock uses purchase cost and reorder threshold', () => {
  const [buy, risk,,, idle] = stockOverview([{ ...item, lowStockThreshold: 8 },
    { ...item, productId: '2', quantity: 0 }], []);
  assert.equal(buy[0].buy, 3);
  assert.equal(risk[0].b.productId, '2');
  assert.deepEqual(idle.map(r => r.value), [1000]);
});

test('negative margins are separate and unknown cost is excluded', () => {
  const [,, profit, loss, idle] = stockOverview([item, { ...item, productId: '2' }],
    [{ ...sale, margin: -55 }, { ...sale, productId: '2', missing: 1 }]);
  assert.deepEqual(loss.map(r => r.margin), [-55]);
  assert.deepEqual([profit, idle], [[], []]);
});
