# Printbase

Printbase is a multi-tenant SaaS workspace for independent print and photocopy shops in India. It turns the PRD’s shop QR flow into an operating product: customers submit files without accounts, shopkeepers process work and record counter payments, and the platform team supports shop onboarding and operations.

The source PRD calls the product “PrintFlow”; this project uses **Printbase** and `printbase.in` throughout.

## Product assessment

The strongest wedge is not QR generation by itself. It is replacing a shop’s scattered WhatsApp/email intake with a dependable path from upload to verified print job, counter billing, and useful shop records. This solves a daily pain for both sides while requiring no customer account or app install.

The business has an identifiable payer (the shopkeeper), repeat usage, and a plausible low-friction pilot. The PRD’s ₹199/₹499/₹999 monthly plan examples are hypotheses, not validated prices. Validate willingness to pay through active use and paid pilots before committing to tiers. The main commercial risks are shopkeeper habit change, reliable handling of private customer documents, poor connectivity/device variability, and the support cost of onboarding many small shops.

### Suggested validation sequence

1. Interview 10–15 shopkeepers and observe order intake at 2–5 shops.
2. Pilot QR intake, configuration review, order queue, price adjustment, and manual payment records with 2–5 shops.
3. Measure QR-to-order conversion, share of shop orders processed in Printbase, time per order, setting corrections, repeat weekly shop usage, file/support incidents, and paid conversion.
4. Test willingness to pay with paid pilots around the PRD’s proposed entry price before adding printer integrations, payment gateways, or multi-branch support.

## Roles and boundaries

| Role | Scope |
| --- | --- |
| Super admin | Platform-wide CRUD, user and agent management, shop onboarding, suspend/reactivate/delete shops, configuration, subscription plans, audit, and platform analytics. |
| Agent | Read-only access to shops they onboarded and their basic onboarding/activity analytics. Agents may onboard shops but cannot edit or delete an onboarded shop. |
| Shopkeeper | Own shop dashboard, orders, settings, pricing, order records, and complete shop-scoped analytics/export. |
| Customer (guest) | Public shop page, private upload capability, estimated price, and immediate order confirmation only. No account or access to another order. |

Authentication is email/password for the three staff roles. Customer access remains guest based. Shop enrollment is invite-only; the backend creates the shopkeeper identity and scoped invite as part of super-admin or agent onboarding.

## Cloudflare stack

- **TanStack Start + React + TypeScript** on Cloudflare Workers, using server functions for sensitive operations.
- **D1** for users, sessions, tenants, orders, pricing, payments, audit events, and analytics source records.
- **R2 private bucket** for customer files. Objects use random server-generated keys; customer paths and public permanent URLs are never exposed.
- **Durable Objects** for per-shop live order notifications. D1 remains the source of truth; clients reconcile on reconnect.
- **Workers Cron** for retention cleanup and session expiry. **Queues/Workflows** can be added for upload scanning, document processing, and retryable jobs.
- **Cloudflare Turnstile / rate limiting** on anonymous order and upload endpoints. Add malware scanning before general availability.

Cloudflare’s current TanStack Start guide supports the Vite plugin, Worker bindings, server functions, and a custom Worker entrypoint for additional handlers such as Durable Objects. See [Cloudflare’s TanStack Start guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/tanstack-start/) and [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/).

### Important security model

D1 does not provide PostgreSQL-style row-level security. Enforce tenant isolation in every server function and query: derive the user, role, and allowed shop IDs from the server-validated session; never accept an `actorId`, role, or trusted `shop_id` from the browser. Every shop-owned query includes an authorized `shop_id` predicate. Composite indexes and foreign keys keep relationships tenant-scoped; all high-impact changes create immutable audit events. R2 reads go through an authorization check and short-lived object access path. This is application-layer RBAC backed by careful D1 query design, not native D1 RLS.

## Current foundation

This initial build includes a responsive shopkeeper dashboard, role-aware super-admin and agent dashboards, email/password sign-in, invite acceptance, session checks, agent/super-admin shop onboarding, admin shop controls, shop configuration and pricing functions, shop-scoped analytics and export functions, a public QR shop route (`/s/:slug`), guest PDF/PNG/JPEG upload to private R2, server-side estimates, idempotent order submission, an authenticated shop order queue, status/payment/price-adjustment functions, private file access, per-shop Durable Object notifications, retention cleanup, and a D1 migration for users, shops, invites, orders, pricing, uploads, payments, and audit events. The shopkeeper dashboard still uses sample figures for its charts and the detail/print queue UI is unfinished.

`wrangler.jsonc` has a placeholder D1 database ID. Create the D1 database and private R2 bucket, replace the ID, apply the migration, then provision the first super admin with `PRINTBASE_ADMIN_PASSWORD` set through your secrets manager and `npm run bootstrap:admin`. The script uses remote D1 by default; pass `--local` after `--` in the npm command to seed the local development database. It only inserts that account if no super admin exists. Do not put credentials into source control. The `dev` and `build` scripts generate the Worker binding declarations first, using Wrangler's recommended compatibility-aware type generation.

## Next implementation milestones

1. Connect shopkeeper dashboard charts, order detail, pricing editor, payment controls, and print preview to the server functions.
2. Generate and download a shop QR code; wire the live queue updates and customer confirmation details into the shop workflow.
3. Complete shopkeeper configuration and agent/super-admin user management screens.
4. Add malware scanning, stronger anonymous abuse controls (including Turnstile), operational monitoring, and production backups.
5. Run a 2–5 shop pilot and validate repeat usage, lower order handling time, fewer print-setting corrections, and paid conversion.
