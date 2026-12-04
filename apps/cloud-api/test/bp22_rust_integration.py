"""BP22 Admin revision API -> local Worker/D1 -> Rust POS cache, disposable data only."""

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
import urllib.error
import urllib.request

CLOUD = Path(__file__).resolve().parents[1]
TAURI = CLOUD.parent / "pos-desktop" / "src-tauri"
WRANGLER = CLOUD / "node_modules" / ".bin" / "wrangler"
PROBE = TAURI / "target" / "debug" / "examples" / "bp22_menu_probe"
EVIDENCE = CLOUD.parent.parent / "docs" / "evidence" / "BP-22"


def run(args, *, cwd, env):
    result = subprocess.run(args, cwd=cwd, env=env, text=True, capture_output=True, check=False)
    if result.returncode:
        raise RuntimeError(f"exit {result.returncode}: {result.stdout[-800:]} {result.stderr[-800:]}")
    return result.stdout.strip()


def parse_status(line):
    print(line)
    return json.loads(line.split(" ", 1)[1])


with tempfile.TemporaryDirectory(prefix="brewpos-bp22-rust-") as temp_name:
    temp = Path(temp_name)
    state = temp / "state"
    db = temp / "pos.sqlite"
    env = dict(os.environ, CI="1", XDG_CONFIG_HOME=str(temp / "config"), WRANGLER_SEND_METRICS="false",
               WRANGLER_LOG_PATH=str(temp / "wrangler.log"), BREWPOS_TEST_DB_PATH=str(db))
    run(["cargo", "build", "--offline", "--locked", "--example", "bp22_menu_probe"], cwd=TAURI, env=env)
    common = ["BREWPOS_DB", "--local", "--persist-to", str(state)]
    run([str(WRANGLER), "d1", "migrations", "apply", *common], cwd=CLOUD, env=env)
    roles = {role: base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip("=")
             for role in ("admin", "staff", "device")}
    expiry = int(time.time()) + 3600
    run([str(WRANGLER), "d1", "execute", *common, "--command",
         "INSERT INTO principals (principal_id, role) VALUES ('admin','ADMIN'),('staff','STAFF'),('device','DEVICE')"], cwd=CLOUD, env=env)
    values = ",".join(f"('{role}','{role}','{hashlib.sha256(token.encode()).hexdigest()}',{expiry})"
                      for role, token in roles.items())
    run([str(WRANGLER), "d1", "execute", *common, "--command",
         f"INSERT INTO api_tokens (token_id, principal_id, token_hash, expires_at_epoch) VALUES {values}"], cwd=CLOUD, env=env)
    print(run([str(PROBE), "seed", str(db)], cwd=TAURI, env=env))
    before = parse_status(run([str(PROBE), "status", str(db)], cwd=TAURI, env=env))
    assert before["revision"] == 0 and before["old_order_vnd"] == 30000 and before["ledger_vnd"] == 30000
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    base = f"http://127.0.0.1:{port}"
    endpoint = f"{base}/api/v1/menu/revisions"

    def request(path, role, *, body=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(f"{base}{path}", data=data, method="POST" if data else "GET",
                                     headers={"Authorization": f"Bearer {roles[role]}",
                                              **({"Content-Type": "application/json"} if data else {})})
        try:
            with urllib.request.urlopen(req, timeout=15) as response:
                return response.status, json.load(response)
        except urllib.error.HTTPError as error:
            return error.code, json.load(error)

    category_coffee = {"id": "coffee", "name": "Cà phê", "is_active": True, "sort_order": 0}
    category_special = {"id": "special", "name": "Đặc biệt", "is_active": True, "sort_order": 11}
    coffee = {"id": "coffee_01", "category_id": "coffee", "name": "Đen đá", "base_price_vnd": 30000,
              "image_path": "images/coffee/den_da.jpg", "is_active": True, "is_available": True, "sort_order": 0}
    special = {"id": "special_01", "category_id": "special", "name": "Món thử", "base_price_vnd": 45000,
               "image_path": "images/coffee/den_da.jpg", "is_active": True, "is_available": True, "sort_order": 1}
    variant = {"id": "special_01_large", "product_id": "special_01", "name": "Lớn",
               "price_adjustment_vnd": 5000, "is_active": True}
    rev1 = {"expected_revision": 0, "changes": {"categories": [category_coffee, category_special],
            "products": [coffee, special], "variants": [variant]}}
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
            assert request("/api/v1/admin/menu/revisions", "staff", body=rev1)[0] == 403
            assert request("/api/v1/admin/menu/revisions", "admin", body=rev1)[0] == 201
            parse_status(run([str(PROBE), "pull", str(db), endpoint, roles["device"]], cwd=TAURI, env=env))
            after1 = parse_status(run([str(PROBE), "status", str(db)], cwd=TAURI, env=env))
            assert after1["revision"] == 1 and after1["special_price_vnd"] == 45000
            assert after1["variant_count"] == 1 and after1["visible_special"]
            rev2 = {"expected_revision": 1, "changes": {"products": [{**coffee, "base_price_vnd": 35000}]}}
            assert request("/api/v1/admin/menu/revisions", "admin", body=rev2)[0] == 201
            parse_status(run([str(PROBE), "pull", str(db), endpoint, roles["device"]], cwd=TAURI, env=env))
            after2 = parse_status(run([str(PROBE), "status", str(db)], cwd=TAURI, env=env))
            assert after2["revision"] == 2 and after2["coffee_price_vnd"] == 35000
            assert after2["old_order_vnd"] == 30000 and after2["ledger_vnd"] == 30000
            rev3 = {"expected_revision": 2, "changes": {"products": [{**special, "is_active": False}]}}
            assert request("/api/v1/admin/menu/revisions", "admin", body=rev3)[0] == 201
            parse_status(run([str(PROBE), "pull", str(db), endpoint, roles["device"]], cwd=TAURI, env=env))
            after3 = parse_status(run([str(PROBE), "status", str(db)], cwd=TAURI, env=env))
            assert after3["revision"] == 3 and not after3["visible_special"]
            assert after3["old_order_vnd"] == 30000 and after3["ledger_vnd"] == 30000
            cloud_catalog = request("/api/v1/admin/menu/catalog", "admin")[1]
            assert cloud_catalog["revision"] == 3 and len(cloud_catalog["products"]) == 2
        finally:
            worker.terminate()
            try: worker.wait(timeout=5)
            except subprocess.TimeoutExpired:
                worker.kill(); worker.wait(timeout=5)
    aggregate = json.loads(run([str(WRANGLER), "d1", "execute", *common, "--command",
                                "SELECT (SELECT COUNT(*) FROM menu_revisions) AS revisions, (SELECT COUNT(*) FROM menu_products) AS products, (SELECT COUNT(*) FROM menu_variants) AS variants", "--json"], cwd=CLOUD, env=env))[0]["results"][0]
    assert aggregate == {"revisions": 3, "products": 2, "variants": 1}
    EVIDENCE.mkdir(parents=True, exist_ok=True)
    (EVIDENCE / "snapshots.json").write_text(json.dumps({"before": before, "after_rev1": after1,
        "after_rev2": after2, "after_rev3": after3, "cloud_aggregate": aggregate}, ensure_ascii=False, indent=2))
    print("BP22_RECONCILED", json.dumps(aggregate, sort_keys=True))
