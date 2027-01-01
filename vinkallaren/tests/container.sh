#!/bin/sh
# Sparar ett vin, byter ut containern och kontrollerar att vinet finns kvar i /data.
# Användning: tests/container.sh <avbildning>
set -eu
name=vinkallaren-test
clean() { docker rm -f "$name" >/dev/null 2>&1 || true; docker volume rm "$name" >/dev/null 2>&1 || true; }
trap 'code=$?; [ $code = 0 ] || docker logs "$name" || true; clean; exit $code' EXIT
clean
docker run --rm -i -v "$name:/data" "$1" sh -c 'cat > /data/options.json' <<'JSON'
{"bedrock_api_key": "", "aws_region": "eu-north-1", "model": "eu.anthropic.claude-sonnet-5-5"}
JSON

check() {
  docker run -d --init --name "$name" -v "$name:/data" "$1" >/dev/null
  docker exec -i "$name" python - "$2" <<'PY'
import json, sys, time, urllib.request
def call(path, body=None):
    req = urllib.request.Request("http://127.0.0.1:8099" + path, body and json.dumps(body).encode(),
                                 {"Content-Type": "application/json"})
    return urllib.request.urlopen(req, timeout=30).read()
for _ in range(120):
    try:
        assert b"app.js?v=" in call("/")
        break
    except OSError:
        time.sleep(1)
if sys.argv[1] == "spara":
    call("/api/wines", {"producer": "Test", "name": "Vin", "quantity": 2})
wines = json.loads(call("/api/wines"))
assert [(w["producer"], w["quantity"]) for w in wines] == [("Test", 2)], wines
print(sys.argv[1], "ok")
PY
}
check "$1" spara
docker rm -f "$name" >/dev/null
check "$1" kvar
