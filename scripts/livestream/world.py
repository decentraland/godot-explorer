"""A Decentraland stream key for a world scene, for scripts/livestream-world.sh.

  world.py stream-key <world> <parcel>    the RTMP url and key of the scene on that parcel

The request is the one a scene's admin panel sends through signedFetch to the comms-gatekeeper,
which answers to the world's owner, the scene's admins and the wallets with Deployment or Streaming
permission. It signs with DCL_PRIVATE_KEY: the auth server hands a sign-in only to an app that
opens decentraland:// links, so there is no browser sign-in for a script.
"""

import datetime
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

from eth_account import Account
from eth_account.messages import encode_defunct

WORLDS = "https://worlds-content-server.decentraland.org"
GATEKEEPER = "https://comms-gatekeeper.decentraland.org"
# The worlds and gatekeeper hosts refuse urllib's default user agent.
USER_AGENT = {"user-agent": "livestream-test"}


def now() -> datetime.datetime:
    return datetime.datetime.now(datetime.timezone.utc)


def sign(account, message: str) -> str:
    return "0x" + bytes(account.sign_message(encode_defunct(text=message)).signature).hex()


def get_json(url: str):
    with urllib.request.urlopen(urllib.request.Request(url, headers=USER_AGENT), timeout=30) as response:
        return json.load(response)


def ephemeral_login(expiration: datetime.datetime):
    """A new ephemeral key and the message its owner signs, as dcl_core's get_ephemeral_message."""
    ephemeral = Account.create()
    message = (
        "Decentraland Login\n"
        f"Ephemeral address: {ephemeral.address}\n"
        f"Expiration: {expiration.strftime('%Y-%m-%dT%H:%M:%S.000Z')}"
    )
    return ephemeral, message


def identity() -> dict:
    """The signer's address, ephemeral key and the first two links of its auth chain."""
    key = os.environ.get("DCL_PRIVATE_KEY")
    if not key:
        sys.exit("DCL_PRIVATE_KEY is not set; or copy the key from the scene's admin panel and use --rtmp")
    root = Account.from_key(key)
    ephemeral, message = ephemeral_login(now() + datetime.timedelta(minutes=10))
    chain = [
        {"type": "SIGNER", "payload": root.address, "signature": ""},
        {"type": "ECDSA_EPHEMERAL", "payload": message, "signature": sign(root, message)},
    ]
    return {"address": root.address, "ephemeral": "0x" + bytes(ephemeral.key).hex(), "chain": chain}


def signed_headers(signer: dict, method: str, path: str, metadata: dict) -> dict:
    """ADR-44 signed fetch, as dcl_core::session::wallet::sign_request builds it."""
    timestamp = str(int(time.time() * 1000))
    meta = json.dumps(metadata, separators=(",", ":"))
    payload = f"{method.lower()}:{path.lower()}:{timestamp}:{meta}"
    ephemeral = Account.from_key(signer["ephemeral"])
    chain = signer["chain"] + [
        {"type": "ECDSA_SIGNED_ENTITY", "payload": payload, "signature": sign(ephemeral, payload)}
    ]
    headers = {f"x-identity-auth-chain-{i}": json.dumps(link) for i, link in enumerate(chain)}
    headers["x-identity-timestamp"] = timestamp
    headers["x-identity-metadata"] = meta
    return headers


def scene_on(world: str, parcel: str) -> dict:
    for scene in get_json(f"{WORLDS}/world/{urllib.parse.quote(world)}/scenes")["scenes"]:
        if parcel in scene["entity"]["metadata"]["scene"]["parcels"]:
            return scene["entity"]
    sys.exit(f"{world} has no scene on {parcel}")


def stream_key(world: str, parcel: str) -> None:
    entity = scene_on(world, parcel)
    signer = identity()
    base = entity["metadata"]["scene"]["base"]
    metadata = {
        "origin": "https://decentraland.org",
        "sceneId": entity["id"],
        "parcel": base,
        "tld": "org",
        "network": "mainnet",
        "isGuest": False,
        "realm": {"hostname": urllib.parse.urlparse(WORLDS).hostname, "protocol": "v3", "serverName": world},
        "signer": "decentraland-kernel-scene",
    }
    path = "/scene-stream-access"
    post = urllib.request.Request(
        GATEKEEPER + path,
        method="POST",
        headers={**signed_headers(signer, "POST", path, metadata), **USER_AGENT, "content-type": "application/json"},
        data=b"{}",
    )
    try:
        with urllib.request.urlopen(post, timeout=30) as response:
            body = json.load(response)
    except urllib.error.HTTPError as error:
        detail = error.read().decode(errors="replace")
        hint = ""
        if error.code in (401, 403):
            hint = f"\n{signer['address']} is not the owner of {world}, an admin of the scene, or allowed to stream"
        sys.exit(f"comms-gatekeeper answered {error.code}: {detail}{hint}")
    title = entity["metadata"].get("display", {}).get("title", "")
    ends = datetime.datetime.fromtimestamp(body["ends_at"] / 1000).strftime("%Y-%m-%d %H:%M")
    print(f"stream key for \"{title}\" ({world} {base}) as {signer['address']}, valid until {ends}", file=sys.stderr)
    print(json.dumps({"url": body["streaming_url"], "key": body["streaming_key"]}))


def main() -> None:
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if command == "stream-key" and len(sys.argv) == 4:
        stream_key(sys.argv[2], sys.argv[3])
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
