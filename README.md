# Shoply

A full-stack e-commerce demo for a Swedish storefront. Browse a responsive catalog, follow an order from sandbox checkout through delivery, or explore the store operations dashboard.

[**Open the storefront**](https://shoply-swe.duckdns.org/) · [**Try as admin or customer**](https://sandbox.shoply-swe.duckdns.org/admin-demo)

Choose **Continue as admin** to edit products and inventory or manage orders. Choose **Continue as customer** to add items to your cart and try checkout. Both accounts sign in with one click. Changes are saved in a shared sandbox. Use sample information and Braintree test cards.

[![Shoply storefront with category navigation, filters, and a product grid](docs/images/storefront.webp)](https://shoply-swe.duckdns.org/)

## What it does

- **Storefront** — Search, filter, and sort products, browse variants, and shop in SEK.
- **Checkout and orders** — Save delivery addresses, reserve stock when placing an order, submit sandbox payments, and view order history and shipment details.
- **Store operations** — Manage catalog items, inventory, fulfillment, users, and reviews. The dashboard reports order activity, net payments, and stock alerts.

| Product details | Try Shoply |
| --- | --- |
| ![Product detail with gallery, price and purchase controls](docs/images/product-detail.webp) | ![Shoply demo sign-in with admin and customer choices](docs/images/admin-demo.webp) |

## How it’s built

| Layer | Stack |
| --- | --- |
| Frontend | React, Vite, React Router, TanStack Query, Tailwind CSS |
| Backend | Node.js, Express REST API, PostgreSQL, parameterized SQL with `pg` |
| Integrations | Braintree Sandbox payments and a Redis/BullMQ email worker |
| Delivery | Docker Compose, Nginx, GitHub Actions, GitHub Container Registry |

The React frontend is organized by feature. Express runs as a modular monolith with SQL migrations and transactional inventory reservations. Order lines retain the purchased price in integer minor units. The API uses database-backed sessions, HTTP-only cookies, CSRF checks, and server-side authorization for admin routes.

## Run locally

Requires **Node.js 24**, npm, and Docker with the Compose plugin. Copy the environment template, set the local passwords, and generate `JWT_SECRET` with the command in [.env.example](.env.example).

```bash
cp .env.example .env
docker volume create webshop_postgres_pgvector_20261127
docker compose up -d --wait postgres redis
npm run db:migrate
npm run db:seed
npm run dev
```

Open [the storefront](http://localhost:5173) or [the API health check](http://localhost:3000/api/health). The development seed adds the sample catalog. For email workflows, configure SMTP and start the worker with `npm run worker:email --workspace backend`. For test checkout, configure the Braintree Sandbox settings in the same environment file.

```bash
npm run lint
npm test
npm run build
```

See the [VPS deployment runbook](DEPLOYMENT.md) for release, infrastructure, and rollback details.
