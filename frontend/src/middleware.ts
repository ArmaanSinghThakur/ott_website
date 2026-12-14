import { NextRequest, NextResponse } from "next/server";

const HUMAN_GATE_COOKIE = "cinejoy_human_gate";
const PUBLIC_PATHS = ["/verify", "/api/v1/security/verify-human"];

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) return null;
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function sha256HexPrefix(input: string, len = 16): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input)
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, len);
}

async function verifyHumanGateCookie(
  token: string,
  userAgent: string,
  secret: string
): Promise<boolean> {
  try {
    const dotIdx = token.lastIndexOf(".");
    if (dotIdx <= 0) return false;
    const raw = token.slice(0, dotIdx);
    const sigHex = token.slice(dotIdx + 1);
    const sigBytes = hexToBytes(sigHex);
    if (!sigBytes) return false;

    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );

    const isValidSig = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes,
      encoder.encode(raw)
    );
    if (!isValidSig) return false;

    const padded =
      raw.replace(/-/g, "+").replace(/_/g, "/") +
      "===".slice((raw.length + 3) % 4);
    const payload = JSON.parse(atob(padded));

    const now = Math.floor(Date.now() / 1000);
    if (payload.typ !== "human_gate" || Number(payload.exp || 0) < now) {
      return false;
    }

    const expectedUaHash = await sha256HexPrefix(userAgent, 16);
    return payload.uah === expectedUaHash;
  } catch {
    return false;
  }
}

async function checkEdgeRateLimit(
  ip: string,
  isAuthPath: boolean
): Promise<boolean> {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return true;

  const limit = isAuthPath ? 8 : 90;
  const bucket = Math.floor(Date.now() / 60000);
  const key = `edge_rl:${isAuthPath ? "auth" : "gen"}:${ip}:${bucket}`;

  try {
    const res = await fetch(`${url}/pipeline`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([
        ["INCR", key],
        ["EXPIRE", key, 60],
      ]),
      cache: "no-store",
    });
    if (!res.ok) return true;
    const data = await res.json();
    const count = Number(data?.[0]?.result || 0);
    return count <= limit;
  } catch {
    return true;
  }
}

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (
    pathname.startsWith("/_next") ||
    pathname === "/favicon.ico" ||
    pathname === "/robots.txt"
  ) {
    return NextResponse.next();
  }

  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown";

  const isAuthRoute =
    pathname.startsWith("/api/v1/auth/") ||
    pathname === "/api/v1/security/verify-human";

  const allowed = await checkEdgeRateLimit(ip, isAuthRoute);
  if (!allowed) {
    return NextResponse.json(
      { detail: "Too many requests from your IP. Please wait 60 seconds." },
      { status: 429 }
    );
  }

  if (PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return NextResponse.next();
  }

  const signingSecret = process.env.SIGNING_SECRET || "";
  const gateCookie = request.cookies.get(HUMAN_GATE_COOKIE)?.value || "";
  const userAgent = request.headers.get("user-agent") || "";

  const isVerified =
    signingSecret.length >= 32 &&
    gateCookie.length > 0 &&
    (await verifyHumanGateCookie(gateCookie, userAgent, signingSecret));

  if (!isVerified) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { detail: "Human reCAPTCHA verification required." },
        { status: 403 }
      );
    }
    const verifyUrl = request.nextUrl.clone();
    verifyUrl.pathname = "/verify";
    verifyUrl.search = `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(verifyUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};