import re
from typing import List, Dict
from urllib.parse import urljoin
from bs4 import BeautifulSoup
import httpx
import psycopg

PIKAMOVIE_BASE = "https://pikamovie.in"
DEFAULT_HLS_STREAM = "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8"

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
}

FALLBACK_PIKAMOVIE_CATALOG: List[Dict] = [
    {
        "slug": "ramayana-rise-of-a-legend",
        "title": "Ramayana: Rise of a Legend",
        "synopsis": "An ancient epic follows a young prince and princess whose marriage and subsequent exile mark the beginning of a legendary journey.",
        "category": "movie",
        "release_year": 2026,
        "rating": 8.9,
        "genres": ["Epic", "Drama", "Action"],
        "provider": "Prime Video",
        "poster_url": "https://images.unsplash.com/photo-1534447677768-be436bb09401?auto=format&fit=crop&w=600&q=80",
        "backdrop_url": "https://images.unsplash.com/photo-1534447677768-be436bb09401?auto=format&fit=crop&w=1600&q=80",
        "collection_tag": "Top 10 Hindi Movies",
    },
    {
        "slug": "drishyam-the-conclusion",
        "title": "Drishyam: The Conclusion",
        "synopsis": "Years after outsmarting the police, Vijay Salgaonkar's past resurfaces when new evidence threatens to expose his secret.",
        "category": "movie",
        "release_year": 2026,
        "rating": 8.6,
        "genres": ["Thriller", "Mystery", "Crime"],
        "provider": "Disney Plus",
        "poster_url": "https://images.unsplash.com/photo-1509347528160-9a9e33742cdb?auto=format&fit=crop&w=600&q=80",
        "backdrop_url": "https://images.unsplash.com/photo-1478720568477-152d9b164e26?auto=format&fit=crop&w=1600&q=80",
        "collection_tag": "Top 10 Hindi Movies",
    },
    {
        "slug": "dhurandhar-2025",
        "title": "Dhurandhar",
        "synopsis": "In the early 2000s, an undercover operative infiltrates Karachi's underworld, breaking into its inner circle to dismantle a violent nexus.",
        "category": "movie",
        "release_year": 2025,
        "rating": 8.4,
        "genres": ["Action", "Thriller"],
        "provider": "Netflix",
        "poster_url": "https://images.unsplash.com/photo-1536440136628-849c177e76a1?auto=format&fit=crop&w=600&q=80",
        "backdrop_url": "https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?auto=format&fit=crop&w=1600&q=80",
        "collection_tag": "Top 10 Hindi Movies",
    },
    {
        "slug": "12th-fail",
        "title": "12th Fail",
        "synopsis": "Based on a true story, IPS officer Manoj Kumar Sharma fearlessly embraces the idea of restarting his academic journey against all odds.",
        "category": "movie",
        "release_year": 2023,
        "rating": 8.8,
        "genres": ["Biography", "Drama"],
        "provider": "Disney Plus",
        "poster_url": "https://images.unsplash.com/photo-1446776811953-b23d57bd21aa?auto=format&fit=crop&w=600&q=80",
        "backdrop_url": "https://images.unsplash.com/photo-1462331940025-496dfbfc7564?auto=format&fit=crop&w=1600&q=80",
        "collection_tag": "Top 10 Hindi Movies",
    },
    {
        "slug": "cid-crime-department",
        "title": "C.I.D.",
        "synopsis": "A team of dedicated officers in the Crime Investigation Department risk everything to solve Mumbai's toughest, most complicated crimes.",
        "category": "show",
        "release_year": 1998,
        "rating": 8.1,
        "genres": ["Crime", "Mystery"],
        "provider": "Netflix",
        "poster_url": "https://images.unsplash.com/photo-1504639725590-34d0984388bd?auto=format&fit=crop&w=600&q=80",
        "backdrop_url": "https://images.unsplash.com/photo-1485846234645-a62644f84728?auto=format&fit=crop&w=1600&q=80",
        "collection_tag": "Popular Indian Series",
    },
]


def slugify(text: str) -> str:
    clean = re.sub(r"[^a-zA-Z0-9]+", "-", text.strip().lower()).strip("-")
    return clean or "untitled-media"


async def scrape_pikamovie_catalog() -> tuple[List[Dict], str]:
    """
    Fetches catalog cards from https://pikamovie.in/.
    Returns (items, source_mode) where source_mode is 'live_scrape' or 'fallback_catalog'.
    """
    scraped: List[Dict] = []
    seen_slugs = set()

    try:
        async with httpx.AsyncClient(
            headers=HEADERS, timeout=12.0, follow_redirects=True
        ) as client:
            resp = await client.get(PIKAMOVIE_BASE)
            if resp.status_code == 200 and len(resp.text) > 500:
                soup = BeautifulSoup(resp.text, "html.parser")

                for img in soup.find_all("img"):
                    alt = (img.get("alt") or "").strip()
                    src = (img.get("src") or img.get("data-src") or "").strip()
                    if not alt or len(alt) < 2 or not src:
                        continue
                    if any(skip in alt.lower() for skip in ("logo", "icon", "banner", "telegram")):
                        continue

                    full_poster = urljoin(PIKAMOVIE_BASE, src)
                    if not full_poster.startswith("http"):
                        continue

                    item_slug = slugify(alt)
                    if item_slug in seen_slugs:
                        continue
                    seen_slugs.add(item_slug)

                    parent_text = img.parent.get_text(" ", strip=True) if img.parent else ""
                    year_match = re.search(r"\b(19\d{2}|202\d)\b", parent_text)
                    release_year = int(year_match.group(1)) if year_match else 2026
                    is_show = any(
                        kw in parent_text.lower()
                        for kw in ("tv show", "series", "season", "episode")
                    )

                    scraped.append(
                        {
                            "slug": item_slug,
                            "title": alt,
                            "synopsis": f"Synced from PikaMovie catalog ({release_year}). Stream in adaptive HLS.",
                            "category": "show" if is_show else "movie",
                            "release_year": release_year,
                            "rating": 8.2,
                            "genres": ["Hindi", "Featured"],
                            "provider": "Prime Video" if is_show else "Netflix",
                            "poster_url": full_poster,
                            "backdrop_url": full_poster,
                            "collection_tag": "PikaMovie Sync",
                        }
                    )

                    if len(scraped) >= 24:
                        break
    except Exception as exc:
        print(f"[WARN] Live scrape of pikamovie.in failed: {exc}")

    if scraped:
        return scraped, "live_scrape"
    return FALLBACK_PIKAMOVIE_CATALOG, "fallback_catalog"


async def sync_pikamovie_to_postgres(database_url: str) -> Dict:
    items, source_mode = await scrape_pikamovie_catalog()

    with psycopg.connect(database_url) as conn:
        with conn.cursor() as cur:
            for idx, item in enumerate(items, start=1):
                cur.execute(
                    """
                    INSERT INTO media_items (
                        slug, title, synopsis, category, release_year, rating,
                        genres, provider, poster_url, backdrop_url, stream_url,
                        is_featured, top_ten_rank, collection_tag
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (slug) DO UPDATE SET
                        title = EXCLUDED.title,
                        poster_url = EXCLUDED.poster_url,
                        release_year = EXCLUDED.release_year,
                        collection_tag = EXCLUDED.collection_tag
                    """,
                    (
                        item["slug"],
                        item["title"],
                        item["synopsis"],
                        item["category"],
                        item["release_year"],
                        item["rating"],
                        item["genres"],
                        item["provider"],
                        item["poster_url"],
                        item["backdrop_url"],
                        DEFAULT_HLS_STREAM,
                        idx == 1,
                        idx if idx <= 10 else None,
                        item["collection_tag"],
                    ),
                )
        conn.commit()

    return {"synced_count": len(items), "source_mode": source_mode}