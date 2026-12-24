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

    // Self-heal once if browser HTTP disk cache ever held a broken stylesheet across deploys
    const hasAppCss = Boolean(
      getComputedStyle(document.documentElement).getPropertyValue('--ink').trim()
    );
    if (!hasAppCss && !sessionStorage.getItem('tally_css_reloaded')) {
      sessionStorage.setItem('tally_css_reloaded', '1');
      const cssHrefs = Array.from(
        document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href^="/assets/"]')
      ).map((l) => l.href);
      Promise.all([
        ...cssHrefs.map((href) => fetch(href, { cache: 'reload' }).catch(() => undefined)),
        caches
          ?.keys()
          .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
          .catch(() => undefined),
      ]).finally(() => window.location.reload());
    } else if (hasAppCss) {
      sessionStorage.removeItem('tally_css_reloaded');
    }
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
