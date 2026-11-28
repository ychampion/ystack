"""Good examples: the same jobs done safely. Must lint clean."""
import json
import subprocess
import tempfile

import requests
import yaml


def run(args: list[str], blob: bytes, text: str, principal: str) -> None:
    subprocess.run(["git", "status", *args], check=True)
    json.loads(blob)
    yaml.safe_load(text)
    requests.get("https://example.com", timeout=5)
    with tempfile.NamedTemporaryFile("w", delete=False) as f:
        f.write(principal)
