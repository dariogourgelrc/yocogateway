-- Paystack public key + split (SPL_... multi-split or ACCT_... subaccount), so
-- payments — including one-click upsells — land in the right subaccount(s).

alter table products
  add column if not exists paystack_public_key text,
  add column if not exists paystack_split_code text;

alter table user_settings
  add column if not exists paystack_public_key text not null default '',
  add column if not exists paystack_split_code text not null default '';
