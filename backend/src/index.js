// LUSSO BRAND KR — asosiy ishga tushirish fayli
import express from 'express';
import cors from 'cors';
import compression from 'compression';
import config from './config/default.js';
import { connectDatabase } from './database/connection.js';
import bot, { hasBot } from './core/bot.js';
import registerBotHandlers from './routes/bot.routes.js';
import clientRoutes from './routes/client.routes.js';
import adminRoutes from './routes/admin.routes.js';
import { serveFromDatabase } from './middlewares/upload.middleware.js';
import { loadStoredUploads } from './core/uploads.js';
import { serveThumb, setImageCache } from './core/thumbs.js';
import { ensureDecants } from './core/decants.js';
import { renameCategories } from './core/categoryNames.js';

const app = express();

// Render/Vercel proksisi ortida turadi — mijozning haqiqiy IP si shu orqali
// aniqlanadi (login urinishlarini sanash uchun kerak)
app.set('trust proxy', 1);

app.use(cors());
// JSON javoblar siqib yuboriladi — katalog 5–8 marta yengil bo'ladi
app.use(compression());
app.use(express.json({ limit: '5mb' }));
// Kartochkalar uchun kichik rasm: /uploads/x.jpg?w=480
app.use('/uploads', serveThumb);
// Rasmlar kamdan-kam o'zgaradi — brauzer va Vercel ularni saqlab qolsin,
// shunda ilova ikkinchi marta ochilganda rasmlar qayta yuklanmaydi
app.use('/uploads', express.static(config.uploadsDir, { setHeaders: setImageCache }));
// Server qayta ishga tushib diskdagi fayl o'chgan bo'lsa — bazadan olinadi
app.get('/uploads/:name', serveFromDatabase);

app.get('/', (req, res) => {
  res.json({
    shop: config.shop.name,
    status: 'ishlayapti ✅',
    bot: hasBot ? 'ulangan' : 'token yo\'q',
    miniApp: config.webAppUrl || 'ngrok sozlanmagan',
  });
});

app.use('/api/client', clientRoutes);
app.use('/api/admin', adminRoutes);

// Xatoliklarni ushlash
app.use((err, req, res, next) => {
  console.error('❌ API xatosi:', err.message);
  res.status(err.status || 500).json({ error: err.message || 'Server xatosi' });
});

async function start() {
  await connectDatabase();
  await loadStoredUploads();
  await ensureDecants();
  await renameCategories();

  app.listen(config.port, () => {
    console.log('');
    console.log('🛍  ' + config.shop.name);
    console.log('   API:          http://localhost:' + config.port);
    console.log('   Admin panel:  http://localhost:5174');
    console.log('   Mini App:     http://localhost:5173');
    console.log('');
    console.log('   📱 Telefondan (bir xil Wi-Fi da):');
    console.log('      Admin panel:  ' + config.adminUrl);
    console.log('      Mini App:     http://' + config.lanIp + ':5173');
    console.log('');
    console.log('   🖥 Botdagi /panel shu manzilni beradi: ' + config.adminUrl);

    if (!config.adminUrl.startsWith('https://')) {
      console.warn(
        "   ⚠️  ADMIN_PANEL_URL sozlanmagan — botdan panel ochilmaydi.\n" +
          '      Render → Environment → ADMIN_PANEL_URL ga panel manzilini yozing.'
      );
    }
    if (!process.env.ADMIN_PASSWORD) {
      console.warn(
        '   ⚠️  ADMIN_PASSWORD sozlanmagan — vaqtincha standart parol ishlatilyapti.'
      );
    }
    console.log('');
  });

  keepAwake();

  if (hasBot) {
    registerBotHandlers(bot);
    await bot.api.deleteWebhook({ drop_pending_updates: false }).catch(() => {});
    bot.start({
      onStart: (info) => console.log('🤖 Bot ishga tushdi: @' + info.username),
    });
  } else {
    console.log('🤖 Bot ishga tushmadi — .env dagi BOT_TOKEN ni to\'ldiring');
  }
}

/**
 * Render bepul tarifda 15 daqiqa so'rovsiz turса servisni uxlatib qo'yadi va
 * keyingi so'rov ~50 soniya kutadi. Har 10 daqiqada o'zimizga bitta yengil
 * so'rov yuborib, servisni uyg'oq tutamiz — ilova darhol ochiladi.
 */
function keepAwake() {
  if (!config.publicUrl.startsWith('https://')) return;

  const url = config.publicUrl + '/api/admin/health';
  const timer = setInterval(() => {
    fetch(url).catch(() => {});
  }, 10 * 60 * 1000);

  timer.unref?.();
  console.log('   ⏰ Servis uyg\'oq tutiladi (har 10 daqiqada)');
}

async function stop() {
  console.log('\n👋 To\'xtatilmoqda...');
  if (hasBot) await bot.stop();
  process.exit(0);
}

process.once('SIGINT', stop);
process.once('SIGTERM', stop);

// Kutilmagan xatolik serverni o'chirib qo'ymasligi uchun
process.on('unhandledRejection', (err) => {
  console.error('⚠️  Ushlanmagan xatolik:', err?.message || err);
});

start();
