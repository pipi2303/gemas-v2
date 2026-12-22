import { tenantPath } from '../lib/tenantPath';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { loadAppConfig, jemaatNameOf } from '../lib/appConfig';
import './jemaat.css';

loadAppConfig().then(cfg => {
  document.title = cfg.church.brandName || `Jemaat ${jemaatNameOf(cfg.church.name)}`;
  createRoot(document.getElementById('root')!).render(<App />);
});

// Service worker khusus aplikasi jemaat (scope /jemaat/). Versi baru langsung
// dipakai pada pembukaan berikutnya; tidak ada form panjang yang bisa hilang.
if (!tenantPath) registerSW({ immediate: true });
