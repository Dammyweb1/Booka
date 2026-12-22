# Supabase data setup

The app's dashboard and public booking page use Supabase for persisted business data.

## Apply the database schema

1. Open the project in the Supabase Dashboard.
2. Open **SQL Editor** and create a new query.
3. Copy the full contents of [`supabase/schema.sql`](./supabase/schema.sql) into the editor and run it.
4. Confirm the query completes successfully before testing the app.

The script creates owner-scoped tables and RLS policies, backfills business/service rows for existing Auth accounts with valid signup metadata, and installs a trigger for future signups. New owners must select a pricing plan during onboarding; the database does not default new businesses to Pay as you go.

The backoffice includes Barbing, Spa, and Hairdressing as service categories; categories are never bookable and have no customer-facing price. Owners choose which categories to show on the booking page, then create priced items and enable the items they want to offer under those categories. Only items in an enabled category that are themselves enabled and have a positive owner-set price appear or can be checked out. Customers can select multiple items, and the selected items, total duration, total price, and 30% deposit are reflected in the booking.

New businesses choose Pay as you go or Monthly subscription during onboarding and can select at least one of Barbing, Spa, or Hair dressing. Current plan fees are shown before registration is completed. All three core categories are available in the business-owner Services page regardless of the selected onboarding choices, and owners add bookable items directly under those categories. For an existing database, run [`supabase/restrict-business-categories.sql`](./supabase/restrict-business-categories.sql) once to enforce the allowlist for category writes.

Pay-as-you-go businesses continue using Paystack split payments with the studio subaccount. A business selecting Monthly subscription can configure its workspace, but its public booking page stays unavailable until Booka verifies the subscription payment. The dashboard prompts the owner to pay; successful verification activates the page.

If you already applied an earlier version of this schema, run the updated full [`supabase/schema.sql`](./supabase/schema.sql) script again to create the add-on table, booking snapshot column, clear legacy starter prices, add Paystack settlement fields, require explicit pricing-plan metadata for new accounts, and update the booking and webhook functions. The script removes the database default for new pricing-plan values and preserves existing booking/payment references.

## Paystack payments

Configure `PAYSTACK_SECRET_KEY` in the deployment environment. Use a `sk_test_...` key for testing or `sk_live_...` for production, and set `NEXT_PUBLIC_SITE_URL` to the public HTTPS Booka origin. Configure a Paystack webhook at `/api/payments/webhook` for successful charges, refunds, and transfers. Paystack signs webhooks with the secret key. Booka uses Paystack subaccounts and split transactions; configure each studio's subaccount code and settlement bank details through the platform's studio setup. Pay-as-you-go bookings retain the studio-subaccount split. The default Booka fee is 15% of the full booking value and is collected once with the initial deposit. Paystack processing fees are charged to the studio subaccount for deposits and balances. Payments and balances are marked paid only after Booka verifies and processes a signed webhook; the checkout redirect is not proof of payment.

## Email confirmation redirect

Onboarding sends confirmed owners to `/login` on the same origin where they registered. In **Authentication → URL Configuration → Redirect URLs**, allow the login URL for each environment (for example, `http://localhost:3000/login` and `https://your-domain.example/login`). Use the Booka confirmation endpoint in the **Confirm signup** email template below: clicking the email CTA verifies the token automatically and redirects the owner to login without requiring a second confirmation click.

Booka expires signup confirmation links after 15 minutes without shortening password-recovery link expiry. To enable this, rerun the full [`supabase/schema.sql`](./supabase/schema.sql) script so Supabase records when each signup confirmation email is sent, then set the **Confirm signup** template CTA to:

```html
<a href="{{ .SiteURL }}/auth/confirm-signup?token_hash={{ .TokenHash }}&amp;email={{ .Email | urlquery }}">
  Confirm your email
</a>
```

Set the Supabase **Site URL** to the deployed Booka origin. The endpoint accepts a link only within 15 minutes, verifies it once, and sends expired or already-used links to a page where the owner can request a new one. Keep Supabase's shared Email OTP expiry at 900 seconds or longer; lowering it also shortens password-recovery and other email OTP lifetimes.

If a confirmation email does not arrive, check spam/junk and inspect the Supabase project's Auth/email logs for delivery errors. Supabase's default SMTP service is restricted to project team addresses and has a low sending limit; configure a custom SMTP provider under **Authentication → SMTP Settings** to deliver to business-owner addresses reliably. The onboarding completion screen can request a resend, but cannot override provider delivery restrictions or rate limits.

## Test the app

1. Start the app with `pnpm dev`.
2. Create an account through Booka onboarding, choose a pricing plan, and select your services. If email confirmation is enabled, confirm the email first.
3. Log in and open **Services**. Enable the categories you offer, then add one or more priced items under each and enable the items you want to offer.
4. Open the booking link, select one or more enabled items, and confirm the total duration, price, and 30% deposit update.
5. Configure a studio Paystack test subaccount, complete a Paystack test payment, and confirm the selected items, total, and 30% deposit appear in the backoffice and relevant Supabase tables after webhook processing.

The dashboard requires an authenticated user linked to a business profile. If an account was created before the schema was applied, the SQL script backfills its business only when Auth metadata includes a valid pricing-plan choice; any saved selected services are then restored. If the pricing-plan metadata is missing, contact support or register through Booka onboarding with a new email.

The publishable key is expected in the browser. Never put a Supabase secret key in `.env.local` under a `NEXT_PUBLIC_` variable. RLS policies restrict dashboard table access to each authenticated owner; public pages use narrowly scoped database functions instead of direct access to private tables.

Logo images are stored in the business profile row as data URLs and are limited to 100 KB. They are not stored in Supabase Auth user metadata, which is included in authentication tokens and should stay small. The schema removes existing embedded logo values from Auth metadata while preserving logos already saved in the business profile.

## Booking alerts and client cancellations

Run the updated full [`supabase/schema.sql`](./supabase/schema.sql) before deploying booking cancellation and per-item appointment-time support. The updated schema adds `available_time_slots` to bookable items, allows the `Cancelled` appointment status, and returns whether a paid booking was newly created so alerts are not resent for duplicate payment-verification requests.

Customer booking confirmations and cancellation confirmations use the ZeptoMail SMTP variables described in the README. Owner SMS alerts are temporarily unavailable; booking and cancellation alerts continue in-app and by email.

Owners can enable email alerts in **Settings → Communication & Alerts**. In the Services editor, owners can configure multiple available times for each bookable item; customers selecting multiple items can choose any start time offered by one of the selected items. These are recurring business-local times, available on each date the customer can book. Client cancellation links expire at the cancellation-policy cutoff saved when the booking is made. Cancellation marks the booking as **Cancelled** and does not issue a deposit refund automatically.

## Password recovery email

The reset page requests a recovery email from Supabase Auth and verifies the six-digit recovery code before changing the password. In **Authentication → Email Templates → Reset Password**, make sure the message includes the OTP placeholder `{{ .Token }}` (for example: `Your Booka password reset code is {{ .Token }}`). The default link-based template may not display a code. Also check spam/junk and your project's email provider or SMTP delivery settings if the message doesn't arrive.

Supabase's default SMTP service only delivers to email addresses belonging to the project's organization team and is currently limited to 2 messages per hour. For other Gmail recipients, configure a custom SMTP provider under the project's Auth SMTP settings. See [Supabase's SMTP guide](https://supabase.com/docs/guides/auth/auth-smtp). After SMTP is configured, request a new recovery email.
