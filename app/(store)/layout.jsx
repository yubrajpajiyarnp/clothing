import './storefront.css';
import '@/components/storefront/layout-presets.css';
import StoreSiteShell from '@/components/storefront/store-site-shell.jsx';
import { getStorefrontCategories, isOnlineOrderingEnabled } from '@/lib/storefront.js';
import { getSiteContent } from '@/lib/site-content.js';
import { pageMetadata, siteOrigin } from '@/lib/seo.js';
import Database from '@/lib/db/index';
import { customerProfilesEnabled } from '@/lib/customer-profile-settings.js';

// The shell reads the live category list and the owner's copy, so every
// storefront page renders per request.
export const dynamic = 'force-dynamic';

/** Site-wide defaults. Every page overrides title, description and canonical. */
export async function generateMetadata() {
  const [content, origin] = await Promise.all([getSiteContent(Database.getInstance()), siteOrigin()]);
  const verification = String(content['seo.google_verification'] || '').replace(/[^A-Za-z0-9_-]/g, '');
  return {
    metadataBase: new URL(origin),
    ...pageMetadata({ origin, content, title: content['seo.home_title'], description: content['seo.home_description'], path: '/' }),
    applicationName: content['shop.name'],
    ...(verification ? { verification: { google: verification } } : {}),
  };
}

/**
 * Public storefront shell.
 *
 * Everything inside `.sf` is themed by `storefront.css`; the staff panels live
 * outside it and keep their own styling.
 */
export default async function StoreLayout({ children }) {
  const [categories, content, origin, onlineEnabled, profilesEnabled] = await Promise.all([
    getStorefrontCategories(),
    getSiteContent(Database.getInstance()),
    siteOrigin(),
    isOnlineOrderingEnabled(),
    customerProfilesEnabled(Database.getInstance()),
  ]);
  return (
    <StoreSiteShell categories={categories} content={content} onlineEnabled={onlineEnabled} profilesEnabled={profilesEnabled} origin={origin}>
      {children}
    </StoreSiteShell>
  );
}
