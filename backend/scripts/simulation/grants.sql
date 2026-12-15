-- Run as owner AFTER creating the LOGIN role shoply_simulator and installing schema.sql.
-- Set its password interactively with psql \password; never put it in this file.
-- No superuser, schema ownership, CREATE, TRUNCATE, or catalog/inventory write grants.
GRANT CONNECT ON DATABASE shoply_bi TO shoply_simulator;
GRANT USAGE ON SCHEMA public, simulation TO shoply_simulator;
GRANT SELECT ON public.users, public.addresses, public.orders, public.order_items,
  public.payments, public.order_cancellations, public.products, public.product_variants,
  public.user_address_preferences, public.sessions, public.carts, public.braintree_customers,
  public.email_verification_tokens, public.password_reset_tokens, public.reviews,
  public.shipment_corrections TO shoply_simulator;
-- PostgreSQL row-locking SELECTs also need UPDATE privilege on a locked table.
GRANT INSERT, DELETE ON public.users, public.addresses, public.orders, public.order_items,
  public.payments, public.order_cancellations TO shoply_simulator;
GRANT UPDATE (id) ON public.users TO shoply_simulator;
GRANT UPDATE ON public.orders, public.order_items TO shoply_simulator;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA simulation TO shoply_simulator;
GRANT MAINTAIN ON public.users, public.addresses, public.orders, public.order_items,
  public.payments, public.order_cancellations TO shoply_simulator;
GRANT MAINTAIN ON ALL TABLES IN SCHEMA simulation TO shoply_simulator;
