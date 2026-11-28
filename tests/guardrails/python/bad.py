"""Planted bad examples: ruff with the recipe config must report every marked line."""
import getpass
import os
import pickle
import subprocess
import tempfile

import requests
import yaml


def run(user_cmd: str, blob: bytes, text: str) -> None:
    os.system(user_cmd)  # TID251
    subprocess.run(user_cmd, shell=True)  # S602
    pickle.loads(blob)  # TID251 + S301
    yaml.load(text)  # TID251 + S506
    who = getpass.getuser()  # TID251
    requests.get("https://example.com", verify=False, timeout=5)  # S501
    open("/tmp/state.json", "w").write(who)  # S108
    tempfile.mktemp()  # TID251 + S306
