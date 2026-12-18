import { Router, Response } from 'express';
import type { AuthenticatedRequest } from '../../middleware/auth';
import { requireRole } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/asyncHandler';
import { getTenantSettings, updateTenantSettings } from './tenant.service';

import { BUSINESS_TYPES } from '@pos-dz/shared';
import { Tenant } from '../../models/Tenant';

export const tenantRouter = Router();

tenantRouter.patch('/business-type', requireRole('store_admin'), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const businessType = req.body?.businessType;
  if (!BUSINESS_TYPES.includes(businessType)) return res.status(400).json({ error: 'Activité invalide.' });
  const tenant = await Tenant.findOneAndUpdate(
    { _id: req.auth!.tenantId, businessType: 'pending' }, { $set: { businessType } }, { new: true },
  );
  // En cas de double envoi, conserver le premier choix.
  const saved = tenant ?? await Tenant.findById(req.auth!.tenantId);
  if (!saved?.businessType) return res.status(409).json({ error: 'Configuration indisponible.' });
  res.json({ businessType: saved.businessType });
}));

// Lecture ouverte à tous les rôles authentifiés (ex. afficher le logo côté caisse) ; l'écriture
// (logo, téléphone, couleurs) reste réservée aux admins du commerce.
tenantRouter.get('/', asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const tenant = await getTenantSettings(req.auth!.tenantId);
  if (!tenant) return res.status(404).json({ error: 'Commerce introuvable.' });
  res.json({ tenant });
}));

tenantRouter.patch(
  '/',
  requireRole('store_admin', 'super_admin'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const tenant = await updateTenantSettings(req.auth!.tenantId, req.body ?? {});
    if (!tenant) return res.status(404).json({ error: 'Commerce introuvable.' });
    res.json({ tenant });
  }),
);
