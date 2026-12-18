import type { Db } from './db';
import { HttpError } from './util';

type Row = Record<string, any>;

// Only local schema columns can become SQL identifiers. Remote keys are data.
export function importRecords(db: Db, data: Row, passwordHash?: string) {
  const tenantId = data.tenant._id;
  const initial = !!passwordHash;
  const remember = db.prepare('INSERT OR REPLACE INTO cloud_imports(entity,row_id,stamp) VALUES (?,?,?)');
  const imported = db.prepare('SELECT stamp FROM cloud_imports WHERE entity=? AND row_id=?');
  function write(table: string, rows: Row[], append = false) {
    if (!rows.length) return;
    const columns = (db.prepare('PRAGMA table_info(' + table + ')').all() as {name:string, notnull:number}[]);
    const stamp = append ? 'created_at' : 'updated_at';
    const existing = db.prepare('SELECT ' + stamp + ' AS stamp FROM ' + table + ' WHERE id=?');
    const statements = new Map<string, import('better-sqlite3').Statement<unknown[]>>();
    for (const doc of rows) {
      if (!doc._id || (doc.tenantId && doc.tenantId !== tenantId)) throw new HttpError(409, 'Données de commerce incohérentes.');
      const prior = existing.get(doc._id) as {stamp:string} | undefined;
      if (prior) {
        if (initial) throw new HttpError(409, 'Données locales déjà présentes.');
        const baseline = imported.get(table, doc._id) as {stamp:string} | undefined;
        if (append || prior.stamp > doc.updatedAt || (!baseline && prior.stamp === doc.updatedAt)) continue;
        if (baseline && prior.stamp !== baseline.stamp) continue;
      }
      const row: Row = { ...doc, id: doc._id, tenantId };
      if (table === 'products') Object.assign(row, { nameFr: doc.name.fr, nameAr: doc.name.ar });
      if (table === 'sales') Object.assign(row, { grandTotalCents: doc.totals.grandTotalCents,
        taxTotalCents: doc.totals.taxTotalCents, stampDutyCents: doc.totals.stampDutyCents ?? 0 });
      if (table === 'stock_movements') Object.assign(row, { sourceType: doc.sourceDocument?.type, sourceId: doc.sourceDocument?.id });
      if (table === 'ledger_entries') Object.assign(row, { partyKind: doc.customerId ? 'customer' : 'supplier',
        partyId: doc.customerId ?? doc.supplierId, refType: doc.reference?.type, refId: doc.reference?.id });
      const fields: string[] = [];
      const values = [];
      for (const {name:column, notnull} of columns) {
        const key = column.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
        const value = row[key];
        if (value === undefined && (!prior || notnull)) continue;
        fields.push(column);
        values.push(value == null ? null : typeof value === 'boolean' ? Number(value)
          : typeof value === 'object' ? JSON.stringify(value) : value);
      }
      const names = fields.join(',');
      let stmt = statements.get(names);
      if (!stmt) {
        const update = fields.filter(k => k !== 'id').map(k => k + '=excluded.' + k).join(',');
        stmt = db.prepare('INSERT INTO ' + table + '(' + names + ') VALUES (' + fields.map(() => '?') +
          ') ON CONFLICT(id) DO UPDATE SET ' + update);
        statements.set(names, stmt);
      }
      stmt.run(...values);
      remember.run(table, doc._id, append ? doc.createdAt : doc.updatedAt);
    }
  }
  const r = data.records;
  if (initial) {
    if (!r.stores.some((s:Row) => s.active && s.isMainStore)) throw new HttpError(409, 'Boutique principale inactive.');
    write('users', [{ ...data.owner, role: 'store_admin', passwordHash }]);
  }
  write('tenants', [{ branding: {}, legal: {}, ...data.tenant, syncEnabled: true }]);
  write('stores', r.stores);
  write('products', r.products);
  write('customers', r.customers);
  write('suppliers', r.suppliers);
  write('ledger_entries', [...r.customerLedgerEntries, ...r.supplierLedgerEntries], true);
  write('sales', r.sales, true);
  write('stock_movements', r.stockMovements, true);
  for (const id of data.deleted) {
    db.prepare("DELETE FROM products WHERE id=? AND tenant_id=? AND updated_at=(SELECT stamp FROM cloud_imports WHERE entity='products' AND row_id=?)").run(id, tenantId, id);
  }
}
