import json
import random
import re
from typing import Dict, List, Optional
from urllib.parse import urljoin
from bs4 import BeautifulSoup
import httpx
import psycopg

PIKAMOVIE_URL = "https://pikamovie.in"
PIKAMOVIE_ROUTES = ["/", "/movies", "/tv", "/anime"]
DEFAULT_HLS_STREAM = "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8"

PROVIDERS: List[str] = [
    "Netflix",
    "Amazon Prime Video",
    "Disney Plus",
    "Apple TV+",
    "Hulu",
    "HBO Max",
    "Paramount Plus",
    "Peacock Premium",
    "Crunchyroll",
    "Starz",
    "AMC+",
    "MGM Plus",
    "Discovery+",
    "Shudder",
    "BritBox",
    "Criterion Channel",
    "MUBI",
    "YouTube Premium",
    "The Roku Channel",
    "Tubi TV",
    "Pluto TV",
]

PRIMARY_APPS: List[str] = [
    "Netflix",
    "Amazon Prime Video",
    "Disney Plus",
    "HBO Max",
    "Hulu",
    "Paramount Plus",
    "Crunchyroll",
    "Peacock Premium",
    "Apple TV+",
    "MGM Plus",
]

PROVIDER_ALIASES: Dict[str, str] = {
    "prime video": "Amazon Prime Video",
    "amazon prime": "Amazon Prime Video",
    "disney+": "Disney Plus",
    "disney": "Disney Plus",
    "max": "HBO Max",
    "hbo": "HBO Max",
    "apple tv": "Apple TV+",
    "paramount+": "Paramount Plus",
    "peacock": "Peacock Premium",
    "mgm+": "MGM Plus",
}

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "en-US,en;q=0.9",
}


def slugify(text: str) -> str:
    clean = re.sub(r"[^a-zA-Z0-9]+", "-", text.strip().lower()).strip("-")
    return (clean or "untitled")[:200]


def normalize_provider(raw: str) -> str:
    cleaned = raw.strip()
    lower = cleaned.lower()
    if lower in PROVIDER_ALIASES:
        return PROVIDER_ALIASES[lower]
    for provider in PROVIDERS:
        if provider.lower() == lower:
            return provider
    return cleaned


def detect_provider_from_text(text: str) -> Optional[str]:
    lower = text.lower()
    for alias, canonical in PROVIDER_ALIASES.items():
        if alias in lower:
            return canonical
    for provider in PROVIDERS:
        if provider.lower() in lower:
            return provider
    return None


def infer_category(section: str, route: str, card_text: str) -> str:
    combined = f"{section} {route} {card_text}".lower()
    if any(k in combined for k in ("tv show", "series", "/tv", "/anime", "season", "episode")):
        return "show"
    return "movie"


def parse_card_metadata(card_text: str, default_category: str) -> Dict:
    year_match = re.search(r"\b(19\d{2}|202\d)\b", card_text)
    rating_match = re.search(r"\b([1-9]\.\d)\b", card_text)
    return {
        "release_year": int(year_match.group(1)) if year_match else 2026,
        "rating": float(rating_match.group(1)) if rating_match else round(random.uniform(7.5, 9.1), 1),
        "category": infer_category("", "", card_text) if "tv show" in card_text.lower() else default_category,
    }


def extract_embedded_json_items(soup: BeautifulSoup, default_cat: str) -> List[Dict]:
    """Loops through embedded Next.js / JSON state blocks on PikaMovie pages."""
    extracted: List[Dict] = []
    scripts = soup.find_all("script")

    for script in scripts:
        raw = (script.string or "").strip()
        if not raw or not (script.get("id") == "__NEXT_DATA__" or raw.startswith("{")):
            continue
        try:
            payload = json.loads(raw)
        except Exception:
            continue

        stack = [payload]
        while stack:
            node = stack.pop()
            if isinstance(node, list):
                stack.extend(node)
            elif isinstance(node, dict):
                title = node.get("title") or node.get("name")
                poster = node.get("poster_path") or node.get("poster") or node.get("image")
                if isinstance(title, str) and isinstance(poster, str) and len(title.strip()) > 1:
                    if poster.startswith("/"):
                        poster = f"https://image.tmdb.org/t/p/w500{poster}"
                    if poster.startswith("http"):
                        is_show = bool(node.get("first_air_date") or node.get("media_type") == "tv")
                        date_str = str(node.get("release_date") or node.get("first_air_date") or "2026")
                        year = int(date_str[:4]) if date_str[:4].isdigit() else 2026
                        app_name = PRIMARY_APPS[len(extracted) % len(PRIMARY_APPS)]
                        collection = "Popular Series" if is_show else "New Releases"
                        extracted.append({
                            "slug": slugify(title),
                            "title": title.strip()[:240],
                            "synopsis": (node.get("overview") or f"Stream {title} in HD on {app_name}.")[:400],
                            "category": "show" if is_show else default_cat,
                            "release_year": year,
                            "rating": round(float(node.get("vote_average") or 8.1), 1),
                            "genres": ["PikaMovie", "HD"],
                            "provider": app_name,
                            "poster_url": poster,
                            "backdrop_url": poster,
                            "is_featured": len(extracted) < 12,
                            "top_ten_rank": (len(extracted) + 1) if len(extracted) < 10 else None,
                            "collections": [collection],
                        })
                stack.extend(node.values())

    return extracted


async def scrape_pikamovie_with_loops() -> List[Dict]:
    """Loops across all PikaMovie routes, headings, and cards to collect movies and shows."""
    catalog: Dict[str, Dict] = {}

    async with httpx.AsyncClient(headers=HEADERS, timeout=12.0, follow_redirects=True) as client:
        for route in PIKAMOVIE_ROUTES:
            try:
                resp = await client.get(urljoin(PIKAMOVIE_URL, route))
                if resp.status_code != 200:
                    continue
            except Exception:
                continue

            soup = BeautifulSoup(resp.text, "html.parser")
            default_cat = "show" if route in ("/tv", "/anime") else "movie"

            # 1. Extract any JSON-hydrated catalog items on the route
            for item in extract_embedded_json_items(soup, default_cat):
                if item["slug"] not in catalog:
                    catalog[item["slug"]] = item

            # 2. Walk section headings and poster cards in document order
            current_section = "New Hindi Releases" if default_cat == "movie" else "Popular Indian Series"
            rank_counter = 0

            for node in soup.find_all(["h1", "h2", "h3", "img"]):
                if node.name in ("h1", "h2", "h3"):
                    heading = node.get_text(" ", strip=True)[:60]
                    if heading and not any(
                        skip in heading.lower() for skip in ("pikamovie", "studios & platforms", "search")
                    ):
                        current_section = heading
                        rank_counter = 0
                    continue

                title = (node.get("alt") or "").strip()[:240]
                src = (node.get("src") or node.get("data-src") or "").strip()
                if not title or len(title) < 2 or not src:
                    continue
                if any(skip in title.lower() for skip in ("logo", "icon", "pikamovie", "telegram")):
                    continue

                poster_url = urljoin(PIKAMOVIE_URL, src)
                if not poster_url.startswith("http"):
                    continue

                slug = slugify(title)
                container = node.find_parent(["a", "article", "div"])
                card_text = container.get_text(" ", strip=True) if container else ""
                cat = infer_category(current_section, route, card_text)
                meta = parse_card_metadata(card_text, cat)

                detected_app = detect_provider_from_text(f"{current_section} {card_text}")
                assigned_app = detected_app or PRIMARY_APPS[len(catalog) % len(PRIMARY_APPS)]

                is_top_ten = "top 10" in current_section.lower()
                if is_top_ten:
                    rank_counter += 1

                if slug not in catalog:
                    catalog[slug] = {
                        "slug": slug,
                        "title": title,
                        "synopsis": f"Stream {title} ({meta['release_year']}) in HD on {assigned_app}.",
                        "category": meta["category"],
                        "release_year": meta["release_year"],
                        "rating": meta["rating"],
                        "genres": ["PikaMovie", "HD"],
                        "provider": assigned_app,
                        "poster_url": poster_url,
                        "backdrop_url": poster_url,
                        "is_featured": len(catalog) < 12,
                        "top_ten_rank": rank_counter if (is_top_ten and rank_counter <= 10) else None,
                        "collections": [current_section],
                    }
                else:
                    if current_section not in catalog[slug]["collections"]:
                        catalog[slug]["collections"].append(current_section)
                    if is_top_ten and rank_counter <= 10 and not catalog[slug]["top_ten_rank"]:
                        catalog[slug]["top_ten_rank"] = rank_counter

    return list(catalog.values())


async def fetch_api_loop_fallback() -> List[Dict]:
    """
    Pure loop-based fallback using public no-key catalog feeds (iTunes India Movies + TVMaze Shows)
    when pikamovie.in blocks server-side HTTP scraping.
    """
    items: List[Dict] = []

    async with httpx.AsyncClient(timeout=10.0) as client:
        # 1. Loop through iTunes India Top Movies RSS JSON
        try:
            r = await client.get("https://itunes.apple.com/in/rss/topmovies/limit=60/json")
            entries = r.json().get("feed", {}).get("entry", []) if r.status_code == 200 else []
            for idx, entry in enumerate(entries):
                title = (entry.get("im:name", {}).get("label") or "").strip()[:240]
                images = entry.get("im:image") or []
                poster = images[-1].get("label", "") if images else ""
                if not title or not poster:
                    continue
                poster = re.sub(r"/\d+x\d+bb\.", "/600x900bb.", poster)
                release_raw = entry.get("im:releaseDate", {}).get("label") or "2025"
                year = int(release_raw[:4]) if release_raw[:4].isdigit() else 2025
                genre = entry.get("category", {}).get("attributes", {}).get("label") or "Movies"
                app_name = PRIMARY_APPS[idx % len(PRIMARY_APPS)]
                section = "Top 10 Hindi Movies" if idx < 10 else "New Hindi Releases"
                items.append({
                    "slug": slugify(f"{title}-{year}"),
                    "title": title,
                    "synopsis": (entry.get("summary", {}).get("label") or f"Stream {title} on {app_name}.")[:400],
                    "category": "movie",
                    "release_year": year,
                    "rating": round(7.6 + (idx % 14) * 0.1, 1),
                    "genres": [genre, "HD"],
                    "provider": app_name,
                    "poster_url": poster,
                    "backdrop_url": poster,
                    "is_featured": idx < 8,
                    "top_ten_rank": (idx + 1) if idx < 10 else None,
                    "collections": [section],
                })
        except Exception as exc:
            print(f"[WARN] Movie feed fallback skipped: {exc}")

        # 2. Loop through TVMaze Shows endpoint
        try:
            r = await client.get("https://api.tvmaze.com/shows?page=0")
            shows = r.json()[:60] if r.status_code == 200 else []
            for idx, show in enumerate(shows):
                img = (show.get("image") or {}).get("original") or (show.get("image") or {}).get("medium")
                name = (show.get("name") or "").strip()[:240]
                if not name or not img:
                    continue
                clean_summary = re.sub(r"<[^>]+>", "", show.get("summary") or "")
                premiered = show.get("premiered") or "2023"
                year = int(premiered[:4]) if premiered[:4].isdigit() else 2023
                app_name = PRIMARY_APPS[(idx + 2) % len(PRIMARY_APPS)]
                items.append({
                    "slug": slugify(name),
                    "title": name,
                    "synopsis": (clean_summary or f"Stream {name} on {app_name}.")[:400],
                    "category": "show",
                    "release_year": year,
                    "rating": float((show.get("rating") or {}).get("average") or 8.1),
                    "genres": (show.get("genres") or ["Series"])[:3],
                    "provider": app_name,
                    "poster_url": img,
                    "backdrop_url": img,
                    "is_featured": idx < 4,
                    "top_ten_rank": None,
                    "collections": ["Popular Series"],
                })
        except Exception as exc:
            print(f"[WARN] Show feed fallback skipped: {exc}")

    return items


async def sync_full_cinejoy_catalog(database_url: str) -> Dict:
    items = await scrape_pikamovie_with_loops()
    source = "pikamovie_live_loop"

    if len(items) < 10:
        items = await fetch_api_loop_fallback()
        source = "catalog_api_loop"

    with psycopg.connect(database_url) as conn:
        with conn.cursor() as cur:
            for item in items:
                canonical_provider = normalize_provider(item["provider"])[:60]
                primary_tag = (item["collections"][0] if item["collections"] else "Trending")[:60]
                cur.execute(
                    """
                    INSERT INTO media_items (
                        slug, title, synopsis, category, release_year, rating,
                        genres, provider, poster_url, backdrop_url, stream_url,
                        is_featured, top_ten_rank, collection_tag, collections
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (slug) DO UPDATE SET
                        title = EXCLUDED.title,
                        synopsis = EXCLUDED.synopsis,
                        category = EXCLUDED.category,
                        release_year = EXCLUDED.release_year,
                        rating = EXCLUDED.rating,
                        genres = EXCLUDED.genres,
                        provider = EXCLUDED.provider,
                        poster_url = EXCLUDED.poster_url,
                        backdrop_url = EXCLUDED.backdrop_url,
                        is_featured = EXCLUDED.is_featured,
                        top_ten_rank = EXCLUDED.top_ten_rank,
                        collection_tag = EXCLUDED.collection_tag,
                        collections = EXCLUDED.collections
                    """,
                    (
                        item["slug"][:200],
                        item["title"][:240],
                        item["synopsis"],
                        item["category"],
                        item["release_year"],
                        item["rating"],
                        item["genres"],
                        canonical_provider,
                        item["poster_url"],
                        item["backdrop_url"],
                        DEFAULT_HLS_STREAM,
                        item["is_featured"],
                        item["top_ten_rank"],
                        primary_tag,
                        item["collections"],
                    ),
                )
        conn.commit()

    return {"synced_count": len(items), "source": source}