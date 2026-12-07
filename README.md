# 99 Shop by Shahana — retail ERP

Billing, stock, purchasing, customers, finance and accounting for a cosmetics
and accessories shop in Surkhet, plus the shop's public storefront. Next.js
(App Router) with PostgreSQL in production and SQLite for local development.
See [SYSTEM_OVERVIEW.md](SYSTEM_OVERVIEW.md) for every module.

## What is in it

| Surface | Route | Purpose |
| --- | --- | --- |
| Storefront | `/`, `/shop/<category>`, `/about` | Public catalog, reads live products |
| Billing | `/admin/billing`, `/cashier/billing` | Scan or search, cart, discounts, split payment, receipt |
| Products | `/admin/products` | Add by camera scan, USB scanner or by hand; variants and barcodes |
| Website | `/admin/website` | Pick one of four storefront templates, set brand colours, fonts, logo, banners and homepage sections as a draft, preview on desktop/tablet/phone, then publish; edit the storefront wording |
| Integration | `/admin/integrations`, `/admin/integrations/transactions` | Payment providers (built-in Dynamic QR; Fonepay and NEPALPAY configuration only, not yet connected), encrypted credentials, routing and fallback, Payment Transactions ([docs/INTEGRATIONS.md](docs/INTEGRATIONS.md)); hardware: QZ Tray printing, cash drawer, scanner test ([docs/HARDWARE.md](docs/HARDWARE.md)) |
| Notifications | `/admin/notifications`, `/admin/notification-settings` | Live bell for every sale, refund and payment, with optional spoken soundbox announcements in English, Nepali or Hindi ([docs/NOTIFICATIONS.md](docs/NOTIFICATIONS.md)) |
| Back office | `/admin/*` | Inventory, purchasing, customers, expenses, payroll, HRM |
| Accounting | `/admin/general-ledger` and friends | Double-entry journal; every figure is derived, none stored |
| Reports | `/admin/reports`, `/admin/retail-analytics` | Sales, finance, inventory, products, staff, returns |

## Quick start

```bash
npm install
npm run dev          # http://localhost:3004
```

With no `DATABASE_URL` set, the app opens `shop99.db` in the project root and
creates it on first run with an admin (PIN `123456`) and a cashier
(PIN `7890`). Change both PINs after the first login. For PostgreSQL:

```bash
DATABASE_URL=postgres://… npm run db:pg:init   # migrate + seed
```

## Local demo

Create a separate SQLite database and run the demo on port 3005. The seed refuses to overwrite an existing database. Use a new `shop99-demo-*.db` name for a fresh copy.

```bash
npm run demo:seed -- shop99-demo-training.db
DATABASE_URL= DB_NAME=shop99-demo-training.db NEXT_DIST_DIR=.next-phase2-demo \
  UPLOADS_DIR=databases/demo-uploads NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3005 \
  npm run dev -- --hostname 127.0.0.1 --port 3005
```

| Demo walkthrough | Sample to use |
| --- | --- |
| POS and administration | Sign in as **Shop Admin** with PIN `123456` or **Sita Cashier** with PIN `7890`. Open Billing and scan `990100`. A held sale is ready to resume. |
| Storefront and profiles | Browse **Berry Cloud Claw Clip** for reviews and **Petal Cloud Claw Clip** for the empty review state. Use coupon `DEMO10`. Sign in at Profile as `maya.demo` with `DemoShop2026!` to see past purchases, store credit and a warranty request. |
| Online orders | Track `WEB-001` with `9800000100` (delivered), `WEB-002` with `9800000101` (ready), `WEB-003` with `9800000102` (confirmed), or `WEB-004` with `9800000103` (cancelled). |
| Stock and purchasing | Review received stock, a submitted PO, an approved PO, a partially entered count, a completed backroom transfer, low and zero stock, expiring batches, and individually tracked dryers. |
| Finance and staff | Review cash, online, split and credit sales, a refund, a partially collected receivable, supplier payables, payroll with an advance deduction, funding, savings and bank reconciliation. |

The seed checks inventory and journal reconciliation before reporting success. The demo uses synthetic transactions and test credentials. For a demo on a later date, start a new business day in Registers or generate a new database.

Administrators can configure the optional **Integration → POS Provider Support** widget in the admin portal. Issue reports go to the POS provider’s configured email or WhatsApp contact.

## Adding a product

Either route ends at the same record:

- **Scan** — *Scan to add* on the products screen opens the camera. A barcode
  already in the catalog opens that product for editing; an unknown one
  starts a new product with the code filled in.
- **By hand** — *Add product* opens the form. *Generate* mints an in-house
  barcode for stock that arrived without one, ready to print from
  *Barcode Labels*.

A USB scanner needs no setup anywhere: it types into the focused search or
barcode box like a keyboard.

## Storefront

`app/(store)` renders the public site from `product_categories` and
`products`, so a product added in the back office appears on the website on
the next request. A category page exists for every active category that has
something in stock; empty categories 404 rather than showing a bare page.
Product photos come from `image_url`, falling back to the shipped images in
`public/storefront/`.

Everything the site says that is *not* a product — hero, the three order
steps, category invitations, the About story, footer, and the shop's name,
phone, WhatsApp number and socials — is edited at **`/admin/website`** and
stored in `site_content`. `lib/site-content.js` holds the shipped wording as
defaults, so an empty table renders the original site and clearing a field
restores it instead of leaving a gap.

## Scripts

| Command | Does |
| --- | --- |
| `npm run dev` | Development server on port 3004 |
| `npm run build` / `npm start` | Production build, then the custom `server.js` |
| `npm run db:migrate` | Apply `migrations/*.sql` in order |
| `npm run db:seed` | Seed PostgreSQL |
| `npm run test:unit` | Unit tests |
| `npm run test:e2e` | Playwright tests |
| `npm run health` | Health check against a running server |

## Documentation

`docs/` holds the security notes, deployment guides, SEO guides and the retail
build records; [`deploy/INSTALL.md`](deploy/INSTALL.md) is the production
install guide.
# clothing_new
