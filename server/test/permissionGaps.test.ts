// Security fix (Des 2026): POST /asset-integration/capitalize wajib izin create Manajemen Aset.
// (DELETE /api/admin/members/:id diuji di jemaatRelational.test.ts.)
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { getTestApp, authHeader, uniqueCode } from './helpers.js';

describe('Security fix — kapitalisasi aset butuh izin Manajemen Aset', () => {
  let app: any;
  beforeAll(async () => { app = await getTestApp(); });

  it('Operator ditolak; Majelis & Admin lolos ke validasi berikutnya', async () => {
    const url = '/api/v1/finance/asset-integration/capitalize';
    expect((await request(app).post(url).set('Authorization', authHeader('u-gap-op', { role: 'Operator' })).send({ assetId: 'x' })).status).toBe(403);
    expect((await request(app).post(url).set('Authorization', authHeader('u-gap-mj', { role: 'Majelis' })).send({ assetId: uniqueCode('NA') })).status).toBe(404);
    expect((await request(app).post(url).set('Authorization', authHeader('u-gap-ad')).send({})).status).toBe(400);
  });
});
