import { tenantFetch } from '../lib/tenantPath';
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
    res = await tenantFetch(BASE + path, {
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
  hasConsented?: boolean;
  consentVersion?: string;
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

export interface OfferingConfig {
  qrisUrl?: string;         // legacy fallback
  qrisMap?: Record<string, string>; // per jenis
  jenis: string[];
}

export interface JemaatOffering {
  id: string;
  jenis: string;
  nominal: number;
  catatan: string | null;
  status: 'pending' | 'verified' | 'rejected';
  created_at: string;
  note_admin: string | null;
}

export interface RequestOtpResponse {
  ok: true;
  message: string;
  email: string;
  expiresInMinutes: number;
  resendAfterSeconds: number;
}

export interface WartaItem {
  id: string; title: string; date: string; week?: number; month?: number; year?: number;
  sections?: { id: string; title: string; content: string; order: number }[];
  announcements?: string[];
}

export interface WorshipScheduleItem {
  id: string; type: string; title: string; date: string; time: string;
  location: string; sermon_theme?: string; bible_verse?: string;
}

export interface EventItem {
  id: string; title: string; date: string; time: string; location: string;
  type: string; status: string; description?: string;
}

export const api = {
  requestOtp: (email: string) =>
    call<RequestOtpResponse>('/auth/request-otp', { method: 'POST', body: JSON.stringify({ email }) }),
  verifyOtp: (email: string, code: string) =>
    call<{ ok: true; activeMemberId: string; linkedMembers: LinkedMember[] }>(
      '/auth/verify-otp', { method: 'POST', body: JSON.stringify({ email, code }) }),
  me: () => call<MeResponse>('/me'),
  family: () => call<FamilyResponse>('/me/family'),
  switchMember: (memberId: string) =>
    call<{ ok: true; activeMemberId: string }>('/me/switch', { method: 'POST', body: JSON.stringify({ memberId }) }),
  logout: () => call<{ ok: true }>('/auth/logout', { method: 'POST' }),
  offeringConfig: () => call<OfferingConfig>('/offerings/config'),
  offeringHistory: () => call<JemaatOffering[]>('/offerings'),
  submitOffering: (data: { jenis: string; nominal: number; catatan?: string; bukti?: string }) =>
    call<JemaatOffering>('/offerings', { method: 'POST', body: JSON.stringify(data) }),
  recordConsent: () => call<{ ok: true }>('/consent', { method: 'POST' }),
  pushSubscribe: (sub: PushSubscriptionJSON) =>
    call<{ ok: true }>('/push/subscribe', { method: 'POST', body: JSON.stringify(sub) }),
  pushUnsubscribe: (endpoint: string) =>
    call<{ ok: true }>('/push/unsubscribe', { method: 'DELETE', body: JSON.stringify({ endpoint }) }),
  wartas: () => call<WartaItem[]>('/wartas'),
  worshipSchedules: () => call<WorshipScheduleItem[]>('/worship-schedules'),
  events: () => call<EventItem[]>('/events'),
  myRegistrations: () => call<string[]>('/events/my-registrations'),
  registerEvent: (id: string) => call<{ ok: true }>(`/events/${id}/register`, { method: 'POST' }),
  cancelEventRegistration: (id: string) => call<{ ok: true }>(`/events/${id}/register`, { method: 'DELETE' }),
  requestAccountDeletion: (reason?: string) =>
    call<{ ok: true }>('/account-deletion-request', { method: 'POST', body: JSON.stringify({ reason }) }),
  mySchedules: () => call<ServiceConfirmation[]>('/my-schedules'),
  confirmSchedule: (token: string, action: 'confirmed' | 'declined', notes?: string) =>
    tenantFetch(`/api/v2/service-confirm/${token}`, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, notes }),
    }).then(r => r.json() as Promise<{ ok: true; status: string }>),
  getConfirmInfo: (token: string) =>
    tenantFetch(`/api/v2/service-confirm/${token}`, { credentials: 'same-origin' })
      .then(r => r.json() as Promise<ServiceConfirmation>),
};

export interface ServiceConfirmation {
  id?: string;
  schedule_title: string;
  schedule_date: string;
  schedule_time: string | null;
  officer_name: string;
  officer_category: string;
  status: 'pending' | 'confirmed' | 'declined';
  responded_at: string | null;
  notes: string | null;
  token?: string;
}
