import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApp } from '../apps/api/src/app';
import { upsertPlatformAdmin } from '../apps/api/src/modules/license/platformAdmin.service';
import { License } from '../apps/api/src/models/License';

test('Création client, activation et choix de l’activité', async () => {
  const db = await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
  const server = createApp({ updates: false }).listen(0, '127.0.0.1');
  try {
    const password = 'password-test';
    const email = 'platform@example.org';
    await upsertPlatformAdmin(email, password);
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw Error('Port absent');
    async function request(path: string, body: object, token = '', status = 200) {
      const res = await fetch('http://127.0.0.1:' + addr.port + path, {
        method: path.startsWith('/tenant') ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      assert.equal(res.status, status, JSON.stringify(data));
      return data;
    }
    const admin = await request('/license/admin/login', { email, password });
    for (const kind of ['trial', 'lifetime']) {
      const credentials = { email: kind + '@example.org', password };
      const input = { ...credentials, businessName: kind, adminName: 'Client', kind };
      const path = '/license/admin/clients';
      await request(path, { ...input, passwordConfirmation: 'different' }, admin.token, 400);
      const result = await request(path, { ...input, passwordConfirmation: password }, admin.token, 201);
      assert.equal(result.verified, true);
      assert.equal(result.token, undefined);
      const lic = await License.findOne({ key: result.key });
      assert.equal(lic?.boundTo, 'tenant:' + result.tenantId);
      assert.equal(lic?.kind, kind);
      const login = () => request('/auth/login', credentials);
      const first = await login();
      assert.equal(first.user.role, 'store_admin');
      assert.equal(first.tenantId, result.tenantId);
      await request('/auth/login-cashier', credentials, '', 401);
      assert.equal(first.businessType, 'pending');
      assert.equal(first.license.kind, kind);
      await request(path, input, first.token, 401);
      await request(path, input, admin.token, 409);
      const activity = '/tenant/business-type';
      await request(activity, { businessType: 'invalid' }, first.token, 400);
      await request(activity, { businessType: 'cafe' }, first.token);
      assert.equal((await login()).businessType, 'cafe');
      const reset = path + '/reset-password';
      const change = { tenantId: result.tenantId, email: credentials.email, password: 'changed-password', passwordConfirmation: 'changed-password' };
      await request(reset, change, first.token, 401);
      await request(reset, { ...change, tenantId: String(new mongoose.Types.ObjectId()) }, admin.token, 409);
      await request(reset, { ...change, passwordConfirmation: 'different' }, admin.token, 400);
      await request(reset, { ...change, password: 'é'.repeat(40), passwordConfirmation: 'é'.repeat(40) }, admin.token, 400);
      assert.deepEqual(await request(reset, change, admin.token), { updated: true });
      await request(activity, { businessType: 'cafe' }, first.token, 401);
      await request('/auth/login', credentials, '', 401);
      const after = await request('/auth/login', { ...credentials, password: change.password });
      assert.equal(after.user.id, first.user.id);
      assert.equal(after.businessType, 'cafe');
      assert.equal(after.license.kind, kind);
    }
    assert.equal(await License.countDocuments(), 2);
  } finally {
    server.close();
    await mongoose.disconnect();
    await db.stop();
  }
});
