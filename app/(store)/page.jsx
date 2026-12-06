import StoreHome from '@/components/storefront/store-home.jsx';
import { getStorefrontCategories, isOnlineOrderingEnabled } from '@/lib/storefront.js';
import { getSiteContent } from '@/lib/site-content.js';
import { pageMetadata, siteOrigin } from '@/lib/seo.js';
import Database from '@/lib/db/index';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const [content, origin] = await Promise.all([getSiteContent(Database.getInstance()), siteOrigin()]);
  return pageMetadata({ origin, content, title: content['seo.home_title'], description: content['seo.home_description'], path: '/' });
}

export default async function StoreHomePage() {
  const [categories, content, onlineEnabled] = await Promise.all([
    getStorefrontCategories(),
    getSiteContent(Database.getInstance()),
    isOnlineOrderingEnabled(),
  ]);
  return <StoreHome categories={categories} content={content} onlineEnabled={onlineEnabled} />;
}
