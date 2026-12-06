import { NextResponse } from 'next/server';
import Database from '@/lib/db/index';
import bcrypt from 'bcryptjs';
import { requireAuth } from '@/lib/api-guard.js';
import { normalizeStaffPin, OWNER_LEVEL_ROLES } from '@/lib/employees.js';

export async function PUT(request, { params }) {
  try {
    const auth = await requireAuth(request, { roles: ['admin', 'cashier'], permission: 'employees.manage' });
    if (auth.error) return auth.error;

    const { id } = await params;
    const body = await request.json();
    
    const pinString = normalizeStaffPin(body.new_pin || body.pin || body.newPin, { required: true });
    const hashedPassword = bcrypt.hashSync(pinString, 10);

    const db = Database.getInstance();
    const target = await db.get('SELECT id, role FROM users WHERE id = ?', [id]);
    if (!target) return NextResponse.json({ error: 'Employee not found.' }, { status: 404 });
    if (auth.user.role !== 'admin' && OWNER_LEVEL_ROLES.includes(target.role)) {
      return NextResponse.json({ error: 'Only the owner (admin) can reset admin or manager PINs.' }, { status: 403 });
    }
    await db.run('UPDATE users SET password_hash = ? WHERE id = ?', [hashedPassword, id]);
    // A new PIN must lock out whoever was signed in with the old one.
    await db.run('DELETE FROM sessions WHERE user_id = ?', [id]);

    return NextResponse.json({ 
      message: 'PIN updated successfully' 
    });
  } catch (error) {
    console.error('Update PIN error:', error);
    return NextResponse.json(
      { error: error?.status ? error.message : 'Failed to update PIN' },
      { status: error?.status || 500 }
    );
  }
}
