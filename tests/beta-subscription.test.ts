import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { test } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { env } from '../apps/api/src/config/env';
import { Tenant } from '../apps/api/src/models/Tenant';
import { License } from '../apps/api/src/models/License';
import { getTenantLicenseStatus, startCheckout, startDeviceCheckout, verifyCheckout, verifyDeviceCheckout } from '../apps/api/src/modules/license/license.service';

test('beta trial, replay-safe web renewal, and desktop device checkout', { timeout: 30_000 }, async (t) => {
  const mongod = await MongoMemoryServer.create({
    binary: { systemBinary: resolve('node_modules/.cache/mongodb-memory-server/mongod-x64-debian-8.2.6') },
  });
  t.after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  await mongoose.connect(mongod.getUri('beta-licenses'));
  await License.init();

  const credentials = { sofizpayApiKey: env.sofizpayApiKey, licensePrivateKey: env.licensePrivateKey };
  t.after(() => Object.assign(env, credentials));
  env.sofizpayApiKey = 'beta-merchant';
  env.licensePrivateKey = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  let amount = 300;
  let providerOrder = 1001;
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    if (url.pathname === '/make-cib-transaction/') {
      assert.equal(url.searchParams.get('amount'), '300');
      return Response.json({ cib_transaction_id: String(providerOrder++), payment_url: 'https://cib.example.test/pay' });
    }
    return Response.json({ orderStatus: 2, errorCode: 0, Amount: String(amount), destination_account: env.sofizpayApiKey });
  });

  const start = new Date('2026-01-01T00:00:00Z');
  const tenant = await Tenant.create({
    name: 'Beta',
    slug: 'beta',
    license: { kind: 'trial', activatedAt: start, expiresAt: new Date('2026-01-15T00:00:00Z') },
  });
  const tenantId = String(tenant._id);
  assert.equal((await getTenantLicenseStatus(tenantId)).expiresAt, '2026-01-31T00:00:00.000Z');

  const customer = { name: 'Test Client', email: 'merchant@example.test', phone: '0555123456' };
  const webOrder = await startCheckout(tenantId, customer);
  amount = 1;
  assert.deepEqual(await verifyCheckout(tenantId, webOrder.orderId), { paid: false });
  amount = 300;
  await Promise.all([verifyCheckout(tenantId, webOrder.orderId), verifyCheckout(tenantId, webOrder.orderId)]);
  const paid = await getTenantLicenseStatus(tenantId);
  assert.equal(paid.kind, 'paid');
  assert.ok(paid.daysLeft === 29 || paid.daysLeft === 30);
  await verifyCheckout(tenantId, webOrder.orderId);
  assert.equal((await getTenantLicenseStatus(tenantId)).expiresAt, paid.expiresAt);

  const deviceId = randomUUID();
  const shortExpiry = new Date('2026-01-15T00:00:00Z');
  const linkedTenant = await Tenant.create({
    name: 'Linked',
    slug: 'beta-linked',
    license: { kind: 'trial', key: 'TRIAL-BETA-LINKED', activatedAt: start, expiresAt: shortExpiry },
  });
  await License.create({
    key: 'TRIAL-BETA-LINKED', kind: 'trial', boundTo: `device:${deviceId}`, tenantId: linkedTenant._id,
    durationDays: 14, redeemedAt: start, expiresAt: shortExpiry,
  });
  assert.equal((await getTenantLicenseStatus(String(linkedTenant._id))).expiresAt, '2026-01-31T00:00:00.000Z');
  const deviceOrder = await startDeviceCheckout(deviceId, customer);
  await assert.rejects(verifyDeviceCheckout(randomUUID(), deviceOrder.orderId), { status: 404 });
  const results = await Promise.all([
    verifyDeviceCheckout(deviceId, deviceOrder.orderId),
    verifyDeviceCheckout(deviceId, deviceOrder.orderId),
  ]);
  assert.ok(results[0].paid && results[0].license?.signature);
  assert.equal(results[0].license?.kind, 'paid');
  assert.equal(results[0].license?.key, results[1].license?.key);
  assert.equal(results[0].license?.expiresAt, results[1].license?.expiresAt);
  assert.equal((await getTenantLicenseStatus(String(linkedTenant._id))).expiresAt, results[0].license?.expiresAt);
});
