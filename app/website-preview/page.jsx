import '../(store)/storefront.css';
import '@/components/storefront/layout-presets.css';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import StoreHome from '@/components/storefront/store-home.jsx';
import StoreSiteShell from '@/components/storefront/store-site-shell.jsx';
import { requireAuth } from '@/lib/api-guard.js';
import { customerProfilesEnabled } from '@/lib/customer-profile-settings.js';
import Database from '@/lib/db/index.js';
import { getSiteContent } from '@/lib/site-content.js';
import { getStorefrontCategories, isOnlineOrderingEnabled } from '@/lib/storefront.js';
import { WEBSITE_LAYOUT_KEY, websiteLayoutOptions } from '@/lib/website-layouts.js';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Storefront layout preview', robots: { index: false, follow: false } };

export default async function WebsitePreviewPage({ searchParams }) {
  const request = new Request('http://localhost/website-preview', { headers: await headers() });
  const auth = await requireAuth(request, { roles: ['admin', 'cashier'], permission: 'cms.manage' });
  const { layout } = await searchParams;
  if (auth.error || !websiteLayoutOptions.some(option => option.value === layout)) notFound();

  const db = Database.getInstance();
  const [savedContent, categories, onlineEnabled, profilesEnabled] = await Promise.all([
    getSiteContent(db), getStorefrontCategories(), isOnlineOrderingEnabled(), customerProfilesEnabled(db),
  ]);
  const content = { ...savedContent, [WEBSITE_LAYOUT_KEY]: layout };
  return (
    <StoreSiteShell content={content} categories={categories} onlineEnabled={onlineEnabled} profilesEnabled={profilesEnabled}>
      <StoreHome content={content} categories={categories} onlineEnabled={onlineEnabled} />
    </StoreSiteShell>
  );
}
