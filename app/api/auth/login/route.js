import { NextResponse } from 'next/server';
import { AuthService } from '@/lib/auth/auth.js';
import { checkRateLimit, clearRateLimit, clientIp } from '@/lib/rate-limit.js';
import { createCsrfToken, setSessionCookies } from '@/lib/csrf.js';
import { logger } from '@/lib/logger.js';
import { isRoleEnabled } from '@/lib/deployment.js';

export async function POST(request) {
  try {
    const ip = clientIp(request);
    try {
      const limited = await checkRateLimit({
        key: `login:${ip}`,
        limit: Number(process.env.RATE_LIMIT_LOGIN || 10),
        windowSeconds: 60,
      });
      if (!limited.ok) {
        return NextResponse.json(
          { success: false, error: 'Too many login attempts. Please wait a minute.' },
          { status: 429, headers: { 'Retry-After': String(limited.retryAfter || 60) } }
        );
      }
    } catch (rateErr) {
      // Don't block login if rate-limit table can't be created
      logger.warn('login_rate_limit_skipped', { message: rateErr?.message });
    }

    const body = await request.json();
    const username = String(body.username || '').trim();
    const password = body.pin ?? body.password ?? '';
    const deviceId = body.deviceId;

    if (!username || !password) {
      return NextResponse.json(
        { success: false, error: 'Invalid username or password' },
        { status: 401 }
      );
    }

    // Per account as well as per IP: X-Forwarded-For is client-controlled, and
    // a 4-digit PIN falls to ~10k guesses.
    const accountLimit = await checkRateLimit({ key: `login-user:${username.toLowerCase()}`, limit: 10, windowSeconds: 900 }).catch(() => ({ ok: true }));
    if (!accountLimit.ok) {
      return NextResponse.json({ success: false, error: 'Too many wrong PINs for this user. Wait 15 minutes or ask the owner to reset the PIN.' }, { status: 429 });
    }

    const authService = new AuthService();
    const result = await authService.authenticate(username, password);

    if (!result.success) {
      logger.info('login_failed', { ip });
      return NextResponse.json({ success: false, error: result.error }, { status: 401 });
    }
    await clearRateLimit(`login-user:${username.toLowerCase()}`).catch(() => {});

    // Roles the deployment profile has switched off must not get a session at
    // all. Without this they authenticate and land in an app with no
    // permissions, which reads as a broken login rather than a closed door.
    if (!isRoleEnabled(result.user.role)) {
      logger.info('login_role_disabled', { ip, role: result.user.role });
      return NextResponse.json(
        { success: false, error: 'This account type is no longer used at this shop.' },
        { status: 403 }
      );
    }

    if (deviceId) {
      try {
        await authService.registerDevice(
          deviceId,
          result.user.id,
          result.user.role,
          ip
        );
      } catch {
        /* optional */
      }
    }

    const csrfToken = createCsrfToken();
    const response = NextResponse.json({
      success: true,
      user: result.user,
      token: result.token,
      csrfToken,
      must_change_password: result.user.must_change_password,
    });

    try {
      setSessionCookies(response, {
        sessionToken: result.token,
        csrfToken,
      });
    } catch (cookieErr) {
      // Token is still returned in JSON for localStorage clients
      logger.warn('login_cookie_set_failed', { message: cookieErr?.message });
    }

    logger.info('login_ok', { role: result.user.role });
    return response;
  } catch (error) {
    const detail = error?.cause?.message || error?.message;
    logger.error('login_error', { message: detail, code: error?.code });
    return NextResponse.json(
      {
        error: error?.message && error.status === 500
          ? error.message
          : 'Login failed',
        // Helps diagnose cPanel DB permission / session insert issues
        detail: detail || undefined,
      },
      { status: 500 }
    );
  }
}
