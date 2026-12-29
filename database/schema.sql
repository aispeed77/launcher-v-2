-- EXALT Relational PostgreSQL Schema (for VPS Migration)
-- Indexed for small 1 vCPU / 2 GB RAM Ubuntu VPS deployments.

CREATE TABLE users (
  id UUID PRIMARY KEY,
  handle VARCHAR(32) UNIQUE NOT NULL,
  display_name VARCHAR(60) NOT NULL,
  email VARCHAR(180) UNIQUE NOT NULL,
  password_hash TEXT,
  region VARCHAR(12) NOT NULL DEFAULT 'GLOBAL',
  visibility VARCHAR(16) NOT NULL DEFAULT 'public',
  role VARCHAR(20) NOT NULL DEFAULT 'player',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE developers (
  id UUID PRIMARY KEY,
  owner_user_id UUID NOT NULL REFERENCES users(id),
  studio_name VARCHAR(80) NOT NULL,
  country VARCHAR(60) NOT NULL,
  website VARCHAR(300),
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE games (
  id UUID PRIMARY KEY,
  developer_id UUID NOT NULL REFERENCES developers(id),
  slug VARCHAR(100) UNIQUE NOT NULL,
  title VARCHAR(100) NOT NULL,
  summary VARCHAR(260) NOT NULL,
  description TEXT NOT NULL,
  genre VARCHAR(32) NOT NULL,
  is_african BOOLEAN NOT NULL DEFAULT FALSE,
  distribution_type VARCHAR(24) NOT NULL,
  price_usd NUMERIC(10, 2) NOT NULL DEFAULT 0,
  discount_percent INT NOT NULL DEFAULT 0,
  approval_status VARCHAR(20) NOT NULL DEFAULT 'pending',
  featured BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_games_approval_genre ON games(approval_status, genre);

CREATE TABLE game_versions (
  id UUID PRIMARY KEY,
  game_id UUID NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  version VARCHAR(32) NOT NULL,
  release_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE game_builds (
  id UUID PRIMARY KEY,
  version_id UUID NOT NULL REFERENCES game_versions(id) ON DELETE CASCADE,
  platform VARCHAR(24) NOT NULL,
  file_size_mb INT NOT NULL DEFAULT 0,
  checksum_sha256 CHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE download_sources (
  id UUID PRIMARY KEY,
  build_id UUID NOT NULL REFERENCES game_builds(id) ON DELETE CASCADE,
  method VARCHAR(16) NOT NULL, -- 'upload' | 'external'
  url VARCHAR(600) NOT NULL,
  host VARCHAR(120) NOT NULL,
  is_direct_package BOOLEAN NOT NULL DEFAULT FALSE,
  last_verified_at TIMESTAMPTZ
);

CREATE TABLE orders (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id),
  game_id UUID NOT NULL REFERENCES games(id),
  amount_usd NUMERIC(10, 2) NOT NULL,
  currency VARCHAR(8) NOT NULL,
  local_amount NUMERIC(12, 2) NOT NULL,
  payment_method VARCHAR(24) NOT NULL,
  payment_status VARCHAR(24) NOT NULL,
  receipt_code VARCHAR(40) UNIQUE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_orders_user ON orders(user_id, created_at DESC);

CREATE TABLE transactions (
  id UUID PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES orders(id),
  provider VARCHAR(32) NOT NULL,
  provider_ref VARCHAR(128),
  raw_status VARCHAR(32) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE wishlists (
  user_id UUID NOT NULL REFERENCES users(id),
  game_id UUID NOT NULL REFERENCES games(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, game_id)
);

CREATE TABLE libraries (
  user_id UUID NOT NULL REFERENCES users(id),
  game_id UUID NOT NULL REFERENCES games(id),
  installed BOOLEAN NOT NULL DEFAULT FALSE,
  favorite BOOLEAN NOT NULL DEFAULT FALSE,
  playtime_minutes INT NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, game_id)
);

CREATE TABLE reviews (
  id UUID PRIMARY KEY,
  game_id UUID NOT NULL REFERENCES games(id),
  author_user_id UUID NOT NULL REFERENCES users(id),
  rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  recommended BOOLEAN NOT NULL,
  title VARCHAR(120) NOT NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE friends (
  from_user_id UUID NOT NULL REFERENCES users(id),
  to_user_id UUID NOT NULL REFERENCES users(id),
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (from_user_id, to_user_id)
);

CREATE TABLE messages (
  id UUID PRIMARY KEY,
  sender_id UUID NOT NULL REFERENCES users(id),
  recipient_id UUID NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE groups (
  id UUID PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  game_id UUID REFERENCES games(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE achievements (
  id UUID PRIMARY KEY,
  game_id UUID NOT NULL REFERENCES games(id),
  code VARCHAR(64) NOT NULL,
  title VARCHAR(80) NOT NULL,
  description VARCHAR(260)
);

CREATE TABLE notifications (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id),
  title VARCHAR(120) NOT NULL,
  body VARCHAR(500) NOT NULL,
  read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE reports (
  id UUID PRIMARY KEY,
  reporter_user_id UUID NOT NULL REFERENCES users(id),
  target_type VARCHAR(24) NOT NULL,
  target_id UUID NOT NULL,
  reason VARCHAR(100) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
