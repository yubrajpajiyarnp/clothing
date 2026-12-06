/**
 * Free SMTP confirmation for online orders.
 * Settings UI first; env vars as fallback. Missing SMTP never blocks checkout.
 */
import net from 'node:net';
import tls from 'node:tls';
import { SHOP } from '@/lib/shop-info.js';

const cash = (n) => `Rs ${Number(n || 0).toLocaleString('en-NP', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function resolveSmtpConfig(row = {}) {
  const host = String(row.smtp_host || process.env.SMTP_HOST || '').trim();
  const user = String(row.smtp_user || process.env.SMTP_USER || '').trim();
  const pass = String(row.smtp_pass || process.env.SMTP_PASS || '');
  const port = Number(row.smtp_port || process.env.SMTP_PORT || 587) || 587;
  const from = String(row.smtp_from || process.env.SMTP_FROM || user).trim();
  const secure = row.smtp_secure === true || row.smtp_secure === 1 || process.env.SMTP_SECURE === 'true' || port === 465;
  return { host, user, pass, port, from, secure };
}

export function smtpConfigured(row = {}) {
  const cfg = resolveSmtpConfig(row);
  return !!(cfg.host && cfg.user && cfg.pass);
}

function siteOrigin() {
  return String(process.env.NEXT_PUBLIC_SITE_URL || process.env.APP_URL || SHOP.siteUrl || '').replace(/\/$/, '');
}

function readReply(socket) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const onData = (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/).filter((line) => line.length);
      if (!lines.length) return;
      const last = lines[lines.length - 1];
      if (!/^\d{3} /.test(last)) return;
      socket.off('data', onData);
      socket.off('error', onError);
      resolve(buffer);
    };
    const onError = (error) => {
      socket.off('data', onData);
      reject(error);
    };
    socket.on('data', onData);
    socket.on('error', onError);
  });
}

async function expectCode(socket, codes) {
  const reply = await readReply(socket);
  const code = Number(String(reply).trim().slice(0, 3));
  if (!codes.includes(code)) throw new Error(`SMTP ${codes.join('/')} expected, got: ${reply.trim().slice(0, 120)}`);
  return reply;
}

async function command(socket, line, codes) {
  socket.write(`${line}\r\n`);
  return expectCode(socket, codes);
}

async function openSocket(cfg) {
  const { host, port, secure } = cfg;
  if (secure) {
    const socket = tls.connect({ host, port, servername: host });
    await new Promise((resolve, reject) => {
      socket.once('secureConnect', resolve);
      socket.once('error', reject);
    });
    await expectCode(socket, [220]);
    return socket;
  }
  const socket = net.connect({ host, port });
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('error', reject);
  });
  await expectCode(socket, [220]);
  await command(socket, `EHLO ${host}`, [250]);
  socket.write('STARTTLS\r\n');
  await expectCode(socket, [220]);
  const secured = tls.connect({ socket, servername: host });
  await new Promise((resolve, reject) => {
    secured.once('secureConnect', resolve);
    secured.once('error', reject);
  });
  return secured;
}

async function sendSmtp(cfg, { to, subject, text }) {
  if (!smtpConfigured(cfg)) return false;
  const resolved = resolveSmtpConfig(cfg);
  const { host, user, pass, from } = resolved;
  const socket = await openSocket(resolved);
  try {
    await command(socket, `EHLO ${host}`, [250]);
    await command(socket, 'AUTH LOGIN', [334]);
    await command(socket, Buffer.from(user).toString('base64'), [334]);
    await command(socket, Buffer.from(pass).toString('base64'), [235]);
    await command(socket, `MAIL FROM:<${from.replace(/^.*<([^>]+)>.*$/, '$1').trim() || from}>`, [250]);
    await command(socket, `RCPT TO:<${to}>`, [250, 251]);
    await command(socket, 'DATA', [354]);
    const body = [
      `From: ${SHOP.name} <${from.replace(/^.*<([^>]+)>.*$/, '$1').trim() || from}>`,
      `To: ${to}`,
      `Subject: ${subject}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      '',
      text,
      '.',
    ].join('\r\n');
    socket.write(`${body}\r\n`);
    await expectCode(socket, [250]);
    await command(socket, 'QUIT', [221]);
    return true;
  } finally {
    socket.end();
  }
}

export async function sendOrderConfirmationEmail({ order, email, phone, smtp } = {}) {
  if (!email || !smtpConfigured(smtp || {})) return false;
  const origin = siteOrigin();
  const trackHint = origin
    ? `${origin}/store/orders?track=1&order=${encodeURIComponent(order.order_number)}`
    : 'Open Track order on the website and enter your order number with this phone.';
  const lines = (order.lines || []).map((line) => `- ${line.title}${line.variant_name ? ` (${line.variant_name})` : ''} × ${line.quantity} · ${cash(line.unit_price)}`).join('\n');
  const deliveryNote = order.delivery_estimate
    ? `Delivery estimate: ${order.delivery_estimate} (final amount depends on your area).`
    : order.fulfillment_type === 'PICKUP'
      ? 'Collect in store.'
      : 'Delivery.';
  const text = [
    `Thank you for ordering from ${SHOP.name}.`,
    '',
    `Order number: ${order.order_number}`,
    `Status: ${String(order.status || '').replaceAll('_', ' ')}`,
    `Total: ${cash(order.total)}${order.delivery_is_range ? ' (items; delivery confirmed later)' : ''}`,
    `Phone on the order: ${phone}`,
    deliveryNote,
    order.pickup_instructions ? `Pickup note: ${order.pickup_instructions}` : '',
    '',
    'Items:',
    lines || '(see your confirmation on the website)',
    '',
    `Track this order: ${trackHint}`,
    'Use the order number and the same phone if you open the site on another device.',
    '',
    SHOP.name,
    SHOP.address?.full || '',
  ].filter(Boolean).join('\n');
  return sendSmtp(smtp || {}, {
    to: email,
    subject: `${SHOP.shortName || SHOP.name} order ${order.order_number}`,
    text,
  });
}
