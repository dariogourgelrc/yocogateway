-- Create/update the five offers displayed in the external upsell.html page.
-- The original product is identified by the slug used by that page's former
-- checkout flow: portable-air-conditioner.
-- Prices are in minor units (cents), matching the page's ZAR display.
-- Safe to run again: existing matching offers are updated, not duplicated.

do $$
declare
  parent_product_id uuid;
  offer_row record;
begin
  select id
    into parent_product_id
    from products
   where slug = 'portable-air-conditioner';

  if parent_product_id is null then
    raise exception 'Product slug "portable-air-conditioner" was not found. No offers were created.';
  end if;

  for offer_row in
    select * from (values
      ('Smart TV + Wireless Speaker', 'tv-speaker', 99900, 0),
      ('Foldable Non-Inflatable Outdoor Swimming Pool', 'pool', 45900, 1),
      ('BAW206 7kg Front Loader Washing Machine', 'washer', 75900, 2),
      ('Russell Hobbs 3-in-1 Appliance Combo', 'combo', 54900, 3),
      ('DBF90M 90L Metallic Bar Fridge', 'mini-fridge', 85900, 4)
    ) as offers(name, slug, price, sort_order)
  loop
    update product_offers
       set name = offer_row.name,
           price = offer_row.price,
           sort_order = offer_row.sort_order
     where product_id = parent_product_id
       and slug = offer_row.slug;

    if not found then
      insert into product_offers (
        product_id,
        name,
        slug,
        price,
        back_redirect_url,
        sort_order
      ) values (
        parent_product_id,
        offer_row.name,
        offer_row.slug,
        offer_row.price,
        null,
        offer_row.sort_order
      );
    end if;
  end loop;
end $$;

-- Confirm the offers created for the original product.
select p.slug as parent_product_slug,
       p.currency as parent_currency,
       o.name,
       o.slug as offer_slug,
       o.price as price_in_minor_units,
       o.sort_order
  from products p
  join product_offers o on o.product_id = p.id
 where p.slug = 'portable-air-conditioner'
   and o.slug in ('tv-speaker', 'pool', 'washer', 'combo', 'mini-fridge')
 order by o.sort_order;
