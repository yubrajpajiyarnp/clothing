import { Account } from '@/components/store/storefront';
import { customerRecoveryOptions } from '@/lib/customer-profile-settings.js';
import Database from '@/lib/db/index.js';
import { normalizeRecoveryPhone } from '@/lib/retail-public-security.js';
import { getSiteContent, whatsappLink } from '@/lib/site-content.js';

export const metadata = { title: 'Your profile', robots: { index: false, follow: false } };

function contactPhone(value) {
  try {
    return normalizeRecoveryPhone(value);
  } catch {
    return null;
  }
}

export default async function Page() {
  const db = Database.getInstance();
  const [recovery, content] = await Promise.all([customerRecoveryOptions(db), getSiteContent(db)]);
  const phone = contactPhone(content['contact.phone_display']);
  const whatsapp = String(content['contact.whatsapp_number'] || '').replace(/\D/g, '');
  const optionsFor = kind => {
    const text = kind === 'password' ? 'I need help resetting my customer password.' : 'I forgot my customer username.';
    const links = {
      sms: phone && { label: 'Text the store', href: 'sms:' + phone },
      whatsapp: /^[1-9]\d{7,14}$/.test(whatsapp) && { label: 'Message on WhatsApp', href: whatsappLink(content, text) },
      email: recovery.email && { label: 'Email the store', href: 'mailto:' + encodeURIComponent(recovery.email) + '?subject=' + encodeURIComponent(text) },
      phone: phone && { label: 'Call the store', href: 'tel:' + phone },
      in_store: { label: 'Visit the store', href: '/contact' },
    };
    return recovery[kind].map(channel => links[channel]).filter(Boolean);
  };
  return <Account recoveryLinks={{ password: optionsFor('password'), username: optionsFor('username') }} />;
}
