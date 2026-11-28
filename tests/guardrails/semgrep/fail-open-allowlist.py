def allowed(host, allowed_hosts):
    # ruleid: fail-open-allowlist-py
    if not allowed_hosts:
        return True
    return host in allowed_hosts


def permitted(scope, scopes):
    # ruleid: fail-open-allowlist-py
    if len(scopes) == 0:
        return True
    return scope in scopes


def closed(host, allowed_hosts):
    # ok: fail-open-allowlist-py
    if not allowed_hosts:
        return False
    return host in allowed_hosts
