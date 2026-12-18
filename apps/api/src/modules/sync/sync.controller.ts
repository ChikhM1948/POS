import { Router, Response } from 'express';
import { applyOperation, pullChangesSince } from './sync.service';
import { Tenant } from '../../models/Tenant';
import { License } from '../../models/License';
import { DeletedRecord } from '../../models/DeletedRecord';
import { User } from '../../models/User';
import { signLicense } from '../license/license.service';
import { REPLICATION_SPECS, replicate } from './replicate.service';
import { requireRole, type AuthenticatedRequest } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/asyncHandler';
import type { SyncPushRequest, SyncPushResponse } from '@pos-dz/shared';

export const syncRouter = Router();

/**
 * POST /sync/push — traite un lot d'opérations en attente depuis l'outbox du poste de caisse.
 * Chaque opération est appliquée indépendamment et de façon idempotente : un échec partiel
 * (ex. une opération rejetée pour stock négatif) ne bloque pas les autres.
 *
 * Le tenantId du body doit correspondre à celui du JWT — sinon un poste de caisse authentifié
 * pour un tenant pourrait pousser des données au nom d'un autre tenant (fuite inter-commerces).
 */
syncRouter.post('/push', asyncHandler(async (req: AuthenticatedRequest & { body: SyncPushRequest }, res: Response) => {
  const { tenantId, deviceId, operations } = req.body;

  if (!tenantId || !deviceId || !Array.isArray(operations)) {
    return res.status(400).json({ error: 'tenantId, deviceId et operations[] sont requis.' });
  }
  if (tenantId !== req.auth?.tenantId) {
    return res.status(403).json({ error: 'tenantId ne correspond pas au token authentifié.' });
  }

  const results = [];
  for (const op of operations) {
    results.push(await applyOperation(tenantId, deviceId, op));
  }

  const response: SyncPushResponse = { results, serverTime: new Date().toISOString() };
  res.json(response);
}));

/**
 * GET /sync/pull?since=ISO8601 — renvoie le référentiel consolidé (catalogue, stock)
 * modifié depuis le dernier horodatage de synchro connu du client.
 */
syncRouter.get('/pull', asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { tenantId, since } = req.query as { tenantId?: string; since?: string };

  if (!tenantId) {
    return res.status(400).json({ error: 'tenantId est requis.' });
  }
  if (tenantId !== req.auth?.tenantId) {
    return res.status(403).json({ error: 'tenantId ne correspond pas au token authentifié.' });
  }

  const sinceDate = since ? new Date(since) : new Date(0);
  const changes = await pullChangesSince(tenantId, sinceDate);
  res.json(changes);
}));

/**
 * POST /sync/replicate — réplication d'un poste installé (SQLite) vers le cloud : référentiels et
 * journaux, déjà au format ObjectId. Voir replicate.service.ts. Le tenant est celui du JWT.
 */
syncRouter.post('/replicate', requireRole('store_admin', 'super_admin'), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await replicate(req.auth!.tenantId, req.body?.records ?? {});
  res.json({ result, serverTime: new Date().toISOString() });
}));

// Le commerce et l'administrateur viennent exclusivement de la session authentifiée.
syncRouter.post('/desktop', requireRole('store_admin'), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { tenantId, sub } = req.auth!;
  const since = new Date(req.body?.since ?? 0);
  if (!Number.isFinite(+since)) return res.status(400).json({ error: 'Date invalide.' });
  const serverTime = new Date();
  const tenant = await Tenant.findById(tenantId).lean();
  const key = tenant?.license?.key;
  const active = key && await License.findOne({ key, boundTo: 'tenant:' + tenantId, revoked: false }).lean();
  if (!tenant || !active || !active.redeemedAt || !active.expiresAt || active.expiresAt <= serverTime) {
    return res.status(402).json({ error: 'Une licence active liée à ce commerce est requise.' });
  }
  const license = signLicense({ key: active.key, kind: active.kind, activatedAt: active.redeemedAt, expiresAt: active.expiresAt });
  res.set('Cache-Control', 'no-store');
  if (req.body?.leaseOnly === true) return res.json({ license });
  const owner = await User.findOne({ tenantId, _id: sub, role: 'store_admin', active: true })
    .select('name email phone storeId role createdAt updatedAt').lean();
  if (!owner) return res.status(403).json({ error: 'Compte administrateur requis.' });
  const records: Record<string, unknown[]> = {};
  for (const [name, spec] of Object.entries(REPLICATION_SPECS)) {
    if (name === 'users' || name === 'tenants') continue;
    const filter = +since ? { updatedAt: { $gte: since } } : {};
    records[name] = await spec.model.find({ tenantId, ...filter }).lean();
  }
  const removed = await DeletedRecord.find({ tenantId, kind: 'product', deletedAt: { $gte: since } }).select('refId').lean();
  const { _id, name, slug, legal, branding, businessType, plan, status, createdAt, updatedAt } = tenant;
  res.json({ serverTime, license, owner, records, deleted: removed.map(d => d.refId),
    tenant: { _id, name, slug, legal, branding, businessType, plan, status, createdAt, updatedAt } });
}));
