/* WaveWorld offline-capable Service Worker (cache name: waveworld-v1) */
const CACHE_NAME = 'waveworld-v1';

const CORE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/data/level.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

const STATIC_PREFIXES = ['/assets/', '/art/', '/audio/', '/data/', '/icons/'];

function isCacheableStatic(pathname) {
  if (pathname === '/manifest.webmanifest') return true;
  return STATIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

function isStorableResponse(response) {
  return Boolean(response && response.status === 200 && response.type === 'basic');
}

/**
 * Satisfy an HTTP Range request from a full cached 200 OK Response so iOS Safari
 * audio playback keeps working seamlessly when offline.
 */
async function sliceCachedRange(cachedResponse, rangeHeader) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return cachedResponse;

  const buffer = await cachedResponse.arrayBuffer();
  const total = buffer.byteLength;
  const startRaw = match[1];
  const endRaw = match[2];

  let start = 0;
  let end = total - 1;

  if (startRaw === '' && endRaw === '') {
    return cachedResponse;
  } else if (startRaw === '') {
    const suffix = Number.parseInt(endRaw, 10);
    if (Number.isNaN(suffix) || suffix <= 0) {
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${total}` },
      });
    }
    start = Math.max(0, total - suffix);
  } else {
    start = Number.parseInt(startRaw, 10);
    end = endRaw === '' ? total - 1 : Math.min(total - 1, Number.parseInt(endRaw, 10));
  }

  if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${total}` },
    });
  }

  const headers = new Headers(cachedResponse.headers);
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Content-Range', `bytes ${start}-${end}/${total}`);
  headers.set('Content-Length', String(end - start + 1));

  return new Response(buffer.slice(start, end + 1), {
    status: 206,
    statusText: 'Partial Content',
    headers,
  });
}

async function handleNavigation(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (isStorableResponse(response)) {
      await cache.put('/index.html', response.clone());
    }
    return response;
  } catch {
    return (
      (await cache.match('/index.html')) ||
      (await cache.match('/')) ||
      new Response('Offline', {
        status: 503,
        statusText: 'Offline',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })
    );
  }
}

async function handleStatic(request, url) {
  const cache = await caches.open(CACHE_NAME);
  const rangeHeader = request.headers.get('range');

  if (rangeHeader) {
    const cachedFull = (await cache.match(url.pathname)) || (await cache.match(request, { ignoreSearch: true }));
    if (cachedFull && cachedFull.status === 200) {
      return sliceCachedRange(cachedFull, rangeHeader);
    }
    // Never pass 206 partial responses to cache.put()
    return fetch(request);
  }

  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (isStorableResponse(response)) {
    await cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => Promise.allSettled(CORE_ASSETS.map((asset) => cache.add(asset))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('waveworld-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request));
    return;
  }

  if (isCacheableStatic(url.pathname)) {
    event.respondWith(handleStatic(request, url));
  }
});
