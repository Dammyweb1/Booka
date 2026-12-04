# Booka

Booka is a service-booking platform for independent businesses. Business owners can set up a business profile, manage services and appointments, and share a booking page with their customers.

## Features

- Business onboarding and Supabase email/password authentication
- Business dashboard for managing business details, services, appointments, and clients
- Public booking pages for individual businesses
- Password recovery flow
- Responsive landing page and product information pages
- Paystack checkout endpoints currently restricted to sandbox test mode

## Tech stack

- Next.js 16 and React 19
- TypeScript
- Supabase Auth and Postgres
- Tailwind CSS
- Paystack sandbox integration

## Getting started

### Prerequisites

- Node.js compatible with the installed Next.js version
- pnpm
- A Supabase project

### Install dependencies

```bash
pnpm install
```

### Configure environment variables

Create a `.env.local` file in the project root and set the variables needed by the features you want to run:

```dotenv
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
SUPABASE_SERVICE_ROLE_KEY=
PAYSTACK_SECRET_KEY=
NEXT_PUBLIC_SITE_URL=http://localhost:3000
CRON_SECRET=
ZEPTOMAIL_SMTP_HOST=smtp.zeptomail.com
ZEPTOMAIL_SMTP_PORT=465
ZEPTOMAIL_SMTP_USER=
ZEPTOMAIL_SMTP_PASSWORD=
ZEPTOMAIL_SMTP_FROM=
```

Keep secret values private. Never expose `SUPABASE_SERVICE_ROLE_KEY`, `PAYSTACK_SECRET_KEY`, `CRON_SECRET`, or `ZEPTOMAIL_SMTP_PASSWORD` in browser code, commit them to GitHub, or assign them to a `NEXT_PUBLIC_` variable. The `.gitignore` file excludes `.env*` files.

Browser Supabase sessions are stored in browser storage rather than request cookies to avoid oversized Vercel request headers. After upgrading from a cookie-based deployment, clear the site's existing cookies once and sign in again.

### Automated balance-payment reminders

The app sends a Paystack balance link by ZeptoMail SMTP when a deposit-paid appointment with an outstanding balance is within 24 hours. The customer must have a valid email address and the studio must have a Paystack settlement subaccount. App SMTP settings are separate from Supabase Auth SMTP settings. Set the variables above in Vercel using the SMTP server, port, username, SMTP token, and verified sender from ZeptoMail. Set a strong `CRON_SECRET` in Vercel as well. Payment initialization remains restricted to Paystack sandbox keys (`sk_test_`).

For an existing Supabase project that already has the balance-payment columns and RPCs, run [`supabase/balance-reminders.sql`](./supabase/balance-reminders.sql) in the SQL Editor. If the balance-payment schema has not been applied yet, apply those balance-payment changes first; do not rerun the full schema just for reminders.

In Supabase Vault, save two secrets:

- `booka_balance_reminder_url`: the full URL to `https://<your-domain>/api/cron/balance-reminders`
- `booka_balance_reminder_cron_secret`: the same value configured as `CRON_SECRET` in Vercel

Enable the `pg_cron` and `pg_net` database extensions, then schedule the protected endpoint in the Supabase SQL Editor:

```sql
select cron.schedule(
  'booka-balance-payment-reminders',
  '*/5 * * * *',
  $$
  select net.http_get(
    url := (select decrypted_secret
      from vault.decrypted_secrets
      where name = 'booka_balance_reminder_url'),
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select decrypted_secret
        from vault.decrypted_secrets
        where name = 'booka_balance_reminder_cron_secret')
    )
  );
  $$
);
```

This Supabase schedule works with Vercel Hobby and checks every five minutes. It may send a reminder up to five minutes after the 24-hour point. Run the schedule statement once; keep the URL and secret only in Vault and deployment environment settings.

### Set up Supabase

1. In your Supabase project, open **SQL Editor**.
2. Run the SQL in [`supabase/schema.sql`](./supabase/schema.sql).
3. Configure Auth email confirmation and password recovery email settings as needed.

See [`SUPABASE_SETUP.md`](./SUPABASE_SETUP.md) for the full setup and manual testing instructions.

### Run locally

```bash
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

### Production build

```bash
pnpm build
pnpm start
```

## Project status

The project is in the implementation stage. Core authentication, persistence, dashboard, and booking flows are implemented, but end-to-end testing and production-readiness work remain. Before serving real users, verify the deployed Supabase schema and policies, test the complete user flows, review security and accessibility, and configure production email, monitoring, and backups. Payment processing is currently limited to Paystack sandbox mode.

## Documentation

- [Supabase setup and testing](./SUPABASE_SETUP.md)
- [System documentation and current SDLC status](./SYSTEM_DOCUMENTATION.md)

## License

No license has been specified yet.
