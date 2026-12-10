-- Adds Paystack as a selectable payment provider alongside Stripe and Whop.
-- Paystack signs webhooks with the secret key itself, so no separate webhook secret column.

alter table products
  drop constraint if exists products_payment_provider_check;

alter table products
  add constraint products_payment_provider_check
    check (payment_provider in ('stripe', 'whop', 'paystack'));

alter table products
  add column if not exists paystack_secret_key text;

alter table user_settings
  add column if not exists paystack_secret_key text not null default '';
