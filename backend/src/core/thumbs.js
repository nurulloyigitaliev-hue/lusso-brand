/**
 * Kichik rasmlar (thumbnail).
 *
 * Kartochkalarda 1200px lik asl rasm kerak emas. "/uploads/x.jpg?w=480" so'ralsa
 * rasm 480px li WebP qilib beriladi (5–8 marta yengil). Bir marta tayyorlanib
 * diskda VA bazada saqlanadi: Render serverni qayta ishga tushirganda disk
 * tozalanadi, lekin rasmlar bazadan bir zumda olinadi — kuchsiz protsessorda
 * hammasini qaytadan tayyorlab, ilovani sekinlashtirib o'tirmaydi.
 * Brauzer va Vercel uni 30 kun eslab qoladi.
 * Biror sabab bilan tayyorlab bo'lmasa — asl rasm beriladi.
 */
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import config from '../config/default.js';
import prisma from '../database/connection.js';

// Render bepul tarifida protsessor juda kuchsiz va xotira 512 MB:
// bitta rasm bitta oqimda, kesh xotirada saqlanmaydi
sharp.concurrency(1);
sharp.cache(false);

const SIZES = [240, 480, 720, 1080];
const THUMBS = path.join(config.uploadsDir, '_thumbs');
const MAX_PARALLEL = 2; // bir vaqtda nechta rasm tayyorlanadi (qolganlari navbat kutadi)
const pending = new Map(); // bir xil rasm bir vaqtda ikki marta tayyorlanmasin

const CACHE_HEADERS = {
  'Cache-Control': 'public, max-age=2592000, s-maxage=2592000, immutable',
  // Vercel CDN uchun (brauzerga yetib bormaydi)
  'CDN-Cache-Control': 'public, max-age=2592000, immutable',
};

let running = 0;
const queue = [];
async function limited(fn) {
  if (running >= MAX_PARALLEL) await new Promise((r) => queue.push(r));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    queue.shift()?.();
  }
}

async function readSource(rel) {
  const file = path.join(config.uploadsDir, rel);
  if (!file.startsWith(config.uploadsDir + path.sep)) return null;
  try {
    return await fs.promises.readFile(file);
  } catch {
    // Server qayta ishga tushib diskdagi fayl o'chgan bo'lsa — bazadan
    const row = await prisma.uploadedFile.findUnique({ where: { name: path.basename(rel) } });
    return row ? Buffer.from(row.data) : null;
  }
}

// Bazadagi nomi: "_t480_rasm.jpg.webp" (asl fayllar nomi hech qachon "_" bilan boshlanmaydi)
const dbName = (width, rel) => `_t${width}_${rel.replace(/[\\/]/g, '__')}.webp`;

async function makeThumb(rel, width, out) {
  await fs.promises.mkdir(THUMBS, { recursive: true });

  // 1. Avval tayyorlangan bo'lsa — bazadan (protsessor ishlatilmaydi)
  const name = dbName(width, rel);
  const saved = await prisma.uploadedFile.findUnique({ where: { name } }).catch(() => null);
  if (saved) {
    await fs.promises.writeFile(out, saved.data);
    return true;
  }

  // 2. Yangidan tayyorlash
  const src = await readSource(rel);
  if (!src) return false;
  const buf = await limited(() =>
    sharp(src).rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 74 }).toBuffer()
  );
  await fs.promises.writeFile(out, buf);
  prisma.uploadedFile
    .create({ data: { name, mime: 'image/webp', data: buf } })
    .catch(() => {}); // boshqa so'rov allaqachon yozgan bo'lishi mumkin
  return true;
}

// app.use('/uploads', serveThumb) — express.static dan oldin ulanadi
export async function serveThumb(req, res, next) {
  const w = Number(req.query.w);
  if (!w || req.method !== 'GET') return next();

  const width = SIZES.find((s) => s >= w) || SIZES[SIZES.length - 1];
  let rel;
  try {
    rel = path.normalize(decodeURIComponent(req.path)).replace(/^[\\/]+/, '');
  } catch {
    return next();
  }
  if (!rel || rel.startsWith('..') || rel.startsWith('_')) return next();
  const out = path.join(THUMBS, `${width}-${rel.replace(/[\\/]/g, '__')}.webp`);

  try {
    if (!fs.existsSync(out)) {
      if (!pending.has(out)) pending.set(out, makeThumb(rel, width, out).finally(() => pending.delete(out)));
      if (!(await pending.get(out))) return next();
    }
    res.set(CACHE_HEADERS);
    res.type('image/webp');
    res.sendFile(out);
  } catch (err) {
    console.error('⚠️  Kichik rasm tayyorlanmadi:', rel, err.message);
    next();
  }
}

// Asl rasmlar ham brauzer va Vercel CDN'da saqlansin (nomi o'zgarmas — rasm almashsa nomi ham yangi).
// Faqat rasm topilganda qo'yiladi: "topilmadi" javobi CDN'da qolib ketmasligi uchun
export function setImageCache(res) {
  res.set(CACHE_HEADERS);
}

export default serveThumb;
