-- Text of the button shown while the main purchase is still being confirmed,
-- letting the buyer go to the upsell offers without waiting. The screen is in
-- English; null = default "See other offers".

alter table products
  add column if not exists upsell_button_text text;
