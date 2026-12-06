import AdminLayout from '@/components/admin/admin-layout';
import Database from '@/lib/db/index.js';
import { getSiteContent } from '@/lib/site-content.js';
import { websiteThemeProps } from '@/lib/website-themes.js';
import './theme.css';

// Staff screens never belong in search results.
export const metadata = { title: 'Staff', robots: { index: false, follow: false } };

export const dynamic = 'force-dynamic';

export default async function AdminRouteLayout({ children }) {
  const content = await getSiteContent(Database.getInstance());
  const { 'data-website-theme': theme, style } = websiteThemeProps(content);

  // Staff dialogs are portaled to the document body, outside the layout.
  // Scope the known palette values to this document so they share the theme.
  const css = style && `html:has([data-admin-theme="${theme}"]) {
    --admin-theme-canvas: ${style['--website-bg']};
    --admin-theme-soft: ${style['--website-soft']};
    --admin-theme-accent: ${style['--website-accent']};
    --admin-theme-ink: ${style['--website-ink']};
  }`;
  return (
    <div data-admin-theme={theme}>
      {css && <style>{css}</style>}
      <AdminLayout>{children}</AdminLayout>
    </div>
  );
}
