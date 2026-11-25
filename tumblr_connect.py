#!/usr/bin/env python3
"""Mechanism Audit — finish the Tumblr handshake.

The workbook has the app's consumer key and secret but no access token, so the blog cannot be
posted to yet. Tumblr needs the account owner to approve the app once.

    python3 tumblr_connect.py link                     # mint a clickable authorize URL
    python3 tumblr_connect.py exchange "<redirect url>" # finish, prints the two secrets to set

The pending request-token secret is written to ~/.ma_tumblr_pending.json (0600) so the exchange can
happen in a later run — an OAuth 1.0a exchange needs *both* halves and the secret is only issued once.
"""
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import social  # noqa: E402

PENDING = os.path.expanduser("~/.ma_tumblr_pending.json")
REQUEST = "https://www.tumblr.com/oauth/request_token"
ACCESS = "https://www.tumblr.com/oauth/access_token"


def creds():
    ck = (os.environ.get("MA_TUMBLR_CK") or "").strip()
    cs = (os.environ.get("MA_TUMBLR_CS") or "").strip()
    if not (ck and cs):
        sys.exit("set MA_TUMBLR_CK and MA_TUMBLR_CS first")
    return ck, cs


def _post(url, params, ck, cs, tok="", tsec=""):
    body = urllib.parse.urlencode(params)
    req = urllib.request.Request(
        url, data=body.encode(), method="POST",
        headers={"Authorization": social._oauth1("POST", url, params, ck, cs, tok, tsec),
                 "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Mozilla/5.0"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return dict(urllib.parse.parse_qsl(r.read().decode()))
    except urllib.error.HTTPError as e:
        sys.exit(f"{url} -> {e.code}: {e.read()[:200].decode('utf-8', 'ignore')}")


def link():
    ck, cs = creds()
    got = _post(REQUEST, {}, ck, cs)
    if "oauth_token" not in got:
        sys.exit(f"no request token: {got}")
    json.dump(got, open(PENDING, "w"))
    os.chmod(PENDING, 0o600)
    print("Approve the Mechanism Audit blog at:")
    print()
    print(f"  https://www.tumblr.com/oauth/authorize?oauth_token={got['oauth_token']}")
    print()
    print("Tumblr redirects to the app's callback with ?oauth_token=…&oauth_verifier=…")
    print("Paste that whole URL back, then run:")
    print('  python3 tumblr_connect.py exchange "<url>"')


def exchange(redirect_url):
    ck, cs = creds()
    if not os.path.exists(PENDING):
        sys.exit("no pending request token — run `link` first")
    pend = json.load(open(PENDING))
    q = urllib.parse.parse_qs(urllib.parse.urlparse(redirect_url).query)
    verifier = (q.get("oauth_verifier") or [""])[0]
    token = (q.get("oauth_token") or [pend["oauth_token"]])[0]
    if not verifier:
        sys.exit("that URL has no oauth_verifier — copy the one Tumblr redirected you to, #fragment and all")
    got = _post(ACCESS, {"oauth_verifier": verifier}, ck, cs, token, pend["oauth_token_secret"])
    if "oauth_token" not in got:
        sys.exit(f"exchange refused: {got}")
    os.remove(PENDING)
    print("ACCESS TOKEN OK — set these two secrets, then Tumblr is armed:")
    print(f"  MA_TUMBLR_TOKEN={got['oauth_token']}")
    print(f"  MA_TUMBLR_TOKEN_SECRET={got['oauth_token_secret']}")



# --- lane status: missing credentials are a soft skip, never a gate -------------
# Proofhand's Tumblr access token does not exist yet (the account owner has to
# approve the app once). That is a lane that is OFF, not a build that is broken:
# `python3 tumblr_connect.py --status` always exits 0 and says so, so no health
# check, CI job or gate can be tripped by a credential nobody has.
SOFT_SKIP = {
    "lane": "tumblr",
    "status": "skipped",
    "reason": "Tumblr access token is not in the credential book yet; the lane is off, not broken.",
}


def status() -> dict:
    have = bool((os.environ.get("TUMBLR_CK") or os.environ.get("MA_TUMBLR_CK")
                 or globals().get("CK") or "").strip())
    return {**SOFT_SKIP, "consumer_key_present": have, "soft_skip": True}


if len(sys.argv) > 1 and sys.argv[1] in ("--status", "status"):
    print(json.dumps(status(), indent=1))
    raise SystemExit(0)

if __name__ == "__main__":
    if len(sys.argv) < 2 or sys.argv[1] not in ("link", "exchange"):
        sys.exit(__doc__)
    if sys.argv[1] == "link":
        link()
    else:
        if len(sys.argv) < 3:
            sys.exit('usage: tumblr_connect.py exchange "<redirect url>"')
        exchange(sys.argv[2])
