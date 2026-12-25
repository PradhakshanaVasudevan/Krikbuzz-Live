import test, { describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';

// Configure safe test-only environment BEFORE importing app modules
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-jwt-secret-key-at-least-32-bytes';
process.env.JWT_EXPIRES_IN = '1h';
process.env.CLIENT_ORIGIN = 'https://krikbuzz-live.vercel.app';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..');

const { default: app } = await import('../src/app.js');
const { connectDB, disconnectDB } = await import('../src/config/db.js');
const { User } = await import('../src/models/User.js');
const { authenticate, authorize } = await import('../src/middleware/auth.js');
const { errorHandler } = await import('../src/middleware/errorHandler.js');
const { signupSchema, loginSchema } = await import('../src/validators/authValidators.js');

const realMongoUri = process.env.TEST_MONGO_URI || process.env.MONGO_URI || '';

function startTestServer(expressApp) {
  return new Promise((resolve) => {
    const server = http.createServer(expressApp);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

function stopTestServer(server) {
  return new Promise((resolve) => server.close(resolve));
}

describe('Database connection & fail-fast startup', () => {
  test('connectDB rejects when MONGO_URI is missing (no silent local fallback)', async () => {
    await assert.rejects(() => connectDB(''), /MONGO_URI is required/);
    await assert.rejects(() => connectDB(undefined), /MONGO_URI is required/);
  });

  test('server.js exits non-zero when required MONGO_URI is missing', () => {
    const result = spawnSync(process.execPath, ['src/server.js'], {
      cwd: backendRoot,
      env: { ...process.env, MONGO_URI: '', JWT_SECRET: '' },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Missing required environment variable/);
  });
});

describe('Zod v4 validators', () => {
  test('signupSchema trims/lowercases email and strips injected role field', () => {
    const parsed = signupSchema.safeParse({
      name: '  Rohit Sharma  ',
      email: '  ROHIT@Example.COM  ',
      password: 'StrongPassword123',
      role: 'admin',
    });
    assert.equal(parsed.success, true);
    assert.equal(parsed.data.name, 'Rohit Sharma');
    assert.equal(parsed.data.email, 'rohit@example.com');
    assert.equal('role' in parsed.data, false);
  });

  test('signupSchema rejects invalid email and short password', () => {
    const badEmail = signupSchema.safeParse({
      name: 'Test User',
      email: 'not-an-email',
      password: 'StrongPassword123',
    });
    assert.equal(badEmail.success, false);

    const shortPass = signupSchema.safeParse({
      name: 'Test User',
      email: 'test@example.com',
      password: 'short',
    });
    assert.equal(shortPass.success, false);
  });

  test('loginSchema validates email and non-empty password', () => {
    const parsed = loginSchema.safeParse({
      email: 'USER@Example.COM',
      password: 'secret',
    });
    assert.equal(parsed.success, true);
    assert.equal(parsed.data.email, 'user@example.com');

    const missingPass = loginSchema.safeParse({
      email: 'user@example.com',
      password: '',
    });
    assert.equal(missingPass.success, false);
  });
});

describe('User model schema & security defaults', () => {
  test('defaults role to fan and hides password in JSON output', () => {
    const user = new User({
      name: 'MS Dhoni',
      email: 'MSD@EXAMPLE.COM',
      password: 'hashed-password-placeholder',
    });
    assert.equal(user.role, 'fan');
    assert.equal(user.email, 'msd@example.com');

    const json = user.toJSON();
    assert.equal('password' in json, false);
    assert.equal('__v' in json, false);
    assert.equal(json.role, 'fan');
    assert.equal(typeof json.id, 'string');
  });

  test('rejects invalid role values', async () => {
    const user = new User({
      name: 'Bad Role',
      email: 'bad@example.com',
      password: 'StrongPassword123',
      role: 'superadmin',
    });
    await assert.rejects(
      () => user.validate(),
      (err) => Boolean(err?.errors?.role)
    );
  });
});

describe('Health endpoint, CORS, and error handling', () => {
  let server;
  let baseUrl;

  before(async () => {
    ({ server, baseUrl } = await startTestServer(app));
  });

  after(async () => {
    await stopTestServer(server);
  });

  test('GET /api/health returns exactly {"status":"ok"}', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const raw = await res.text();
    assert.equal(raw, '{"status":"ok"}');
  });

  test('CORS allows configured frontend origin and rejects disallowed origin', async () => {
    const allowed = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://krikbuzz-live.vercel.app' },
    });
    assert.equal(allowed.status, 200);
    assert.equal(
      allowed.headers.get('access-control-allow-origin'),
      'https://krikbuzz-live.vercel.app'
    );

    const blocked = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(blocked.status, 403);
  });

  test('Malformed JSON body returns 400 without leaking internals', async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(res.status, 400);
    const data = await res.json();
    assert.equal(typeof data.error, 'string');
    assert.equal('stack' in data, false);
  });

  test('Unknown route returns 404 JSON', async () => {
    const res = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(res.status, 404);
    const data = await res.json();
    assert.equal(data.error, 'Route not found');
  });
});

describe('Auth API contracts, JWT middleware & RBAC (in-memory User store)', () => {
  const store = new Map();
  let nextSeq = 1;
  let origFindOne;
  let origCreate;
  let origFindById;
  let server;
  let baseUrl;

  function makeUserDoc(raw) {
    return {
      _id: raw._id,
      name: raw.name,
      email: raw.email,
      password: raw.password,
      role: raw.role,
      async comparePassword(candidate) {
        return bcrypt.compare(candidate, raw.password);
      },
      toPublicJSON() {
        return {
          id: String(raw._id),
          name: raw.name,
          email: raw.email,
          role: raw.role,
        };
      },
    };
  }

  before(async () => {
    origFindOne = User.findOne;
    origCreate = User.create;
    origFindById = User.findById;

    User.findOne = (query) => {
      const match = [...store.values()].find((u) => u.email === query.email);
      const doc = match ? makeUserDoc(match) : null;
      return {
        lean: async () => (match ? { ...match } : null),
        select: async () => doc,
        then: (resolve, reject) => Promise.resolve(doc).then(resolve, reject),
      };
    };

    User.create = async ({ name, email, password, role = 'fan' }) => {
      for (const existing of store.values()) {
        if (existing.email === email) {
          const err = new Error('Duplicate key');
          err.code = 11000;
          throw err;
        }
      }
      const hashedPassword = await bcrypt.hash(password, 12);
      const id = String(nextSeq++).padStart(24, '0');
      const record = { _id: id, name, email, password: hashedPassword, role };
      store.set(id, record);
      return makeUserDoc(record);
    };

    User.findById = async (id) => {
      const record = store.get(String(id));
      return record ? makeUserDoc(record) : null;
    };

    // Mount a test-only admin endpoint BEFORE app (which ends with 404 handler)
    const testApp = express();
    const adminApp = express();
    adminApp.get('/admin-only', authenticate, authorize('admin'), (req, res) => {
      res.status(200).json({ ok: true, role: req.user.role });
    });
    adminApp.use(errorHandler);
    testApp.use('/__test', adminApp);
    testApp.use(app);

    ({ server, baseUrl } = await startTestServer(testApp));
  });

  beforeEach(() => {
    store.clear();
  });

  after(async () => {
    User.findOne = origFindOne;
    User.create = origCreate;
    User.findById = origFindById;
    await stopTestServer(server);
  });

  test('Successful signup hashes password, enforces fan role, and never exposes password', async () => {
    const res = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Shubman Gill',
        email: 'shubman@example.com',
        password: 'StrongPassword123',
        role: 'admin', // attempted privilege escalation must be ignored
      }),
    });

    assert.equal(res.status, 201);
    const data = await res.json();
    assert.equal(typeof data.token, 'string');
    assert.deepEqual(Object.keys(data.user).sort(), ['email', 'id', 'name', 'role']);
    assert.equal(data.user.email, 'shubman@example.com');
    assert.equal(data.user.role, 'fan');
    assert.equal('password' in data.user, false);

    // Ensure stored password is a bcrypt hash, not plaintext
    const stored = [...store.values()][0];
    assert.notEqual(stored.password, 'StrongPassword123');
    assert.match(stored.password, /^\$2[ab]\$/);
  });

  test('Duplicate email signup is rejected with 409', async () => {
    const payload = {
      name: 'Fan One',
      email: 'dup@example.com',
      password: 'StrongPassword123',
    };
    const first = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(first.status, 201);

    const second = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, email: 'DUP@EXAMPLE.COM' }),
    });
    assert.equal(second.status, 409);
  });

  test('Successful login returns exact { token, user } contract', async () => {
    await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Jasprit Bumrah',
        email: 'boom@example.com',
        password: 'YorkerPassword123',
      }),
    });

    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'boom@example.com',
        password: 'YorkerPassword123',
      }),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(typeof data.token, 'string');
    assert.deepEqual(Object.keys(data).sort(), ['token', 'user']);
    assert.deepEqual(Object.keys(data.user).sort(), ['email', 'id', 'name', 'role']);
    assert.equal(data.user.role, 'fan');
    assert.equal(data.user.email, 'boom@example.com');
  });

  test('Incorrect password login is rejected with 401', async () => {
    await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'KL Rahul',
        email: 'kl@example.com',
        password: 'CorrectPassword123',
      }),
    });

    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'kl@example.com',
        password: 'WrongPassword999',
      }),
    });
    assert.equal(res.status, 401);
  });

  test('Missing token and invalid/expired token are rejected with 401', async () => {
    const missing = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(missing.status, 401);

    const invalid = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: 'Bearer not-a-real-jwt' },
    });
    assert.equal(invalid.status, 401);

    const expiredToken = jwt.sign({ sub: '000000000000000000000001', role: 'fan' }, process.env.JWT_SECRET, {
      expiresIn: -10,
      algorithm: 'HS256',
    });
    const expired = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${expiredToken}` },
    });
    assert.equal(expired.status, 401);
  });

  test('Fan role is denied (403) and Admin role is allowed (200) on admin routes', async () => {
    // Create fan via public signup
    const fanRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Regular Fan',
        email: 'fan@example.com',
        password: 'FanPassword123',
      }),
    });
    const fanData = await fanRes.json();

    const fanAdminTry = await fetch(`${baseUrl}/__test/admin-only`, {
      headers: { Authorization: `Bearer ${fanData.token}` },
    });
    assert.equal(fanAdminTry.status, 403);

    // Seed an admin directly in the database (never via public signup)
    await User.create({
      name: 'Match Admin',
      email: 'admin@example.com',
      password: 'AdminPassword123',
      role: 'admin',
    });
    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@example.com',
        password: 'AdminPassword123',
      }),
    });
    const adminData = await adminLoginRes.json();
    assert.equal(adminData.user.role, 'admin');

    const adminAccess = await fetch(`${baseUrl}/__test/admin-only`, {
      headers: { Authorization: `Bearer ${adminData.token}` },
    });
    assert.equal(adminAccess.status, 200);
    const adminAccessBody = await adminAccess.json();
    assert.equal(adminAccessBody.role, 'admin');
  });
});

describe('MongoDB Atlas live persistence', () => {
  const skipReason = realMongoUri
    ? false
    : 'MONGO_URI / TEST_MONGO_URI is not set in this environment';

  test('persists user document with hashed password and enforces unique email', { skip: skipReason }, async () => {
    await connectDB(realMongoUri);
    const testEmail = `test-${Date.now()}@krikbuzz-test.local`;
    try {
      const created = await User.create({
        name: 'Persistence Test',
        email: testEmail,
        password: 'StrongPassword123',
      });
      assert.equal(created.role, 'fan');

      const fetched = await User.findOne({ email: testEmail }).select('+password');
      assert.ok(fetched);
      assert.notEqual(fetched.password, 'StrongPassword123');
      assert.equal(await fetched.comparePassword('StrongPassword123'), true);

      await assert.rejects(
        () =>
          User.create({
            name: 'Duplicate Test',
            email: testEmail,
            password: 'StrongPassword123',
          }),
        (err) => err?.code === 11000
      );
    } finally {
      await User.deleteOne({ email: testEmail });
      await disconnectDB();
    }
  });
});
