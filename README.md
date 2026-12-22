# Booka

Booka is a service-booking platform for independent businesses. Business owners can set up a business profile, manage services and appointments, and share a booking page with their customers.

## Features

- Business onboarding with an explicit pricing-plan choice and Supabase email/password authentication
- Business dashboard for managing business details, services, appointments, and clients
- Public booking pages for individual businesses
- Password recovery flow
- Responsive landing page and product information pages
- Paystack checkout with webhook-confirmed booking and balance payments

## Tech stack

- Next.js 16 and React 19
- TypeScript
- Supabase Auth and Postgres
- Tailwind CSS
- Paystack subaccounts and split payments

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

Use a Paystack test secret key (`sk_test_...`) for testing or a live secret key (`sk_live_...`) for production. Configure the Paystack webhook to send `charge.success`, refund, and transfer events to `https://<your-domain>/api/payments/webhook`; Paystack signs webhooks with the secret key. Set `NEXT_PUBLIC_SITE_URL` to a publicly reachable HTTPS origin for checkout; local payment testing requires a public HTTPS tunnel rather than `localhost`. Apply [`supabase/schema.sql`](./supabase/schema.sql) before enabling payments. Each studio must have a Paystack subaccount and settlement details configured by Booka. The default Booka fee is 15% of the full booking value and is collected once with the initial deposit. Paystack processing fees are charged to the studio subaccount for every deposit and balance payment.

### Paystack sandbox test checklist

Run the local helper tests with `pnpm test:paystack`. They mock network requests and do not require a Paystack key.

For an end-to-end check, use only Paystack test-mode credentials and test accounts:

1. Put the test secret key in `.env.local` as `PAYSTACK_SECRET_KEY`; do not paste it into chat, logs, screenshots, or source control.
2. Set `NEXT_PUBLIC_SITE_URL` to a publicly reachable HTTPS development tunnel. Configure a matching Paystack test subaccount and test-mode webhook URL at `<tunnel-url>/api/payments/webhook`.
3. Use only payment details supplied by Paystack for test mode. Confirm that checkout completes, then verify the booking is marked paid only after the signed `charge.success` webhook is processed.
4. Replay the same signed webhook and confirm it does not create a duplicate booking or payment. Confirm an abandoned/failed checkout does not mark a booking paid.
5. Test a balance payment and an admin refund using test-mode data; verify the result in Booka and Paystack's test dashboard. Do not test with a live key, live subaccount, or real customer payment details.

Browser Supabase sessions are stored in browser storage rather than request cookies to avoid oversized Vercel request headers. After upgrading from a cookie-based deployment, clear the site's existing cookies once and sign in again.

### Automated balance-payment reminders

The app sends a Paystack balance link by ZeptoMail SMTP when a deposit-paid appointment with an outstanding balance is within 24 hours. The customer must have a valid email address and the studio must have a Paystack subaccount configured. App SMTP settings are separate from Supabase Auth SMTP settings. Set the variables above in Vercel using the SMTP server, port, username, SMTP token, and verified sender from ZeptoMail. Set a strong `CRON_SECRET` in Vercel as well.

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

### Booking alerts and client cancellations

The customer receives a booking confirmation email with a signed cancellation link. Clients can cancel before the cutoff configured in the business's cancellation policy; cancellations update the appointment status and notify the owner in-app and by email according to the owner's **Communication & Alerts** settings. Owner SMS alerts are temporarily unavailable. Cancelling does not automatically refund a deposit.

Email delivery uses the ZeptoMail SMTP variables above.

For an existing Supabase project, run the updated [`supabase/schema.sql`](./supabase/schema.sql) in the SQL Editor before deploying these features. It requires new owners to choose a pricing plan and removes the database default, in addition to adding the `Cancelled` appointment status, per-item available appointment times, and an idempotency flag for booking notifications.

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

The project is in the implementation stage. Core authentication, persistence, dashboard, and booking flows are implemented, but end-to-end testing and production-readiness work remain. Before serving real users, verify the deployed Supabase schema and policies, test the complete user flows, review security and accessibility, and configure production email, monitoring, and backups. Paystack payments require configured test/live credentials, studio subaccounts, and a working webhook endpoint before use.

## Documentation

- [Supabase setup and testing](./SUPABASE_SETUP.md)
- [System documentation and current SDLC status](./SYSTEM_DOCUMENTATION.md)

## License

No license has been specified yet.
