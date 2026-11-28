import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeInsights } from '../packages/shared/insights';

test('DeepSeek uses allowlisted fields and stock scope excludes financial reports', async (t) => {
  const previousKey = process.env.DEEPSEEK_API_KEY;
  t.after(() => {
    if (previousKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = previousKey;
  });
  process.env.DEEPSEEK_API_KEY = 'test-key';

  const send: typeof fetch = async (_url, options) => {
    const { messages } = JSON.parse(String(options?.body));
    const context = JSON.parse(messages[1].content);
    assert.equal(context.scope, 'stock');
    assert.equal(context.sales, undefined);
    assert.equal(context.stock.length, 12);
    assert.equal(context.stock[0].quantity, 2);
    assert.equal(context.stock[0].supplierEmail, undefined);
    assert.equal(context.matches[0].revenueCents, undefined);
    return Response.json({ choices: [{ message: { content: 'Résumé' } }] });
  };

  assert.deepEqual(await analyzeInsights({
    question: 'thé',
    sales: { netRevenueCents: 12345 },
    matches: [{ name: 'Thé', revenueCents: 5000 }],
    stock: Array.from({ length: 25 }, () => ({ name: 'Thé', quantity: 2, supplierEmail: 'private@example.test' })),
  }, send, 'stock'), { status: 200, analysis: 'Résumé' });
});
