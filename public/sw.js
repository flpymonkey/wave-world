/* WaveWorld offline-capable Service Worker (cache name: waveworld-v3) */
const CACHE_NAME = 'waveworld-v3';

const CORE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/data/level.json',
  '/data/level2.json',
  '/art/level2/manifest.json',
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
  headers.delete('Content-Encoding');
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

  const cached = (await cache.match(request)) || (await cache.match(url.pathname));
  if (cached) return cached;

  const response = await fetch(request);
  if (isStorableResponse(response)) {
    await cache.put(request, response.clone());
  }
  return response;
}

async function cacheInBatches(cache, urls, batchSize) {
  for (let i = 0; i < urls.length; i += batchSize) {
    const slice = urls.slice(i, i + batchSize);
    await Promise.allSettled(slice.map((url) => cache.add(url)));
  }
}

function extractBundleAssetPaths(html) {
  const found = new Set();
  const re = /(?:src|href)=["'](\.?\/assets\/[^"']+)["']/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const normalized = m[1].startsWith('./') ? m[1].slice(1) : m[1];
    if (normalized.startsWith('/assets/')) {
      found.add(normalized);
    }
  }
  return Array.from(found);
}

async function precacheEverything() {
  const cache = await caches.open(CACHE_NAME);

  // 1. Fetch & store index.html plus its Vite-hashed JS/CSS bundles.
  let bundlePaths = [];
  try {
    const indexRes = await fetch('/index.html', { cache: 'no-cache' });
    if (isStorableResponse(indexRes)) {
      const html = await indexRes.clone().text();
      await cache.put('/index.html', indexRes.clone());
      await cache.put('/', indexRes);
      bundlePaths = extractBundleAssetPaths(html);
    }
  } catch {
    // Fallback to CORE_ASSETS below if direct fetch fails.
  }

  // 2. Core shell + Vite bundles + manifests + icons.
  const coreSet = new Set([...CORE_ASSETS, '/art/manifest.json', ...bundlePaths]);
  await cacheInBatches(cache, Array.from(coreSet), 8);

  // 3. Art PNGs listed in /art/manifest.json.
  try {
    const artManifestRes = await cache.match('/art/manifest.json');
    if (artManifestRes) {
      const artManifest = await artManifestRes.json();
      const artUrls = Object.keys(artManifest).map((k) => {
        const entry = artManifest[k];
        const stem = typeof entry === 'string' ? entry : entry && entry.key ? entry.key : k;
        return `/art/${stem}.png`;
      });
      await cacheInBatches(cache, Array.from(new Set(artUrls)), 16);
    }
  } catch {
    // Tolerate missing art manifest.
  }

  // 3b. Level 2 art PNGs listed in /art/level2/manifest.json.
  try {
    const l2ManifestRes = await cache.match('/art/level2/manifest.json');
    if (l2ManifestRes) {
      const l2Manifest = await l2ManifestRes.json();
      const l2Urls = Object.keys(l2Manifest).map((k) => {
        const entry = l2Manifest[k];
        const stem = typeof entry === 'string' ? entry : entry && entry.key ? entry.key : k;
        return `/art/level2/${stem}.png`;
      });
      await cacheInBatches(cache, Array.from(new Set(l2Urls)), 16);
    }
  } catch {
    // Tolerate missing Level 2 art manifest.
  }

  // 4. Dual-format audio files referenced by /data/level.json (skip unused title music).
  try {
    const levelRes = await cache.match('/data/level.json');
    if (levelRes) {
      const level = await levelRes.json();
      const stems = new Set(Object.values(level.audioMap || {}));
      stems.delete('wave-happy-song');
      const audioUrls = [];
      for (const stem of stems) {
        audioUrls.push(`/audio/${stem}.m4a`);
        audioUrls.push(`/audio/${stem}.ogg`);
      }
      await cacheInBatches(cache, audioUrls, 8);
    }
  } catch {
    // Tolerate missing audio manifest.
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(precacheEverything().then(() => self.skipWaiting()));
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
