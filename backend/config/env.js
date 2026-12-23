import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';

dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true });

for (const key of ['POSTGRES_DB', 'POSTGRES_USER', 'POSTGRES_PASSWORD']) {
  if (!process.env[key]) throw new Error(`Missing ${key}. Configure the root .env file.`);
}

if (!process.env.JWT_SECRET || Buffer.byteLength(process.env.JWT_SECRET) < 32) {
  throw new Error('Set JWT_SECRET in .env to a random secret of at least 32 bytes.');
}

const appOrigin = new URL(process.env.APP_ORIGIN || 'http://localhost:5173').origin;
const production = process.env.NODE_ENV === 'production';
const publicDemo = process.env.PUBLIC_DEMO_ENABLED === 'true';
if (publicDemo && process.env.POSTGRES_DB !== 'shoply_sandbox') {
  throw new Error('Public demo access requires the dedicated shoply_sandbox database.');
}
const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS || 0);
if (!Number.isInteger(trustProxyHops) || trustProxyHops < 0 || trustProxyHops > 1) {
  throw new Error('TRUST_PROXY_HOPS must be 0 (direct) or 1 (one trusted reverse proxy).');
}
const dbPoolMax = Number(process.env.DB_POOL_MAX || 10);
if (!Number.isInteger(dbPoolMax) || dbPoolMax < 1 || dbPoolMax > 100) {
  throw new Error('DB_POOL_MAX must be an integer between 1 and 100.');
}
if (production && !appOrigin.startsWith('https://')) {
  throw new Error('APP_ORIGIN must use HTTPS in production.');
}

export const env = {
  production,
  publicDemo,
  host: process.env.HOST?.trim() || '127.0.0.1',
  trustProxyHops,
  appOrigin,
  jwtSecret: process.env.JWT_SECRET,
  redis: {
    host: process.env.REDIS_HOST?.trim() || '127.0.0.1',
    port: Number(process.env.REDIS_PORT || 6379),
    username: process.env.REDIS_USERNAME?.trim() || undefined,
    password: process.env.REDIS_PASSWORD || undefined,
    db: Number(process.env.REDIS_DB || 0),
  },
  emailQueuePrefix: process.env.EMAIL_QUEUE_PREFIX?.trim() || 'bull',
  smtp: {
    host: process.env.SMTP_HOST?.trim() || '',
    port: Number(process.env.SMTP_PORT || 587),
    user: process.env.SMTP_USER?.trim() || '',
    password: process.env.SMTP_PASSWORD || '',
    from: process.env.EMAIL_FROM?.trim() || '',
  },
  geoapifyApiKey: process.env.GEOAPIFY_API_KEY || '',
  braintree: {
    merchantAccountId: process.env.BRAINTREE_MERCHANT_ACCOUNT_ID?.trim() || '',
    merchantId: process.env.BRAINTREE_MERCHANT_ID?.trim() || '',
    publicKey: process.env.BRAINTREE_PUBLIC_KEY?.trim() || '',
    privateKey: process.env.BRAINTREE_PRIVATE_KEY?.trim() || '',
  },
  sessionSeconds: 8 * 60 * 60,
  port: Number(process.env.PORT || 3000),
  db: {
    host: process.env.POSTGRES_HOST?.trim() || '127.0.0.1',
    max: dbPoolMax,
    port: Number(process.env.POSTGRES_PORT || 5433),
    database: process.env.POSTGRES_DB,
    user: process.env.POSTGRES_USER,
    password: process.env.POSTGRES_PASSWORD,
  },
};
