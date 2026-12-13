-- Which Paystack split (SPL_...) or subaccount (ACCT_...) a payment went through,
-- so the dashboard can show split sales.

alter table orders
  add column if not exists payment_split_code text;
