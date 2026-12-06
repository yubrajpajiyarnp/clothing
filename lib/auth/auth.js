import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import Database from '../db/index.js';
import { logger } from '../logger.js';
import { DYNAMIC_PERMISSION_KEYS, isPermissionAllowedSync } from '../permissions.js';
import { ensureColumn } from '../db/schema-helpers.js';

const TOKEN_BYTES = 32;
const tokenHash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

/** True when `secret` is the PIN stored in `storedRaw` (bcrypt hash, or a plain PIN that was never hashed). */
export function pinMatchesHash(storedRaw, secretRaw) {
  const stored = String(storedRaw || '').trim();
  const secret = secretRaw == null ? '' : String(secretRaw);
  if (!stored || !secret) return false;
  const attempts = secret === secret.trim() ? [secret] : [secret, secret.trim()];
  if (/^\$2[aby]\$/.test(stored)) {
    return attempts.some((attempt) => {
      try { return bcrypt.compareSync(attempt, stored); } catch { return false; }
    });
  }
  return attempts.includes(stored);
}

async function ensureSessionTokenHash(db) {
  await ensureColumn(db, 'sessions', 'token_hash', 'TEXT');
  try {
    await db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash)');
  } catch (error) {
    logger.warn('session_hash_index_unavailable', { message: error?.message, code: error?.code });
  }
}

function sessionExpirySqlValue() {
  // Postgres-friendly timestamp without trailing Z
  return new Date(Date.now() + 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 19)
    .replace('T', ' ');
}

export class AuthService {
  constructor() {
    this.db = Database.getInstance();
  }

  async authenticate(username, password) {
    const name = String(username || '').trim();
    const secret = password == null ? '' : String(password);
    const user = name
      ? await this.db.get(
        `SELECT * FROM users
         WHERE LOWER(username) = LOWER(?) AND COALESCE(is_active, 1) = 1
         ORDER BY CASE WHEN username = ? THEN 0 ELSE 1 END
         LIMIT 1`,
        [name, name]
      )
      : null;

    const fail = { success: false, error: 'That PIN does not match this user.' };

    if (!user || !user.password_hash || !secret) {
      return fail;
    }

    const stored = String(user.password_hash).trim();
    const isValidPassword = pinMatchesHash(stored, secret);
    if (isValidPassword && !/^\$2[aby]\$/.test(stored)) {
      await this.db.run('UPDATE users SET password_hash = ? WHERE id = ?', [bcrypt.hashSync(stored, 10), user.id]);
    }

    if (!isValidPassword) {
      return fail;
    }

    // The bearer secret is random and is never stored verbatim. `token` remains
    // populated with the hash for compatibility with the legacy NOT NULL column.
    const sessionToken = crypto.randomBytes(TOKEN_BYTES).toString('hex');
    const storedTokenHash = tokenHash(sessionToken);
    const expiresAt = sessionExpirySqlValue();

    try {
      await ensureSessionTokenHash(this.db);
      await this.db.run(
        `
        INSERT INTO sessions (user_id, token, token_hash, expires_at)
        VALUES (?, ?, ?, ?)
      `,
        [user.id, storedTokenHash, storedTokenHash, expiresAt]
      );
    } catch (err) {
      logger.error('session_insert_failed', { message: err?.message, code: err?.code });
      const e = new Error('Could not create session. Please try again.');
      e.status = 500;
      e.cause = err;
      throw e;
    }

    return {
      success: true,
      user: {
        id: user.id,
        username: user.username,
        full_name: user.full_name,
        role: user.role,
        email: user.email,
        phone: user.phone,
        must_change_password: !!user.must_change_password,
      },
      token: sessionToken,
    };
  }

  async verifySession(token) {
    if (!token) return null;
    await ensureSessionTokenHash(this.db);
    const hash = tokenHash(token);

    // Session tokens are opaque — the ONLY valid proof of identity is a live
    // row in the sessions table. Never decode/trust the token's own bytes:
    // it used to fall back to base64-decoding {username} out of the token
    // and logging the caller in as whoever that named user was, with no
    // signature check — i.e. anyone could forge
    // Buffer.from(JSON.stringify({username:'admin'})).toString('base64')
    // and get an admin session. Do not reintroduce that.
    const session = await this.db.get(
      `
      SELECT s.*, u.id as user_id, u.username, u.full_name, u.role, u.email, u.phone,
             u.is_active, u.must_change_password
      FROM sessions s
      JOIN users u ON s.user_id = u.id
      WHERE (s.token_hash = ? OR (s.token_hash IS NULL AND s.token = ?))
        AND s.expires_at > CURRENT_TIMESTAMP
    `,
      [hash, token]
    );

    if (session && session.is_active) {
      return {
        id: session.user_id,
        username: session.username,
        full_name: session.full_name,
        role: session.role,
        email: session.email,
        phone: session.phone,
        must_change_password: !!session.must_change_password,
      };
    }

    return null;
  }

  async logout(token) {
    if (!token) return;
    await ensureSessionTokenHash(this.db);
    return this.db.run(`DELETE FROM sessions WHERE token_hash = ? OR (token_hash IS NULL AND token = ?)`, [tokenHash(token), token]);
  }

  async logoutAllForUser(userId) {
    return this.db.run(`DELETE FROM sessions WHERE user_id = ?`, [userId]);
  }

  hasPermission(userRole, permission) {
    if (userRole === 'admin') return true;
    // Catalog permissions are admin-configurable at runtime — see
    // lib/permissions.js and /admin/permissions. Everything else keeps this
    // static role map.
    if (DYNAMIC_PERMISSION_KEYS.has(permission)) return isPermissionAllowedSync(userRole, permission);

    const permissions = {
      admin: ['*'],
      cashier: ['business_days.view', 'business_days.open', 'business_days.close'],
    };

    const userPermissions = permissions[userRole] || [];
    if (userPermissions.includes('*')) return true;

    return userPermissions.some((p) => {
      if (p.endsWith('.*')) {
        return permission.startsWith(p.slice(0, -2));
      }
      return p === permission;
    });
  }

  async registerDevice(deviceId, userId, deviceType, ipAddress) {
    try {
      if (this.db.driver === 'postgres') {
        return await this.db.run(
          `
          INSERT INTO devices (device_id, user_id, device_type, ip_address, last_seen)
          VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
          ON CONFLICT (device_id) DO UPDATE SET
            user_id = EXCLUDED.user_id,
            device_type = EXCLUDED.device_type,
            ip_address = EXCLUDED.ip_address,
            last_seen = CURRENT_TIMESTAMP
        `,
          [deviceId, userId, deviceType, ipAddress]
        );
      }
      return await this.db.run(
        `
        INSERT OR REPLACE INTO devices (device_id, user_id, device_type, ip_address, last_seen)
        VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
      `,
        [deviceId, userId, deviceType, ipAddress]
      );
    } catch (error) {
      logger.warn('register_device_failed', { message: error.message });
      throw error;
    }
  }

  async getActiveDevices() {
    return this.db.all(`
      SELECT d.*, u.full_name as user_name, u.role
      FROM devices d
      LEFT JOIN users u ON d.user_id = u.id
      WHERE d.is_active = 1
      ORDER BY d.last_seen DESC
    `);
  }
}
