-- Install once as the database owner, only in shoply_bi.
-- Kept outside application migrations: the production app does not need this schema.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'shoply_bi' THEN
    RAISE EXCEPTION 'Simulation schema is restricted to shoply_bi';
  END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS simulation;
CREATE TABLE IF NOT EXISTS simulation.runs (
  business_date date PRIMARY KEY,
  seed text NOT NULL,
  new_users integer NOT NULL CHECK (new_users > 0),
  new_orders integer NOT NULL CHECK (new_orders > 0),
  completed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS simulation.users (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  address_id uuid UNIQUE REFERENCES public.addresses(id) ON DELETE SET NULL,
  business_date date REFERENCES simulation.runs(business_date),
  is_operator boolean NOT NULL DEFAULT false,
  CHECK (is_operator = (business_date IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS simulation_one_operator ON simulation.users(is_operator) WHERE is_operator;
CREATE TABLE IF NOT EXISTS simulation.orders (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  business_date date NOT NULL REFERENCES simulation.runs(business_date),
  payment_id uuid NOT NULL UNIQUE,
  cancellation_id uuid NOT NULL UNIQUE,
  item_ids uuid[] NOT NULL,
  scenario text NOT NULL CHECK (scenario IN ('delivered', 'expired', 'cancelled')),
  last_updated_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS simulation_orders_date ON simulation.orders(business_date);
CREATE INDEX IF NOT EXISTS simulation_users_date ON simulation.users(business_date);
COMMIT;
