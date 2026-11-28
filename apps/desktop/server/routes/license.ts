import { Router } from 'express';
import { Ctx, handler, requireAuth, requireRole } from '../util';

/** Public : doit rester joignable licence expirée pour pouvoir saisir une nouvelle clé. */
export function licenseRouter({ license, jwtSecret, db }: Ctx) {
  const router = Router();
  router.get('/status', handler((_req, res) => res.json({ license: license.status() })));
  router.get('/device', handler((_req, res) => res.json({ deviceId: license.deviceId() })));
  router.post('/activate', handler(async (req, res) => res.json({ license: await license.activate(req.body?.key) })));
  router.post('/renew', handler(async (_req, res) => res.json({ license: await license.renew(true) })));
  const admins = [requireAuth(jwtSecret, db), requireRole('store_admin', 'super_admin')];
  router.get('/price', handler(async (_req, res) => res.json(await license.checkoutPrice())));
  router.post('/checkout', ...admins, handler(async (req, res) => {
    const { name, email, phone } = req.body ?? {};
    res.json(await license.startCheckout({ name, email, phone }));
  }));
  router.post('/checkout/verify', ...admins, handler(async (_req, res) => res.json(await license.verifyCheckout())));
  return router;
}
