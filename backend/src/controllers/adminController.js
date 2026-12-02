// Admin Panel API (CRUD, statistika, rassilka)
import config from '../config/default.js';
import prisma from '../database/connection.js';
import { signAdminToken, verifyInitData } from '../middlewares/auth.middleware.js';
import { registerFailedLogin, clearFailedLogins } from '../middlewares/ratelimit.middleware.js';
import ProductModel from '../models/Product.js';
import OrderModel from '../models/Order.js';
import UserModel from '../models/User.js';
import SettingModel from '../models/Setting.js';
import VisitModel from '../models/Visit.js';
import {
  notifyStatus,
  notifyFixRequest,
  runBroadcast,
  startBroadcastDelete,
  deleteStatus,
} from './botController.js';
import { botLink } from '../core/bot.js';

// ---------------- KIRISH ----------------
/**
 * Ikki xil kirish:
 *   1. initData — panel bot ichida ochilganda. Telegram imzosi tekshiriladi,
 *      foydalanuvchi admin bo'lsa parolsiz kiradi.
 *   2. password — panel brauzerda ochilganda.
 */
export async function login(req, res) {
  const { password, initData } = req.body || {};

  if (initData) return loginWithTelegram(initData, req, res);

  if (!config.browserAccess) {
    return res.status(403).json({
      code: 'BOT_ONLY',
      error: 'Admin panel hozircha faqat bot ichida ishlaydi. Botda /panel buyrug\'ini yuboring.',
    });
  }

  if (typeof password !== 'string' || !password.trim()) {
    return res.status(400).json({ error: 'Parolni kiriting' });
  }

  if (password.trim() !== (await SettingModel.panelPassword())) {
    const left = registerFailedLogin(req.loginIp);
    return res.status(401).json({
      code: 'BAD_PASSWORD',
      error: left > 0 ? `Parol noto'g'ri. Yana ${left} ta urinish qoldi.` : "Parol noto'g'ri",
    });
  }

  clearFailedLogins(req.loginIp);
  res.json({ token: signAdminToken(), via: 'password' });
}

async function loginWithTelegram(initData, req, res) {
  if (!config.botToken) {
    return res.status(503).json({ code: 'NO_BOT', error: 'Bot tokeni sozlanmagan' });
  }

  const tgUser = verifyInitData(initData, config.botToken);
  if (!tgUser) {
    return res
      .status(401)
      .json({ code: 'BAD_INITDATA', error: "Telegram ma'lumoti tasdiqlanmadi" });
  }

  const telegramId = String(tgUser.id);

  let dbUser = null;
  try {
    dbUser = await UserModel.findByTelegramId(telegramId);
  } catch {
    // Baza javob bermasa ham .env dagi ADMIN_IDS bo'yicha kirish mumkin qoladi
  }

  const isAdmin = Boolean(dbUser?.isAdmin) || config.adminIds.includes(telegramId);

  if (!isAdmin) {
    return res.status(403).json({
      code: 'NOT_ADMIN',
      error: 'Siz admin emassiz. Botga /admin PAROL deb yozing va qaytadan oching.',
    });
  }

  clearFailedLogins(req.loginIp);
  res.json({
    token: signAdminToken('telegram'),
    via: 'telegram',
    name: tgUser.first_name || 'Admin',
  });
}

// Render bepul tarifda uxlab qoladi — panel shu yo'l bilan uni uyg'otadi
export function health(req, res) {
  res.json({ ok: true, bot: Boolean(config.botToken), browser: config.browserAccess, botUrl: botLink() });
}

// ---------------- DASHBOARD ----------------
// Mini App'ni har kuni nechta mijoz ochgani (oxirgi 7 kun)
export async function visits(req, res) {
  res.json({ days: await VisitModel.daily(7) });
}

export async function stats(req, res) {
  const [data, lowStock, todayVisits] = await Promise.all([
    OrderModel.stats(),
    ProductModel.lowStock(3),
    VisitModel.today().catch(() => 0),
  ]);
  res.json({
    ...data,
    todayVisits,
    lowStock: lowStock.map((v) => ({
      product: v.product?.nameUz || '—',
      label: v.label,
      stock: v.stock,
    })),
  });
}

// ---------------- BUYURTMALAR ----------------
export async function listOrders(req, res) {
  res.json(await OrderModel.listAll({ status: req.query.status }));
}

export async function pendingOrders(req, res) {
  res.json({ count: await OrderModel.pendingCount() });
}

export async function getOrder(req, res) {
  const order = await OrderModel.byId(req.params.id);
  if (!order) return res.status(404).json({ error: 'Topilmadi' });
  res.json(order);
}

export async function updateOrder(req, res) {
  const { status, trackingNumber, adminNote } = req.body;
  const extra = {};
  if (trackingNumber !== undefined) extra.trackingNumber = trackingNumber || null;
  if (adminNote !== undefined) extra.adminNote = adminNote || null;

  const current = await OrderModel.byId(req.params.id);
  if (!current) return res.status(404).json({ error: 'Topilmadi' });

  const order = await OrderModel.updateStatus(req.params.id, status || current.status, extra);

  // Status o'zgarsa — mijozga bot orqali xabar
  if (status && status !== current.status) notifyStatus(order).catch(() => {});

  res.json(order);
}

// "Ma'lumot xato kiritildi" — mijozga manzilni qayta kiritish so'rovi boradi.
// sent: false — mijozga bot orqali yetib bormadi (saytdan buyurtma bergan yoki botni bloklagan)
export async function requestFix(req, res) {
  const current = await OrderModel.byId(req.params.id);
  if (!current) return res.status(404).json({ error: 'Topilmadi' });
  if (['SHIPPED', 'DELIVERED', 'CANCELLED'].includes(current.status)) {
    return res.status(400).json({ error: "Buyurtma jo'natilgan yoki bekor qilingan — manzilni o'zgartirib bo'lmaydi" });
  }

  const order = await OrderModel.requestFix(current.id);
  const sent = await notifyFixRequest(order);
  res.json({ order, sent });
}

// ---------------- SAVDONI TOZALASH ----------------
export async function salesSummary(req, res) {
  res.json(await OrderModel.salesSummary());
}

// Tasodifiy so'rov hamma narsani o'chirib yubormasligi uchun panel aniq
// tasdiq so'zini va ko'rsatilgan oxirgi buyurtma raqamini (maxId) yuboradi
export async function clearSales(req, res) {
  const { confirm, maxId } = req.body || {};
  if (confirm !== 'TOZALASH' || !Number.isInteger(maxId) || maxId < 0) {
    return res.status(400).json({ error: "Tozalash tasdiqlanmadi. Qaytadan urinib ko'ring." });
  }
  res.json(await OrderModel.clearSales(maxId));
}

// ---------------- MAHSULOTLAR ----------------
export async function listProducts(req, res) {
  res.json(await ProductModel.listAll());
}

// position — kategoriyadagi o'rni (1, 2, 3...). Bazada ustun emas, alohida qo'llanadi.
export async function createProduct(req, res) {
  const { position, ...data } = req.body || {};
  try {
    const product = await ProductModel.create(data);
    if (Number(position) >= 1) await ProductModel.place(product.id, position);
    res.json(product);
  } catch (err) {
    console.error('createProduct:', err);
    res.status(400).json({ error: err.message });
  }
}

export async function updateProduct(req, res) {
  const { position, ...data } = req.body || {};
  try {
    const product = await ProductModel.update(req.params.id, data);
    if (Number(position) >= 1) await ProductModel.place(product.id, position);
    res.json(product);
  } catch (err) {
    console.error('updateProduct:', err);
    res.status(400).json({ error: err.message });
  }
}

export async function deleteProduct(req, res) {
  await ProductModel.remove(req.params.id);
  res.json({ ok: true });
}

// Ombor: variantlar qoldig'ini yangilash — [{ id, stock }]
export async function updateStock(req, res) {
  try {
    res.json({ updated: await ProductModel.setStock(req.body.items) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

// ---------------- KATEGORIYALAR ----------------
export async function listCategories(req, res) {
  res.json(
    await prisma.category.findMany({
      orderBy: { sortOrder: 'asc' },
      include: { _count: { select: { products: true } } },
    })
  );
}

export async function createCategory(req, res) {
  try {
    res.json(await SettingModel.createCategory(req.body));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

export async function updateCategory(req, res) {
  // Faqat tahrirlanadigan maydonlar — id, _count va h.k. bazaga yuborilmaydi
  const data = {};
  for (const key of ['slug', 'nameUz', 'nameRu', 'emoji', 'sortOrder']) {
    if (req.body[key] !== undefined) data[key] = req.body[key];
  }
  // Katalogda kategoriya rasmlari ostidagi yozuv (masalan, "Premium luks sifatli atirlar")
  for (const key of ['noteUz', 'noteRu']) {
    if (req.body[key] !== undefined) data[key] = String(req.body[key] ?? '').trim().slice(0, 500);
  }
  // Plitka rasmi: bo'sh qoldirilsa — ilovada birinchi mahsulot rasmi chiqadi
  if (req.body.imageUrl !== undefined) data.imageUrl = req.body.imageUrl || null;
  try {
    res.json(await SettingModel.updateCategory(req.params.id, data));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

export async function deleteCategory(req, res) {
  try {
    await SettingModel.deleteCategory(req.params.id);
    res.json({ ok: true });
  } catch {
    res.status(400).json({ error: 'Bu kategoriyada mahsulotlar bor — avval ularni o\'chiring' });
  }
}

// ---------------- STORY ----------------
export async function listStories(req, res) {
  res.json(await SettingModel.stories(false));
}

export async function createStory(req, res) {
  res.json(await SettingModel.createStory(req.body));
}

export async function deleteStory(req, res) {
  await SettingModel.deleteStory(req.params.id);
  res.json({ ok: true });
}

// ---------------- MIJOZLAR ----------------
export async function listUsers(req, res) {
  res.json(await UserModel.list({ search: req.query.search || '' }));
}

// Rassilka sahifasi uchun faqat mijozlar soni (butun ro'yxatni yuklamasdan)
export async function usersCount(req, res) {
  res.json({ count: await UserModel.count() });
}

// ---------------- RASSILKA ----------------
export async function broadcast(req, res) {
  const { text, imageUrl, buttonText, buttonUrl } = req.body;
  if (!text) return res.status(400).json({ error: 'Matn kiritilmagan' });

  const { messages, ...result } = await runBroadcast({ text, imageUrl, buttonText, buttonUrl });

  await prisma.broadcast.create({
    data: {
      text,
      imageUrl: imageUrl || null,
      buttonText: buttonText || null,
      buttonUrl: buttonUrl || null,
      sentCount: result.sent,
      failCount: result.failed,
      messages,
    },
  });

  res.json(result);
}

// Rassilkani barcha mijozlardan o'chirish — fonda ketadi, panel holatni so'rab turadi
export async function removeBroadcast(req, res) {
  const { job, error } = await startBroadcastDelete(req.params.id);
  if (error) return res.status(400).json({ error });
  res.json({ job });
}

export function broadcastDeleteStatus(req, res) {
  res.json({ job: deleteStatus() });
}

export async function broadcastHistory(req, res) {
  res.json(
    await prisma.broadcast.findMany({ orderBy: { createdAt: 'desc' }, take: 20, omit: { messages: true } })
  );
}

// ---------------- SOZLAMALAR ----------------
export async function getSettings(req, res) {
  res.json(await SettingModel.get());
}

export async function updateSettings(req, res) {
  res.json(await SettingModel.update(req.body));
}

// ---------------- RASM YUKLASH ----------------
export function upload(req, res) {
  if (!req.file) return res.status(400).json({ error: 'Fayl yuklanmadi' });
  res.json({ url: `/uploads/${req.file.filename}` });
}
