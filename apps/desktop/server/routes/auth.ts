import { DEFAULT_API_URL } from '../license';
import { protectPassword } from '../cloudSecret';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { normalizeIdentifier, parseIdentifier } from '../identifier';
import type { AuthResult, JwtClaims, SignupInput } from '@pos-dz/shared';
import { Ctx, HttpError, handler, newId, nowIso, requireAuth } from '../util';
import { PERMISSION_VIEW_PURCHASE_PRICE } from '../constants';

function slugify(input: string): string {
  return (
    input.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) ||
    'commerce'
  );
}

export function authRouter({ db, jwtSecret, license, cloud }: Ctx) {
  const router = Router();
  // Poste installé : la session n'expire jamais (révocation = désactivation du compte, vérifiée à chaque requête).
  const sign = (claims: JwtClaims) => jwt.sign(claims, jwtSecret);
  const canView = (permissions: string) => (JSON.parse(permissions) as string[]).includes(PERMISSION_VIEW_PURCHASE_PRICE);

  function session(user: any) {
    const canViewPurchasePrice = canView(user.permissions);
    const claims: JwtClaims = {
      sub: user.id,
      tenantId: user.tenant_id,
      storeId: user.store_id ?? undefined,
      role: user.role,
      canViewPurchasePrice,
      tv: user.token_version ?? 0,
    };
    const tenant = db.prepare('SELECT business_type FROM tenants WHERE id=?').get(user.tenant_id) as any;
    return { businessType: tenant?.business_type, token: sign(claims), tenantId: user.tenant_id, license: license.status(), user: { id: user.id, tenantId: user.tenant_id, storeId: user.store_id, name: user.name, role: user.role, canViewPurchasePrice } };
  }

  const accountDTO = (user: any) => ({ id: user.id, name: user.name, email: user.email, phone: user.phone ?? undefined });
  const accountAuth = requireAuth(jwtSecret, db);
  router.get('/account', accountAuth, handler((req, res) => {
    const user = db.prepare('SELECT * FROM users WHERE id = ? AND tenant_id = ?').get(req.auth!.sub, req.auth!.tenantId);
    res.json({ account: accountDTO(user) });
  }));

  router.patch('/account', accountAuth, handler(async (req, res) => {
    const { currentPassword, newPassword, phone } = req.body ?? {};
    if (typeof currentPassword !== 'string' || !currentPassword) throw new HttpError(400, 'Le mot de passe actuel est requis.');
    if (newPassword !== undefined && (typeof newPassword !== 'string' || newPassword.length < 6 || Buffer.byteLength(newPassword, 'utf8') > 72)) {
      throw new HttpError(400, 'Le nouveau mot de passe doit contenir au moins 6 caractères et au maximum 72 octets.');
    }
    if (phone !== undefined && typeof phone !== 'string') throw new HttpError(400, 'Numéro de téléphone invalide.');
    const parsedPhone = phone?.trim() ? parseIdentifier(phone) : null;
    if (phone?.trim() && parsedPhone?.kind !== 'phone') throw new HttpError(400, 'Numéro de téléphone invalide.');
    if (phone === undefined && newPassword === undefined) throw new HttpError(400, 'Aucune modification fournie.');
    const user: any = db.prepare('SELECT * FROM users WHERE id = ? AND tenant_id = ?').get(req.auth!.sub, req.auth!.tenantId);
    if (!(await bcrypt.compare(currentPassword, user.password_hash))) throw new HttpError(400, 'Le mot de passe actuel est incorrect.');
    const normalizedPhone = parsedPhone?.value ?? null;
    const hash = newPassword !== undefined ? await bcrypt.hash(newPassword, 10) : user.password_hash;
    db.transaction(() => {
      if (normalizedPhone && db.prepare('SELECT 1 FROM users WHERE id != ? AND (email = ? OR phone = ?)').get(user.id, normalizedPhone, normalizedPhone)) {
        throw new HttpError(409, 'Ce numéro de téléphone est déjà utilisé par un autre compte.');
      }
      const result = db.prepare('UPDATE users SET phone = ?, password_hash = ?, token_version = token_version + 1, updated_at = ? WHERE id = ? AND tenant_id = ? AND token_version = ? AND active = 1').run(
        phone === undefined ? user.phone : normalizedPhone, hash, nowIso(), user.id, user.tenant_id, user.token_version,
      );
      if (!result.changes) throw new HttpError(409, 'Le compte a changé. Reconnectez-vous puis réessayez.');
      // La synchronisation du poste se reconnectera avec le nouveau mot de passe après réplication.
      const cloudEmail = db.prepare("SELECT value FROM app_meta WHERE key = 'cloud_email'").get() as { value: string } | undefined;
      if (cloudEmail && [user.email, user.phone].includes(cloudEmail.value)) {
        db.prepare("UPDATE app_meta SET value = ? WHERE key = 'cloud_email'").run(user.email);
        if (newPassword !== undefined) {
          // Conserver le dernier secret cloud jusqu'à la réception du nouveau hash : un jeton
          // expiré avant la réplication doit encore pouvoir se renouveler avec l'ancien secret.
          db.prepare("INSERT OR IGNORE INTO app_meta (key, value) SELECT 'cloud_previous_password', value FROM app_meta WHERE key = 'cloud_password'").run();
          const linked = db.prepare("SELECT 1 FROM app_meta WHERE key='cloud_owner'").get();
          const secret = linked ? protectPassword(newPassword) : newPassword;
          if (linked && !secret) throw new HttpError(409, 'Coffre système indisponible.');
          db.prepare("UPDATE app_meta SET value = ? WHERE key = 'cloud_password'").run(secret);
        }
      }
    })();
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    res.json({ account: accountDTO(updated), token: session(updated).token });
  }));

  /** Poste local : un seul commerce par installation — permet à l'UI de se pré-configurer sans saisie d'identifiants techniques. */
  router.get('/local-info', handler((_req, res) => {
    const tenant = db.prepare('SELECT id, name FROM tenants LIMIT 1').get() as { id: string; name: string } | undefined;
    if (!tenant) return res.json({ configured: false, serverConfigured: !!DEFAULT_API_URL });
    const store = db.prepare('SELECT id FROM stores WHERE tenant_id = ? AND is_main_store = 1 AND active = 1').get(tenant.id) as { id: string } | undefined;
    res.json({ configured: true, tenantId: tenant.id, storeId: store?.id, businessName: tenant.name });
  }));

  router.post('/setup', handler(async (req, res) => {
    const { businessName, adminName, email, password, phone, activationKey } = (req.body ?? {}) as Partial<SignupInput>;
    if (!email || !password) throw new HttpError(400, 'email (ou téléphone) et password sont requis.');
    const identifier = parseIdentifier(email);
    if (!identifier) throw new HttpError(400, 'Saisissez une adresse email ou un numéro de téléphone valide.');
    if (String(password).length < 6) throw new HttpError(400, 'Le mot de passe doit contenir au moins 6 caractères.');
    if (db.prepare('SELECT 1 FROM tenants LIMIT 1').get()) {
      throw new HttpError(409, 'Un commerce est déjà enregistré sur ce poste. Connectez-vous.');
    }

    // Clé fournie : échange contre la licence signée (Internet requis, une seule fois), avant de créer quoi que ce soit.
    // Sans clé : essai gratuit de 14 jours, 100 % hors-ligne — il démarre une fois le compte créé (voir plus bas).
    const hasKey = Boolean(String(activationKey ?? '').trim());
    if (hasKey) await license.activate(activationKey!);
    const passwordHash = await bcrypt.hash(password, 10);
    const now = nowIso();
    const tenantId = newId();
    const storeId = newId();
    const userId = newId();
    // `email` désigne l'identifiant de connexion : email OU téléphone (normalisé).
    const loginId = identifier.value;
    const phoneValue = phone?.trim() || (identifier.kind === 'phone' ? loginId : undefined);
    const localPart = (identifier.kind === 'email' ? loginId.split('@')[0] : '') || 'commerce';
    const bizName = businessName?.trim() || localPart;
    const name = adminName?.trim() || localPart;
    db.transaction(() => {
      if (db.prepare('SELECT 1 FROM tenants LIMIT 1').get()) throw new HttpError(409, 'Poste déjà configuré.');
      db.prepare('INSERT INTO tenants (id, name, slug, legal, sync_enabled, created_at, updated_at) VALUES (?,?,?,?,0,?,?)').run(
        tenantId, bizName, slugify(bizName), JSON.stringify(phoneValue ? { phone: phoneValue } : {}), now, now,
      );
      db.prepare('INSERT INTO stores (id, tenant_id, name, code, is_main_store, created_at, updated_at) VALUES (?,?,?,?,1,?,?)').run(
        storeId, tenantId, 'Boutique principale', 'MAIN', now, now,
      );
      db.prepare('INSERT INTO users (id, tenant_id, store_id, name, email, password_hash, role, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)').run(
        userId, tenantId, storeId, name, loginId, passwordHash, 'store_admin', now, now,
      );
    })();

    if (!hasKey) license.startTrial();
    const result: AuthResult = {
      token: sign({ sub: userId, tenantId, storeId, role: 'store_admin' }),
      tenantId,
      storeId,
      user: { id: userId, name, role: 'store_admin' },
      license: license.status(),
    };
    res.status(201).json(result);
  }));

  async function passwordLogin(req: any, res: any, cashierOnly: boolean) {
    const { tenantId, email, password } = req.body ?? {};
    if (!email || !password) throw new HttpError(400, 'email et password sont requis.');
    // Poste local : un seul commerce, donc tenantId facultatif.
    if (!cashierOnly && req.body.importCloud === true) {
      if (typeof email !== 'string' || typeof password !== 'string') throw new HttpError(400, 'Identifiants requis.');
      const url = DEFAULT_API_URL || String(req.body.serverUrl ?? '').trim().replace(/\/+$/, '');
      const owner = await cloud.install(url, email, password, license);
      return res.json(session(owner));
    }
    const tid = tenantId ?? (db.prepare('SELECT id FROM tenants LIMIT 1').get() as { id: string } | undefined)?.id;
    if (!tid) throw new HttpError(401, 'Identifiants invalides.');
    const identifier = normalizeIdentifier(email);
    const users = db
      .prepare(`SELECT * FROM users WHERE tenant_id = ? AND (email = ? OR phone = ?) AND active = 1 ${cashierOnly ? "AND role = 'cashier'" : ''} LIMIT 2`)
      .all(tid, identifier, identifier) as any[];
    const user = users.length === 1 ? users[0] : undefined;
    if (!user || typeof password !== 'string') throw new HttpError(401, 'Identifiants invalides.');
    const local = await bcrypt.compare(password, user.password_hash);
    const valid = cloud && user.role === 'store_admin' ? await cloud.checkOwner(user, password, local) : local;
    if (!valid) throw new HttpError(401, 'Identifiants invalides.');
    res.json(session(user));
  }
  router.post('/login', handler((req, res) => passwordLogin(req, res, false)));
  router.post('/login-cashier', handler((req, res) => passwordLogin(req, res, true)));

  router.post('/login-pin', handler(async (req, res) => {
    const { tenantId, storeId, pinCode } = req.body ?? {};
    if (!tenantId || !storeId || !pinCode) throw new HttpError(400, 'tenantId, storeId et pinCode sont requis.');
    const candidates = db
      .prepare("SELECT * FROM users WHERE tenant_id = ? AND store_id = ? AND role = 'cashier' AND active = 1 AND pin_code_hash IS NOT NULL")
      .all(tenantId, storeId) as any[];
    for (const user of candidates) {
      if (await bcrypt.compare(String(pinCode), user.pin_code_hash)) return res.json(session(user));
    }
    throw new HttpError(401, 'PIN invalide.');
  }));

  return router;
}
