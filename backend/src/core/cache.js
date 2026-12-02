/**
 * Mijozlar uchun oddiy xotira keshi.
 *
 * Katalog, storylar va sozlamalar kamdan-kam o'zgaradi, lekin ilova har
 * ochilganda ularni so'raydi. Bir necha soniyalik kesh bazaga boradigan
 * so'rovlarni keskin kamaytiradi va ilova tezroq ochiladi.
 *
 * Admin panelda biror narsa o'zgartirilsa — kesh darhol tozalanadi,
 * ya'ni mijoz eski ma'lumotni ko'rmaydi.
 */
import crypto from 'crypto';
import zlib from 'zlib';

const TTL_MS = 60 * 1000;

const store = new Map(); // key -> { value, expiresAt, body?, gz?, etag? }
const loading = new Map(); // key -> Promise — bir vaqtda kelgan so'rovlar bazaga bitta bo'lib boradi
let generation = 0; // clearCache() dan oldin boshlangan yuklash eski ma'lumotni keshga yozmasin

async function entry(key, loader) {
  const now = Date.now();
  const hit = store.get(key);
  if (hit && hit.expiresAt > now) return hit;

  if (!loading.has(key)) {
    const gen = generation;
    const job = (async () => {
      const value = await loader();
      const fresh = { value, expiresAt: Date.now() + TTL_MS };
      if (gen === generation) store.set(key, fresh);
      return fresh;
    })().finally(() => loading.delete(key));
    loading.set(key, job);
  }
  return loading.get(key);
}

export async function cached(key, loader) {
  return (await entry(key, loader)).value;
}

/**
 * Keshdagi javobni to'g'ridan-to'g'ri yuboradi: JSON matni va uning siqilgan
 * (gzip) nusxasi bir marta tayyorlanadi, keyingi so'rovlarga tayyori beriladi.
 * Server (Render bepul tarifi — juda kuchsiz protsessor) har safar katta
 * katalogni qaytadan JSON qilib siqib o'tirmaydi. Ma'lumot o'zgarmagan bo'lsa
 * telefon 304 oladi va hech narsa qayta yuklanmaydi.
 */
export async function sendCached(req, res, key, loader) {
  const e = await entry(key, loader);
  if (!e.body) {
    e.body = Buffer.from(JSON.stringify(e.value));
    e.gz = zlib.gzipSync(e.body, { level: 6 });
    e.etag = `"${crypto.createHash('sha1').update(e.body).digest('base64url')}"`;
  }

  res.set('ETag', e.etag);
  res.set('Cache-Control', 'private, no-cache');
  res.set('Vary', 'Accept-Encoding');
  if (req.headers['if-none-match'] === e.etag) return res.status(304).end();

  res.type('application/json');
  if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    res.set('Content-Encoding', 'gzip');
    return res.send(e.gz);
  }
  return res.send(e.body);
}

// Admin biror narsani o'zgartirsa chaqiriladi
export function clearCache() {
  generation++;
  store.clear();
}

export default { cached, sendCached, clearCache };
