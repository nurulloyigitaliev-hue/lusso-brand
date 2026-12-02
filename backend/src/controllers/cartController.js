// Mijoz API: katalog, savat, buyurtma, profil
import config from '../config/default.js';
import prisma from '../database/connection.js';
import UserModel from '../models/User.js';
import ProductModel from '../models/Product.js';
import OrderModel, { canFixAddress, awaitsReceipt } from '../models/Order.js';
import SettingModel from '../models/Setting.js';
import VisitModel from '../models/Visit.js';
import { cached, sendCached, clearCache } from '../core/cache.js';
import { DECANT_SLUG, DECANT_MIN } from '../core/decants.js';
import {
  notifyOrderCreated,
  notifyReceipt,
  notifyAdmins,
  notifyAdminsReceipt,
  notifyAddressFixed,
  addressLooksOk,
} from './botController.js';

// Mini App ochilganda mijozni ro'yxatdan o'tkazish
export async function auth(req, res) {
  const user = await UserModel.findOrCreate(req.tgUser);
  // Admin paneldagi "Tashriflar" uchun: bugun ilovani ochganlar
  VisitModel.track(user.id).catch((err) => console.error('Tashrif yozilmadi:', err.message));
  if (req.body?.language && req.body.language !== user.language) {
    await UserModel.setLanguage(user.telegramId, req.body.language);
    user.language = req.body.language;
  }
  const settings = await cached('settings', () => SettingModel.publicView());
  res.json({ user, settings });
}

export async function getCatalog(req, res) {
  const { category, search, sort, brand } = req.query;

  // Qidiruv har safar boshqacha bo'ladi — uni keshlamaymiz
  const key = search ? null : `catalog:${category || ''}:${sort || ''}:${brand || ''}`;

  const load = async () => {
    const [products, categories, brands] = await Promise.all([
      ProductModel.catalog({ categorySlug: category, search, sort, brand }),
      ProductModel.categories(),
      ProductModel.brands(),
    ]);
    return { products, categories, brands };
  };

  if (key) return sendCached(req, res, key, load);
  res.json(await load());
}

export async function getProduct(req, res) {
  const product = await ProductModel.byId(req.params.id);
  if (!product) return res.status(404).json({ error: 'Mahsulot topilmadi' });
  res.json(product);
}

export async function getStories(req, res) {
  return sendCached(req, res, 'stories', () => SettingModel.stories(true));
}

export async function getBestsellers(req, res) {
  return sendCached(req, res, 'bestsellers', () => ProductModel.bestsellers(10));
}

export async function getSettings(req, res) {
  return sendCached(req, res, 'settings', () => SettingModel.publicView());
}

// ---------------- BUYURTMA ----------------
export async function createOrder(req, res) {
  // Telegram ilovasi ichidan buyurtma hozircha qabul qilinmaydi — faqat sayt orqali
  if (req.tgUser.viaTelegram && !config.telegramOrders) {
    return res.status(403).json({
      error: "Buyurtma faqat sayt orqali qabul qilinadi. Do'konni brauzerda oching.",
      code: 'TELEGRAM_ORDERS_OFF',
    });
  }

  try {
    const { items = [], customerName, phone, zipCode, street, detail, comment, saveAddress } = req.body;

    if (!items.length) return res.status(400).json({ error: "Savat bo'sh" });
    if (!customerName || !phone || !street) {
      return res.status(400).json({ error: "Ism, telefon va manzilni to'ldiring" });
    }

    const user = await UserModel.findOrCreate(req.tgUser);
    const settings = await SettingModel.get();
    if (!settings.isOpen) return res.status(400).json({ error: "Do'kon vaqtincha yopiq" });

    // Narxlar serverda qayta hisoblanadi (mijoz yuborgan narxga ishonilmaydi)
    const built = [];
    let subtotal = 0;
    let decants = 0; // gramli atirlar soni

    // Savatdagi barcha mahsulotlar bitta so'rov bilan olinadi
    const products = await ProductModel.byIds(items.map((i) => i.productId));

    for (const raw of items) {
      const product = products.get(Number(raw.productId));
      if (!product || !product.isActive) continue;

      const variant = raw.variantId
        ? product.variants.find((v) => v.id === Number(raw.variantId))
        : null;

      const qty = Math.max(1, Number(raw.qty) || 1);
      const price = product.price + (variant?.extraPrice || 0);

      if (variant && variant.stock < qty) {
        return res.status(400).json({
          error: `"${product.nameUz} (${variant.label})" — omborda faqat ${variant.stock} ta qoldi`,
        });
      }

      if (product.category?.slug === DECANT_SLUG) decants += qty;

      built.push({
        productId: product.id,
        variantId: variant?.id || null,
        name: product.nameUz,
        nameRu: product.nameRu,
        brand: product.brand,
        variant: variant?.label || null,
        price,
        qty,
        image: product.images[0]?.url || null,
      });
      subtotal += price * qty;
    }

    if (!built.length) return res.status(400).json({ error: 'Mahsulotlar topilmadi' });
    if (decants > 0 && decants < DECANT_MIN) {
      return res.status(400).json({ error: `Gramli atirlardan kamida ${DECANT_MIN} ta xarid qilishingiz kerak` });
    }

    // Yetkazib berish doim bepul — pochta puli mahsulot narxiga kiritilgan
    const deliveryFee = 0;
    const total = subtotal + deliveryFee;

    const order = await OrderModel.create(user.id, {
      items: built,
      subtotal,
      deliveryFee,
      total,
      customerName,
      phone,
      zipCode,
      street,
      detail,
      comment,
    });

    // Zaxirani kamaytirish (hammasi birga)
    await Promise.all(built.map((item) => ProductModel.decreaseStock(item.variantId, item.qty)));
    clearCache(); // katalogdagi o'lchamlar soni yangilansin

    // Telefon saqlanmagan bo'lsa — saqlab qo'yamiz
    if (!user.phone) await UserModel.setPhone(user.telegramId, phone);

    // Brauzer mijozi uchun ism faqat buyurtmadan ma'lum bo'ladi
    if (req.tgUser.isGuest && user.firstName !== customerName) {
      await UserModel.setName(user.telegramId, customerName);
    }

    // Manzilni saqlash
    if (saveAddress) {
      await UserModel.saveAddress(user.id, {
        title: 'Uy',
        zipCode: zipCode || null,
        street,
        detail: detail || null,
        isDefault: true,
      });
    }

    // Botdan xabarlar
    notifyOrderCreated(order).catch(() => {});
    notifyAdmins(order).catch(() => {});

    res.json({ order, bank: { name: settings.bankName, account: settings.bankAccount, holder: settings.bankHolder } });
  } catch (err) {
    console.error('createOrder:', err);
    res.status(500).json({ error: 'Buyurtmani saqlashda xatolik' });
  }
}

// To'lov cheki (skrinshot) yuklash
export async function uploadReceipt(req, res) {
  if (!req.file) return res.status(400).json({ error: 'Rasm yuklanmadi' });

  const user = await UserModel.findOrCreate(req.tgUser);
  const order = await prisma.order.findFirst({
    where: { id: Number(req.params.id), userId: user.id },
  });
  if (!order) return res.status(404).json({ error: 'Buyurtma topilmadi' });
  // Tasdiqlangan / jo'natilgan buyurtmaga eski oynadan chek yuklansa — holati orqaga qaytmasin
  if (!awaitsReceipt(order)) {
    const error =
      order.status === 'CANCELLED' ? 'Bu buyurtma bekor qilingan' : "Bu buyurtma to'lovi allaqachon tasdiqlangan";
    return res.status(400).json({ error, status: order.status });
  }

  const url = `/uploads/${req.file.filename}`;
  const updated = await OrderModel.attachReceipt(order.id, url);

  notifyReceipt(updated).catch(() => {});
  notifyAdminsReceipt(updated).catch(() => {});
  res.json({ ok: true, receiptUrl: url, order: updated });
}

// Admin "Ma'lumot xato kiritildi" bosgan buyurtmaga to'g'ri manzilni kiritish
export async function fixAddress(req, res) {
  const user = await UserModel.findOrCreate(req.tgUser);
  const order = await prisma.order.findFirst({
    where: { id: Number(req.params.id), userId: user.id },
    include: { user: true },
  });
  if (!order) return res.status(404).json({ error: 'Buyurtma topilmadi' });
  if (!canFixAddress(order)) {
    return res.status(400).json({ error: "Bu buyurtma manzilini endi o'zgartirib bo'lmaydi" });
  }

  const clean = (v, max) => String(v ?? '').trim().slice(0, max);
  const data = {
    customerName: clean(req.body.customerName, 100) || order.customerName,
    phone: clean(req.body.phone, 30) || order.phone,
    street: clean(req.body.street, 300),
    detail: clean(req.body.detail, 200) || null,
  };
  if (!addressLooksOk(data.street)) {
    return res.status(400).json({ error: "Manzilni to'liq kiriting: shahar, tuman, ko'cha va uy raqami" });
  }

  const updated = await OrderModel.fixAddress(order.id, data);
  notifyAddressFixed(updated, order).catch(() => {});
  res.json(updated);
}

export async function myOrders(req, res) {
  const user = await UserModel.findOrCreate(req.tgUser);
  res.json(await OrderModel.byUser(user.id));
}

export async function myAddresses(req, res) {
  const user = await UserModel.findOrCreate(req.tgUser);
  res.json(await UserModel.addresses(user.id));
}

export async function addAddress(req, res) {
  const user = await UserModel.findOrCreate(req.tgUser);
  const { title, street, detail } = req.body;
  if (!street) return res.status(400).json({ error: "Manzilni kiriting" });
  const saved = await UserModel.saveAddress(user.id, {
    title: title || 'Uy',
    street,
    detail: detail || null,
    isDefault: true,
  });
  res.json(saved);
}

export async function deleteAddress(req, res) {
  const user = await UserModel.findOrCreate(req.tgUser);
  await UserModel.deleteAddress(user.id, req.params.id);
  res.json({ ok: true });
}

export async function setLanguage(req, res) {
  const user = await UserModel.findOrCreate(req.tgUser);
  const lang = req.body.language === 'ru' ? 'ru' : 'uz';
  const updated = await UserModel.setLanguage(user.telegramId, lang);
  res.json(updated);
}

export const clientConfig = { currency: config.shop.currency };
