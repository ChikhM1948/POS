import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StockBalanceDTO } from '../packages/shared';
import { findMentionedProducts } from '../apps/web/lib/stock';

test('POS chat finds product names and identifiers inside French and Arabic questions', () => {
  const coffee: StockBalanceDTO = {
    productId: 'coffee', sku: 'CF-42', barcode: '6130123', name: { fr: 'Café moulu', ar: 'قهوة' },
    sellingPriceCents: 50000, unit: 'pcs', isPerishable: false, quantity: 4,
  };
  const catalog = [coffee, { ...coffee, productId: 'tea', sku: 'TEA-4', barcode: '6130567', name: { fr: 'Thé' } }];
  for (const question of ['Combien reste-t-il de cafe moulu ?', 'Quel est le prix du CF-42 ?', 'Stock 6130123 ?', 'كم تبقى من قَهْوة؟']) {
    assert.deepEqual(findMentionedProducts(catalog, question), [coffee]);
  }
  assert.deepEqual(findMentionedProducts(catalog, 'Quels produits sont en rupture ?'), []);
});
