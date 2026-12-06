import SiteHeader, { WhatsappFloat } from '@/components/storefront/site-header.jsx';
import JsonLd from '@/components/storefront/json-ld.jsx';
import StoreAnalytics from '@/components/storefront/store-analytics.jsx';
import SiteFooter from '@/components/storefront/site-footer.jsx';
import { businessGraph } from '@/lib/seo.js';
import { websiteThemeProps } from '@/lib/website-themes.js';
import { websiteLayout } from '@/lib/website-layouts.js';

const GA_ID = /^G-[A-Z0-9]{4,20}$/;

export default function StoreSiteShell({ children, categories, content, onlineEnabled, profilesEnabled, origin }) {
  const gaId = String(content['seo.ga_id'] || '').trim().toUpperCase();

  return (
    <div className="sf" data-storefront-layout={websiteLayout(content)} {...websiteThemeProps(content)}>
      {/* Hoisted into <head> by React; a stylesheet link loads in parallel, unlike a CSS @import. */}
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,400;0,9..144,500;0,9..144,600;0,9..144,700;1,9..144,500;1,9..144,600&family=Quicksand:wght@500;600;700;800&display=swap" precedence="default" />
      {origin && <JsonLd data={businessGraph(origin, content, categories)} />}
      {origin && GA_ID.test(gaId) && <StoreAnalytics id={gaId} />}
      <div className="gingham-strip" aria-hidden />
      <SiteHeader categories={categories} content={content} onlineEnabled={onlineEnabled} profilesEnabled={profilesEnabled} />

      <main>{children}</main>

      <SiteFooter content={content} categories={categories} onlineEnabled={onlineEnabled} />

      <WhatsappFloat content={content} />
    </div>
  );
}
