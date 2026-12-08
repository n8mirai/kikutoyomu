#!/usr/bin/env python3
"""
sango2anki — Zero-dependency Python 3 local AnkiConnect <-> Sango reverse tunnel bridge.

Usage:
  curl -sS https://sango.n8kako-mingo.workers.dev/api/anki/tunnel/client.py | python3 - --server https://sango.n8kako-mingo.workers.dev --token s2a_...
"""
import argparse
import json
import os
import socket
import sys
import time
import urllib.error
import urllib.parse
import urllib.request


def call_local_anki(anki_url, action, params):
    body = json.dumps({"action": action, "version": 6, "params": params or {}}).encode("utf-8")
    req = urllib.request.Request(anki_url, data=body, headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def probe_anki(anki_url):
    try:
        r = call_local_anki(anki_url, "version", {})
        return f"v{r['result']}" if r and r.get("result") else ""
    except Exception:
        return ""


def main():
    ap = argparse.ArgumentParser(description="sango2anki reverse tunnel bridge")
    ap.add_argument("--server", "-s", default=os.environ.get("SANGO_SERVER", "http://127.0.0.1:41937"))
    ap.add_argument("--token", "-t", default=os.environ.get("SANGO_ANKI_TOKEN", ""))
    ap.add_argument("--anki", "-a", default=os.environ.get("ANKI_CONNECT_URL", "http://127.0.0.1:8765"))
    ap.add_argument("--name", "-n", default=socket.gethostname() or "desktop")
    args = ap.parse_args()

    if not args.token:
        sys.stderr.write("[sango2anki] Missing --token <s2a_...>\n")
        sys.exit(1)

    server = args.server.rstrip("/")
    anki_url = args.anki.rstrip("/")
    print(f"[sango2anki] Bridge starting ({args.name}) -> {server}")
    ver = probe_anki(anki_url)
    print(f"  Local Anki: {'Online ' + ver if ver else 'Not detected yet (open Anki with AnkiConnect)'}")

    backoff = 1.0
    announced = False
    while True:
        try:
            ver = probe_anki(anki_url)
            q = urllib.parse.urlencode({"agent": args.name, "ver": ver})
            req = urllib.request.Request(
                f"{server}/api/anki/tunnel/poll?{q}",
                headers={"Authorization": f"Bearer {args.token}", "Accept": "application/json"},
                method="GET",
            )
            with urllib.request.urlopen(req, timeout=35) as resp:
                job = json.loads(resp.read().decode("utf-8"))

            if not announced:
                print("[sango2anki] Tunnel connected! Open Sango -> Anki pill on any device to rep & sync.")
                announced = True
            backoff = 1.0

            if not job or not job.get("req_id") or not job.get("action"):
                continue

            t0 = time.time()
            try:
                payload = call_local_anki(anki_url, job["action"], job.get("params"))
            except Exception as e:
                payload = {"result": None, "error": f"Local AnkiConnect unreachable ({e})"}
            dt_ms = int((time.time() - t0) * 1000)
            if job["action"] not in ("retrieveMediaFile", "version"):
                print(f"  -> {job['action']} ({dt_ms}ms)")

            reply_body = json.dumps({"req_id": job["req_id"], "response": payload}).encode("utf-8")
            rreq = urllib.request.Request(
                f"{server}/api/anki/tunnel/reply",
                data=reply_body,
                headers={"Authorization": f"Bearer {args.token}", "Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(rreq, timeout=15) as _:
                pass
        except urllib.error.HTTPError as e:
            if e.code in (401, 403):
                sys.stderr.write("[sango2anki] Unauthorized — check or regenerate your token in Sango.\n")
                time.sleep(5)
                continue
            announced = False
            sys.stderr.write(f"[sango2anki] HTTP {e.code}, retrying in {backoff:.1f}s...\n")
            time.sleep(backoff)
            backoff = min(12.0, backoff * 1.6)
        except Exception as e:
            announced = False
            sys.stderr.write(f"[sango2anki] Reconnecting in {backoff:.1f}s ({e})\n")
            time.sleep(backoff)
            backoff = min(12.0, backoff * 1.6)


if __name__ == "__main__":
    main()
