"""Check the browser-facing account verification contract after deployment."""
import argparse
import json
import time
import urllib.error
import urllib.request


def request(url, method, headers, data=None):
    try:
        response = urllib.request.urlopen(urllib.request.Request(url, data=data, method=method, headers=headers), timeout=15)
    except urllib.error.HTTPError as response:
        return response.code, response.headers, response.read()
    with response:
        return response.status, response.headers, response.read()


def verify(api_url, origin):
    status, _, body = request(api_url + "/health", "GET", {})
    assert status == 200 and json.loads(body).get("status") == "ok", "API health check failed"
    routes = [("/account/face-check", "GET", True), ("/account/face-check", "POST", True),
              ("/signup/face-check", "POST", False),
              ("/account/presence", "POST", True),
              ("/users/11111111-1111-4111-8111-111111111111/presence", "GET", True),
              ("/reviews/pending", "GET", True), ("/matches/deployment-probe/starters", "GET", True),
              ("/matches/deployment-probe/warnings", "GET", True),
              ("/wishlist/requests", "GET", True), ("/meetups/history", "GET", True),
              ("/notifications", "GET", True), ("/notifications", "POST", True),
              ("/wishlist/requests/11111111-1111-4111-8111-111111111111", "POST", True)]
    for path, method, protected in routes:
        status, headers, _ = request(api_url + path, "OPTIONS", {
            "Origin": origin, "Access-Control-Request-Method": method,
            "Access-Control-Request-Headers": "authorization,content-type",
        })
        assert status in (200, 204), f"{method} {path} preflight returned {status}"
        assert headers.get("Access-Control-Allow-Origin") == origin, f"{method} {path} does not allow {origin}"
        methods = {value.strip().upper() for value in headers.get("Access-Control-Allow-Methods", "").split(",")}
        assert method in methods, f"{method} {path} is missing from allowed methods"
        allowed = {value.strip().lower() for value in headers.get("Access-Control-Allow-Headers", "").split(",")}
        assert {"authorization", "content-type"} <= allowed, f"{path} does not allow required browser headers"
        status, headers, _ = request(api_url + path, method, {"Origin": origin, "Content-Type": "application/json"},
                                     b"{}" if method == "POST" else None)
        assert status == (401 if protected else 400), f"{method} {path} returned unexpected status {status}"
        assert headers.get("Access-Control-Allow-Origin") == origin, f"{path} response is missing its CORS origin"


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--api-url", required=True)
    parser.add_argument("--origin", required=True)
    args = parser.parse_args()
    for attempt in range(6):
        try:
            verify(args.api_url.rstrip("/"), args.origin)
            print("Health, browser API routes, authentication and CORS checks passed.")
            break
        except (AssertionError, ValueError, OSError) as error:
            if attempt == 5:
                raise SystemExit(str(error))
            time.sleep(5)
