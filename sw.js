// Relative to this registration, including when hosted under /nearby/.
const scope = self.registration.scope
const prefix = 'nearby-shell:' + scope + ':'
const cacheName = prefix + '3'
const local = new Set([
  'manifest.webmanifest', 'icons/nearby.svg', 'icons/nearby-192.png',
  'icons/nearby-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png',
  'data/catalog.json', 'sule.png', 'photos/credits.json',
  'photos/strand.jpg', 'photos/ykko.jpg', 'photos/skybar.jpg',
])
// Public map data and the Burmese audio pack. Never cache routes or GPS.
const onDemand = new Set(['data/yangon.json','data/bus-stops.json','data/myanmar-towns.json',
  'data/mm-junctions.json','data/roads.json','data/roads-source.json','data/yangon-search.json',
  'data/yangon-streets.json','data/yangon-transit.json','data/my-guide-v1.mp3'])
const hashed = /^assets\/[\w.-]+-[\w-]{8,}\.(?:js|css|woff2)$/
const valid = response => response.status === 200 && !response.redirected &&
  !/\bno-store\b/i.test(response.headers.get('cache-control') || '')
const html = response => response.headers.get('content-type')?.includes('text/html')
const revalidate = previous => ({
  cache: 'no-cache',
  signal: previous ? AbortSignal.timeout?.(6500) : undefined,
})

function validAsset(path, response) {
  if (!valid(response) || html(response)) return false
  const type = response.headers.get('content-type') || ''
  if (path.endsWith('.js')) return /(?:java|ecma)script/i.test(type)
  if (path.endsWith('.css')) return type.includes('text/css')
  if (path.endsWith('.json')) return type.includes('application/json')
  if (path.endsWith('.mp3')) return type.includes('audio/')
  return true
}

// Only immutable build assets use the cache first. Revalidate place data and
// public files online, retaining the last good copy if the network fails.
async function asset(path) {
  const url = scope + path
  const cache = await caches.open(cacheName)
  const previous = await cache.match(url)
  const immutable = hashed.test(path)||path==='data/my-guide-v1.mp3'
  if (immutable && previous) return previous
  try {
    const response = await fetch(url, immutable ? {} : revalidate(previous))
    if (!validAsset(path, response)) return previous || response
    await cache.put(url, response.clone())
    return response
  } catch (error) {
    if (previous) return previous
    throw error
  }
}

// Vite changes bundle names independently of sw.js. Discover each release's
// entry files from its own HTML and save the document only after all are ready.
function entries(source) {
  const paths = new Set()
  for (const match of source.matchAll(/(?:href|src)=["'](?:\.\/)?(assets\/[^"']+)["']/g)) {
    if (hashed.test(match[1])) paths.add(match[1])
  }
  return paths
}

async function page() {
  const cache = await caches.open(cacheName)
  const previous = await cache.match(scope)
  let response
  try {
    response = await fetch(scope, revalidate(previous))
    if (!valid(response) || !html(response)) return previous || response
    const source = await response.clone().text()
    const files = entries(source)
    if (![...files].some(path => path.endsWith('.js'))) return previous || response
    const old = await previous?.clone().text()
    await Promise.all([...files].map(async path => {
      const file = await asset(path)
      if (!validAsset(path, file)) throw new Error('Incomplete Nearby build')
      if (old !== source && path.endsWith('.css')) {
        const css = await file.text()
        for (const [, name] of css.matchAll(/url\(["']?(?:\.\/)?([\w.-]+\.woff2)["']?\)/g)) {
          if (hashed.test('assets/' + name)) files.add('assets/' + name)
        }
      }
    }))
    if (old !== source) {
      await Promise.allSettled([...files].filter(path => path.endsWith('.woff2')).map(asset))
      await cache.put(scope, response.clone())
      // Retain the previous entry for open tabs and recent lazy chunks. Lazy
      // imports carry their own content hashes and are never fetched on install.
      const keep = new Set([...files, ...entries(old || '')])
      let lazy = 0
      for (const request of (await cache.keys()).reverse()) {
        const path = request.url.slice(scope.length)
        if (path.endsWith('.js') && !path.startsWith('assets/index-') && lazy++ < 8) continue
        if (hashed.test(path) && !keep.has(path)) await cache.delete(request)
      }
    }
    return response
  } catch (error) {
    if (previous || response) return previous || response
    throw error
  }
}

self.addEventListener('install', event => {
  event.waitUntil(Promise.all([
    page().then(async () => {
      const cache = await caches.open(cacheName)
      if (!await cache.match(scope)) throw new Error('Missing Nearby shell')
    }),
    Promise.allSettled([...local].map(asset)),
  ]))
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key)
    }
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET' || !request.url.startsWith(scope) || request.headers.has('range')) return
  const path = request.url.slice(scope.length)
  // Exclude everything else, including tiles, directions, query strings and
  // unrelated pages served by this origin.
  if (request.mode === 'navigate' && (path === '' || path === 'index.html')) {
    event.respondWith(page().catch(() => fetch(request)))
  } else if (local.has(path) || onDemand.has(path) || hashed.test(path)) {
    event.respondWith(asset(path).catch(() => fetch(request)))
  }
})
