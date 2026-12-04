import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

function runConfiguration(code, overrides = {}) {
  return spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: new URL('../', import.meta.url),
    encoding: 'utf8',
    env: {
      ...process.env,
      NODE_ENV: 'development', APP_ORIGIN: 'http://localhost:5173',
      POSTGRES_DB: 'test', POSTGRES_USER: 'test', POSTGRES_PASSWORD: 'test-only',
      JWT_SECRET: 'test-only-secret-with-at-least-32-bytes',
      HOST: '', POSTGRES_HOST: '', TRUST_PROXY_HOPS: '', DB_POOL_MAX: '',
      REDIS_DB: '', REDIS_USERNAME: '', REDIS_PASSWORD: '', EMAIL_QUEUE_PREFIX: '',
      ...overrides,
    },
  });
}

test('deployment settings retain direct local defaults', () => {
  const result = runConfiguration(`
    import assert from 'node:assert/strict';
    import { env } from './config/env.js';
    assert.equal(env.host, '127.0.0.1');
    assert.equal(env.db.host, '127.0.0.1');
    assert.equal(env.db.max, 10);
    assert.equal(env.trustProxyHops, 0);
    assert.equal(env.emailQueuePrefix, 'bull');
    assert.equal(env.redis.db, 0);
  `);
  assert.equal(result.status, 0, result.stderr);
});

test('production trusts one edge and retains secure cookies and Origin protection', () => {
  const result = runConfiguration(`
    import assert from 'node:assert/strict';
    import request from 'supertest';
    import app from './app.js';
    import { env } from './config/env.js';
    assert.equal(env.host, '0.0.0.0');
    assert.equal(env.db.host, 'postgres');
    assert.equal(env.db.port, 5432);
    assert.equal(env.db.max, 4);
    assert.equal(env.emailQueuePrefix, 'shoply');
    assert.equal(app.get('trust proxy'), 1);
    const response = await request(app).get('/api/auth/csrf')
      .set('X-Forwarded-For', '198.51.100.1').set('X-Forwarded-Proto', 'https').expect(200);
    const cookie = response.headers['set-cookie'][0];
    assert.match(cookie, /^__Host-shoply_csrf=/);
    for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']) assert.ok(cookie.includes(flag));
    assert.ok(!cookie.includes('Domain='));
    await request(app).post('/api/auth/login').set('Origin', 'https://other.example')
      .set('Cookie', cookie.split(';')[0]).set('X-CSRF-Token', response.body.csrfToken)
      .send({}).expect(403);
  `, {
    NODE_ENV: 'production', APP_ORIGIN: 'https://shoply.example.com',
    HOST: '0.0.0.0', POSTGRES_HOST: 'postgres', POSTGRES_PORT: '5432',
    TRUST_PROXY_HOPS: '1', DB_POOL_MAX: '4', EMAIL_QUEUE_PREFIX: 'shoply',
  });
  assert.equal(result.status, 0, result.stderr);
});

test('configuration rejects unbounded proxy trust and invalid pool sizes', () => {
  for (const overrides of [
    { TRUST_PROXY_HOPS: 'true' }, { TRUST_PROXY_HOPS: '2' },
    { DB_POOL_MAX: '0' }, { DB_POOL_MAX: '1.5' },
  ]) {
    const result = runConfiguration("await import('./config/env.js')", overrides);
    assert.notEqual(result.status, 0);
  }
});
