// PostgreSQL (Neon) ulanishi — Prisma orqali
import { PrismaClient } from '@prisma/client';

/**
 * Neon bepul tarifda baza 5 daqiqa so'rovsiz tursa "uxlab" qoladi va ochiq
 * ulanishlarni uzib yuboradi. Shundan keyingi birinchi so'rov xato bilan
 * qaytardi (ilova/panelda "Xatolik" chiqardi) yoki 5 soniyalik standart
 * ulanish muddatiga sig'may qolardi. Shuning uchun:
 *   1. ulanish uchun ko'proq vaqt beriladi (baza uyg'onib ulgursin);
 *   2. o'qish so'rovi uzilgan ulanish sabab yiqilsa — bir marta qayta uriniladi.
 */
function databaseUrl() {
  const raw = process.env.DATABASE_URL;
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (!url.searchParams.has('connect_timeout')) url.searchParams.set('connect_timeout', '30');
    if (!url.searchParams.has('pool_timeout')) url.searchParams.set('pool_timeout', '30');
    return url.toString();
  } catch {
    return raw;
  }
}

const url = databaseUrl();
const base = new PrismaClient({
  log: ['warn', 'error'],
  ...(url ? { datasources: { db: { url } } } : {}),
});

// Faqat o'qish — qayta urinish xavfsiz (ikki marta yozib qo'yish ehtimoli yo'q)
const READS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
]);

// Ulanish bilan bog'liq xatolar: baza uxlagan / ulanish uzilgan / navbat to'lgan
const CONNECTION_CODES = new Set(['P1001', 'P1002', 'P1008', 'P1017', 'P2024']);
const CONNECTION_TEXT = /closed the connection|connection (?:reset|closed|terminated)|kind: Closed|ECONNRESET|Can't reach database/i;

function isConnectionError(err) {
  return CONNECTION_CODES.has(err?.code) || CONNECTION_TEXT.test(String(err?.message || ''));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const prisma = base.$extends({
  query: {
    $allModels: {
      async $allOperations({ operation, args, query }) {
        try {
          return await query(args);
        } catch (err) {
          if (!READS.has(operation) || !isConnectionError(err)) throw err;
          await sleep(400);
          return query(args);
        }
      },
    },
  },
});

export async function connectDatabase() {
  try {
    await base.$connect();
    console.log('🗄️  Baza: ulandi (PostgreSQL / Neon)');
    return true;
  } catch (err) {
    console.error('❌ Bazaga ulanib bo\'lmadi. .env dagi DATABASE_URL ni tekshiring.');
    console.error('   ' + err.message);
    process.exit(1);
  }
}

export async function disconnectDatabase() {
  await base.$disconnect();
}

export default prisma;
