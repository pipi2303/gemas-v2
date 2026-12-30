import { expect, test } from 'vitest';
import { ageTotals, sectorTotals } from './census';

test('sector totals use current records and keep empty sectors at zero', () => {
  const sectors = [{id:'a', name:'Sektor 10',memberCount:98},{id:'b', name:'Sektor 2',memberCount:99}];
  const rows = sectorTotals(sectors, [
    {sectorId:'b',gender:'Perempuan',membershipType:'Simpatisan',baptismStatus:'Sudah'},
    {sectorId:'b',gender:'Laki-laki',membershipType:'Warga Tamu',membershipStatus:'Pindah',sidiStatus:'Sudah'},
    {sectorId:'unknown',gender:'Perempuan'},
  ], [{sectorId:'b'},{sectorId:'unknown'}]);
  expect(rows[0]).toEqual({name:'Sek. 2',fullName:'Sektor 2',total:2,laki:1,perempuan:1,keluarga:1,aktif:1,baptis:1,sidi:1,tamu:1,simpatisan:1});
  expect(rows[1]).toMatchObject({total:0,keluarga:0,aktif:0});
  expect(sectorTotals([],[],[])).toEqual([]);
});
test('age bands include each boundary once', () => {
  const groups = ageTotals([0,12,13,17,18,35,36,60,61,95].map(age=>({age})));
  expect(groups.map(g=>g.value)).toEqual([2,2,2,2,2]);
  expect(groups[4].name).toBe('Lansia (61+)');
});
