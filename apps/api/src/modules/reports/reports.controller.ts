import { analyzeInsights } from '@pos-dz/shared/insights';
import { rateLimit } from '../../middleware/rateLimit';
import { Router, Response } from 'express';
import type { AuthenticatedRequest } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/asyncHandler';
import { getAccountingJournal } from './journal.service';
import { productActivity, getSalesSummary, getTopProducts, getProfitSummary, getDebtsSummary, getTaxReturn } from './reports.service';

export const reportsRouter = Router();

function parseRange(query: Record<string, string | undefined>) {
  const to = query.to ? new Date(query.to) : new Date();
  const from = query.from ? new Date(query.from) : new Date(to.getTime() - 7 * 24 * 60 * 60 * 1000);
  return { storeId: query.storeId, from, to };
}

reportsRouter.get('/summary', asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const range = parseRange(req.query as Record<string, string | undefined>);
  const summary = await getSalesSummary(req.auth!.tenantId, range);
  res.json({ summary });
}));

reportsRouter.get('/top-products', asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { limit, ...rest } = req.query as Record<string, string | undefined>;
  const range = parseRange(rest);
  const productIds = typeof req.query.productIds === 'string' ? req.query.productIds.split(',').slice(0, 12) : undefined;
  const products = await getTopProducts(req.auth!.tenantId, range,
    limit ? Math.min(100, Math.max(1, parseInt(limit, 10) || 10)) : undefined, req.query.order === 'low', productIds, req.query.rankBy === 'quantity' ? 'quantity' : 'revenueCents');
  res.json({ products });
}));

reportsRouter.get('/profit', asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const range = parseRange(req.query as Record<string, string | undefined>);
  const profit = await getProfitSummary(req.auth!.tenantId, range);
  res.json({ profit });
}));

reportsRouter.get('/debts', asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const debts = await getDebtsSummary(req.auth!.tenantId);
  res.json({ debts });
}));

reportsRouter.get('/tax-return', asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const range = parseRange(req.query as Record<string, string | undefined>);
  const taxReturn = await getTaxReturn(req.auth!.tenantId, range);
  res.json({ taxReturn });
}));

/** Écritures de la période (tickets, retours, factures libres) : base des exports CSV/XLSX et du récapitulatif TVA côté web. */
reportsRouter.get('/accounting-journal', asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const range = parseRange(req.query as Record<string, string | undefined>);
  if (Number.isNaN(range.from.getTime()) || Number.isNaN(range.to.getTime())) return res.status(400).json({ error: 'Période invalide.' });
  const entries = await getAccountingJournal(req.auth!.tenantId, range);
  res.json({ entries });
}));

reportsRouter.post('/insights', rateLimit({ windowMs: 60_000, max: 6 }), asyncHandler(async (req, res) => {
  const { status, ...result } = await analyzeInsights(req.body);
  res.status(status).json(result);
}));

reportsRouter.get('/product-activity', asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const range = parseRange(req.query as Record<string, string | undefined>);
  res.json({ activity: await productActivity(req.auth!.tenantId, range) });
}));
