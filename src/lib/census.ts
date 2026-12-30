import type { Member, Family, Sector } from '../app/types';
import { liveAge } from './age';

type Resident = Pick<Member, 'sectorId' | 'gender' | 'membershipStatus' | 'baptismStatus' | 'sidiStatus' | 'membershipType'>;

export function sectorTotals(sectors: Pick<Sector, 'id' | 'name'>[], members: Resident[], families: Pick<Family, 'sectorId'>[]) {
  const rows = new Map(sectors.map(s => [s.id, {
    name: s.name.replace('Sektor ', 'Sek. '), fullName: s.name,
    total: 0, laki: 0, perempuan: 0, keluarga: 0, aktif: 0,
    baptis: 0, sidi: 0, tamu: 0, simpatisan: 0,
  }]));
  for (const m of members) {
    const row = rows.get(m.sectorId);
    if (!row) continue;
    row.total++;
    if (m.gender === 'Laki-laki') row.laki++;
    if (m.gender === 'Perempuan') row.perempuan++;
    if (!m.membershipStatus || m.membershipStatus === 'Aktif') row.aktif++;
    if (m.baptismStatus === 'Sudah') row.baptis++;
    if (m.sidiStatus === 'Sudah') row.sidi++;
    if (m.membershipType === 'Warga Tamu') row.tamu++;
    if (m.membershipType === 'Simpatisan') row.simpatisan++;
  }
  for (const f of families) {
    const row = rows.get(f.sectorId);
    if (row) row.keluarga++;
  }
  const number = (name: string) => parseInt(name.replace(/\D/g, ''), 10) || 0;
  return [...rows.values()].sort((a,b) => number(a.fullName) - number(b.fullName) || a.fullName.localeCompare(b.fullName));
}

export function ageTotals(members: Parameters<typeof liveAge>[0][]) {
  const groups = ['Anak (0–12)', 'Remaja (13–17)', 'Pemuda (18–35)', 'Dewasa (36–60)', 'Lansia (61+)']
    .map(name => ({ name, value: 0 }));
  for (const member of members) {
    const age = liveAge(member);
    if (!Number.isFinite(age)) continue;
    groups[age <= 12 ? 0 : age <= 17 ? 1 : age <= 35 ? 2 : age <= 60 ? 3 : 4].value++;
  }
  return groups;
}
