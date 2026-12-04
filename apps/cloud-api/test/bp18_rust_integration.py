"""Disposable local Worker + real Rust SQLite sync probe for BP18. No cloud calls."""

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
PROBE = TAURI / "target" / "debug" / "examples" / "bp18_sync_probe"


def run(args, *, cwd, env, expect=0):
    result = subprocess.run(args, cwd=cwd, env=env, text=True, capture_output=True, check=False)
    if result.returncode != expect:
        raise RuntimeError(f"command exit {result.returncode}, expected {expect}: {result.stdout[-800:]} {result.stderr[-800:]}")
    return result.stdout


with tempfile.TemporaryDirectory(prefix="brewpos-bp18-rust-") as temp_name:
    temp = Path(temp_name)
    state = temp / "state"
    db = temp / "pos.sqlite"
    env = dict(os.environ)
    env.update(CI="1", XDG_CONFIG_HOME=str(temp / "config"), WRANGLER_SEND_METRICS="false",
               WRANGLER_LOG_PATH=str(temp / "wrangler.log"), BREWPOS_TEST_DB_PATH=str(db))
    run(["cargo", "build", "--offline", "--locked", "--example", "bp18_sync_probe"], cwd=TAURI, env=env)
    common = ["BREWPOS_DB", "--local", "--persist-to", str(state)]
    run([str(WRANGLER), "d1", "migrations", "apply", *common], cwd=CLOUD, env=env)
    token = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip("=")
    digest = hashlib.sha256(token.encode()).hexdigest()
    expires = int(time.time()) + 3600
    run([str(WRANGLER), "d1", "execute", *common, "--command",
         "INSERT INTO principals (principal_id, role) VALUES ('device-a','DEVICE')"], cwd=CLOUD, env=env)
    run([str(WRANGLER), "d1", "execute", *common, "--command",
         f"INSERT INTO api_tokens (token_id, principal_id, token_hash, expires_at_epoch) VALUES ('device-token','device-a','{digest}',{expires})"], cwd=CLOUD, env=env)
    print(run([str(PROBE), "seed", str(db)], cwd=TAURI, env=env).strip())
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    endpoint = f"http://127.0.0.1:{port}/api/v1/sync/events"
    server_log = temp / "server.log"
    with server_log.open("w") as log:
        server = subprocess.Popen([str(WRANGLER), "dev", "--local", "--ip", "127.0.0.1", "--port", str(port),
                                   "--persist-to", str(state), "--var", "BP18_FAULT_INJECTION:1"],
                                  cwd=CLOUD, env=env, stdout=log, stderr=subprocess.STDOUT)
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
            now_ms = int(time.time() * 1000)
            first_env = dict(env, BREWPOS_BP18_DROP_ACK="1")
            first = run([str(PROBE), "sync", str(db), endpoint, token, str(now_ms)], cwd=TAURI, env=first_env)
            print(first.strip())
            assert '"http_status":503' in first and '"retry_scheduled":1' in first
            print(run([str(PROBE), "status", str(db)], cwd=TAURI, env=env).strip())
            second = run([str(PROBE), "sync", str(db), endpoint, token, str(now_ms + 10000)], cwd=TAURI, env=env)
            print(second.strip())
            assert '"http_status":200' in second and '"acknowledged":1' in second
            status = run([str(PROBE), "status", str(db)], cwd=TAURI, env=env)
            print(status.strip())
            assert '"sync_status":"CLOUD_ACKNOWLEDGED"' in status
            third = run([str(PROBE), "sync", str(db), endpoint, token, str(now_ms + 20000)], cwd=TAURI, env=env)
            print(third.strip())
            assert '"attempted":0' in third
            result = run([str(WRANGLER), "d1", "execute", *common, "--command",
                          "SELECT (SELECT COUNT(*) FROM processed_events) AS events, (SELECT COUNT(*) FROM financial_ledger_entries) AS ledger, (SELECT SUM(amount_vnd) FROM financial_ledger_entries) AS total_vnd", "--json"], cwd=CLOUD, env=env)
            counts = json.loads(result)[0]["results"][0]
            print("BP18_CLOUD_COUNTS", json.dumps(counts, sort_keys=True))
            assert counts == {"events": 1, "ledger": 1, "total_vnd": 30000}
            conflict_db = temp / "pos-conflict.sqlite"
            conflict_env = dict(env, BREWPOS_TEST_DB_PATH=str(conflict_db))
            print(run([str(PROBE), "seed", str(conflict_db)], cwd=TAURI, env=conflict_env).strip())
            conflict = run([str(PROBE), "sync", str(conflict_db), endpoint, token, str(now_ms + 30000)], cwd=TAURI, env=conflict_env)
            print(conflict.strip())
            assert '"http_status":409' in conflict and '"conflicts":1' in conflict
            conflict_status = run([str(PROBE), "status", str(conflict_db)], cwd=TAURI, env=conflict_env)
            print(conflict_status.strip())
            assert '"conflict_alerts":1' in conflict_status and '"sync_status":"FAILED_SYNC"' in conflict_status
            no_retry = run([str(PROBE), "sync", str(conflict_db), endpoint, token, str(now_ms + 40000)], cwd=TAURI, env=conflict_env)
            print(no_retry.strip())
            assert '"attempted":0' in no_retry
            result = run([str(WRANGLER), "d1", "execute", *common, "--command",
                          "SELECT (SELECT COUNT(*) FROM processed_events) AS events, (SELECT COUNT(*) FROM financial_ledger_entries) AS ledger, (SELECT SUM(amount_vnd) FROM financial_ledger_entries) AS total_vnd, (SELECT COUNT(*) FROM sync_conflicts) AS conflicts", "--json"], cwd=CLOUD, env=env)
            conflict_counts = json.loads(result)[0]["results"][0]
            print("BP18_CONFLICT_CLOUD_COUNTS", json.dumps(conflict_counts, sort_keys=True))
            assert conflict_counts == {"events": 1, "ledger": 1, "total_vnd": 30000, "conflicts": 1}
        finally:
            server.terminate()
            try:
                server.wait(timeout=5)
            except subprocess.TimeoutExpired:
                server.kill()
                server.wait(timeout=5)
