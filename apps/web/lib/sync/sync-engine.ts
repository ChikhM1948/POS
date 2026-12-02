import type { OfflineDB } from '../db/offline-db';
import { LOCAL_MODE } from '../localMode';
import type { SyncPushRequest, SyncPushResponse } from '@pos-dz/shared';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
const HEALTHCHECK_TIMEOUT_MS = 3000;
const RETRY_INTERVAL_MS = 30_000;
const PUSH_BATCH_SIZE = 50;

/**
 * navigator.onLine n'est pas fiable (faux positifs sur portail captif / Wi-Fi sans Internet) —
 * voir docs/SYNC_STRATEGY.md#détection-de-létat-réseau. On confirme toujours par un health-check.
 */
async function isApiReachable(): Promise<boolean> {
  // En poste local l'API est sur la boucle locale : navigator.onLine (état d'Internet) n'a aucun sens.
  if (!LOCAL_MODE && typeof navigator !== 'undefined' && !navigator.onLine) return false;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), HEALTHCHECK_TIMEOUT_MS);
    const res = await fetch(`${API_BASE_URL}/health`, { signal: controller.signal });
    clearTimeout(timeout);
    return res.ok;
  } catch {
    return false;
  }
}

export class SyncEngine {
  private timer: ReturnType<typeof setInterval> | null = null;
  private syncing = false;
  private stopped = false;
  private firstPull = true;
  private readonly onOnline = () => { void this.syncNow(); };

  constructor(
    private db: OfflineDB,
    private tenantId: string,
    private deviceId: string,
    private token: string,
    private purchasePriceScope: string,
    private onCatalogSync?: (success: boolean) => void,
  ) {}

  start() {
    this.stopped = false;
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.onOnline);
    }
    this.timer = setInterval(() => this.syncNow(), RETRY_INTERVAL_MS);
    this.syncNow();
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    if (typeof window !== 'undefined') window.removeEventListener('online', this.onOnline);
  }

  /** Idempotent et sûr à appeler en concurrence (ex. event 'online' + interval qui se chevauchent). */
  async syncNow(): Promise<void> {
    // Verrou pris avant le health-check (asynchrone) : sinon deux déclencheurs simultanés
    // (event 'online' + intervalle) passent tous deux le test et poussent en double.
    if (this.syncing || this.stopped) return;
    this.syncing = true;
    try {
      if (!(await isApiReachable())) {
        if (!this.stopped) this.onCatalogSync?.(false);
        return;
      }
      if (this.stopped) return;
      await this.pushPending();
      if (this.stopped) return;
      const success = await this.pullChanges();
      if (!this.stopped) this.onCatalogSync?.(success);
    } catch (error) {
      if (!this.onCatalogSync) throw error;
      if (!this.stopped) this.onCatalogSync(false);
    } finally {
      this.syncing = false;
    }
  }

  private async pushPending(): Promise<void> {
    const pending = await this.db.outbox.limit(PUSH_BATCH_SIZE).toArray();
    if (pending.length === 0) return;

    const request: SyncPushRequest = {
      tenantId: this.tenantId,
      deviceId: this.deviceId,
      operations: pending.map((entry) => entry.operation),
    };

    const res = await fetch(`${API_BASE_URL}/sync/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token}` },
      body: JSON.stringify(request),
    });
    if (!res.ok) return; // on retentera au prochain cycle, l'outbox reste intacte

    const { results }: SyncPushResponse = await res.json();
    const appliedIds = new Set(
      results.filter((r) => r.status === 'applied' || r.status === 'already_applied').map((r) => r.clientGeneratedId),
    );

    await this.db.transaction('rw', this.db.outbox, this.db.sales, this.db.stockMovements, async () => {
      for (const entry of pending) {
        if (!appliedIds.has(entry.operation.clientGeneratedId)) continue;
        await this.db.outbox.delete(entry.id!);
        if (entry.operation.entityType === 'sale') {
          await this.db.sales.update(entry.operation.clientGeneratedId, { syncStatus: 'synced' });
        } else if (entry.operation.entityType === 'stockMovement') {
          await this.db.stockMovements.update(entry.operation.clientGeneratedId, { syncStatus: 'synced' });
        }
      }
    });

    // S'il reste des opérations en attente (lot tronqué), on enchaîne immédiatement.
    if (pending.length === PUSH_BATCH_SIZE) await this.pushPending();
  }

  private async pullChanges(): Promise<boolean> {
    // La base locale est liée à l'appareil, pas au commerce : si ce poste a servi à un autre tenant,
    // son catalogue et son curseur `lastSyncedAt` (donc le `since` du pull) ne valent rien pour celui-ci.
    // On repart de zéro, sinon les produits plus anciens que ce curseur n'arrivent jamais.
    const lastTenant = await this.db.meta.get('syncedTenantId');
    // Absence de marqueur = base créée avant ce correctif, dont on ignore le commerce : même traitement.
    if (lastTenant?.value !== this.tenantId) {
      await this.db.transaction('rw', this.db.products, this.db.customers, this.db.meta, async () => {
        await this.db.products.clear();
        await this.db.customers.clear();
        await this.db.meta.delete('lastSyncedAt');
      });
      await this.db.meta.put({ key: 'syncedTenantId', value: this.tenantId });
    }

    const lastSync = await this.db.meta.get('lastSyncedAt');
    // Les prix peuvent avoir été masqués pour le caissier précédent alors que les produits
    // n'ont pas changé. Recharger le catalogue à chaque ouverture de session corrige ce cache.
    const since = this.firstPull ? new Date(0).toISOString() : lastSync?.value ?? new Date(0).toISOString();

    const res = await fetch(
      `${API_BASE_URL}/sync/pull?tenantId=${this.tenantId}&since=${encodeURIComponent(since)}`,
      { headers: { Authorization: `Bearer ${this.token}` } },
    );
    if (!res.ok) return false;

    const { products, customers, deletedProductIds, serverTime } = await res.json();
    if (this.stopped) return false;

    await this.db.transaction('rw', this.db.products, this.db.customers, this.db.meta, async () => {
      if (this.firstPull) await this.db.products.clear();
      // Suppressions définitives : le produit n'existe plus côté serveur, on purge le cache hors-ligne.
      for (const id of (deletedProductIds as string[] | undefined) ?? []) await this.db.products.delete(id);
      for (const p of products) {
        // Produit désactivé (suppression douce côté back-office) : retiré du cache de la caisse, sinon il resterait vendable.
        if (p.active === false) {
          await this.db.products.delete(p._id);
          continue;
        }
        await this.db.products.put({
          id: p._id,
          sku: p.sku,
          barcode: p.barcode,
          nameFr: p.name.fr,
          nameAr: p.name.ar,
          category: p.category,
          imageUrl: p.imageUrl,
          sellingPriceCents: p.sellingPriceCents,
          costPriceCents: p.costPriceCents ?? 0,
          minSellingPriceCents: p.minSellingPriceCents,
          taxRate: p.taxRate,
          promoPriceCents: p.promoPriceCents ?? undefined,
          promoStart: p.promoStart ? new Date(p.promoStart).toISOString() : undefined,
          promoEnd: p.promoEnd ? new Date(p.promoEnd).toISOString() : undefined,
          soldByWeight: p.soldByWeight ?? false,
          unit: p.unit,
          nearestExpiry: p.nearestExpiry,
          updatedAt: p.updatedAt,
        });
      }
      for (const c of customers ?? []) {
        await this.db.customers.put({ id: c._id, name: c.name, phone: c.phone, creditLimitCents: c.creditLimitCents, balanceCents: c.balanceCents });
      }
      await this.db.meta.put({ key: 'lastSyncedAt', value: serverTime });
      await this.db.meta.put({ key: 'purchasePriceScope', value: this.purchasePriceScope });
    });
    this.firstPull = false;
    return true;
  }
}
