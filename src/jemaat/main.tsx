import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import './jemaat.css';

createRoot(document.getElementById('root')!).render(<App />);

// Service worker khusus aplikasi jemaat (scope /jemaat/). Versi baru langsung
// dipakai pada pembukaan berikutnya; tidak ada form panjang yang bisa hilang.
registerSW({ immediate: true });
