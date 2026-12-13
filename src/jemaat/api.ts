// Klien API portal jemaat. Sesi memakai cookie httpOnly yang dipasang server
// (path /api/v2/jemaat), jadi token TIDAK disimpan di localStorage dan tidak
// bisa dibaca skrip -- aman dari pencurian token lewat XSS.

const BASE = '/api/v2/jemaat';

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      ...init,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(init.headers || {}) },
    });
  } catch {
    throw new ApiError(0, 'Tidak ada koneksi internet. Periksa jaringan Anda lalu coba lagi.', 'OFFLINE');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(res.status, body?.error || 'Terjadi kesalahan. Coba lagi.', body?.code);
  }
  return body as T;
}

export interface LinkedMember { id: string; fullName: string | null }

export interface Profile {
  id: string;
  memberNumber?: string;
  familyCode?: string;
  fullName?: string;
  gender?: string;
  familyRole?: string;
  birthPlace?: string;
  birthDate?: string;
  baptismStatus?: string;
  baptismDate?: string;
  sidiStatus?: string;
  sidiDate?: string;
  maritalStatus?: string;
  address?: string;
  phone?: string | number;
  email?: string;
  occupation?: string;
  membershipStatus?: string;
  pelkatStatus?: string;
  photo?: string;
}

export interface MeResponse {
  activeMemberId: string;
  linkedMembers: LinkedMember[];
  profile: Profile;
  sector: { id: string; name: string | null } | null;
  family: { id: string; headName: string | null } | null;
}

export interface FamilyMember {
  id: string;
  fullName?: string;
  gender?: string;
  familyRole?: string;
  birthDate?: string;
  membershipStatus?: string;
}

export interface FamilyResponse {
  family: { id: string; headName?: string | null; familyCode?: string | null } | null;
  members: FamilyMember[];
}

export interface RequestOtpResponse {
  ok: true;
  message: string;
  phone: string;
  expiresInMinutes: number;
  resendAfterSeconds: number;
}

export const api = {
  requestOtp: (phone: string) =>
    call<RequestOtpResponse>('/auth/request-otp', { method: 'POST', body: JSON.stringify({ phone }) }),
  verifyOtp: (phone: string, code: string) =>
    call<{ ok: true; activeMemberId: string; linkedMembers: LinkedMember[] }>(
      '/auth/verify-otp', { method: 'POST', body: JSON.stringify({ phone, code }) }),
  me: () => call<MeResponse>('/me'),
  family: () => call<FamilyResponse>('/me/family'),
  switchMember: (memberId: string) =>
    call<{ ok: true; activeMemberId: string }>('/me/switch', { method: 'POST', body: JSON.stringify({ memberId }) }),
  logout: () => call<{ ok: true }>('/auth/logout', { method: 'POST' }),
};
