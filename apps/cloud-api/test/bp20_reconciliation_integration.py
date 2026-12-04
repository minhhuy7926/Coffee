"""BP20: 1000 disposable POS cash sales through local Worker/D1, with outage and restart."""

import base64
import csv
import hashlib
import json
import os
from pathlib import Path
import secrets
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.request

CLOUD = Path(__file__).resolve().parents[1]
TAURI = CLOUD.parent / "pos-desktop" / "src-tauri"
WRANGLER = CLOUD / "node_modules" / ".bin" / "wrangler"
PROBE = TAURI / "target" / "debug" / "examples" / "bp20_reconciliation_probe"
EVIDENCE = Path(os.environ.get("BREWPOS_EVIDENCE_DIR", CLOUD.parent.parent / "docs" / "evidence" / "BP-20"))


def run(args, *, cwd, env):
    result = subprocess.run(args, cwd=cwd, env=env, text=True, capture_output=True, check=False)
    if result.returncode:
        raise RuntimeError(f"exit {result.returncode}: {result.stdout[-1000:]} {result.stderr[-1000:]}")
    return result.stdout.strip()


def port_available():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def parse_probe(line):
    print(line)
    return json.loads(line.split(" ", 1)[1])


def stop(process):
    process.terminate()
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=5)


with tempfile.TemporaryDirectory(prefix="brewpos-bp20-") as temp_name:
    temp = Path(temp_name)
    state = temp / "state"
    db = temp / "pos.sqlite"
    env = dict(os.environ, CI="1", XDG_CONFIG_HOME=str(temp / "config"), WRANGLER_SEND_METRICS="false",
               WRANGLER_LOG_PATH=str(temp / "wrangler.log"), BREWPOS_TEST_DB_PATH=str(db))
    run(["cargo", "build", "--offline", "--locked", "--example", "bp20_reconciliation_probe"], cwd=TAURI, env=env)
    common = ["BREWPOS_DB", "--local", "--persist-to", str(state)]
    run([str(WRANGLER), "d1", "migrations", "apply", *common], cwd=CLOUD, env=env)
    token = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip("=")
    digest = hashlib.sha256(token.encode()).hexdigest()
    expiry = int(time.time()) + 3600
    run([str(WRANGLER), "d1", "execute", *common, "--command",
         "INSERT INTO principals (principal_id, role) VALUES ('device-a','DEVICE')"], cwd=CLOUD, env=env)
    run([str(WRANGLER), "d1", "execute", *common, "--command",
         f"INSERT INTO api_tokens (token_id, principal_id, token_hash, expires_at_epoch) VALUES ('device-token','device-a','{digest}',{expiry})"], cwd=CLOUD, env=env)

    print(run([str(PROBE), "seed", str(db)], cwd=TAURI, env=env))
    initial = parse_probe(run([str(PROBE), "status", str(db)], cwd=TAURI, env=env))
    assert initial == {"ledger": 1000, "total_vnd": 30000000, "outbox": 1000,
                       "acknowledged": 0, "failed": 0, "pending": 1000}
    now_ms = int(time.time() * 1000)
    port = port_available()
    endpoint = f"http://127.0.0.1:{port}/api/v1/sync/events"

    offline = parse_probe(run([str(PROBE), "sync", str(db), endpoint, token, str(now_ms), "1"], cwd=TAURI, env=env))
    assert offline["retry"] == 20 and offline["acknowledged"] == 0
    after_offline = parse_probe(run([str(PROBE), "status", str(db)], cwd=TAURI, env=env))
    assert after_offline["failed"] == 20 and after_offline["pending"] == 980

    timeout_port = port_available()
    timeout_endpoint = f"http://127.0.0.1:{timeout_port}/api/v1/sync/events"
    slow_server = subprocess.Popen([sys.executable, "-c",
        "import socket,time; s=socket.socket(); s.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1); "
        f"s.bind(('127.0.0.1',{timeout_port})); s.listen(5); "
        "c,a=s.accept(); time.sleep(12); c.close(); s.close()"], cwd=temp, env=env,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        time.sleep(0.1)
        timed_out = parse_probe(run([str(PROBE), "sync", str(db), timeout_endpoint, token,
                                     str(now_ms + 7000), "1"], cwd=TAURI, env=env))
        assert timed_out["retry"] == 20 and timed_out["acknowledged"] == 0
    finally:
        stop(slow_server) if slow_server.poll() is None else None

    def start_worker():
        log = (temp / "worker.log").open("a")
        worker = subprocess.Popen([str(WRANGLER), "dev", "--local", "--ip", "127.0.0.1", "--port", str(port),
                                   "--persist-to", str(state)], cwd=CLOUD, env=env,
                                  stdout=log, stderr=subprocess.STDOUT)
        for _ in range(100):
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=1) as response:
                    if response.status == 200:
                        return worker, log
            except Exception:
                time.sleep(0.1)
        stop(worker)
        log.close()
        raise RuntimeError("Worker did not become healthy")

    worker, log = start_worker()
    try:
        partial = parse_probe(run([str(PROBE), "sync", str(db), endpoint, token,
                                   str(now_ms + 30000), "10"], cwd=TAURI, env=env))
        assert partial["acknowledged"] == 200 and partial["retry"] == 0
    finally:
        stop(worker)
        log.close()
    interrupted = parse_probe(run([str(PROBE), "sync", str(db), endpoint, token,
                                   str(now_ms + 40000), "1"], cwd=TAURI, env=env))
    assert interrupted["retry"] == 20 and interrupted["acknowledged"] == 0
    middle = parse_probe(run([str(PROBE), "status", str(db)], cwd=TAURI, env=env))
    assert middle["acknowledged"] == 200 and middle["outbox"] == 1000

    worker, log = start_worker()
    try:
        resumed = parse_probe(run([str(PROBE), "sync", str(db), endpoint, token,
                                   str(now_ms + 90000), "51"], cwd=TAURI, env=env))
        assert resumed["acknowledged"] == 800 and resumed["retry"] == 0
    finally:
        stop(worker)
        log.close()
    final = parse_probe(run([str(PROBE), "status", str(db)], cwd=TAURI, env=env))
    assert final == {"ledger": 1000, "total_vnd": 30000000, "outbox": 1000,
                     "acknowledged": 1000, "failed": 0, "pending": 0}

    def cloud_query(sql):
        raw = run([str(WRANGLER), "d1", "execute", *common, "--command", sql, "--json"], cwd=CLOUD, env=env)
        return json.loads(raw)[0]["results"]

    cloud_aggregate = cloud_query("SELECT (SELECT COUNT(*) FROM processed_events) AS events, "
        "(SELECT COUNT(*) FROM financial_ledger_entries) AS ledger, "
        "(SELECT COALESCE(SUM(amount_vnd),0) FROM financial_ledger_entries) AS total_vnd")[0]
    print("BP20_CLOUD_AGGREGATE", json.dumps(cloud_aggregate, sort_keys=True))
    assert cloud_aggregate == {"events": 1000, "ledger": 1000, "total_vnd": 30000000}
    with sqlite3.connect(db) as conn:
        local_rows = conn.execute("SELECT event_id, amount_vnd FROM financial_ledger_entries ORDER BY event_id").fetchall()
        retry_rows = conn.execute("SELECT attempt_count, COUNT(*) FROM sync_outbox GROUP BY attempt_count ORDER BY attempt_count").fetchall()
    cloud_rows = []
    for offset in range(0, 1000, 200):
        cloud_rows.extend(cloud_query(f"SELECT event_id, amount_vnd FROM financial_ledger_entries ORDER BY event_id LIMIT 200 OFFSET {offset}"))
    cloud_values = [(row["event_id"], row["amount_vnd"]) for row in cloud_rows]
    assert cloud_values == local_rows
    EVIDENCE.mkdir(parents=True, exist_ok=True)
    with (EVIDENCE / "reconciliation.csv").open("w", newline="") as output:
        writer = csv.writer(output)
        writer.writerow(["event_id", "local_amount_vnd", "cloud_amount_vnd", "acknowledged"])
        writer.writerows((event_id, amount, amount, "true") for event_id, amount in local_rows)
    with (EVIDENCE / "state_transitions.csv").open("w", newline="") as output:
        writer = csv.writer(output)
        writer.writerow(["stage", "ledger", "outbox", "acknowledged", "failed", "pending"])
        for stage, row in [("offline", after_offline), ("worker_stopped", middle), ("reconciled", final)]:
            writer.writerow([stage, row["ledger"], row["outbox"], row["acknowledged"], row["failed"], row["pending"]])
    print("BP20_RECONCILED ids=1000 amounts_match=true retry_attempts=", retry_rows)
