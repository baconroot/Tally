import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => reg.update().catch(() => undefined))
      .catch(() => undefined);

    // Self-heal once if an older cached HTML referenced a replaced CSS bundle after a deploy
    const links = Array.from(
      document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href^="/assets/"]')
    );
    const missingCss = links.length > 0 && links.every((l) => !l.sheet);
    if (missingCss && !sessionStorage.getItem('tally_css_reloaded')) {
      sessionStorage.setItem('tally_css_reloaded', '1');
      caches
        ?.keys()
        .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
        .catch(() => undefined)
        .finally(() => window.location.reload());
    } else if (!missingCss) {
      sessionStorage.removeItem('tally_css_reloaded');
    }
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
