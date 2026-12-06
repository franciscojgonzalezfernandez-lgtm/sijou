<div align="center">

<img src="docs/images/readme/logo.png" alt="Sijôu" width="260">

### Natural cosmetics, handmade candles and fragrances, sold in three languages.

The online shop of **Sijôu**, a Swiss natural cosmetics brand: a trilingual storefront (EN · DE · ES) with prices in CHF, a Spanish admin panel for catalogue, lot-based stock and orders, and a calm, olive-and-linen look with falling olive leaves.

[![CI](https://github.com/franciscojgonzalezfernandez-lgtm/sijou/actions/workflows/ci.yml/badge.svg)](https://github.com/franciscojgonzalezfernandez-lgtm/sijou/actions/workflows/ci.yml)
![Next.js](https://img.shields.io/badge/Next.js-16-000?logo=nextdotjs&logoColor=white)
![React](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)
![Payload CMS](https://img.shields.io/badge/Payload_CMS-3-000?logo=payloadcms&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind-v4-06B6D4?logo=tailwindcss&logoColor=white)
![Vercel](https://img.shields.io/badge/Vercel-fra1-000?logo=vercel)
![WCAG](https://img.shields.io/badge/WCAG-2.2_AA-4B5B2E)

**[Live demo ↗](https://sijou-nu.vercel.app/en)** · 🇬🇧 [English](https://sijou-nu.vercel.app/en) · 🇩🇪 [Deutsch](https://sijou-nu.vercel.app/de) · 🇪🇸 [Español](https://sijou-nu.vercel.app/es)

<sub>The live site runs on demo data (products marked "Demo · …", not for sale) until launch on <b>1 February 2027</b>.</sub>

</div>

---

<p align="center">
  <img src="docs/images/readme/home-desktop.jpg" alt="Sijôu home page on desktop: editable hero banner with a lavender cream jar, olive leaves drifting across the page" width="100%">
</p>

## 📸 A look around

<table>
  <tr>
    <td width="50%"><img src="docs/images/readme/listing-desktop.jpg" alt="All products listing with promotion price, 'Only 3 left' and 'Sold out' badges"></td>
    <td width="50%"><img src="docs/images/readme/product-desktop.jpg" alt="Product page with size selector, unit price, stock status and zoomable gallery"></td>
  </tr>
  <tr>
    <td align="center"><b>Listings</b> · promotion prices, unit prices and stock badges</td>
    <td align="center"><b>Product page</b> · variants, zoomable gallery, INCI ingredients</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/readme/cart-desktop.jpg" alt="Cart with two products, shipping country selector and order summary in CHF"></td>
    <td width="50%"><img src="docs/images/readme/search-desktop.jpg" alt="Search for the misspelled word 'lavendr' still finds the lavender cream"></td>
  </tr>
  <tr>
    <td align="center"><b>Cart</b> · server-side prices, promotions and shipping by country</td>
    <td align="center"><b>Search</b> · typo-tolerant, in the active language</td>
  </tr>
</table>

<table>
  <tr>
    <td width="33%"><img src="docs/images/readme/home-mobile-es.jpg" alt="Home page on a phone, in Spanish"></td>
    <td width="33%"><img src="docs/images/readme/listing-mobile-de.jpg" alt="Product listing on a phone, in German"></td>
    <td width="33%"><img src="docs/images/readme/product-mobile-en.jpg" alt="Product page on a phone, in English"></td>
  </tr>
  <tr>
    <td align="center">🇪🇸 Home on mobile</td>
    <td align="center">🇩🇪 Listing on mobile</td>
    <td align="center">🇬🇧 Product on mobile</td>
  </tr>
</table>

## ✨ What it does today

- 🛍️ **A real catalogue.** Products with sizes, scents and colours, up to 10 photos per product with alt text in every language, categories several levels deep, collections, predefined packs and gift packaging.
- 🌍 **Three languages, properly.** `/en`, `/de`, `/es` with translated URLs (`/de/produkte/demo-lavendelcreme`), browser-language detection, and a product can only be published once all three translations are complete.
- 📦 **Stock by lot.** Every lot has an expiry date and is sold first-expired, first-out. Every stock change runs in a database transaction and writes a stock movement.
- 🏷️ **Automatic promotions.** Percentage or fixed discounts on a product, category or collection, with start and end dates, shown with the old price struck through.
- 🛒 **Cart and shipping.** Guest cart, prices, promotions and stock recalculated on the server, shipping zones with flat rates, free-shipping threshold and blockable countries.
- 🔎 **Search and SEO.** Typo-tolerant search, automatic metadata, `hreflang`, per-language sitemaps, structured data (Product, Offer, Breadcrumb, Organization) and 301 redirects when a slug changes.
- 🏡 **Editable home.** Banners, featured products and an announcement bar, edited and previewed from the admin panel.
- 🍃 **"Brisa" motion.** Olive leaves drift behind the content, the logo's sprig sways in the wind, product cards rise into place. Nothing moves with `prefers-reduced-motion` or data saver on.
- 🧑‍💼 **Admin panel in Spanish.** Payload CMS for catalogue, stock, promotions, shipping, settings and an audit log of every change.
- 📈 **Observability.** Sentry (EU region), Vercel Analytics and Speed Insights, with alerts.

## 🗺️ Progress

Launch: **1 February 2027** · **22 of 47** launch features done, plus observability waiting only on the shop's Sentry account.

```text
Phase 0 · Platform          ███████████████░░░░░  6/8   quality gates, skeleton, i18n, design system, observability*, demo data
Phase 1 · Catalogue & stock █████████████████░░░  8/9   products, variants, categories, lots, packs, packaging, promotions, audit
Phase 2 · Public shop       ██████████████████░░  7/8   structure, listings, product page, search, editable home, SEO, Brisa
Phase 3 · Purchase          ████████░░░░░░░░░░░░  2/5   cart and shipping done · checkout, payment webhook, account next
Phase 4 · Operations        ░░░░░░░░░░░░░░░░░░░░  0/6   orders, order emails, edits, refunds, returns, store credit
Phase 5 · Content           ░░░░░░░░░░░░░░░░░░░░  0/4   CMS pages, blog, contact, legal pages
Phase 6 · Demand (P1)       ░░░░░░░░░░░░░░░░░░░░  0/4   pre-orders, back-in-stock alerts
Phase 7 · Launch            ░░░░░░░░░░░░░░░░░░░░  0/3   hardening, final audit, go-live
```

<sub>* Observability is live in code; Sentry switches on once the shop's Sentry account exists.</sub>

**In flight now**

| | Feature | State |
|---|---|---|
| ✉️ | **F-006 Transactional emails**: outbox with retries, React Email templates in 3 languages, Resend | Code in review |
| 🍂 | **F-028 Seasonal animation** | Spec and plan in review |
| 🔐 | **F-007 Authentication** (Google, Apple, email) → **F-032 Stripe checkout** (cards, TWINT, Apple Pay, Google Pay) | Next up |

Full status, dependencies and the client-side to-dos (domain, Stripe account, shipping rates, legal texts…) live in the [backlog](specs/BACKLOG.md).

## 🏛️ Architecture

```mermaid
flowchart LR
  shopper(["🛍️ Shopper<br/>EN · DE · ES"]) --> next
  admin(["🧑‍💼 Shop team"]) --> payload

  subgraph vercel["Vercel · fra1"]
    next["Next.js 16<br/>App Router · Server Components<br/>next-intl"]
    payload["Payload CMS 3<br/>admin panel /admin"]
    next <--> payload
  end

  payload --> neon[("Neon Postgres<br/>Frankfurt")]
  payload --> blob[("Vercel Blob<br/>product photos")]
  next -.-> stripe["Stripe<br/>cards · TWINT · wallets"]
  next -.-> resend["Resend<br/>emails"]
  next --> sentry["Sentry EU ·<br/>Vercel Analytics"]

  classDef soon stroke-dasharray: 4 3
  class stripe,resend soon
```

<sub>Dashed: in progress or next. All data stays in the EU (Frankfurt).</sub>

**Principles** ([ADRs](docs/ARCHITECTURE.md)): server first (client islands only where HTML and CSS can't do it, ≤ 200 kB JS per route) · business rules as pure, unit-tested functions in `src/domain` · versioned migrations only · one production database and one shared preview database.

## 🧱 Tech stack

| Layer | Tools |
|---|---|
| Framework | [Next.js 16](https://nextjs.org) (App Router) · React 19 · TypeScript (strict) |
| CMS & admin | [Payload CMS 3](https://payloadcms.com) |
| Database | Neon Postgres (Frankfurt) |
| i18n | next-intl, translated slugs |
| Styling | Tailwind CSS v4 + brand design tokens (AA/AAA palette) |
| Media | Vercel Blob |
| Monitoring | Sentry (EU), Vercel Analytics, Speed Insights |
| Email | Resend + React Email *(F-006, in review)* |
| Auth | Better Auth *(F-007)* |
| Payments | Stripe: cards, TWINT, Apple Pay, Google Pay *(F-032)* |
| Hosting | Vercel (fra1) |
| Testing | Vitest · Playwright + axe · Lighthouse CI |

## ✅ Quality, enforced by CI

Every public template, in every language, must pass before anything merges:

| Lighthouse (mobile) | Score |
|---|---|
| Performance | **≥ 85** |
| Accessibility | **≥ 90** |
| Best Practices | **≥ 90** |
| SEO | **≥ 90** |

Plus **WCAG 2.2 AA** with zero axe violations, unit tests (Vitest) and end-to-end tests (Playwright on mobile Chrome, mobile Safari and desktop Chrome) for every acceptance criterion. Today that is **57 unit test files** and **23 E2E suites**.

| Event | What runs |
|---|---|
| Pull request | `quality` (format, lint, types, unit tests with coverage) and `secrets` scan; `e2e` and `lighthouse` (one job per language) |
| Push to `main` | Vercel deploys to production; `e2e` and `lighthouse` run against it |

Repository settings: [docs/github-setup.md](docs/github-setup.md).

## 🚀 Getting started

Requires **Node.js 24** (`.nvmrc`), **pnpm** via Corepack (`corepack enable`) and **Docker** for the local Postgres.

```bash
git clone https://github.com/franciscojgonzalezfernandez-lgtm/sijou.git
cd sijou
docker compose up -d          # Postgres on localhost:54329
cp .env.example .env.local    # then set PAYLOAD_SECRET and SEED_ADMIN_PASSWORD
pnpm install
pnpm migrate && pnpm seed     # schema + test administrator
pnpm demo                     # optional: the demo catalogue you see in the screenshots
pnpm dev
```

Open <http://localhost:3100>. The shop lives at `/en`, `/de` and `/es`; the admin panel at `/admin`.

| Command | What it does |
|---|---|
| `pnpm dev` | Development server on port 3100 |
| `pnpm check` | Format + lint + types + unit tests with coverage |
| `pnpm test:integration` | Integration tests against Postgres |
| `pnpm test:e2e` | Production build + Playwright with axe |
| `pnpm lh` | Production build + Lighthouse CI (mobile, median of 3 runs) |
| `pnpm fix` | Prettier + `eslint --fix` |
| `pnpm demo` | Load or restore the demo catalogue |
| `pnpm migrate:create <name>` | New versioned Payload migration (never a schema push outside local dev) |
| `pnpm generate` | Regenerate Payload types and the admin import map |

`pnpm install` only accepts package versions published at least 14 days ago.

## 🗂️ Project structure

```text
src/
├─ app/
│  ├─ (frontend)/[locale]/   # public shop, one tree per language
│  └─ (payload)/             # admin panel and API
├─ collections/              # Payload collections (products, variants, lots, promotions, …)
├─ globals/                  # Payload globals (home, announcement bar, shipping, settings)
├─ domain/                   # pure business rules: prices, promotions, stock, search, cart, shipping
├─ components/               # ui, shell, home, listing, product, cart, breeze, brand, admin
├─ i18n/                     # locales, routing, translated slugs
├─ migrations/               # versioned database migrations
└─ styles/                   # Tailwind + brand tokens
messages/                    # UI strings (en, de, es)
e2e/                         # Playwright + axe tests
docs/                        # PRD, architecture (ADRs), brand, observability
specs/                       # constitution, backlog, one folder per feature
```

## 📐 How we work

**Spec-driven development**: no production code without an approved spec and technical plan.

```text
spec  →  plan  →  tasks  →  implement  →  verify
```

One branch and one PR per feature (`feat/F-XXX-slug`); every plan must pass the [constitution](specs/constitution.md).

- 📄 [PRD](docs/PRD.md): requirements *(Spanish)*
- 🏛️ [Architecture](docs/ARCHITECTURE.md): stack and ADRs
- 🎨 [Brand](docs/brand/README.md): palette, typography, voice and the "Brisa" motion
- ⚖️ [Constitution](specs/constitution.md): rules every plan must pass
- 📋 [Backlog](specs/BACKLOG.md): every feature, with priorities and dependencies
- 🔁 [SDD workflow](specs/README.md)

---

<div align="center">
<sub>Made for a Swiss natural cosmetics brand · Code and docs in English, specs in Spanish · Shop in English, German and Spanish</sub>
</div>
