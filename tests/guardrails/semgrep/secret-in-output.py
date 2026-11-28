import logging

log = logging.getLogger(__name__)


def call(api_key, cfg, region):
    # ruleid: secret-in-output-py
    print("key is", api_key)
    # ruleid: secret-in-output-py
    log.info(f"auth {cfg.password}")
    # ruleid: secret-in-output-py
    log.debug("token=%s", cfg.access_token)
    # ok: secret-in-output-py
    log.info("region %s", region)
