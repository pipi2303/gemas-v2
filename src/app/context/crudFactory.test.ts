import { describe, it, expect, vi, beforeEach } from 'vitest';

const apiSave = vi.fn();
const apiRemove = vi.fn();
const apiDelete = vi.fn();
vi.mock('../../lib/apiClient', () => ({
  apiSave: (...a: unknown[]) => apiSave(...a),
  apiRemove: (...a: unknown[]) => apiRemove(...a),
  api: { delete: (...a: unknown[]) => apiDelete(...a) },
}));

import { createCrud } from './crudFactory';

interface Thing { id: string; name: string; status?: string; amount?: number; createdAt?: string; updatedAt?: string }

function setup(opts: Partial<Parameters<typeof createCrud<Thing>>[4]> = {}, user: { id: string; name: string } | null = { id: 'u1', name: 'Tester' }) {
  const state = { items: [{ id: 'a', name: 'Satu', status: 'baru', amount: 10 }, { id: 'b', name: 'Dua' }] as Thing[] };
  const setItems = (u: Thing[] | ((p: Thing[]) => Thing[])) => { state.items = typeof u === 'function' ? u(state.items) : u; };
  const log = vi.fn();
  const crud = createCrud<Thing>(state.items, setItems, user, log, {
    collection: 'things', idPrefix: 't',
    audit: { entityType: 'Thing', nameOf: x => x.name, amountOf: x => x.amount,
      add: x => `tambah ${x.name}`, update: (b, p) => `ubah ${b.name} -> ${p.status ?? b.status}`, remove: x => `hapus ${x.name}` },
    ...opts,
  });
  return { state, log, crud };
}

beforeEach(() => { apiSave.mockReset(); apiRemove.mockReset(); apiDelete.mockReset(); });

describe('createCrud', () => {
  it('add: id berprefix, ditambah di belakang, disimpan, dicatat', () => {
    const { state, log, crud } = setup();
    const item = crud.add({ name: 'Tiga' });
    expect(item.id).toMatch(/^t\d+$/);
    expect(state.items.map(i => i.name)).toEqual(['Satu', 'Dua', 'Tiga']);
    expect(apiSave).toHaveBeenCalledWith('things', item.id, item);
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ action: 'Menambahkan', entityType: 'Thing', entityId: item.id, entityName: 'Tiga', details: 'tambah Tiga', userId: 'u1' }));
  });

  it('add prepend + stamps both/created', () => {
    const a = setup({ prepend: true, stamps: 'both' });
    const x = a.crud.add({ name: 'Baru' });
    expect(a.state.items[0].id).toBe(x.id);
    expect(x.createdAt).toBeTruthy(); expect(x.updatedAt).toBe(x.createdAt);
    const c = setup({ stamps: 'created' }).crud.add({ name: 'N' });
    expect(c.createdAt).toBeTruthy(); expect(c.updatedAt).toBeUndefined();
    expect(setup().crud.add({ name: 'N' }).createdAt).toBeUndefined();
  });

  it('update: merge ke state + simpan item utuh + catat; stamps both mengisi updatedAt', () => {
    const { state, log, crud } = setup({ stamps: 'both' });
    crud.update('a', { status: 'selesai' });
    expect(state.items[0]).toMatchObject({ id: 'a', name: 'Satu', status: 'selesai' });
    expect(state.items[0].updatedAt).toBeTruthy();
    expect(apiSave).toHaveBeenCalledWith('things', 'a', expect.objectContaining({ name: 'Satu', status: 'selesai', amount: 10 }));
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ action: 'Mengubah', entityId: 'a', details: 'ubah Satu -> selesai', amount: 10 }));
  });

  it('update id tak ada: tidak menyimpan dan tidak mencatat', () => {
    const { log, crud } = setup();
    crud.update('zzz', { status: 'x' });
    expect(apiSave).not.toHaveBeenCalled(); expect(log).not.toHaveBeenCalled();
  });

  it('update: amount di log memakai nilai patch (seperti kode lama)', () => {
    const { log, crud } = setup();
    crud.update('a', { amount: 99 });
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ amount: 99 }));
  });

  it('remove: tunggu server dulu, lalu hapus state dan catat', async () => {
    const { state, log, crud } = setup();
    apiDelete.mockResolvedValue(undefined);
    await crud.remove('a');
    expect(apiDelete).toHaveBeenCalledWith('/api/data/things/a');
    expect(state.items.map(i => i.id)).toEqual(['b']);
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ action: 'Menghapus', details: 'hapus Satu', amount: 10 }));
  });

  it('remove gagal di server: state TIDAK berubah dan tidak dicatat', async () => {
    const { state, log, crud } = setup();
    apiDelete.mockRejectedValue(new Error('500'));
    await expect(crud.remove('a')).rejects.toThrow('500');
    expect(state.items).toHaveLength(2); expect(log).not.toHaveBeenCalled();
  });

  it('fireAndForgetDelete: pakai apiRemove, state langsung berubah (sinkron)', () => {
    const { state, crud } = setup({ fireAndForgetDelete: true });
    void crud.remove('a');
    expect(apiRemove).toHaveBeenCalledWith('things', 'a'); expect(apiDelete).not.toHaveBeenCalled();
    expect(state.items.map(i => i.id)).toEqual(['b']);
  });

  it('tanpa audit atau tanpa user: tidak mencatat; afterAdd dipanggil', () => {
    const afterAdd = vi.fn();
    const noAudit = setup({ audit: undefined, afterAdd });
    const x = noAudit.crud.add({ name: 'N' });
    expect(noAudit.log).not.toHaveBeenCalled(); expect(afterAdd).toHaveBeenCalledWith(x);
    const noUser = setup({}, null);
    noUser.crud.add({ name: 'N' }); noUser.crud.update('a', { status: 'x' });
    expect(noUser.log).not.toHaveBeenCalled(); expect(apiSave).toHaveBeenCalled();
  });
});
