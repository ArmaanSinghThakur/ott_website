import json
import os
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
import boto3
from botocore.exceptions import ClientError
import psycopg
import redis

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379")
DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql://cinejoy:cinejoy_secret@localhost:5433/cinejoy_db",
)
MINIO_ENDPOINT = os.getenv("MINIO_ENDPOINT", "http://localhost:9000")
MINIO_ACCESS_KEY = os.getenv("MINIO_ACCESS_KEY", "minioadmin")
MINIO_SECRET_KEY = os.getenv("MINIO_SECRET_KEY", "minioadminpassword")

s3 = boto3.client(
    "s3",
    endpoint_url=MINIO_ENDPOINT,
    aws_access_key_id=MINIO_ACCESS_KEY,
    aws_secret_access_key=MINIO_SECRET_KEY,
)
r = redis.from_url(REDIS_URL, decode_responses=True)


def wait_for_upload(bucket: str, key: str, timeout: int = 300) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            s3.head_object(Bucket=bucket, Key=key)
            return True
        except ClientError:
            time.sleep(2)
    return False


def transcode_to_hls(input_file: Path, output_dir: Path) -> Path:
    output_dir.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg", "-y", "-i", str(input_file),
        "-filter_complex",
        "[0:v]split=3[v1][v2][v3];"
        "[v1]scale=w=1920:h=1080:force_original_aspect_ratio=decrease[v1out];"
        "[v2]scale=w=1280:h=720:force_original_aspect_ratio=decrease[v2out];"
        "[v3]scale=w=854:h=480:force_original_aspect_ratio=decrease[v3out]",
        "-map", "[v1out]", "-c:v:0", "libx264", "-b:v:0", "5000k", "-maxrate:v:0", "5350k", "-bufsize:v:0", "7500k",
        "-map", "[v2out]", "-c:v:1", "libx264", "-b:v:1", "2800k", "-maxrate:v:1", "2996k", "-bufsize:v:1", "4200k",
        "-map", "[v3out]", "-c:v:2", "libx264", "-b:v:2", "1400k", "-maxrate:v:2", "1498k", "-bufsize:v:2", "2100k",
        "-map", "0:a:0?", "-c:a:0", "aac", "-b:a:0", "192k",
        "-map", "0:a:0?", "-c:a:1", "aac", "-b:a:1", "128k",
        "-map", "0:a:0?", "-c:a:2", "aac", "-b:a:2", "96k",
        "-f", "hls",
        "-hls_time", "6",
        "-hls_playlist_type", "vod",
        "-hls_flags", "independent_segments",
        "-hls_segment_filename", str(output_dir / "stream_%v/seg_%03d.ts"),
        "-master_pl_name", "master.m3u8",
        "-var_stream_map", "v:0,a:0 v:1,a:1 v:2,a:2",
        str(output_dir / "stream_%v/index.m3u8"),
    ]
    subprocess.run(cmd, check=True)
    return output_dir / "master.m3u8"


def process_job(job: dict):
    media_id = job["media_id"]
    raw_key = job["raw_key"]
    slug = job["slug"]

    if not wait_for_upload("raw-uploads", raw_key):
        print(f"[WARN] Upload timed out for {raw_key}")
        return

    tmp_dir = Path(tempfile.mkdtemp(prefix="cinejoy_transcode_"))
    try:
        local_raw = tmp_dir / "input.mp4"
        hls_out = tmp_dir / "hls"
        s3.download_file("raw-uploads", raw_key, str(local_raw))
        transcode_to_hls(local_raw, hls_out)

        for file_path in hls_out.rglob("*"):
            if file_path.is_file():
                rel_key = f"{slug}/{file_path.relative_to(hls_out).as_posix()}"
                content_type = (
                    "application/vnd.apple.mpegurl"
                    if file_path.suffix == ".m3u8"
                    else "video/mp2t"
                )
                s3.upload_file(
                    str(file_path),
                    "hls-streams",
                    rel_key,
                    ExtraArgs={"ContentType": content_type},
                )

        manifest_url = f"{MINIO_ENDPOINT}/hls-streams/{slug}/master.m3u8"
        with psycopg.connect(DATABASE_URL) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "UPDATE media_items SET stream_url = %s WHERE id = %s",
                    (manifest_url, media_id),
                )
            conn.commit()
        r.delete("cinejoy:home:v1")
        print(f"[OK] Transcoded and published: {manifest_url}")
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    print("Cinejoy FFmpeg Worker listening on transcode_queue...")
    while True:
        _, raw_payload = r.blpop("transcode_queue")
        process_job(json.loads(raw_payload))