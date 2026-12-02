// Admin Panel API yo'llari
import { Router } from 'express';
import { adminAuth } from '../middlewares/auth.middleware.js';
import { uploadImage } from '../middlewares/upload.middleware.js';
import { wrapAll } from '../middlewares/async.middleware.js';
import { loginLimiter } from '../middlewares/ratelimit.middleware.js';
import { clearCache } from '../core/cache.js';
import * as adminController from '../controllers/adminController.js';

const admin = wrapAll(adminController);
const router = Router();

// Kirish (himoyasiz)
router.get('/health', admin.health); // serverni uyg'otish uchun
router.post('/login', loginLimiter, admin.login);

// Qolgan hammasi token bilan
router.use(adminAuth);

// Mahsulot, kategoriya, story yoki sozlama o'zgarsa — mijozlar keshi tozalanadi,
// shunda ilovada eski ma'lumot qolib ketmaydi
router.use((req, res, next) => {
  if (req.method !== 'GET') {
    res.on('finish', () => {
      if (res.statusCode < 400) clearCache();
    });
  }
  next();
});

router.get('/stats', admin.stats);
router.get('/visits', admin.visits);

// Buyurtmalar
router.get('/orders', admin.listOrders);
router.get('/orders/pending-count', admin.pendingOrders);
router.get('/orders/:id', admin.getOrder);
router.patch('/orders/:id', admin.updateOrder);
router.post('/orders/:id/request-fix', admin.requestFix);

// Savdoni tozalash: buyurtmalar va cheklar (mahsulot, ombor, mijozlar qoladi)
router.get('/sales', admin.salesSummary);
router.post('/sales/clear', admin.clearSales);

// Mahsulotlar
router.get('/products', admin.listProducts);
router.post('/products', admin.createProduct);
router.put('/products/:id', admin.updateProduct);
router.delete('/products/:id', admin.deleteProduct);

// Ombor (qoldiqlar)
router.put('/stock', admin.updateStock);

// Kategoriyalar
router.get('/categories', admin.listCategories);
router.post('/categories', admin.createCategory);
router.put('/categories/:id', admin.updateCategory);
router.delete('/categories/:id', admin.deleteCategory);

// Storylar
router.get('/stories', admin.listStories);
router.post('/stories', admin.createStory);
router.delete('/stories/:id', admin.deleteStory);

// Mijozlar va rassilka
router.get('/users', admin.listUsers);
router.get('/users/count', admin.usersCount);
router.post('/broadcast', admin.broadcast);
router.get('/broadcast', admin.broadcastHistory);
router.get('/broadcast/status', admin.broadcastDeleteStatus);
router.delete('/broadcast/:id', admin.removeBroadcast);

// Sozlamalar
router.get('/settings', admin.getSettings);
router.put('/settings', admin.updateSettings);

// Rasm yuklash
router.post('/upload', uploadImage.single('image'), admin.upload);

export default router;
