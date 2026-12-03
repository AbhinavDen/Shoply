CREATE TABLE reviews (
  id uuid PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES products(id),
  user_id uuid NOT NULL REFERENCES users(id),
  order_item_id uuid NOT NULL REFERENCES order_items(id),
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  title varchar(120) NOT NULL DEFAULT '',
  body varchar(3000) NOT NULL CHECK (length(btrim(body)) BETWEEN 10 AND 3000),
  hidden boolean NOT NULL DEFAULT false,
  moderation_reason varchar(500),
  moderated_by uuid REFERENCES users(id),
  moderated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, product_id)
);
CREATE INDEX reviews_product_public_idx ON reviews(product_id, created_at DESC, id DESC) WHERE NOT hidden;
CREATE INDEX reviews_user_idx ON reviews(user_id, created_at DESC, id DESC);
