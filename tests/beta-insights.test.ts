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
  const noBalance = await analyzeInsights(
    { question: 'ventes' },
    async () => new Response(null, { status: 402 }),
  );
  assert.equal(noBalance.status, 502);
  assert.match(noBalance.error ?? '', /Solde API DeepSeek insuffisant/);
});

test('POS chat forwards bounded conversation context and only the permitted metrics', async (t) => {
  const previousKey = process.env.DEEPSEEK_API_KEY;
  t.after(() => {
    if (previousKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = previousKey;
  });
  process.env.DEEPSEEK_API_KEY = 'test-key';

  const result = await analyzeInsights({
    question: 'Combien en a-t-on vendu ?',
    history: Array.from({ length: 6 }, (_, index) => ({
      question: `Stock du café ${index} ?`,
      answer: 'A'.repeat(2_000),
      extra: 'ignored',
    })),
    stockScope: 'Toutes les boutiques',
    matches: [{ name: 'Café', quantity: 4, soldQuantity: 15, sellingPriceCents: 40000 }],
    mostSold: [{ name: 'Café', quantity: 15, unit: 'pcs' }],
    debts: { totalCustomerDebtCents: 1500, topCustomers: [{ name: 'Private' }] },
  }, async (_url, options) => {
    const { messages } = JSON.parse(String(options?.body));
    const context = JSON.parse(messages[1].content);
    assert.equal(context.history.length, 4);
    assert.equal(context.history[0].question, 'Stock du café 2 ?');
    assert.equal(context.history[0].answer.length, 1800);
    assert.equal(context.history[0].extra, undefined);
    assert.equal(context.matches[0].soldQuantity, 15);
    assert.equal(context.mostSold[0].unit, 'pcs');
    assert.deepEqual(context.debts, { totalSupplierDebtCents: null, totalCustomerDebtCents: 1500 });
    return Response.json({ choices: [{ message: { content: '15 unités.' } }] });
  });
  assert.deepEqual(result, { status: 200, analysis: '15 unités.' });
});

test('product drafts send only the description and request JSON from DeepSeek', async (t) => {
  const previousKey = process.env.DEEPSEEK_API_KEY;
  t.after(() => {
    if (previousKey === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = previousKey;
  });
  process.env.DEEPSEEK_API_KEY = 'test-key';
  const result = await analyzeInsights({
    mode: 'productDraft', question: 'Café moulu 250 g à 450 DA', stock: [{ name: 'Private' }],
  }, async (_url, options) => {
    const { messages, response_format } = JSON.parse(String(options?.body));
    assert.deepEqual(response_format, { type: 'json_object' });
    assert.deepEqual(JSON.parse(messages[1].content), { description: 'Café moulu 250 g à 450 DA' });
    return Response.json({ choices: [{ message: { content: '{"nameFr":"Café moulu 250 g","sellingPriceDzd":450}' } }] });
  }, 'stock');
  assert.equal(result.status, 200);
});
