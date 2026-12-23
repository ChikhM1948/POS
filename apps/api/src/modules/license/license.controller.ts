import { provisionClient, resetClientPassword } from '../auth/auth.service';
import { str, oid } from '../../middleware/sanitize';
import { SUBSCRIPTION_PRICE_DZD } from '@pos-dz/shared';
import { Types } from 'mongoose';
import { Tenant } from '../../models/Tenant';
import { Router, Request, Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { asyncHandler } from '../../middleware/asyncHandler';
import { requireAuth, requireRole, type AuthenticatedRequest } from '../../middleware/auth';
import { env } from '../../config/env';
import { activateForTenant, assignKeyToTenant, searchTenants, listTenantsOverview, generateKeys, getTenantLicenseStatus, handleSofizpayCallback, listKeys, redeemKey, renewLease, resetKeyBinding, revokeKey, signLicense, startCheckout, startDeviceCheckout, verifyCheckout, verifyDeviceCheckout } from './license.service';
import { loginPlatformAdmin, requirePlatformAdmin } from './platformAdmin.service';

export const licenseRouter = Router();

function adminKeyOk(req: Request): boolean {
  const given = Buffer.from(String(req.headers['x-admin-key'] ?? ''));
  const expected = Buffer.from(env.licenseAdminKey ?? '');
  return expected.length > 0 && given.length === expected.length && timingSafeEqual(given, expected);
}

/** Éditeur : émet des clés d'activation. Protégé par LICENSE_ADMIN_KEY (en-tête x-admin-key). */
licenseRouter.post('/generate', asyncHandler(async (req: Request, res: Response) => {
  if (!adminKeyOk(req)) return res.status(403).json({ error: 'Accès refusé.' });
  const { count = 1, kind = 'trial', durationDays, note } = req.body ?? {};
  if (kind !== 'trial' && kind !== 'paid' && kind !== 'lifetime') return res.status(400).json({ error: "kind doit valoir 'trial', 'paid' ou 'lifetime'." });
  res.status(201).json({ keys: await generateKeys(Number(count) || 1, kind, durationDays ? Number(durationDays) : undefined, note) });
}));

/** Éditeur : révoque une clé (le commerce concerné est bloqué à l'expiration du jeton de statut). */
licenseRouter.post('/revoke', asyncHandler(async (req: Request, res: Response) => {
  if (!adminKeyOk(req)) return res.status(403).json({ error: 'Accès refusé.' });
  await revokeKey(req.body?.key);
  res.json({ revoked: true });
}));

// --- Compte super admin (éditeur) : émission / suivi des clés depuis l'interface web ---

function parseGenerate(body: any) {
  const { count = 1, kind = 'trial', durationDays, note } = body ?? {};
  if (kind !== 'trial' && kind !== 'paid' && kind !== 'lifetime') throw Object.assign(new Error("kind doit valoir 'trial', 'paid' ou 'lifetime'."), { status: 400 });
  const days = durationDays ? Number(durationDays) : undefined;
  if (days !== undefined && (!Number.isInteger(days) || days < 1 || days > 36_500)) throw Object.assign(new Error('durationDays doit être un entier entre 1 et 36500.'), { status: 400 });
  return { count: Number(count) || 1, kind, days, note: typeof note === 'string' ? note.slice(0, 200) : undefined };
}

licenseRouter.post('/admin/login', asyncHandler(async (req: Request, res: Response) => {
  const { email, password } = req.body ?? {};
  if (!email || !password) return res.status(400).json({ error: 'email et password sont requis.' });
  res.json(await loginPlatformAdmin(String(email), String(password), req.ip ?? ''));
}));

licenseRouter.post('/admin/clients', requirePlatformAdmin, asyncHandler(async (req: Request, res: Response) => {
  const businessName = str(req.body?.businessName)?.trim();
  const adminName = str(req.body?.adminName)?.trim();
  const email = str(req.body?.email)?.trim();
  const password = str(req.body?.password);
  const kind = req.body?.kind;
  if (!businessName || !adminName || !email || businessName.length > 120 || adminName.length > 120 ||
      !password || password.length < 6 || Buffer.byteLength(password) > 72 ||
      (req.body.passwordConfirmation !== undefined && req.body.passwordConfirmation !== password) || (kind !== 'trial' && kind !== 'lifetime')) {
    return res.status(400).json({ error: 'Vérifiez les coordonnées, le mot de passe et la licence.' });
  }
  res.status(201).json(await provisionClient({ businessName, adminName, email, password }, kind));
}));

licenseRouter.post('/admin/clients/reset-password', requirePlatformAdmin, asyncHandler(async (req: Request, res: Response) => {
  const tenantId = oid(req.body?.tenantId);
  const email = str(req.body?.email)?.trim();
  const password = str(req.body?.password);
  if (!tenantId || !email || !password || password.length < 6 || Buffer.byteLength(password) > 72 ||
      password !== req.body.passwordConfirmation) {
    return res.status(400).json({ error: 'Vérifiez le commerce, l’identifiant et les deux mots de passe.' });
  }
  res.json(await resetClientPassword(tenantId, email, password));
}));

licenseRouter.get('/admin/keys', requirePlatformAdmin, asyncHandler(async (req: Request, res: Response) => {
  const { kind, state, q } = req.query as Record<string, string | undefined>;
  res.json({ keys: await listKeys({ kind, state, q }) });
}));

licenseRouter.post('/admin/generate', requirePlatformAdmin, asyncHandler(async (req: Request, res: Response) => {
  const { count, kind, days, note } = parseGenerate(req.body);
  // Magasin optionnel : un poste hors-ligne n'a pas encore de commerce dans le cloud.
  const tenantId = String(req.body?.tenantId ?? '');
  if (tenantId && (!Types.ObjectId.isValid(tenantId) || !(await Tenant.exists({ _id: tenantId })))) return res.status(400).json({ error: 'Magasin introuvable.' });
  res.status(201).json({ keys: await generateKeys(count, kind, days, note, tenantId || undefined) });
}));

licenseRouter.get('/admin/tenants', requirePlatformAdmin, asyncHandler(async (req: Request, res: Response) => {
  res.json({ tenants: await searchTenants(typeof req.query.q === 'string' ? req.query.q : undefined) });
}));

licenseRouter.get('/admin/stores', requirePlatformAdmin, asyncHandler(async (req: Request, res: Response) => {
  res.json({ stores: await listTenantsOverview(typeof req.query.q === 'string' ? req.query.q : undefined) });
}));

licenseRouter.post('/admin/assign', requirePlatformAdmin, asyncHandler(async (req: Request, res: Response) => {
  const { key, tenantId } = req.body ?? {};
  await assignKeyToTenant(key, tenantId ? String(tenantId) : null);
  res.json({ assigned: !!tenantId });
}));

licenseRouter.post('/admin/reset-binding', requirePlatformAdmin, asyncHandler(async (req: Request, res: Response) => {
  await resetKeyBinding(req.body?.key);
  res.json({ reset: true });
}));

licenseRouter.post('/admin/revoke', requirePlatformAdmin, asyncHandler(async (req: Request, res: Response) => {
  await revokeKey(req.body?.key);
  res.json({ revoked: true });
}));

/**
 * Poste desktop : échange une clé contre une licence signée, avant même que le commerce existe
 * dans le cloud. `deviceId` lie la clé à ce poste (réutilisable par lui seul, ex. après réinstallation).
 */
licenseRouter.post('/redeem', asyncHandler(async (req: Request, res: Response) => {
  const { key, deviceId } = req.body ?? {};
  if (!deviceId) return res.status(400).json({ error: 'deviceId requis.' });
  const lic = await redeemKey(key, `device:${deviceId}`);
  res.json({ license: signLicense(lic) });
}));

/**
 * Activation hors-ligne : le super admin saisit la clé + l'ID du poste (affiché sur son écran) et obtient un code signé
 * à recopier sur le poste, sans Internet. La clé est liée à ce poste exactement comme pour /redeem.
 */
licenseRouter.post('/admin/offline-code', requirePlatformAdmin, asyncHandler(async (req: Request, res: Response) => {
  const { key, deviceId } = req.body ?? {};
  const id = String(deviceId ?? '').trim();
  if (!/^[0-9a-fA-F-]{36}$/.test(id)) return res.status(400).json({ error: "ID du poste invalide (copiez-le depuis l'écran d'activation)." });
  // Pas de clé fournie : poste jamais synchronisé (donc sans magasin cloud) -> on crée la clé à la volée.
  let usedKey = String(key ?? '').trim();
  if (!usedKey) {
    const { kind, days, note } = parseGenerate({ ...req.body, count: 1 });
    usedKey = (await generateKeys(1, kind, days, note))[0].key;
  }
  const signed = signLicense(await redeemKey(usedKey, `device:${id.toLowerCase()}`));
  res.json({ key: usedKey, code: 'POSL1.' + Buffer.from(JSON.stringify(signed)).toString('base64url') });
}));

/** Poste desktop : renouvelle le bail de sa licence signée (appel périodique en arrière-plan). */
licenseRouter.post('/renew', asyncHandler(async (req: Request, res: Response) => {
  const { key, deviceId } = req.body ?? {};
  if (!deviceId) return res.status(400).json({ error: 'deviceId requis.' });
  res.json({ license: signLicense(await renewLease(key, String(deviceId))) });
}));

/** Statut de la licence du commerce authentifié. */
licenseRouter.get('/status', requireAuth, asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  res.json({ license: await getTenantLicenseStatus(req.auth!.tenantId) });
}));

/** Active ou prolonge la licence du commerce (admin) avec une nouvelle clé. */
licenseRouter.post('/activate', requireAuth, requireRole('store_admin', 'super_admin'), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  res.json({ license: await activateForTenant(req.auth!.tenantId, req.body?.key) });
}));

/** Prix public de l’abonnement (affichage du bouton « Payer en ligne »). */
licenseRouter.get('/price', (_req: Request, res: Response) => {
  res.json({ monthly: { amount: SUBSCRIPTION_PRICE_DZD, currency: 'DZD' }, onlinePayment: !!env.sofizpayApiKey });
});

/** Paiement en ligne (SofizPay, CIB / Dahabia) d'un abonnement pour le commerce authentifié. */
licenseRouter.post('/checkout', requireAuth, requireRole('store_admin', 'super_admin'), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  res.status(201).json(await startCheckout(req.auth!.tenantId, checkoutCustomer(req.body)));
}));

function checkoutCustomer(body: Record<string, unknown> | undefined) {
  const field = (name: string) => typeof body?.[name] === 'string' ? String(body[name]).trim() : '';
  const name = field('name');
  const email = field('email');
  const phone = field('phone');
  if (!name || name.length > 120 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\+?[0-9 .()-]{8,24}$/.test(phone)) {
    throw Object.assign(new Error('Nom, e-mail et téléphone valides requis pour le paiement.'), { status: 400 });
  }
  return { name, email, phone };
}

function checkoutDeviceId(value: unknown) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) {
    throw Object.assign(new Error('ID de poste invalide.'), { status: 400 });
  }
  return value.toLowerCase();
}

licenseRouter.post('/device-checkout', asyncHandler(async (req, res) => {
  res.status(201).json(await startDeviceCheckout(checkoutDeviceId(req.body?.deviceId), checkoutCustomer(req.body)));
}));

licenseRouter.post('/device-checkout/verify', asyncHandler(async (req, res) => {
  res.json(await verifyDeviceCheckout(checkoutDeviceId(req.body?.deviceId), String(req.body?.orderId ?? '')));
}));

/** Retour de paiement : vérifie auprès de SofizPay et active la licence si payée. */
licenseRouter.get('/checkout/:orderId', requireAuth, asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  res.json(await verifyCheckout(req.auth!.tenantId, String(req.params.orderId)));
}));

/**
 * Callback SofizPay. SofizPay ne fournit ni secret ni signature : le corps n'est donc jamais cru, il sert
 * seulement à retrouver la commande ; le paiement est ensuite vérifié auprès de SofizPay (cib-transaction-check).
 */
licenseRouter.post('/sofizpay/webhook', asyncHandler(async (req: Request, res: Response) => {
  const orderId = String(req.body?.order_id ?? req.body?.orderId ?? '');
  const providerId = String(req.body?.cib_transaction_id ?? req.body?.order_number ?? '');
  if (/^[0-9]{1,32}$/.test(providerId)) await handleSofizpayCallback({ cibOrderId: providerId });
  else if (orderId.startsWith('POS-')) await handleSofizpayCallback({ orderId });
  res.json({ received: true });
}));
