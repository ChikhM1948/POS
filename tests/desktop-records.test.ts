import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../apps/desktop/server/db';
import { importRecords } from '../apps/desktop/server/desktopImport';
import { CloudSync } from '../apps/desktop/server/cloud';

test('Import SQLite atomique, idempotent et isolé par commerce', t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const stamp = new Date().toISOString();
  const base = {createdAt: stamp, updatedAt: stamp, tenantId:'tenant'};
  const data = {
    tenant: {...base, _id:'tenant', name:'Magasin', slug:'magasin',businessType:'pending'},
    owner: {...base, _id:'user', storeId:'store', name:'Client', email:'client@example.org'},
    deleted: [] as string[],
    records: {
      stores:[{...base,_id:'store', name:'Boutique',code:'MAIN',active:true,isMainStore:true}],
      products:[{...base,_id:'product',sku:'coffee',name:{fr:'Café'},sellingPriceCents:2000,variants:[],active:true}],
      customers:[],suppliers:[],customerLedgerEntries:[],supplierLedgerEntries:[],
      sales:[{...base,_id:'sale',storeId:'store',cashierId:'user',registerId:'reg',number:'1',lines:[],payments:[],
        totals:{grandTotalCents:2000,taxTotalCents:0},clientGeneratedId:'id',createdAtLocal:stamp}],
      stockMovements:[{...base,_id:'movement',storeId:'store',productId:'product',quantityDelta:8,type:'purchase',clientGeneratedId:'qty',createdAtLocal:stamp}]
    }
  };
  const install = db.transaction(() => importRecords(db,data,'hash'));
  data.records.stockMovements[0].tenantId = 'other';
  assert.throws(install,/incohérentes/);
  assert.equal(db.prepare('SELECT id FROM tenants').get(),undefined);
  data.records.stockMovements[0].tenantId = 'tenant';
  install();
  assert.throws(install);
  importRecords(db,data);
  assert.deepEqual(db.prepare('SELECT grand_total_cents FROM sales').all(),[{grand_total_cents:2000}]);
  assert.deepEqual(db.prepare('SELECT quantity_delta FROM stock_movements').all(),[{quantity_delta:8}]);
  db.prepare("INSERT INTO app_meta VALUES ('cloud_url','https://example.org')").run();
  const cloud = new CloudSync(db);
  assert.equal(cloud.status().pending,0);
  db.prepare("UPDATE products SET selling_price_cents=3000,updated_at='2099-01-01'").run();
  assert.equal(cloud.status().pending,1);
  data.deleted.push('product');
  importRecords(db,data);
  assert.deepEqual(db.prepare('SELECT selling_price_cents FROM products').all(),[{selling_price_cents:3000}]);
});
