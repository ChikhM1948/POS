import type { StockBalanceDTO } from '@pos-dz/shared';

const normalize = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

export function filterStockBalances(balances: StockBalanceDTO[], search: string, lowOnly: boolean): StockBalanceDTO[] {
  const query = normalize(search);
  return balances.filter((balance) => {
    const matchesSearch = [balance.name.fr, balance.name.ar, balance.sku, balance.barcode]
      .some((value) => value !== undefined && normalize(value).includes(query));
    const matchesThreshold = !lowOnly || (
      balance.lowStockThreshold !== undefined && balance.lowStockThreshold > 0 && balance.quantity <= balance.lowStockThreshold
    );
    return matchesSearch && matchesThreshold;
  });
}

/** Match catalog identifiers and words inside natural-language questions. */
export function findMentionedProducts(balances: StockBalanceDTO[], question: string): StockBalanceDTO[] {
  const words = (value: string) => normalize(value).match(/[\p{L}\p{N}]+/gu) ?? [];
  const query = ` ${words(question).join(' ')} `;
  const queryWords = new Set(words(question));
  return balances.map((balance) => {
    const identifiers = [balance.sku, balance.barcode].filter((value): value is string => Boolean(value));
    if (identifiers.some((value) => query.includes(` ${words(value).join(' ')} `))) {
      return { balance, score: 1_000 };
    }
    const score = Math.max(...[balance.name.fr, balance.name.ar ?? ''].map((name) => {
      const tokens = words(name);
      if (tokens.length && query.includes(` ${tokens.join(' ')} `)) return 100 + tokens.length;
      return tokens.filter((token) => token.length >= 3 && queryWords.has(token)).length / (tokens.length || 1);
    }));
    return { balance, score };
  }).filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ balance }) => balance);
}

/** Arrondi au centime par ligne, y compris pour les produits vendus au poids. */
export function stockValueCents(balance: StockBalanceDTO): number {
  return Math.round(balance.quantity * balance.sellingPriceCents);
}
