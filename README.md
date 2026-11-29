<div align="center">

# 🌿 Sijôu

**Natural cosmetics. Three languages. Built to be fast.**

The online shop of **Sijôu**, a Swiss natural cosmetics brand: a trilingual storefront (EN · DE · ES) with prices in CHF, Stripe payments (TWINT, cards, wallets) and a Spanish admin panel for catalog, batch stock and orders.

[![CI](https://github.com/franciscojgonzalezfernandez-lgtm/sijou/actions/workflows/ci.yml/badge.svg)](https://github.com/franciscojgonzalezfernandez-lgtm/sijou/actions/workflows/ci.yml)
![Next.js](https://img.shields.io/badge/Next.js-16-000?logo=nextdotjs&logoColor=white)
![Payload CMS](https://img.shields.io/badge/Payload-3-000?logo=payloadcms&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind-v4-06B6D4?logo=tailwindcss&logoColor=white)
![Stripe](https://img.shields.io/badge/payments-Stripe-635BFF?logo=stripe&logoColor=white)
![Vercel](https://img.shields.io/badge/deployed%20on-Vercel-000?logo=vercel)
![Lighthouse](https://img.shields.io/badge/Lighthouse-%E2%89%A5%2090%20%C3%97%204-F44B21?logo=lighthouse&logoColor=white)

🌐 [sijou.vercel.app](https://sijou.vercel.app) · 🇬🇧 English · 🇩🇪 Deutsch · 🇪🇸 Español

</div>

---

## ✨ What this is

- 🛍️ **A complete shop.** Products with variants, photo galleries, categories and collections, packs, promotions, cart and Stripe checkout, with guest checkout and customer accounts.
- 🌍 **Three languages.** English, German and Spanish with translated URLs, browser-language detection, and products that can only be published once all three translations are complete.
- 📦 **Stock by batch.** Every batch has an expiry date and is consumed first-expired, first-out. Every stock change runs in a database transaction and is recorded as a stock movement.
- ⚡ **Fast and accessible by rule.** Every public template, in every language, must score **≥ 90** in Lighthouse (mobile) for Performance, Accessibility, Best Practices and SEO, and meet WCAG 2.2 AA with zero axe violations. CI enforces both.
- 🧑‍💼 **An admin panel the shop runs on its own.** Payload CMS in Spanish: catalog, stock, orders, refunds, content and settings, with an audit log.

## 🧱 Tech stack

| Layer | Tools |
|---|---|
| Framework | [Next.js](https://nextjs.org) (App Router, server-first, ≤ 200 kB JS budget) |
| CMS & admin | [Payload CMS 3](https://payloadcms.com) |
| Database | Neon Postgres (Frankfurt), a branch per preview |
| i18n | next-intl (`/en`, `/de`, `/es`) |
| Styling | Tailwind CSS v4 + design tokens |
| Payments | Stripe (TWINT, cards, Apple Pay, Google Pay) *(coming in F-032)* |
| Auth | Better Auth *(coming in F-007)* |
| Email | Resend + React Email *(coming in F-006)* |
| Media | Vercel Blob |
| Monitoring | Sentry, Vercel Analytics, Speed Insights *(coming in F-005)* |
| Hosting | Vercel (fra1) |

## 🚀 Getting started

Requires **Node.js 24** (see `.nvmrc`), **pnpm** via Corepack (`corepack enable`) and **Docker** for the local Postgres.

```bash
git clone https://github.com/franciscojgonzalezfernandez-lgtm/sijou.git
cd sijou
docker compose up -d          # Postgres on localhost:54329
cp .env.example .env.local    # then set PAYLOAD_SECRET and SEED_ADMIN_PASSWORD
pnpm install
pnpm migrate && pnpm seed     # schema + test administrator
pnpm dev
```

Open <http://localhost:3100>. The shop lives at `/en`, `/de` and `/es`; the admin panel at `/admin`.

| Command | What it does |
|---|---|
| `pnpm dev` | Start the dev server |
| `pnpm check` | Format + lint + types + unit tests with coverage |
| `pnpm test:e2e` | Production build + Playwright (mobile Chrome, mobile Safari, desktop Chrome) with axe |
| `pnpm lh` | Production build + Lighthouse CI (mobile, median of 3 runs, every category ≥ 90) |
| `pnpm fix` | Prettier + `eslint --fix` |
| `pnpm migrate:create <name>` | New versioned Payload migration (never a schema push outside local dev) |
| `pnpm generate` | Regenerate Payload types and the admin import map |

`pnpm install` only accepts package versions published at least 14 days ago.

## 🗂️ Project structure

```text
src/
├─ app/
│  ├─ (frontend)/[locale]/   # public shop, one tree per language
│  └─ (payload)/             # admin panel and API
├─ collections/              # Payload collections (products, variants, batches, …)
├─ globals/                  # Payload globals (settings)
├─ domain/                   # business rules: catalog, products, stock, audit, settings
├─ components/               # ui, shell, product, listing, brand, admin
├─ i18n/                     # locales, routing, translated slugs
├─ migrations/               # versioned database migrations
└─ styles/                   # Tailwind + brand tokens
messages/                    # UI strings (en, de, es)
e2e/                         # Playwright + axe tests
docs/                        # PRD, architecture (ADRs), brand
specs/                       # constitution, backlog, one folder per feature
```

## 🔄 CI/CD

| Event | What happens |
|---|---|
| Pull request | `quality` (format, lint, types, unit tests) and `secrets` scan; Vercel deploys a **preview** with its own Neon branch; `e2e` and `lighthouse` run against that preview, one Lighthouse job per language |
| Push to `main` | Vercel deploys to **production**; `e2e` and `lighthouse` run against it |
| Preview closed | The stale Neon branch is deleted |

All four checks are required to merge into `main`. Repository settings: [docs/github-setup.md](docs/github-setup.md).

## 📐 How we work

Spec-driven development: no production code without an approved spec and plan.

**spec → plan → tasks → implement → verify**, one branch and one PR per feature (`feat/F-XXX-slug`).

- 📄 [PRD](docs/PRD.md): requirements *(Spanish)*
- 🏛️ [Architecture](docs/ARCHITECTURE.md): stack and ADRs
- ⚖️ [Constitution](specs/constitution.md): rules every plan must pass
- 📋 [Backlog](specs/BACKLOG.md): every feature, with priorities and dependencies
- 🔁 [SDD workflow](specs/README.md)

## 🗺️ Roadmap

Launch: **1 February 2027**. Full status in the [backlog](specs/BACKLOG.md).

- [ ] **Phase 0**: platform (quality gates, app skeleton, i18n and design system done; observability, email and auth next)
- [ ] **Phase 1**: catalog and stock (products, variants, categories, batch stock, settings and audit done; stock automations, packs, packaging and promotions next)
- [ ] **Phase 2**: public shop (structure, listings and product page done; search, editable home and technical SEO next)
- [ ] **Phase 3**: purchase (cart, shipping, Stripe checkout, orders, customer account)
- [ ] **Phase 4**: operations (order management, refunds, returns, store credit)
- [ ] **Phase 5**: content (CMS pages, blog, contact, legal pages)
- [ ] **Phase 6**: demand (pre-orders, back-in-stock alerts)
- [ ] **Phase 7**: hardening, final audit and launch 🚀

## 📄 License

All rights reserved.
The source code is public for transparency and as a reference. The Sijôu brand, logo, design and content may not be reused without permission.
