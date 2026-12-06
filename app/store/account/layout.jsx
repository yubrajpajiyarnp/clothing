import { notFound } from 'next/navigation';
import { customerProfilesEnabled } from '@/lib/customer-profile-settings.js';
import Database from '@/lib/db/index.js';

export default async function CustomerAccountLayout({ children }) {
  if (!await customerProfilesEnabled(Database.getInstance())) notFound();
  return children;
}
