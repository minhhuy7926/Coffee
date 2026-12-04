"""Actual Rust SQLite paid snapshot -> Worker/D1 -> Admin detail, disposable only."""

import base64
import hashlib
import json
import os
import sys
from datetime import datetime
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile
import time
import urllib.request
from zoneinfo import ZoneInfo

CLOUD = Path(__file__).resolve().parents[1]
TAURI = CLOUD.parent / "pos-desktop" / "src-tauri"
WRANGLER = CLOUD / "node_modules" / ".bin" / "wrangler"
PROBE = TAURI / "target" / "debug" / "examples" / "bp24_order_probe"
EVIDENCE = CLOUD.parent.parent / "docs" / "evidence" / "BP-24"


def run(args, *, cwd, env):
    result = subprocess.run(args, cwd=cwd, env=env, text=True, capture_output=True, check=False)
    if result.returncode:
        raise RuntimeError(f"exit {result.returncode}: {result.stdout[-800:]} {result.stderr[-800:]}")
    return result.stdout.strip()


with tempfile.TemporaryDirectory(prefix="brewpos-bp24-rust-") as temp_name:
    temp = Path(temp_name)
    state = temp / "state"
    db = temp / "pos.sqlite"
    env = dict(os.environ, CI="1", XDG_CONFIG_HOME=str(temp / "config"), WRANGLER_SEND_METRICS="false",
               WRANGLER_LOG_PATH=str(temp / "wrangler.log"), BREWPOS_TEST_DB_PATH=str(db))
    run(["cargo", "build", "--offline", "--locked", "--example", "bp24_order_probe"], cwd=TAURI, env=env)
    common = ["BREWPOS_DB", "--local", "--persist-to", str(state)]
    run([str(WRANGLER), "d1", "migrations", "apply", *common], cwd=CLOUD, env=env)
    tokens = {role: base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip("=")
              for role in ("admin", "device")}
    expiry = int(time.time()) + 3600
    run([str(WRANGLER), "d1", "execute", *common, "--command",
         "INSERT INTO principals (principal_id, role) VALUES ('admin','ADMIN'),('device','DEVICE')"], cwd=CLOUD, env=env)
    values = ",".join(f"('{role}','{role}','{hashlib.sha256(token.encode()).hexdigest()}',{expiry})"
                      for role, token in tokens.items())
    run([str(WRANGLER), "d1", "execute", *common, "--command",
         f"INSERT INTO api_tokens (token_id, principal_id, token_hash, expires_at_epoch) VALUES {values}"], cwd=CLOUD, env=env)
    run([str(PROBE), "seed", str(db)], cwd=TAURI, env=env)
    local = json.loads(run([str(PROBE), "status", str(db)], cwd=TAURI, env=env))
    assert local["total_vnd"] == 70000 and local["discount_vnd"] == 10000
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    base = f"http://127.0.0.1:{port}"

    def get(path):
        request = urllib.request.Request(f"{base}{path}", headers={"Authorization": f"Bearer {tokens['admin']}"})
        with urllib.request.urlopen(request, timeout=15) as response:
            return json.load(response)

    with (temp / "worker.log").open("w") as log:
        worker = subprocess.Popen([str(WRANGLER), "dev", "--local", "--ip", "127.0.0.1", "--port", str(port),
                                   "--persist-to", str(state)], cwd=CLOUD, env=env, stdout=log, stderr=subprocess.STDOUT)
        try:
            for attempt in range(100):
                try:
                    with urllib.request.urlopen(f"{base}/health", timeout=1) as response:
                        if response.status == 200:
                            break
                except Exception:
                    time.sleep(0.1)
            else:
                raise RuntimeError("Worker did not become healthy")
            sync = json.loads(run([str(PROBE), "sync", str(db), f"{base}/api/v1/sync/events", tokens["device"]],
                                  cwd=TAURI, env=env))
            assert sync["attempted"] == 1 and sync["acknowledged"] == 1, sync
            listing = get("/api/v1/admin/orders?status=PAID")
            assert listing["total"] == 1 and listing["items"][0]["order_id"] == local["order_id"]
            detail = get(f"/api/v1/admin/orders/{local['order_id']}")
            snapshot = detail["order"]["snapshot"]
            assert snapshot is not None
            for field in ("order_id", "order_code", "status", "revision", "subtotal_vnd",
                          "discount_vnd", "total_vnd", "line_count", "total_quantity", "lines"):
                assert snapshot[field] == local[field], field
            assert detail["order"]["total_vnd"] == local["total_vnd"]
            assert detail["events"][0]["amount_vnd"] == local["total_vnd"]
            assert snapshot["lines"][1]["size_label_snapshot"] == "Lớn"
            assert snapshot["lines"][1]["modifiers"][0]["name_snapshot"] == "Trân châu đen"
            EVIDENCE.mkdir(parents=True, exist_ok=True)
            (EVIDENCE / "rust-cloud-snapshot.json").write_text(json.dumps({"local": local, "cloud": detail,
                "sync": sync}, ensure_ascii=False, indent=2))
            print("BP24_RUST_CLOUD order=1 amount=70000 discount=10000 size=L topping=Trân_châu_đen lines_match=true ledger_event_match=true")
            if "--refunds" in sys.argv:
                partial = json.loads(run([str(PROBE), "refund", str(db), "10000", "bp25-partial"], cwd=TAURI, env=env))
                assert partial["remaining_vnd"] == 60000
                replay = json.loads(run([str(PROBE), "refund", str(db), "10000", "bp25-partial"], cwd=TAURI, env=env))
                assert replay["event_id"] == partial["event_id"]
                over = subprocess.run([str(PROBE), "refund", str(db), "65000", "bp25-over"],
                                      cwd=TAURI, env=env, text=True, capture_output=True, check=False)
                assert over.returncode != 0
                first_sync = json.loads(run([str(PROBE), "sync", str(db), f"{base}/api/v1/sync/events", tokens["device"]],
                                            cwd=TAURI, env=env))
                assert first_sync["attempted"] == 1 and first_sync["acknowledged"] == 1
                after_partial = get(f"/api/v1/admin/orders/{local['order_id']}")
                assert after_partial["order"]["refunded_vnd"] == 10000
                assert after_partial["order"]["status"] == "PAID"
                completed = json.loads(run([str(PROBE), "refund", str(db), "60000", "bp25-full"], cwd=TAURI, env=env))
                assert completed["remaining_vnd"] == 0
                second_sync = json.loads(run([str(PROBE), "sync", str(db), f"{base}/api/v1/sync/events", tokens["device"]],
                                             cwd=TAURI, env=env))
                assert second_sync["attempted"] == 1 and second_sync["acknowledged"] == 1
                after_full = get(f"/api/v1/admin/orders/{local['order_id']}")
                assert after_full["order"]["refunded_vnd"] == 70000
                assert after_full["order"]["status"] == "REFUNDED"
                assert len(after_full["events"]) == 3
                day = datetime.now(ZoneInfo("Asia/Ho_Chi_Minh")).date().isoformat()
                report = get(f"/api/v1/admin/revenue?period=day&anchor={day}")
                assert report["metrics"]["cash_sales_vnd"] == 70000
                assert report["metrics"]["cash_refunds_vnd"] == 70000
                assert report["metrics"]["net_sales_vnd"] == 0
                local_refunded = json.loads(run([str(PROBE), "status", str(db)], cwd=TAURI, env=env))
                assert local_refunded["status"] == "REFUNDED"
                evidence25 = CLOUD.parent.parent / "docs" / "evidence" / "BP-25"
                evidence25.mkdir(parents=True, exist_ok=True)
                (evidence25 / "rust-cloud-refunds.json").write_text(json.dumps({
                    "before": local, "partial": partial, "after_partial": after_partial,
                    "completed": completed, "after_full": after_full, "report": report,
                    "local_refunded": local_refunded,
                }, ensure_ascii=False, indent=2))
                print("BP25_RUST_CLOUD sale=70000 partial=10000 replay=same_event over=rejected full=60000 net=0 local_and_cloud=REFUNDED")
        finally:
            worker.terminate()
            try: worker.wait(timeout=5)
            except subprocess.TimeoutExpired:
                worker.kill(); worker.wait(timeout=5)
