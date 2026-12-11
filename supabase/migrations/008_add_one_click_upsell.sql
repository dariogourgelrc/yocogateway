-- One-click upsell: charge the card saved on the first purchase (Paystack
-- authorization) when the buyer accepts an offer on an external upsell page.

alter table orders
  -- the purchase an upsell order was charged from
  add column if not exists parent_order_id uuid references orders(id),
  -- Paystack authorization saved after a verified card payment (never sent to the browser)
  add column if not exists payment_authorization_code text,
  add column if not exists payment_authorization_reusable boolean not null default false,
  -- short-lived token in the upsell page URL (?ot=...) that identifies the buyer
  add column if not exists upsell_token text,
  add column if not exists upsell_token_expires_at timestamptz,
  -- held while an upsell charge is in flight, so double clicks can't charge twice
  add column if not exists charge_lock_until timestamptz;

create unique index if not exists orders_upsell_token_key
  on orders (upsell_token) where upsell_token is not null;

-- one upsell order per offer per original purchase
create unique index if not exists orders_parent_product_key
  on orders (parent_order_id, product_id) where parent_order_id is not null;
