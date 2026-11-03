#!/usr/bin/env python3
"""Open the session-media illustrations and clip and check the plan's constraints.

Run from any directory:

    python3 /root/eduscola2/session-media/check_session_media.py
"""

from __future__ import annotations

import hashlib
import io
import os
import subprocess
import sys
from pathlib import Path

from PIL import Image

ROOTS = (
    Path("/root/eduscola2"),
    Path("/root/iteam-sante"),
    Path("/root/cybersecurity"),
)
IMAGES = (
    Path("/root/eduscola2/session-media/eduscola-school-admin-illustration.jpg"),
    Path("/root/iteam-sante/session-media/iteam-sante-health-training-illustration.jpg"),
    Path("/root/cybersecurity/session-media/cybersecurity-training-game-illustration.jpg"),
)
VIDEO = Path("/root/cybersecurity/session-media/cybersecurity-training-loop.mp4")
LANDING = Path("/root/eduscola2/apps/web/src/pages/LandingPage.tsx")
SKIP_DIRS = {"node_modules", ".git", ".next", "dist", "session-media"}
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".gif"}
VIDEO_EXT = {".mp4", ".webm", ".mov", ".m4v", ".ogv"}
NEW_FILES = (*IMAGES, VIDEO)
NEW_NAMES = tuple(path.name for path in NEW_FILES)
DEMO_VIDEO = "function demoVideo(): DemoVideo | null {\n  return null;\n}"


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def walk_existing():
    for root in ROOTS:
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = [name for name in dirnames if name not in SKIP_DIRS]
            for name in filenames:
                yield Path(dirpath) / name


def file_contains(path: Path, needles: tuple[bytes, ...]) -> bytes | None:
    try:
        data = path.read_bytes()
    except OSError:
        return None
    for needle in needles:
        if needle in data:
            return needle
    return None


def main() -> int:
    failures: list[str] = []
    image_lines: list[str] = []

    for path in NEW_FILES:
        if not path.is_file():
            failures.append(f"missing {path}")
            continue
        if path.parent.name != "session-media" or path.parent.parent not in ROOTS:
            failures.append(f"not in a project-root session-media directory: {path}")
        if "public" in path.parts or "deploy" in path.parts:
            failures.append(f"inside a served or deploy path: {path}")

    seen_hashes: dict[str, Path] = {}
    for path in IMAGES:
        if not path.is_file():
            continue
        try:
            with Image.open(path) as image:
                image.load()
                width, height = image.size
        except Exception as exc:  # noqa: BLE001 - report the decoder failure
            failures.append(f"image did not decode: {path}: {exc}")
            continue
        size = path.stat().st_size
        if max(width, height) < 512:
            failures.append(f"long side under 512: {path} {width}x{height}")
        if size <= 20 * 1024:
            failures.append(f"image not larger than 20KB: {path} {size}")
        digest = sha256(path)
        if digest in seen_hashes:
            failures.append(f"image duplicates {seen_hashes[digest]}: {path}")
        seen_hashes[digest] = path
        image_lines.append(
            f"IMAGE path={path} width={width} height={height} bytes={size}"
        )

    duration = None
    video_size = None
    if VIDEO.is_file():
        probe = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=nokey=1:noprint_wrappers=1",
                str(VIDEO),
            ],
            check=False,
            capture_output=True,
            text=True,
        )
        if probe.returncode != 0:
            failures.append(f"ffprobe failed: {probe.stderr.strip()}")
        else:
            try:
                duration = float(probe.stdout.strip())
            except ValueError:
                failures.append(f"unreadable duration: {probe.stdout!r}")
        decode = subprocess.run(
            [
                "ffmpeg",
                "-v",
                "error",
                "-i",
                str(VIDEO),
                "-frames:v",
                "1",
                "-f",
                "image2pipe",
                "-vcodec",
                "png",
                "pipe:1",
            ],
            check=False,
            capture_output=True,
        )
        if decode.returncode != 0 or not decode.stdout:
            detail = decode.stderr.decode("utf-8", "replace").strip()
            failures.append(f"video frame did not decode: {detail}")
        else:
            try:
                with Image.open(io.BytesIO(decode.stdout)) as frame:
                    frame.load()
                    if min(frame.size) < 2:
                        failures.append(f"decoded video frame is empty: {frame.size}")
            except Exception as exc:  # noqa: BLE001 - report the decoder failure
                failures.append(f"video frame did not decode: {exc}")
        video_size = VIDEO.stat().st_size
        if duration is not None and not (4 < duration < 15):
            failures.append(f"duration outside 4s..15s: {duration}")
        if video_size <= 50 * 1024:
            failures.append(f"video not larger than 50KB: {video_size}")

    video_hash = sha256(VIDEO) if VIDEO.is_file() else None
    image_hashes = {sha256(path): path for path in IMAGES if path.is_file()}
    needles = tuple(name.encode("utf-8") for name in NEW_NAMES)
    for path in walk_existing():
        hit = file_contains(path, needles)
        if hit is not None:
            failures.append(
                f"existing file references {hit.decode('utf-8')}: {path}"
            )
        suffix = path.suffix.lower()
        try:
            size = path.stat().st_size
        except OSError:
            continue
        if video_hash is not None and suffix in VIDEO_EXT and size == video_size:
            if sha256(path) == video_hash:
                failures.append(f"video duplicates existing file: {path}")
        if suffix in IMAGE_EXT:
            for digest, image_path in image_hashes.items():
                if size == image_path.stat().st_size and sha256(path) == digest:
                    failures.append(f"image duplicates existing file: {path}")

    if LANDING.is_file():
        landing = LANDING.read_text(encoding="utf-8")
        if DEMO_VIDEO not in landing:
            failures.append("demoVideo() does not return null")
        for name in NEW_NAMES:
            if name in landing:
                failures.append(f"LandingPage.tsx references {name}")
    else:
        failures.append(f"missing {LANDING}")

    if failures:
        for message in failures:
            print(f"FAIL {message}", file=sys.stderr)
        return 1

    for line in image_lines:
        print(line)
    print(f"VIDEO path={VIDEO} duration={duration:.3f} bytes={video_size}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
