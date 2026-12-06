import { NextResponse } from 'next/server';
import { handleRouteError, requireAuth } from '@/lib/api-guard.js';
import { customerProfilesEnabled, customerRecoveryOptions, setCustomerProfilesEnabled, setCustomerRecoveryOptions, validateRecoveryOptions } from '@/lib/customer-profile-settings.js';
import Database from '@/lib/db/index.js';

const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function GET(request) {
  try {
    const auth = await requireAuth(request, { roles: ['admin'] });
    if (auth.error) return auth.error;
    const db = Database.getInstance();
    return reply({ enabled: await customerProfilesEnabled(db), recovery: await customerRecoveryOptions(db) });
  } catch (error) {
    return handleRouteError(error, 'Could not load customer profile settings.');
  }
}

export async function PATCH(request) {
  try {
    const auth = await requireAuth(request, { roles: ['admin'] });
    if (auth.error) return auth.error;
    const body = await request.json().catch(() => null);
    const db = Database.getInstance();
    if (body && Object.hasOwn(body, 'recovery')) {
      const recovery = validateRecoveryOptions(body.recovery);
      if (!recovery) return reply({ error: 'Choose valid recovery channels and enter a support email if Email is enabled.' }, 400);
      await setCustomerRecoveryOptions(db, recovery);
      return reply({ recovery });
    }
    if (typeof body?.enabled !== 'boolean') return reply({ error: 'Choose whether customer profiles are enabled.' }, 400);
    await setCustomerProfilesEnabled(db, body.enabled);
    return reply({ enabled: body.enabled });
  } catch (error) {
    return handleRouteError(error, 'Could not save customer profile settings.');
  }
}
