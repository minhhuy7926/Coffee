"""BP19 disposable Rust POS ↔ local D1 menu revision and offline-sale probe."""

import base64
import hashlib
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile
import time
import urllib.request

CLOUD = Path(__file__).resolve().parents[1]
TAURI = CLOUD.parent / "pos-desktop" / "src-tauri"
WRANGLER = CLOUD / "node_modules" / ".bin" / "wrangler"
PROBE = TAURI / "target" / "debug" / "examples" / "bp19_menu_probe"


def run(args, *, cwd, env):
    result = subprocess.run(args, cwd=cwd, env=env, text=True, capture_output=True, check=False)
    if result.returncode:
        raise RuntimeError(f"exit {result.returncode}: {result.stdout[-700:]} {result.stderr[-700:]}")
    return result.stdout.strip()


with tempfile.TemporaryDirectory(prefix="brewpos-bp19-rust-") as temp_name:
    temp = Path(temp_name)
    state = temp / "state"
    db = temp / "pos.sqlite"
    env = dict(os.environ, CI="1", XDG_CONFIG_HOME=str(temp / "config"), WRANGLER_SEND_METRICS="false",
               WRANGLER_LOG_PATH=str(temp / "wrangler.log"), BREWPOS_TEST_DB_PATH=str(db))
    run(["cargo", "build", "--offline", "--locked", "--example", "bp19_menu_probe"], cwd=TAURI, env=env)
    common = ["BREWPOS_DB", "--local", "--persist-to", str(state)]
    run([str(WRANGLER), "d1", "migrations", "apply", *common], cwd=CLOUD, env=env)
    token = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip("=")
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    expiry = int(time.time()) + 3600
    run([str(WRANGLER), "d1", "execute", *common, "--command",
         "INSERT INTO principals (principal_id, role) VALUES ('device-a','DEVICE')"], cwd=CLOUD, env=env)
    run([str(WRANGLER), "d1", "execute", *common, "--command",
         f"INSERT INTO api_tokens (token_id, principal_id, token_hash, expires_at_epoch) VALUES ('device-token','device-a','{token_hash}',{expiry})"], cwd=CLOUD, env=env)

    def insert_revision(revision, previous, price):
        changes = json.dumps({"products": [{"id": "coffee_01", "base_price_vnd": price, "is_available": True}]}, separators=(",", ":"))
        digest = hashlib.sha256(changes.encode()).hexdigest()
        sql = f"INSERT INTO menu_revisions (revision, previous_revision, changes_json, payload_hash) VALUES ({revision},{previous},'{changes}','{digest}')"
        run([str(WRANGLER), "d1", "execute", *common, "--command", sql], cwd=CLOUD, env=env)

    insert_revision(1, 0, 30000)
    print(run([str(PROBE), "seed", str(db)], cwd=TAURI, env=env))
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    endpoint = f"http://127.0.0.1:{port}/api/v1/menu/revisions"
    with (temp / "worker.log").open("w") as log:
        worker = subprocess.Popen([str(WRANGLER), "dev", "--local", "--ip", "127.0.0.1", "--port", str(port),
                                   "--persist-to", str(state)], cwd=CLOUD, env=env, stdout=log, stderr=subprocess.STDOUT)
        try:
            for _ in range(100):
                try:
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=1) as response:
                        if response.status == 200:
                            break
                except Exception:
                    time.sleep(0.1)
            else:
                raise RuntimeError("Worker did not become healthy")
            print(run([str(PROBE), "pull", str(db), endpoint, token], cwd=TAURI, env=env))
            first = run([str(PROBE), "status", str(db)], cwd=TAURI, env=env)
            print(first)
            assert '"revision":1' in first and '"catalog_price_vnd":30000' in first
            insert_revision(2, 1, 35000)
            print(run([str(PROBE), "pull", str(db), endpoint, token], cwd=TAURI, env=env))
            second = run([str(PROBE), "status", str(db)], cwd=TAURI, env=env)
            print(second)
            assert '"revision":2' in second and '"catalog_price_vnd":35000' in second and '"old_order_vnd":30000' in second
        finally:
            worker.terminate()
            try:
                worker.wait(timeout=5)
            except subprocess.TimeoutExpired:
                worker.kill()
                worker.wait(timeout=5)
    print(run([str(PROBE), "offline_sale", str(db), endpoint, token], cwd=TAURI, env=env))
    final = run([str(PROBE), "status", str(db)], cwd=TAURI, env=env)
    print(final)
    assert '"revision":2' in final and '"stale":true' in final
    assert '"old_order_vnd":30000' in final and '"catalog_price_vnd":35000' in final
    assert '"ledger_count":1' in final
