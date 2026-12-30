/**
 * Register the WaveWorld offline-capable Service Worker after window load.
 * No-op on file:// URLs or environments without navigator.serviceWorker,
 * and silently swallows registration errors so headless/dev sessions stay clean.
 */
export function registerServiceWorker(): void {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
  if (window.location.protocol === 'file:') return;
  if (!('serviceWorker' in navigator)) return;

  const register = (): void => {
    void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Ignore registration failures in dev, headless, or restricted contexts.
    });
  };

  if (document.readyState === 'complete') {
    register();
  } else {
    window.addEventListener('load', register, { once: true });
  }
}
