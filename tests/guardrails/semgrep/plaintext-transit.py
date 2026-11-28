import requests

# ruleid: plaintext-url
ENDPOINT = "http://api.example.com/v1"
# ok: plaintext-url
LOCAL = "http://127.0.0.1:5000/"


def fetch():
    # ruleid: tls-verification-off-py
    requests.get("https://api.example.com", verify=False, timeout=5)
    # ok: tls-verification-off-py
    requests.get("https://api.example.com", timeout=5)
