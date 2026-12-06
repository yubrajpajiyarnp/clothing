const PROFILE_SETTING_KEY = 'customer_profiles_enabled';
const RECOVERY_SETTING_KEY = 'customer_recovery_options';

export const recoveryChannels = {
  sms: 'SMS',
  whatsapp: 'WhatsApp',
  email: 'Email',
  phone: 'Phone call',
  in_store: 'In store',
};

const defaultRecovery = { password: ['phone', 'in_store'], username: ['phone', 'in_store'], email: '' };
const emailPattern = /^[^\s@,?&#%]+@[^\s@,?&#%]+\.[^\s@,?&#%]+$/;

export function validateRecoveryOptions(value) {
  if (typeof value?.email !== 'string' || !['password', 'username'].every(kind =>
    Array.isArray(value[kind]) && value[kind].every(channel => typeof channel === 'string' && Object.hasOwn(recoveryChannels, channel))
  )) return null;
  const email = value.email.trim();
  if (email.length > 160 || (email && !emailPattern.test(email))) return null;
  if ((value.password.includes('email') || value.username.includes('email')) && !email) return null;
  return {
    password: [...new Set(value.password)],
    username: [...new Set(value.username)],
    email,
  };
}

export async function customerRecoveryOptions(db) {
  const row = await db.get('SELECT setting_value FROM system_settings WHERE setting_key=?', [RECOVERY_SETTING_KEY]);
  if (!row) return defaultRecovery;
  try {
    return validateRecoveryOptions(JSON.parse(row.setting_value)) || defaultRecovery;
  } catch {
    return defaultRecovery;
  }
}

export async function customerProfilesEnabled(db) {
  const row = await db.get('SELECT setting_value FROM system_settings WHERE setting_key=?', [PROFILE_SETTING_KEY]);
  return row?.setting_value !== '0';
}

export async function setCustomerProfilesEnabled(db, enabled) {
  await saveSetting(db, PROFILE_SETTING_KEY, enabled ? '1' : '0');
}

export async function setCustomerRecoveryOptions(db, recovery) {
  await saveSetting(db, RECOVERY_SETTING_KEY, JSON.stringify(recovery));
}

async function saveSetting(db, key, value) {
  await db.run(`
    INSERT INTO system_settings (setting_key, setting_value, updated_at)
    VALUES (?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value, updated_at=CURRENT_TIMESTAMP
  `, [key, value]);
}
