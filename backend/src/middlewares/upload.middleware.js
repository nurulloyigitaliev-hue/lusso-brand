// Rasm yuklash (mahsulot rasmlari va to'lov cheklari)
import multer from 'multer';
import sharp from 'sharp';
import path from 'path';
import fs from 'fs';
import config from '../config/default.js';
import prisma from '../database/connection.js';
import { rememberUpload } from '../core/uploads.js';
import { setImageCache } from '../core/thumbs.js';

if (!fs.existsSync(config.uploadsDir)) fs.mkdirSync(config.uploadsDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, config.uploadsDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
    const name = `${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`;
    cb(null, name);
  },
});

const multerImage = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024 }, // 8 MB
  fileFilter: (req, file, cb) => {
    if (/^image\//.test(file.mimetype)) cb(null, true);
    else cb(new Error('Faqat rasm yuklash mumkin'));
  },
});

/**
 * Telefondan yuklangan rasm 3–8 MB, 4000px bo'lishi mumkin. Shundayligicha
 * saqlansa ilova, panel va bot uni har safar to'liq yuklab sekinlashadi,
 * kichik rasm tayyorlash ham kuchsiz serverni uzoq band qiladi. Shuning uchun
 * rasm bir marta kichraytiriladi (sifat ko'zga sezilmaydi). Kichraytirib
 * bo'lmasa (noodatiy format) — asl fayl o'zgarishsiz qoladi.
 */
const SHRINK_FROM_BYTES = 500 * 1024;

async function shrinkImage(file, maxSide) {
  try {
    const input = await fs.promises.readFile(file.path);
    const meta = await sharp(input).metadata();
    if ((meta.pages || 1) > 1) return input; // animatsiyali rasm — tegilmaydi
    const big = Math.max(meta.width || 0, meta.height || 0) > maxSide;
    if (!big && input.length < SHRINK_FROM_BYTES) return input;

    const img = sharp(input).rotate().resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true });
    // Shaffof fonli rasm PNG bo'lib qoladi, qolganlari — JPEG
    const out = meta.hasAlpha
      ? await img.png({ compressionLevel: 9 }).toBuffer()
      : await img.jpeg({ quality: 82, mozjpeg: true }).toBuffer();
    if (out.length >= input.length) return input;

    const ext = meta.hasAlpha ? '.png' : '.jpg';
    const name = path.basename(file.filename, path.extname(file.filename)) + ext;
    const target = path.join(path.dirname(file.path), name);
    await fs.promises.writeFile(target, out);
    if (target !== file.path) await fs.promises.unlink(file.path).catch(() => {});
    Object.assign(file, { filename: name, path: target, mimetype: meta.hasAlpha ? 'image/png' : 'image/jpeg', size: out.length });
    return out;
  } catch (err) {
    console.error("⚠️  Rasmni kichraytirib bo'lmadi, asli saqlanadi:", err.message);
    return fs.promises.readFile(file.path);
  }
}

// Yuklangan faylni bazaga ham yozadi — server qayta ishga tushsa ham rasm yo'qolmaydi
const saveToDatabase = (maxSide) =>
  async function saveToDatabase(req, res, next) {
    if (!req.file) return next();
    try {
      const data = await shrinkImage(req.file, maxSide);
      await prisma.uploadedFile.create({
        data: { name: req.file.filename, mime: req.file.mimetype, data },
      });
      rememberUpload(req.file.filename);
      next();
    } catch (err) {
      next(err);
    }
  };

// maxSide — rasmning eng uzun tomoni (px). Mahsulot/story uchun 1600 yetarli,
// to'lov chekida mayda yozuvlar o'qilishi uchun kattaroq qoldiriladi
export const uploadImage = {
  single: (field, { maxSide = 1600 } = {}) => [multerImage.single(field), saveToDatabase(maxSide)],
};

/**
 * Diskda topilmagan rasmni bazadan beradi (va diskka qayta yozib qo'yadi).
 * express.static dan keyin ulanadi.
 */
export async function serveFromDatabase(req, res, next) {
  const name = path.basename(req.params.name);
  try {
    const file = await prisma.uploadedFile.findUnique({ where: { name } });
    if (!file) return next();
    fs.promises.writeFile(path.join(config.uploadsDir, name), file.data).catch(() => {});
    res.set('Content-Type', file.mime);
    setImageCache(res);
    res.send(Buffer.from(file.data));
  } catch (err) {
    next(err);
  }
}

export default uploadImage;
