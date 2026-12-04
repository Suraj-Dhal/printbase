PRAGMA foreign_keys = ON;

CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('super_admin','agent','shopkeeper')),
  status TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('active','invited','disabled')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE shops (
  id TEXT PRIMARY KEY NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  owner_user_id TEXT NOT NULL REFERENCES users(id),
  onboarded_by_user_id TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','closed')),
  phone TEXT,
  address TEXT,
  city TEXT,
  state TEXT,
  plan_code TEXT NOT NULL DEFAULT 'pilot',
  retention_hours INTEGER NOT NULL DEFAULT 72 CHECK (retention_hours BETWEEN 1 AND 8760),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX shops_agent_owner_idx ON shops(onboarded_by_user_id, status);

CREATE TABLE shop_memberships (
  shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  membership_role TEXT NOT NULL DEFAULT 'shopkeeper' CHECK (membership_role IN ('shopkeeper')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (shop_id,user_id)
);

CREATE TABLE invites (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE,
  role TEXT NOT NULL CHECK (role IN ('agent','shopkeeper')),
  shop_id TEXT REFERENCES shops(id) ON DELETE CASCADE,
  invited_by_user_id TEXT NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  accepted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE shop_settings (
  shop_id TEXT PRIMARY KEY NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  currency TEXT NOT NULL DEFAULT 'INR',
  default_paper_size TEXT NOT NULL DEFAULT 'A4',
  default_orientation TEXT NOT NULL DEFAULT 'portrait',
  default_color_mode TEXT NOT NULL DEFAULT 'bw',
  default_sides TEXT NOT NULL DEFAULT 'double',
  default_pages_per_sheet INTEGER NOT NULL DEFAULT 1 CHECK (default_pages_per_sheet IN (1,2,4,6)),
  minimum_charge_paise INTEGER NOT NULL DEFAULT 0 CHECK (minimum_charge_paise >= 0),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE pricing_rules (
  id TEXT PRIMARY KEY NOT NULL,
  shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  paper_size TEXT NOT NULL,
  color_mode TEXT NOT NULL CHECK (color_mode IN ('bw','color')),
  sides TEXT NOT NULL CHECK (sides IN ('single','double')),
  price_per_side_paise INTEGER NOT NULL CHECK (price_per_side_paise >= 0),
  effective_from TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_by_user_id TEXT NOT NULL REFERENCES users(id),
  UNIQUE(shop_id,paper_size,color_mode,sides)
);

CREATE TABLE orders (
  id TEXT PRIMARY KEY NOT NULL,
  shop_id TEXT NOT NULL REFERENCES shops(id),
  order_number TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  customer_name TEXT,
  customer_phone TEXT,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','reviewing','confirmed','printing','printed','completed','cancelled')),
  estimated_total_paise INTEGER NOT NULL CHECK (estimated_total_paise >= 0),
  final_total_paise INTEGER,
  discount_total_paise INTEGER NOT NULL DEFAULT 0 CHECK (discount_total_paise >= 0),
  amount_paid_paise INTEGER NOT NULL DEFAULT 0 CHECK (amount_paid_paise >= 0),
  payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid','partial','paid')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(shop_id,idempotency_key),
  UNIQUE(shop_id,order_number)
);
CREATE INDEX orders_shop_created_idx ON orders(shop_id,created_at DESC);
CREATE INDEX orders_shop_status_idx ON orders(shop_id,status,created_at DESC);

CREATE TABLE uploads (
  id TEXT PRIMARY KEY NOT NULL,
  shop_id TEXT NOT NULL REFERENCES shops(id),
  uploaded_by_token_hash TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 26214400),
  checksum_sha256 TEXT,
  page_count INTEGER,
  expires_at TEXT NOT NULL,
  attached_order_id TEXT REFERENCES orders(id),
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX uploads_expiry_idx ON uploads(expires_at) WHERE deleted_at IS NULL;
CREATE INDEX uploads_shop_order_idx ON uploads(shop_id,attached_order_id);

CREATE TABLE public_rate_limits (
  scope_hash TEXT PRIMARY KEY NOT NULL,
  window_minute INTEGER NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE order_items (
  id TEXT PRIMARY KEY NOT NULL,
  shop_id TEXT NOT NULL REFERENCES shops(id),
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  upload_id TEXT NOT NULL REFERENCES uploads(id),
  copies INTEGER NOT NULL DEFAULT 1 CHECK (copies BETWEEN 1 AND 500),
  paper_size TEXT NOT NULL DEFAULT 'A4',
  orientation TEXT NOT NULL DEFAULT 'portrait' CHECK (orientation IN ('portrait','landscape')),
  color_mode TEXT NOT NULL DEFAULT 'bw' CHECK (color_mode IN ('bw','color')),
  sides TEXT NOT NULL DEFAULT 'double' CHECK (sides IN ('single','double')),
  pages_per_sheet INTEGER NOT NULL DEFAULT 1 CHECK (pages_per_sheet IN (1,2,4,6)),
  page_range TEXT,
  estimate_paise INTEGER NOT NULL CHECK (estimate_paise >= 0),
  final_price_paise INTEGER,
  settings_changed INTEGER NOT NULL DEFAULT 0 CHECK (settings_changed IN (0,1))
);
CREATE INDEX order_items_order_idx ON order_items(shop_id,order_id);
CREATE UNIQUE INDEX order_items_unique_upload_idx ON order_items(upload_id);

CREATE TABLE price_adjustments (
  id TEXT PRIMARY KEY NOT NULL,
  shop_id TEXT NOT NULL REFERENCES shops(id),
  order_id TEXT NOT NULL REFERENCES orders(id),
  original_estimate_paise INTEGER NOT NULL,
  adjustment_paise INTEGER NOT NULL DEFAULT 0,
  discount_paise INTEGER NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  final_amount_paise INTEGER NOT NULL CHECK (final_amount_paise >= 0),
  reason TEXT,
  adjusted_by_user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE payments (
  id TEXT PRIMARY KEY NOT NULL,
  shop_id TEXT NOT NULL REFERENCES shops(id),
  order_id TEXT NOT NULL REFERENCES orders(id),
  idempotency_key TEXT NOT NULL,
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  method TEXT NOT NULL CHECK (method IN ('cash','upi','other')),
  received_by_user_id TEXT NOT NULL REFERENCES users(id),
  received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX payments_idempotency_idx ON payments(shop_id,idempotency_key);
CREATE INDEX payments_order_idx ON payments(shop_id,order_id,received_at DESC);
CREATE TRIGGER payments_balance_guard BEFORE INSERT ON payments
BEGIN
  SELECT CASE WHEN NEW.amount_paise + COALESCE((SELECT SUM(amount_paise) FROM payments WHERE shop_id=NEW.shop_id AND order_id=NEW.order_id),0) >
    (SELECT COALESCE(final_total_paise,estimated_total_paise) FROM orders WHERE id=NEW.order_id AND shop_id=NEW.shop_id)
    THEN RAISE(ABORT,'payment exceeds remaining balance') END;
END;

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY NOT NULL,
  actor_user_id TEXT REFERENCES users(id),
  shop_id TEXT REFERENCES shops(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  request_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX audit_events_shop_time_idx ON audit_events(shop_id,created_at DESC);

CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX sessions_user_idx ON sessions(user_id,expires_at);
