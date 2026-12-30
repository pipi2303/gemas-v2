import { tenantFetch, storagePrefix } from './tenantPath';
import { collectionEnabled, loadAppConfig } from './appConfig';
import { toast } from 'sonner';

// Only a successful server response may enable background writes.
let signedIn = false;
let sessionVersion = 0;
export function setSessionActive(active: boolean) {
  if (!active) sessionVersion++;
  signedIn = active;
}
export function hasSession() { return signedIn; }

// Remove credentials left by older builds. Browser storage never proves identity.
export function removeLegacySession() {
  try {
    for (const key of ['token', 'gemas_token', 'currentUser']) {
      localStorage.removeItem(storagePrefix + key);
    }
  } catch { /* storage may be disabled */ }
}

// Bug fix (produksi bahterakasih.raksadigital.com, 2026-10-02): payload.error
// di beberapa route LAMA (mis. endpoint generik /api/data/*) memang berupa
// string polos, tapi route Finance Add-on yang lebih baru mengirim
// payload.error sebagai OBJEK terstruktur { code, message } (lihat
// financeLedger.ts dkk). Kode lama di bawah ini langsung melempar
// `new Error(payload.error)` tanpa cek tipe -- kalau payload.error sebuah
// objek, JavaScript otomatis meng-konversi jadi string "[object Object]"
// (coercion bawaan Error constructor), jadi pesan error ASLI dari server
// hilang total & user cuma melihat toast "[object Object]" yang tidak
// bermakna apa-apa. Helper ini menerima KEDUA bentuk (string ATAU
// {code,message}) supaya pesan error asli selalu sampai ke user, apa pun
// konvensi response error yang dipakai route yang dipanggil.
function extractErrorMessage(payload: any, fallback: string): string {
  const err = payload?.error;
  if (typeof err === 'string' && err) return err;
  if (err && typeof err === 'object' && typeof err.message === 'string' && err.message) return err.message;
  if (typeof payload?.message === 'string' && payload.message) return payload.message;
  return fallback;
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const collection = /^\/api\/data\/([a-zA-Z0-9_-]+)(?:\/|$|\?)/.exec(url)?.[1];
  if (collection && !collectionEnabled(collection)) {
    if (method === 'GET' && url === '/api/data/' + collection) return [] as T;
    throw new Error('Fitur tidak tersedia untuk gereja ini.');
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  let res: Response;
  try {
    res = await tenantFetch(url, {
      method,
      credentials: 'include', // kirim httpOnly cookie otomatis jika didukung browser
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch (err: any) {
    throw new Error(err?.message || 'Gagal terhubung ke server');
  }

  // Baca respons sebagai teks terlebih dahulu untuk menghindari crash 'Unexpected token <' jika server mengembalikan HTML
  const text = await res.text().catch(() => '');
  let payload: any = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      // Jika respons berupa HTML (mis. 502/503 atau fallback SPA Vite saat server me-restart)
      if (text.trim().startsWith('<')) {
        if (!res.ok) {
          throw new Error(`Server error (${res.status}): Layanan sedang memuat. Coba beberapa saat lagi.`);
        }
        throw new Error(`Endpoint ${url} tidak tersedia (respons halaman web, bukan data JSON).`);
      }
      payload = { error: text.slice(0, 150) };
    }
  } else if (res.ok) {
    // Bug fix (produksi trinitas.raksadigital.com, 2026-09-20): server ini SELALU
    // mengirim body JSON di setiap respons sukses -- tidak ada satupun endpoint yang
    // sengaja mengembalikan body kosong. Body kosong padahal status 2xx berarti
    // koneksi terputus di tengah jalan (mis. net::ERR_HTTP2_PING_FAILED) sebelum body
    // selesai terkirim/terbaca browser. Sebelumnya baris `payload ?? {}` di bawah diam-
    // diam mengubah ini jadi objek kosong {} -- untuk endpoint yang seharusnya
    // mengembalikan array (mis. /api/data/masterData), {} lolos begitu saja ke state
    // React lalu meledak begitu ada kode yang memanggil .filter()/.map() di atasnya
    // ("Ea.filter is not a function", crash total ke ErrorBoundary). Dengan dilempar
    // sebagai error di sini, SEMUA pemanggil yang sudah punya .catch(() => [...]) --
    // sudah ada di puluhan tempat di seluruh aplikasi -- otomatis menangkapnya dan
    // fallback ke nilai default yang aman, alih-alih diam-diam meneruskan data rusak.
    throw new Error(`Respons kosong dari ${url} (status ${res.status}) -- kemungkinan koneksi terputus di tengah jalan. Coba muat ulang.`);
  }

  if (res.status === 401) {
    if (!url.includes('/api/auth/login')) {
      if (signedIn) {
        setSessionActive(false);
        window.dispatchEvent(new Event('gemas:session-ended'));
      }
    }
    throw new Error(extractErrorMessage(payload, 'Sesi telah berakhir atau tidak memiliki izin'));
  }

  // Security fix (QA pass 2026-09-15, finding H-1): server sekarang menolak
  // (403 + code MUST_CHANGE_PASSWORD) semua request dari user yang masih
  // wajib mengganti password default. Tanpa ini, request2 tsb akan diam2
  // gagal (mis. loadAllData() di AppContext menangkap error lalu meng-set
  // data kosong) dan pengguna hanya melihat aplikasi "kosong" tanpa
  // penjelasan. Broadcast event global supaya DashboardLayout bisa
  // memaksa modal ganti password terbuka, di manapun request ini dipanggil.
  if (res.status === 403 && payload?.code === 'MUST_CHANGE_PASSWORD') {
    try {
      window.dispatchEvent(new CustomEvent('gemas:must-change-password'));
    } catch { /* SSR/non-browser guard, aman diabaikan */ }
  }

  if (res.status === 403 && payload?.code === 'FEATURE_DISABLED') {
    void loadAppConfig()
    toast.info('Hubungi pengelola GEMAS untuk menyesuaikan akses paket.', {id:'feature-disabled'})
  }
  if (!res.ok) {
    throw new Error(extractErrorMessage(payload, `HTTP ${res.status}`));
  }

  return (payload ?? {}) as T;
}

// Bound concurrent collection reads during startup. Never queue writes or authentication.
const waiting: Array<() => void> = [];
let activeReads = 0;
async function readCollection<T>(url: string): Promise<T> {
  const version = sessionVersion;
  if (activeReads < 4) activeReads++;
  else await new Promise<void>(resume => waiting.push(resume));
  try {
    if (version !== sessionVersion) throw new Error('Sesi telah berubah.');
    return await request<T>('GET', url);
  } finally {
    const next = waiting.shift();
    if (next) next();
    else activeReads--;
  }
}

export const api = {
  get:    <T>(url: string)                => url.startsWith('/api/data/') ? readCollection<T>(url) : request<T>('GET', url),
  post:   <T>(url: string, body: unknown) => request<T>('POST',   url, body),
  put:    <T>(url: string, body: unknown) => request<T>('PUT',    url, body),
  delete: <T>(url: string)                => request<T>('DELETE', url),
};

/** Fire-and-forget upsert — tidak block UI */
export function apiSave(collection: string, id: string, data: unknown) {
  if (!collectionEnabled(collection)) return;
  if (!hasSession()) return; // Jangan request jika belum login
  api.put(`/api/data/${collection}/${id}`, data)
    .catch(err => {
      console.warn(`[apiSave] ${collection}/${id}:`, err?.message || err);
    });
}

/** Fire-and-forget delete — tidak block UI */
export function apiRemove(collection: string, id: string) {
  if (!hasSession()) return; // Jangan request jika belum login
  api.delete(`/api/data/${collection}/${id}`)
    .catch(err => {
      console.warn(`[apiRemove] ${collection}/${id}:`, err?.message || err);
    });
}
