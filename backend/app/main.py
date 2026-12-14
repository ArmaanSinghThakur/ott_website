import base64
from contextlib import asynccontextmanager
import hashlib
import hmac
import json
import os
import re
import secrets
import time
from typing import Optional
from urllib.parse import parse_qs, urlparse

import boto3
from fastapi import (
    Cookie,
    Depends,
    FastAPI,
    File,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    status,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.httpsredirect import HTTPSRedirectMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
import httpx
import psycopg
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool
from pydantic import BaseModel, ConfigDict, Field
import redis.asyncio as redis
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware
from app.cinejoy_catalog import PROVIDERS, sync_full_cinejoy_catalog


def require_env(name: str) -> str:
    value = os.getenv(name, "").strip()
    if not value:
        raise RuntimeError(f"Missing required runtime environment variable: {name}")
    return value


ENV = os.getenv("ENV", "production").lower()
IS_PROD = ENV == "production"

DATABASE_URL = require_env("DATABASE_URL")
SIGNING_SECRET = require_env("SIGNING_SECRET").encode("utf-8")
RECAPTCHA_SECRET_KEY = require_env("RECAPTCHA_SECRET_KEY")
MINIO_ACCESS_KEY = require_env("MINIO_ACCESS_KEY")
MINIO_SECRET_KEY = require_env("MINIO_SECRET_KEY")

if len(SIGNING_SECRET) < 32:
    raise RuntimeError("SIGNING_SECRET must be at least 32 characters long")

REDIS_URL = (
    require_env("REDIS_URL")
    if IS_PROD
    else os.getenv("REDIS_URL", "redis://127.0.0.1:6379")
)
MINIO_ENDPOINT = os.getenv("MINIO_ENDPOINT", "http://127.0.0.1:9000")
INTERNAL_PROXY_SECRET = os.getenv("INTERNAL_PROXY_SECRET", "").strip()
COOKIE_DOMAIN = os.getenv("COOKIE_DOMAIN", "").strip() or None

TRUSTED_PROXY_IPS = [
    ip.strip()
    for ip in os.getenv("TRUSTED_PROXY_IPS", "127.0.0.1,172.16.0.0/12").split(",")
    if ip.strip()
]
ALLOWED_HOSTS = [
    h.strip()
    for h in os.getenv("ALLOWED_HOSTS", "localhost,127.0.0.1").split(",")
    if h.strip()
]
ALLOWED_ORIGINS = [
    o.strip()
    for o in os.getenv("ALLOWED_ORIGINS", "https://localhost:3000").split(",")
    if o.strip()
]

HOME_CACHE_KEY = "cinejoy:home:v7"
SESSION_COOKIE_NAME = "cinejoy_session"
HUMAN_GATE_COOKIE_NAME = "cinejoy_human_gate"
SESSION_TTL_SECONDS = 60 * 60 * 12      # 12 hours
HUMAN_GATE_TTL_SECONDS = 60 * 60 * 4    # 4 hours
MAX_UPLOAD_BYTES = 500 * 1024 * 1024    # 500 MB
EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
SLUG_REGEX = re.compile(r"^[a-z0-9][a-z0-9_-]{0,120}$")
DUMMY_PW_HASH = "pbkdf2_sha256$600000$" + ("00" * 16) + "$" + ("00" * 32)

redis_client = redis.from_url(REDIS_URL, decode_responses=True)
db_pool = ConnectionPool(conninfo=DATABASE_URL, min_size=2, max_size=15, open=False)
s3_client = boto3.client(
    "s3",
    endpoint_url=MINIO_ENDPOINT,
    aws_access_key_id=MINIO_ACCESS_KEY,
    aws_secret_access_key=MINIO_SECRET_KEY,
)


# ---------------------------------------------------------------------------
# Client IP Extraction & Redis Sliding-Window Rate Limiter
# ---------------------------------------------------------------------------
def get_client_ip(request: Request) -> str:
    if INTERNAL_PROXY_SECRET:
        proxy_hdr = request.headers.get("x-internal-proxy-secret", "")
        if hmac.compare_digest(proxy_hdr, INTERNAL_PROXY_SECRET):
            fwd = request.headers.get("x-forwarded-for") or request.headers.get("x-real-ip")
            if fwd:
                return fwd.split(",")[0].strip()
    cf_ip = request.headers.get("cf-connecting-ip")
    if cf_ip:
        return cf_ip.strip()
    return request.client.host if request.client else "unknown"


def rate_limit(scope: str, max_requests: int, window_seconds: int):
    async def dependency(request: Request):
        ip = get_client_ip(request)
        key = f"rl:{scope}:{ip}"
        try:
            current = await redis_client.incr(key)
            if current == 1:
                await redis_client.expire(key, window_seconds)
            if current > max_requests:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Rate limit exceeded. Please wait before trying again.",
                )
        except HTTPException:
            raise
        except Exception:
            if IS_PROD and scope.startswith(("auth", "verify")):
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Security rate-limiter unavailable.",
                )

    return dependency


# ---------------------------------------------------------------------------
# Cryptographic Token Signing (Compatible with Vercel Edge Web Crypto)
# ---------------------------------------------------------------------------
def sign_payload(payload: dict) -> str:
    raw = (
        base64.urlsafe_b64encode(
            json.dumps(payload, separators=(",", ":")).encode("utf-8")
        )
        .decode("utf-8")
        .rstrip("=")
    )
    sig = hmac.new(SIGNING_SECRET, raw.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{raw}.{sig}"


def verify_signed_payload(token: str) -> Optional[dict]:
    try:
        raw, sig = token.rsplit(".", 1)
        expected_sig = hmac.new(
            SIGNING_SECRET, raw.encode("utf-8"), hashlib.sha256
        ).hexdigest()
        if not hmac.compare_digest(sig, expected_sig):
            return None
        padded = raw + "=" * (-len(raw) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded.encode("utf-8")))
        if int(payload.get("exp", 0)) < int(time.time()):
            return None
        return payload
    except Exception:
        return None


def set_secure_cookie(response: Response, key: str, value: str, max_age: int) -> None:
    response.set_cookie(
        key=key,
        value=value,
        max_age=max_age,
        httponly=True,
        secure=IS_PROD,
        samesite="strict" if not COOKIE_DOMAIN else "lax",
        domain=COOKIE_DOMAIN,
        path="/",
    )


def clear_secure_cookie(response: Response, key: str) -> None:
    response.delete_cookie(
        key=key,
        httponly=True,
        secure=IS_PROD,
        samesite="strict" if not COOKIE_DOMAIN else "lax",
        domain=COOKIE_DOMAIN,
        path="/",
    )


# ---------------------------------------------------------------------------
# Google reCAPTCHA Verification & Human-Gate Enforcement
# ---------------------------------------------------------------------------
async def verify_recaptcha_token(token: str, client_ip: str) -> bool:
    if not token or len(token) < 20 or len(token) > 4096:
        return False
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.post(
                "https://www.google.com/recaptcha/api/siteverify",
                data={
                    "secret": RECAPTCHA_SECRET_KEY,
                    "response": token,
                    "remoteip": client_ip,
                },
            )
            data = resp.json()
            if not data.get("success"):
                return False
            if "score" in data and float(data["score"]) < 0.6:
                return False
            return True
    except Exception:
        return False


async def require_human_gate(
    request: Request,
    human_cookie: Optional[str] = Cookie(default=None, alias=HUMAN_GATE_COOKIE_NAME),
) -> dict:
    if not human_cookie:
        raise HTTPException(status_code=403, detail="Human reCAPTCHA verification required")
    data = verify_signed_payload(human_cookie)
    if not data or data.get("typ") != "human_gate":
        raise HTTPException(status_code=403, detail="Human verification expired or invalid")

    ua_hash = hashlib.sha256(
        (request.headers.get("user-agent") or "").encode("utf-8")
    ).hexdigest()[:16]
    if not hmac.compare_digest(str(data.get("uah", "")), ua_hash):
        raise HTTPException(status_code=403, detail="Session browser mismatch; re-verify")

    jti = str(data.get("jti", ""))
    try:
        if jti and await redis_client.get(f"burned_gate:{jti}"):
            raise HTTPException(status_code=403, detail="Verification expired; solve CAPTCHA again")
    except HTTPException:
        raise
    except Exception:
        pass
    return data


# ---------------------------------------------------------------------------
# Password Hashing (600,000 Iterations PBKDF2-SHA256)
# ---------------------------------------------------------------------------
def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 600_000)
    return f"pbkdf2_sha256$600000${salt.hex()}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        algo, iter_str, salt_hex, hash_hex = stored_hash.split("$", 3)
        if algo != "pbkdf2_sha256":
            return False
        dk = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            bytes.fromhex(salt_hex),
            int(iter_str),
        )
        return hmac.compare_digest(dk.hex(), hash_hex)
    except Exception:
        return False


def create_session_token(user_id: str, profile_id: str, session_nonce: str) -> str:
    return sign_payload(
        {
            "typ": "session",
            "uid": user_id,
            "pid": profile_id,
            "sid": session_nonce,
            "exp": int(time.time()) + SESSION_TTL_SECONDS,
        }
    )


# ---------------------------------------------------------------------------
# Database Schema Sync, RLS Context & Single-Session Auth Dependency
# ---------------------------------------------------------------------------
def ensure_postgres_schema() -> None:
    with db_pool.connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT set_config('app.bypass_rls', 'on', true);")
            cur.execute(
                """
                ALTER TABLE IF EXISTS users ADD COLUMN IF NOT EXISTS role VARCHAR(32) NOT NULL DEFAULT 'user';
                ALTER TABLE IF EXISTS users ADD COLUMN IF NOT EXISTS active_session_nonce VARCHAR(64);
                ALTER TABLE IF EXISTS users ADD COLUMN IF NOT EXISTS failed_login_attempts INT NOT NULL DEFAULT 0;
                ALTER TABLE IF EXISTS users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;
                ALTER TABLE IF EXISTS media_items ADD COLUMN IF NOT EXISTS collections TEXT[] DEFAULT '{}';
                DELETE FROM users WHERE email = 'demo@cinejoy.pk';
                """
            )
        conn.commit()


def bind_rls_context(cur: psycopg.Cursor, user_id: str, profile_id: str) -> None:
    cur.execute(
        """
        SELECT
            set_config('app.bypass_rls', 'off', true),
            set_config('app.current_user_id', %s, true),
            set_config('app.current_profile_id', %s, true);
        """,
        (user_id, profile_id),
    )


async def get_current_user(
    cinejoy_session: Optional[str] = Cookie(default=None, alias=SESSION_COOKIE_NAME),
) -> dict:
    if not cinejoy_session:
        raise HTTPException(status_code=401, detail="Authentication required")

    token_data = verify_signed_payload(cinejoy_session)
    if not token_data or token_data.get("typ") != "session":
        raise HTTPException(status_code=401, detail="Invalid or expired session")

    user_id = str(token_data.get("uid", ""))
    profile_id = str(token_data.get("pid", ""))
    token_sid = str(token_data.get("sid", ""))

    try:
        active_sid = await redis_client.get(f"active_sid:{user_id}")
        if active_sid and not hmac.compare_digest(active_sid, token_sid):
            raise HTTPException(
                status_code=401,
                detail="Logged out because this account signed in on another device.",
            )
    except HTTPException:
        raise
    except Exception:
        pass

    with db_pool.connection() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            bind_rls_context(cur, user_id, profile_id)
            cur.execute(
                """
                SELECT u.id AS user_id, u.email, u.role, u.tier, u.active_session_nonce,
                       p.id AS profile_id, p.name AS profile_name
                FROM users u
                JOIN profiles p ON p.user_id = u.id
                WHERE u.id = %s AND p.id = %s
                """,
                (user_id, profile_id),
            )
            record = cur.fetchone()

    if not record:
        raise HTTPException(status_code=401, detail="Session user not found")

    db_sid = record.get("active_session_nonce") or ""
    if not db_sid or not hmac.compare_digest(db_sid, token_sid):
        raise HTTPException(
            status_code=401,
            detail="Session expired or active on another device.",
        )
    return record


def require_admin(current_user: dict = Depends(get_current_user)) -> dict:
    if current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin privileges required")
    return current_user


# ---------------------------------------------------------------------------
# App Lifecycle & Middleware
# ---------------------------------------------------------------------------
@asynccontextmanager
async def lifespan(app: FastAPI):
    db_pool.open()
    try:
        ensure_postgres_schema()
        with db_pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT COUNT(*) FROM media_items")
                count = cur.fetchone()[0]
        if count < 20:
            await sync_full_cinejoy_catalog(DATABASE_URL)
            await redis_client.delete(HOME_CACHE_KEY)
    except Exception as exc:
        print(f"[WARN] Startup DB/catalog check skipped: {exc}")

    try:
        existing = [b["Name"] for b in s3_client.list_buckets().get("Buckets", [])]
        for bucket in ("raw-uploads", "hls-streams"):
            if bucket not in existing:
                s3_client.create_bucket(Bucket=bucket)
    except Exception as exc:
        print(f"[WARN] MinIO init skipped: {exc}")

    yield
    db_pool.close()


app = FastAPI(
    title="Cinejoy OTT Control Plane",
    lifespan=lifespan,
    docs_url=None if IS_PROD else "/docs",
    redoc_url=None if IS_PROD else "/redoc",
    openapi_url=None if IS_PROD else "/openapi.json",
)

app.add_middleware(ProxyHeadersMiddleware, trusted_hosts="127.0.0.1")
app.add_middleware(TrustedHostMiddleware, allowed_hosts=ALLOWED_HOSTS)
if IS_PROD and not INTERNAL_PROXY_SECRET:
    app.add_middleware(HTTPSRedirectMiddleware)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)


# ---------------------------------------------------------------------------
# Strict Request Schemas
# ---------------------------------------------------------------------------
class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CaptchaVerifyRequest(StrictModel):
    recaptcha_token: str = Field(..., min_length=20, max_length=4096)


class AuthCredentials(StrictModel):
    email: str = Field(..., min_length=5, max_length=255)
    password: str = Field(..., min_length=8, max_length=128)
    profile_name: Optional[str] = Field(default="Main Profile", min_length=1, max_length=64)
    recaptcha_token: Optional[str] = Field(default=None, max_length=4096)


class WatchlistToggle(StrictModel):
    media_id: str = Field(..., min_length=36, max_length=36)


class HeartbeatRequest(StrictModel):
    media_id: str = Field(..., min_length=36, max_length=36)
    episode_id: Optional[str] = Field(default=None, min_length=36, max_length=36)
    position_seconds: int = Field(..., ge=0, le=86400)
    duration_seconds: int = Field(..., ge=0, le=86400)


def sign_stream_url(raw_url: str, user_id: str, ttl: int = 900) -> str:
    parsed = urlparse(raw_url)
    if not raw_url.startswith(MINIO_ENDPOINT) and not parsed.path.startswith("/hls/"):
        return raw_url
    stream_path = parsed.path
    expires = int(time.time()) + ttl
    sig = hmac.new(
        SIGNING_SECRET,
        f"{stream_path}:{user_id}:{expires}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()[:32]
    sep = "&" if "?" in raw_url else "?"
    return f"{raw_url}{sep}uid={user_id}&expires={expires}&token={sig}"


# ---------------------------------------------------------------------------
# Entry reCAPTCHA Verification Endpoint
# ---------------------------------------------------------------------------
@app.post(
    "/api/v1/security/verify-human",
    dependencies=[Depends(rate_limit("verify_human", max_requests=10, window_seconds=60))],
)
async def verify_human_checkpoint(
    payload: CaptchaVerifyRequest, request: Request, response: Response
):
    client_ip = get_client_ip(request)
    if not await verify_recaptcha_token(payload.recaptcha_token, client_ip):
        raise HTTPException(status_code=403, detail="reCAPTCHA verification failed")

    ua_hash = hashlib.sha256(
        (request.headers.get("user-agent") or "").encode("utf-8")
    ).hexdigest()[:16]
    gate_token = sign_payload(
        {
            "typ": "human_gate",
            "uah": ua_hash,
            "jti": secrets.token_hex(12),
            "exp": int(time.time()) + HUMAN_GATE_TTL_SECONDS,
        }
    )
    set_secure_cookie(response, HUMAN_GATE_COOKIE_NAME, gate_token, HUMAN_GATE_TTL_SECONDS)
    return {"verified": True, "expires_in": HUMAN_GATE_TTL_SECONDS}


# ---------------------------------------------------------------------------
# Authentication Endpoints (reCAPTCHA Gate + Lockout + Single-Device Session)
# ---------------------------------------------------------------------------
@app.post(
    "/api/v1/auth/register",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit("auth_register", max_requests=4, window_seconds=300))],
)
async def register_user(
    payload: AuthCredentials,
    request: Request,
    response: Response,
    gate_data: dict = Depends(require_human_gate),
):
    if payload.recaptcha_token:
        if not await verify_recaptcha_token(payload.recaptcha_token, get_client_ip(request)):
            raise HTTPException(status_code=403, detail="reCAPTCHA check failed")

    email = payload.email.strip().lower()
    if not EMAIL_REGEX.match(email):
        raise HTTPException(status_code=400, detail="Invalid email format")
    if len(payload.password) < 10:
        raise HTTPException(status_code=400, detail="Password must be at least 10 characters")

    pw_hash = hash_password(payload.password)
    profile_name = (payload.profile_name or "Main Profile").strip()[:64]
    session_nonce = secrets.token_hex(16)

    try:
        with db_pool.connection() as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute("SELECT set_config('app.bypass_rls', 'on', true);")
                cur.execute("SELECT 1 FROM users WHERE email = %s", (email,))
                if cur.fetchone():
                    raise HTTPException(status_code=409, detail="Account cannot be registered")

                cur.execute(
                    """
                    INSERT INTO users (email, password_hash, role, tier, active_session_nonce)
                    VALUES (%s, %s, 'user', 'uhd', %s)
                    RETURNING id, email, role, tier
                    """,
                    (email, pw_hash, session_nonce),
                )
                user = cur.fetchone()
                cur.execute(
                    "INSERT INTO profiles (user_id, name) VALUES (%s, %s) RETURNING id, name",
                    (user["id"], profile_name),
                )
                profile = cur.fetchone()
            conn.commit()
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=500, detail="Registration failed")

    # Burn human-gate jti on registration so bots cannot mass-register with one CAPTCHA
    jti = str(gate_data.get("jti", ""))
    try:
        if jti:
            await redis_client.setex(f"burned_gate:{jti}", HUMAN_GATE_TTL_SECONDS, "1")
        await redis_client.setex(f"active_sid:{user['id']}", SESSION_TTL_SECONDS, session_nonce)
    except Exception:
        pass

    token = create_session_token(str(user["id"]), str(profile["id"]), session_nonce)
    set_secure_cookie(response, SESSION_COOKIE_NAME, token, SESSION_TTL_SECONDS)
    return {
        "user_id": str(user["id"]),
        "email": user["email"],
        "role": user["role"],
        "profile_id": str(profile["id"]),
        "profile_name": profile["name"],
    }


@app.post(
    "/api/v1/auth/login",
    dependencies=[Depends(rate_limit("auth_login", max_requests=5, window_seconds=60))],
)
async def login_user(
    payload: AuthCredentials,
    request: Request,
    response: Response,
    gate_data: dict = Depends(require_human_gate),
):
    if payload.recaptcha_token:
        if not await verify_recaptcha_token(payload.recaptcha_token, get_client_ip(request)):
            raise HTTPException(status_code=403, detail="reCAPTCHA check failed")

    email = payload.email.strip().lower()
    session_nonce = secrets.token_hex(16)
    jti = str(gate_data.get("jti", ""))

    with db_pool.connection() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute("SELECT set_config('app.bypass_rls', 'on', true);")
            cur.execute(
                """
                SELECT u.id, u.email, u.password_hash, u.role,
                       (u.locked_until IS NOT NULL AND u.locked_until > NOW()) AS is_locked,
                       p.id AS profile_id, p.name AS profile_name
                FROM users u
                JOIN profiles p ON p.user_id = u.id
                WHERE u.email = %s
                LIMIT 1
                """,
                (email,),
            )
            row = cur.fetchone()

            if not row:
                verify_password(payload.password, DUMMY_PW_HASH)
                raise HTTPException(status_code=401, detail="Invalid email or password")

            if row["is_locked"]:
                raise HTTPException(
                    status_code=429,
                    detail="Account locked for 15 minutes after repeated failed attempts.",
                )

            if not verify_password(payload.password, row["password_hash"]):
                cur.execute(
                    """
                    UPDATE users
                    SET failed_login_attempts = failed_login_attempts + 1,
                        locked_until = CASE
                            WHEN failed_login_attempts + 1 >= 5 THEN NOW() + INTERVAL '15 minutes'
                            ELSE locked_until
                        END
                    WHERE id = %s
                    """,
                    (row["id"],),
                )
                conn.commit()
                # Burn CAPTCHA cookie after 3 failed login attempts to force fresh reCAPTCHA
                try:
                    if jti:
                        fails = await redis_client.incr(f"gate_fails:{jti}")
                        await redis_client.expire(f"gate_fails:{jti}", 900)
                        if fails >= 3:
                            await redis_client.setex(
                                f"burned_gate:{jti}", HUMAN_GATE_TTL_SECONDS, "1"
                            )
                            clear_secure_cookie(response, HUMAN_GATE_COOKIE_NAME)
                except Exception:
                    pass
                raise HTTPException(status_code=401, detail="Invalid email or password")

            # Overwrite active_session_nonce -> immediately invalidates any prior logged-in device
            cur.execute(
                """
                UPDATE users
                SET active_session_nonce = %s,
                    failed_login_attempts = 0,
                    locked_until = NULL
                WHERE id = %s
                """,
                (session_nonce, row["id"]),
            )
        conn.commit()

    try:
        await redis_client.setex(f"active_sid:{row['id']}", SESSION_TTL_SECONDS, session_nonce)
    except Exception:
        pass

    token = create_session_token(str(row["id"]), str(row["profile_id"]), session_nonce)
    set_secure_cookie(response, SESSION_COOKIE_NAME, token, SESSION_TTL_SECONDS)
    return {
        "user_id": str(row["id"]),
        "email": row["email"],
        "role": row["role"],
        "profile_id": str(row["profile_id"]),
        "profile_name": row["profile_name"],
    }


@app.post("/api/v1/auth/logout")
async def logout_user(
    response: Response,
    cinejoy_session: Optional[str] = Cookie(default=None, alias=SESSION_COOKIE_NAME),
):
    token_data = verify_signed_payload(cinejoy_session) if cinejoy_session else None
    if token_data and token_data.get("uid"):
        uid = str(token_data["uid"])
        try:
            await redis_client.delete(f"active_sid:{uid}")
        except Exception:
            pass
        with db_pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT set_config('app.bypass_rls', 'on', true);")
                cur.execute(
                    "UPDATE users SET active_session_nonce = NULL WHERE id = %s", (uid,)
                )
            conn.commit()

    clear_secure_cookie(response, SESSION_COOKIE_NAME)
    return {"status": "logged_out"}


@app.get(
    "/api/v1/auth/me",
    dependencies=[Depends(rate_limit("auth_me", max_requests=30, window_seconds=60))],
)
async def get_authenticated_me(current_user: dict = Depends(get_current_user)):
    return {
        "user_id": str(current_user["user_id"]),
        "email": current_user["email"],
        "role": current_user["role"],
        "profile_id": str(current_user["profile_id"]),
        "profile_name": current_user["profile_name"],
    }


# ---------------------------------------------------------------------------
# Catalog Endpoints (Protected by Human Gate + Redis Rate Limits)
# ---------------------------------------------------------------------------
@app.get("/health")
async def health_check():
    return {"status": "ok"}


@app.get(
    "/api/v1/catalog/home",
    dependencies=[
        Depends(rate_limit("catalog_home", max_requests=60, window_seconds=60)),
        Depends(require_human_gate),
    ],
)
async def get_home_catalog():
    try:
        cached = await redis_client.get(HOME_CACHE_KEY)
        if cached:
            return json.loads(cached)
    except Exception:
        pass

    with db_pool.connection() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                SELECT id, slug, title, synopsis, category, release_year, rating,
                       genres, provider, poster_url, backdrop_url, is_featured,
                       top_ten_rank, collection_tag, collections
                FROM media_items
                ORDER BY rating DESC, release_year DESC
                LIMIT 250
                """
            )
            all_items = cur.fetchall()

    all_movies = [m for m in all_items if m["category"] == "movie"]
    ranked_movies = sorted(
        all_movies,
        key=lambda m: (
            m.get("top_ten_rank") is None,
            m.get("top_ten_rank") if m.get("top_ten_rank") is not None else 999,
            -(float(m.get("rating") or 0)),
            -(int(m.get("release_year") or 0)),
        ),
    )

    top_ten_movies = [
        {**movie, "top_ten_rank": idx}
        for idx, movie in enumerate(ranked_movies[:10], start=1)
    ]
    top_ten_ids = {str(m["id"]) for m in top_ten_movies}

    lane_map: dict[str, list] = {}
    for m in all_items:
        if str(m["id"]) in top_ten_ids:
            continue
        tags = m.get("collections") or (
            [m["collection_tag"]] if m.get("collection_tag") else []
        )
        valid_tags = [t for t in tags if t and "top 10" not in t.lower()]
        if not valid_tags:
            valid_tags = [
                "Trending Movies" if m["category"] == "movie" else "Popular Series"
            ]
        for tag in valid_tags:
            lane_map.setdefault(tag, []).append(m)

    swimlanes = [
        {
            "id": re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-") or "featured",
            "title": title,
            "items": lane_items[:40],
        }
        for title, lane_items in lane_map.items()
        if lane_items
    ]

    provider_hubs = []
    seen_providers = set()
    for app_name in PROVIDERS:
        if app_name in seen_providers:
            continue
        seen_providers.add(app_name)
        app_items = [
            m for m in all_items if (m.get("provider") or "").lower() == app_name.lower()
        ]
        if not app_items:
            continue
        app_movies = [m for m in app_items if m["category"] == "movie"]
        app_series = [m for m in app_items if m["category"] == "show"]
        provider_hubs.append(
            {
                "provider": app_name,
                "total_count": len(app_items),
                "movie_count": len(app_movies),
                "series_count": len(app_series),
                "movies": app_movies[:30],
                "series": app_series[:30],
            }
        )

    payload = {
        "featured": top_ten_movies[0] if top_ten_movies else None,
        "featured_slides": top_ten_movies,
        "providers": PROVIDERS,
        "provider_hubs": provider_hubs,
        "top_ten": top_ten_movies,
        "swimlanes": swimlanes,
    }

    try:
        await redis_client.setex(HOME_CACHE_KEY, 180, json.dumps(payload, default=str))
    except Exception:
        pass
    return payload


@app.get(
    "/api/v1/catalog/browse",
    dependencies=[
        Depends(rate_limit("catalog_browse", max_requests=45, window_seconds=60)),
        Depends(require_human_gate),
    ],
)
async def browse_catalog(
    category: Optional[str] = Query(None),
    provider: Optional[str] = Query(None, max_length=64),
    q: Optional[str] = Query(None, max_length=80),
    limit: int = Query(48, ge=1, le=100),
    offset: int = Query(0, ge=0, le=5000),
):
    conditions = []
    params: list = []

    if category in ("movie", "show"):
        conditions.append("category = %s")
        params.append(category)
    if provider:
        safe_provider = provider.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        conditions.append("provider ILIKE %s ESCAPE '\\'")
        params.append(safe_provider)
    if q:
        safe_q = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        conditions.append("(title ILIKE %s ESCAPE '\\' OR synopsis ILIKE %s ESCAPE '\\')")
        params.extend([f"%{safe_q}%", f"%{safe_q}%"])

    where_clause = f"WHERE {' AND '.join(conditions)}" if conditions else ""
    params.extend([limit, offset])

    sql = f"""
        SELECT id, slug, title, synopsis, category, release_year, rating,
               genres, provider, poster_url, backdrop_url, is_featured, top_ten_rank
        FROM media_items
        {where_clause}
        ORDER BY rating DESC, release_year DESC
        LIMIT %s OFFSET %s
    """

    with db_pool.connection() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(sql, params)
            items = cur.fetchall()
    return {"items": items}


@app.get(
    "/api/v1/media/{slug}",
    dependencies=[
        Depends(rate_limit("media_detail", max_requests=60, window_seconds=60)),
        Depends(require_human_gate),
    ],
)
async def get_media_detail(slug: str):
    if not SLUG_REGEX.match(slug):
        raise HTTPException(status_code=400, detail="Invalid media slug")

    with db_pool.connection() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                SELECT id, slug, title, synopsis, category, release_year, rating,
                       genres, provider, poster_url, backdrop_url, is_featured, top_ten_rank
                FROM media_items
                WHERE slug = %s
                """,
                (slug,),
            )
            media = cur.fetchone()
            if not media:
                raise HTTPException(status_code=404, detail="Title not found")

            cur.execute(
                """
                SELECT s.season_number, e.id AS episode_id, e.episode_number,
                       e.title, e.duration_minutes
                FROM seasons s
                JOIN episodes e ON e.season_id = s.id
                WHERE s.media_id = %s
                ORDER BY s.season_number ASC, e.episode_number ASC
                """,
                (media["id"],),
            )
            rows = cur.fetchall()

    seasons_map: dict[int, dict] = {}
    for row in rows:
        s_num = row["season_number"]
        seasons_map.setdefault(s_num, {"season_number": s_num, "episodes": []})
        seasons_map[s_num]["episodes"].append(
            {
                "id": str(row["episode_id"]),
                "episode_number": row["episode_number"],
                "title": row["title"],
                "duration_minutes": row["duration_minutes"],
            }
        )
    return {**media, "seasons": list(seasons_map.values())}


# ---------------------------------------------------------------------------
# User-Scoped & Playback Endpoints (Session + RLS + Signed Stream Auth)
# ---------------------------------------------------------------------------
@app.get(
    "/api/v1/watchlist",
    dependencies=[Depends(rate_limit("watchlist_read", max_requests=30, window_seconds=60))],
)
async def get_watchlist(current_user: dict = Depends(get_current_user)):
    user_id = str(current_user["user_id"])
    profile_id = str(current_user["profile_id"])

    with db_pool.connection() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            bind_rls_context(cur, user_id, profile_id)
            cur.execute(
                """
                SELECT m.id, m.slug, m.title, m.synopsis, m.category, m.release_year,
                       m.rating, m.genres, m.provider, m.poster_url, m.backdrop_url
                FROM media_items m
                JOIN watchlist w ON w.media_id = m.id
                ORDER BY w.added_at DESC
                LIMIT 100
                """
            )
            items = cur.fetchall()
    return {"items": items}


@app.post(
    "/api/v1/watchlist/toggle",
    dependencies=[Depends(rate_limit("watchlist_write", max_requests=25, window_seconds=60))],
)
async def toggle_watchlist(
    payload: WatchlistToggle,
    current_user: dict = Depends(get_current_user),
):
    user_id = str(current_user["user_id"])
    profile_id = str(current_user["profile_id"])

    with db_pool.connection() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            bind_rls_context(cur, user_id, profile_id)
            cur.execute("SELECT 1 FROM watchlist WHERE media_id = %s", (payload.media_id,))
            if cur.fetchone():
                cur.execute("DELETE FROM watchlist WHERE media_id = %s", (payload.media_id,))
                saved = False
            else:
                cur.execute(
                    "INSERT INTO watchlist (profile_id, media_id) VALUES (%s, %s)",
                    (profile_id, payload.media_id),
                )
                saved = True
        conn.commit()
    return {"saved": saved}


@app.post(
    "/api/v1/playback/authorize/{media_id}",
    dependencies=[
        Depends(rate_limit("playback_auth", max_requests=20, window_seconds=60)),
        Depends(require_human_gate),
    ],
)
async def authorize_playback(
    media_id: str,
    episode_id: Optional[str] = Query(None),
    current_user: dict = Depends(get_current_user),
):
    with db_pool.connection() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            if episode_id:
                cur.execute(
                    """
                    SELECT e.stream_url
                    FROM episodes e
                    JOIN seasons s ON s.id = e.season_id
                    WHERE e.id = %s AND s.media_id = %s
                    """,
                    (episode_id, media_id),
                )
            else:
                cur.execute(
                    "SELECT stream_url FROM media_items WHERE id = %s",
                    (media_id,),
                )
            row = cur.fetchone()

    if not row or not row.get("stream_url"):
        raise HTTPException(status_code=404, detail="Stream not found")

    user_id = str(current_user["user_id"])
    return {
        "stream_url": sign_stream_url(row["stream_url"], user_id=user_id, ttl=900),
        "expires_in": 900,
    }


@app.get("/api/v1/playback/verify-stream")
async def verify_stream_subrequest(
    request: Request,
    cinejoy_session: Optional[str] = Cookie(default=None, alias=SESSION_COOKIE_NAME),
):
    original_uri = request.headers.get("x-original-uri", "")
    parsed = urlparse(original_uri)
    qs = parse_qs(parsed.query)
    uid = (qs.get("uid") or [""])[0]
    expires_str = (qs.get("expires") or ["0"])[0]
    token = (qs.get("token") or [""])[0]

    if uid and token and expires_str.isdigit():
        expires = int(expires_str)
        if expires >= int(time.time()):
            expected = hmac.new(
                SIGNING_SECRET,
                f"{parsed.path}:{uid}:{expires}".encode("utf-8"),
                hashlib.sha256,
            ).hexdigest()[:32]
            if hmac.compare_digest(token, expected):
                return {"ok": True}

    # Allow authenticated single-session cookie for child HLS .ts segment requests
    if cinejoy_session:
        await get_current_user(cinejoy_session=cinejoy_session)
        return {"ok": True}

    raise HTTPException(status_code=403, detail="Unauthorized stream request")


@app.post(
    "/api/v1/playback/heartbeat",
    dependencies=[Depends(rate_limit("heartbeat", max_requests=20, window_seconds=60))],
)
async def save_heartbeat(
    data: HeartbeatRequest,
    current_user: dict = Depends(get_current_user),
):
    user_id = str(current_user["user_id"])
    profile_id = str(current_user["profile_id"])

    with db_pool.connection() as conn:
        with conn.cursor() as cur:
            bind_rls_context(cur, user_id, profile_id)
            cur.execute(
                """
                INSERT INTO watch_progress (
                    profile_id, media_id, episode_id, position_seconds, duration_seconds, updated_at
                )
                VALUES (%s, %s, %s, %s, %s, NOW())
                ON CONFLICT (profile_id, media_id, episode_id)
                DO UPDATE SET position_seconds = EXCLUDED.position_seconds,
                              duration_seconds = EXCLUDED.duration_seconds,
                              updated_at = NOW()
                """,
                (
                    profile_id,
                    data.media_id,
                    data.episode_id,
                    data.position_seconds,
                    data.duration_seconds,
                ),
            )
        conn.commit()
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# Admin Endpoints (Strict Role Check + Magic-Byte & Size Validation)
# ---------------------------------------------------------------------------
@app.post(
    "/api/v1/admin/sync/cinejoy",
    dependencies=[Depends(rate_limit("admin_sync", max_requests=3, window_seconds=300))],
)
async def sync_cinejoy_endpoint(admin_user: dict = Depends(require_admin)):
    result = await sync_full_cinejoy_catalog(DATABASE_URL)
    try:
        await redis_client.delete(HOME_CACHE_KEY)
    except Exception:
        pass
    return result


@app.post(
    "/api/v1/admin/attach-video/{media_id}",
    dependencies=[Depends(rate_limit("admin_upload", max_requests=5, window_seconds=300))],
)
async def attach_video_to_media(
    media_id: str,
    file: UploadFile = File(...),
    admin_user: dict = Depends(require_admin),
):
    if file.content_type not in ("video/mp4", "video/x-matroska"):
        raise HTTPException(status_code=400, detail="Only MP4 or MKV videos are permitted")

    header = await file.read(16)
    is_mp4 = len(header) >= 8 and header[4:8] == b"ftyp"
    is_mkv = header.startswith(b"\x1a\x45\xdf\xa3")
    if not (is_mp4 or is_mkv):
        raise HTTPException(status_code=400, detail="Invalid video file signature")

    file.file.seek(0, os.SEEK_END)
    size_bytes = file.file.tell()
    file.file.seek(0)
    if size_bytes > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Video exceeds 500 MB upload limit")

    with db_pool.connection() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute("SELECT slug FROM media_items WHERE id = %s", (media_id,))
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Media item not found")
            slug = re.sub(r"[^a-zA-Z0-9_-]", "", row["slug"])

    ext = "mp4" if is_mp4 else "mkv"
    raw_key = f"{slug}/master.{ext}"
    s3_client.upload_fileobj(
        file.file,
        "raw-uploads",
        raw_key,
        ExtraArgs={"ContentType": file.content_type},
    )
    await redis_client.rpush(
        "transcode_queue",
        json.dumps({"media_id": media_id, "slug": slug, "raw_key": raw_key}),
    )
    return {"status": "queued", "slug": slug, "raw_key": raw_key}
