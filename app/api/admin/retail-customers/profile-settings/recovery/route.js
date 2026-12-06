import { NextResponse } from 'next/server';
import { handleRouteError, requireAuth } from '@/lib/api-guard.js';
import { customerProfilesEnabled, customerRecoveryOptions } from '@/lib/customer-profile-settings.js';
import Database from '@/lib/db/index.js';
import { ensureRetailCommerceSchema } from '@/lib/retail-commerce-schema.js';
import { auditPriceChange } from '@/lib/retail-price-management.js';
import { findProfileUsernameForRecovery, issueProfileResetLink } from '@/lib/retail-public-security.js';

const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function POST(request) {
  try {
    const auth = await requireAuth(request, { roles: ['admin'] });
    if (auth.error) return auth.error;
    const input = await request.json().catch(() => null);
    if (input?.identity_verified !== true) return reply({ error: 'Verify the customer’s identity first.' }, 400);
    if (input.kind !== 'password' && input.kind !== 'username') return reply({ error: 'Choose password or username recovery.' }, 400);
    const db = Database.getInstance();
    if (!await customerProfilesEnabled(db)) return reply({ error: 'Enable customer profiles before helping a customer recover their account.' }, 409);
    const recovery = await customerRecoveryOptions(db);
    if (!recovery[input.kind].includes(input.channel)) return reply({ error: 'That recovery channel is disabled.' }, 409);
    await ensureRetailCommerceSchema(db);
    const result = await db.transaction(async tx => {
      const passwordReset = input.kind === 'password';
      const account = passwordReset ? await issueProfileResetLink(tx, input) : await findProfileUsernameForRecovery(tx, input);
      await auditPriceChange(tx, auth.user.id,
        passwordReset ? 'CUSTOMER_PASSWORD_RESET_LINK' : 'CUSTOMER_USERNAME_RECOVERY',
        account.customerId, null, { customer_id: account.customerId, channel: input.channel },
        'Customer identity verified by staff');
      return passwordReset
        ? { phone: account.phone, reset_path: '/store/account#reset=' + account.token }
        : { phone: account.phone, username: account.username };
    });
    return reply(result);
  } catch (error) {
    return handleRouteError(error, 'Could not prepare customer account recovery.');
  }
}
