CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

DO $$ BEGIN
    CREATE TYPE media_type AS ENUM ('movie', 'show');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role VARCHAR(32) NOT NULL DEFAULT 'user',
    tier VARCHAR(32) DEFAULT 'uhd',
    active_session_nonce VARCHAR(64),
    failed_login_attempts INT NOT NULL DEFAULT 0,
    locked_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS profiles (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(64) NOT NULL
);

CREATE TABLE IF NOT EXISTS media_items (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    slug VARCHAR(255) UNIQUE NOT NULL,
    title VARCHAR(255) NOT NULL,
    synopsis TEXT NOT NULL,
    category media_type NOT NULL,
    release_year INT NOT NULL,
    rating NUMERIC(3,1) DEFAULT 8.0,
    genres TEXT[] DEFAULT '{}',
    provider VARCHAR(64) NOT NULL,
    poster_url TEXT NOT NULL,
    backdrop_url TEXT NOT NULL,
    stream_url TEXT NOT NULL,
    is_featured BOOLEAN DEFAULT FALSE,
    top_ten_rank INT,
    collection_tag VARCHAR(64),
    collections TEXT[] DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS seasons (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    media_id UUID NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
    season_number INT NOT NULL,
    UNIQUE (media_id, season_number)
);

CREATE TABLE IF NOT EXISTS episodes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    season_id UUID NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    episode_number INT NOT NULL,
    title VARCHAR(255) NOT NULL,
    duration_minutes INT NOT NULL DEFAULT 45,
    stream_url TEXT NOT NULL,
    UNIQUE (season_id, episode_number)
);

CREATE TABLE IF NOT EXISTS watchlist (
    profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    media_id UUID NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
    added_at TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (profile_id, media_id)
);

CREATE TABLE IF NOT EXISTS watch_progress (
    profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    media_id UUID NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
    episode_id UUID REFERENCES episodes(id) ON DELETE CASCADE,
    position_seconds INT NOT NULL DEFAULT 0,
    duration_seconds INT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE NULLS NOT DISTINCT (profile_id, media_id, episode_id)
);

CREATE INDEX IF NOT EXISTS idx_media_items_category ON media_items(category);
CREATE INDEX IF NOT EXISTS idx_media_items_provider ON media_items(provider);
CREATE INDEX IF NOT EXISTS idx_profiles_user_id ON profiles(user_id);

-- Enforce Row-Level Security on all user-scoped tables
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles FORCE ROW LEVEL SECURITY;

ALTER TABLE watchlist ENABLE ROW LEVEL SECURITY;
ALTER TABLE watchlist FORCE ROW LEVEL SECURITY;

ALTER TABLE watch_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE watch_progress FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS users_self_policy ON users;
CREATE POLICY users_self_policy ON users
    USING (
        current_setting('app.bypass_rls', true) = 'on'
        OR id::text = current_setting('app.current_user_id', true)
    )
    WITH CHECK (
        current_setting('app.bypass_rls', true) = 'on'
        OR id::text = current_setting('app.current_user_id', true)
    );

DROP POLICY IF EXISTS profiles_owner_policy ON profiles;
CREATE POLICY profiles_owner_policy ON profiles
    USING (
        current_setting('app.bypass_rls', true) = 'on'
        OR user_id::text = current_setting('app.current_user_id', true)
    )
    WITH CHECK (
        current_setting('app.bypass_rls', true) = 'on'
        OR user_id::text = current_setting('app.current_user_id', true)
    );

DROP POLICY IF EXISTS watchlist_owner_policy ON watchlist;
CREATE POLICY watchlist_owner_policy ON watchlist
    USING (
        current_setting('app.bypass_rls', true) = 'on'
        OR profile_id::text = current_setting('app.current_profile_id', true)
    )
    WITH CHECK (
        current_setting('app.bypass_rls', true) = 'on'
        OR profile_id::text = current_setting('app.current_profile_id', true)
    );

DROP POLICY IF EXISTS watch_progress_owner_policy ON watch_progress;
CREATE POLICY watch_progress_owner_policy ON watch_progress
    USING (
        current_setting('app.bypass_rls', true) = 'on'
        OR profile_id::text = current_setting('app.current_profile_id', true)
    )
    WITH CHECK (
        current_setting('app.bypass_rls', true) = 'on'
        OR profile_id::text = current_setting('app.current_profile_id', true)
    );

-- Optional initial catalog seed (no backdoor demo users)
INSERT INTO media_items (
    id, slug, title, synopsis, category, release_year, rating, genres,
    provider, poster_url, backdrop_url, stream_url, is_featured, top_ten_rank, collection_tag
)
VALUES
(
    '33333333-3333-3333-3333-333333333301',
    'avengers-doomsday',
    'Avengers: Doomsday',
    'Beloved heroes from three distinct universes are set on a deadly collision course and face an existential threat unlike anything they have ever encountered.',
    'movie', 2026, 8.7, ARRAY['Science Fiction', 'Action'], 'Disney Plus',
    'https://images.unsplash.com/photo-1635805737707-575885ab0820?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1534447677768-be436bb09401?auto=format&fit=crop&w=1600&q=80',
    'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
    TRUE, 1, 'Trending Movies'
),
(
    '33333333-3333-3333-3333-333333333302',
    'the-mentalist',
    'The Mentalist',
    'A famous former psychic medium uses razor-sharp observation skills to consult for the California Bureau of Investigation while hunting the elusive Red John.',
    'show', 2008, 8.4, ARRAY['Crime', 'Mystery', 'Drama'], 'HBO Max',
    'https://images.unsplash.com/photo-1509347528160-9a9e33742cdb?auto=format&fit=crop&w=600&q=80',
    'https://images.unsplash.com/photo-1478720568477-152d9b164e26?auto=format&fit=crop&w=1600&q=80',
    'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
    FALSE, 2, 'Trending Series'
)
ON CONFLICT (id) DO NOTHING;