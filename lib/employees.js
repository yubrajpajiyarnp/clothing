/**
 * Primary (first) admin is the oldest admin account by id.
 * That account cannot be deleted or deactivated.
 */

export async function getPrimaryAdminId(db) {
  const row = await db.get(`
    SELECT id FROM users
    WHERE role = 'admin'
    ORDER BY id ASC
    LIMIT 1
  `);
  return row?.id ?? null;
}

export async function isPrimaryAdmin(db, userId) {
  const primaryId = await getPrimaryAdminId(db);
  return primaryId != null && Number(primaryId) === Number(userId);
}

export const RETAIL_STAFF_ROLES = Object.freeze(['admin', 'cashier', 'inventory_staff', 'purchasing_staff', 'accountant', 'manager']);
// Only an admin may create, change or reset these: a manager's PIN approves voids.
export const OWNER_LEVEL_ROLES = Object.freeze(['admin', 'manager']);

/** Staff PINs are 4 to 6 digits. Empty means "leave the current PIN" when a PIN is optional. */
export function normalizeStaffPin(pin, { required = false } = {}) {
  const value = String(pin ?? '').trim();
  if (!value) {
    if (required) throw Object.assign(new Error('Enter a PIN of 4 to 6 digits.'), { status: 400 });
    return null;
  }
  if (!/^\d{4,6}$/.test(value)) {
    throw Object.assign(new Error('PIN must be 4 to 6 digits.'), { status: 400 });
  }
  return value;
}

export function requireRetailStaffRole(role) {
  const value = String(role || '').trim().toLowerCase();
  if (!RETAIL_STAFF_ROLES.includes(value)) {
    throw Object.assign(new Error('Choose a staff role: admin, cashier, inventory staff, purchasing staff, accountant or manager.'), { status: 400 });
  }
  return value;
}

// Records that name a staff member; deleting them would leave these nameless.
const STAFF_HISTORY = [
  ['retail_sales', 'cashier_id'], ['retail_returns', 'cashier_id'], ['journal_entries', 'created_by'],
  ['inventory_movements', 'created_by'], ['attendance', 'user_id'],
];

/** Delete a staff account, or deactivate it when it has history. Returns 'deleted' or 'deactivated'. */
export async function removeStaff(db, userId) {
  let used = false;
  for (const [table, column] of STAFF_HISTORY) {
    const row = await db.get(`SELECT 1 AS found FROM ${table} WHERE ${column} = ? LIMIT 1`, [userId]).catch(() => null);
    if (row) { used = true; break; }
  }
  return db.transaction(async (tx) => {
    try { await tx.run('DELETE FROM sessions WHERE user_id = ?', [userId]); } catch { /* table may not exist */ }
    if (used) {
      await tx.run('UPDATE users SET is_active = 0 WHERE id = ?', [userId]);
      return 'deactivated';
    }
    try { await tx.run('DELETE FROM devices WHERE user_id = ?', [userId]); } catch { /* optional */ }
    await tx.run('DELETE FROM users WHERE id = ?', [userId]);
    return 'deleted';
  });
}
