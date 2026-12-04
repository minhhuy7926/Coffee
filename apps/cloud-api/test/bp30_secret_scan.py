"""Print only filenames and counts; never print candidate secret values."""

from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[3]
SKIP = {"node_modules", "dist", "target", ".git", "photodata"}
PATTERNS = {
    "private_key": re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----"),
    "provider_token": re.compile(r"(?<![A-Za-z0-9])(?:sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,}|AKIA[A-Z0-9]{16})(?![A-Za-z0-9])"),
    "env_assignment": re.compile(r"(?m)^(?:CLOUDFLARE_API_TOKEN|CF_API_TOKEN|DATABASE_URL|BREWPOS_ADMIN_TOKEN)\s*=\s*[^\s#]+"),
}

files = []
for path in ROOT.rglob("*"):
    if not path.is_file() or any(part in SKIP for part in path.relative_to(ROOT).parts):
        continue
    if path.stat().st_size > 2_000_000:
        continue
    files.append(path)

print(f"files_scanned={len(files)}")
for name, pattern in PATTERNS.items():
    hits = []
    for path in files:
        try:
            body = path.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue
        if pattern.search(body):
            hits.append(str(path.relative_to(ROOT)))
    print(f"{name}: {len(hits)} files")
    for hit in hits:
        print(hit)
