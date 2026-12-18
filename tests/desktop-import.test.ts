import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

test('Compte activé → bureau vierge → synchronisation → connexion hors ligne', async t => {
  const keys = generateKeyPairSync('ed25519');
  process.env.POS_LICENSE_PUBLIC_KEY = String(keys.publicKey.export({type:'spki', format:'pem'}));
  process.env.LICENSE_PRIVATE_KEY = String(keys.privateKey.export({type:'pkcs8', format:'pem'}));
  process.env.POS_API_URL = '';
  const { createApp } = await import('../apps/api/src/app');
  const { provisionClient } = await import('../apps/api/src/modules/auth/auth.service');
  const { Product } = await import('../apps/api/src/models/Product');
  const { Tenant } = await import('../apps/api/src/models/Tenant');
  const { createApi } = await import('../apps/desktop/server/index');
  const { CloudSync } = await import('../apps/desktop/server/cloud');
  const { LicenseManager } = await import('../apps/desktop/server/license');
  const { openDatabase } = await import('../apps/desktop/server/db');
  const mongo = await MongoMemoryServer.create();
  t.after(async () => { await mongoose.disconnect(); await mongo.stop(); });
  await mongoose.connect(mongo.getUri());
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const cloud = new CloudSync(db);
  const license = new LicenseManager(db, () => cloud.status().url, async () => (await cloud.desktopRequest({leaseOnly:true})).license);
  async function listen(app: express.Express) {
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(() => {server.close();});
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw Error();
    return { server, url: 'http://127.0.0.1:' + addr.port };
  }
  const api = await listen(createApp({ updates:false }));
  const app = express();
  app.use(createApi({db, cloud, license, jwtSecret:'test'} as any));
  const local = await listen(app);
  async function request(body: object, status=200, token='') {
    const res = await fetch(local.url + (token ? '/tenant/business-type' : '/auth/login'), {
      method: token ? 'PATCH' : 'POST', headers: {'Content-Type':'application/json',Authorization:'Bearer '+token}, body: JSON.stringify(body)
    });
    const data = await res.json();
    assert.equal(res.status, status, data.error);
    return data;
  }
  const credentials = {email:'client@example.org',password:'secret-test'};
  const client = await provisionClient({...credentials,businessName:'Client',adminName:'Admin'}, 'trial');
  const product = await Product.create({tenantId:client.tenantId,sku:'001',name:{fr:'Café'},sellingPriceCents:1200});
  const first = {...credentials, importCloud:true,serverUrl:api.url};
  await request({...first,password:'wrong'},401);
  assert.equal(db.prepare('SELECT id FROM tenants').get(),undefined);
  const login = await request(first);
  assert.equal(login.tenantId,String(client.tenantId));
  assert.equal(login.businessType,'pending');
  assert.equal(license.current()?.key,client.key);
  assert.equal(cloud.status().pending,0);
  await request(first,409);
  await request({businessType:'cafe'},200,login.token);
  await Product.updateOne({tenantId:client.tenantId,_id:product._id},{sellingPriceCents:1350});
  const status = await cloud.syncNow();
  assert.equal(status.lastError,undefined);
  assert.equal((await Tenant.findById(client.tenantId))?.businessType,'cafe');
  assert.deepEqual(db.prepare('SELECT selling_price_cents FROM products').all(),[{selling_price_cents:1350}]);
  assert.equal((await license.renew(true)).expired,false);
  const web = await fetch(api.url + '/auth/login', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(credentials)});
  const change = await fetch(api.url + '/auth/account', {method:'PATCH',headers:{'Content-Type':'application/json',
    Authorization:'Bearer ' + (await web.json()).token},body:JSON.stringify({currentPassword:credentials.password,newPassword:'changed-password'})});
  assert.equal(change.status,200);
  await request(credentials,401);
  credentials.password = 'changed-password';
  await request(credentials);
  api.server.close();
  const offline = await request(credentials);
  assert.equal(offline.businessType,'cafe');
  assert.equal(offline.user.id,login.user.id);
  assert.equal(offline.license.expired,false);
});
