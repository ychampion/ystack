def who(request):
    # ruleid: spoofable-identity-header-py
    ip = request.headers.get("X-Forwarded-For")
    # ruleid: spoofable-identity-header-py
    user = request.META["REMOTE_USER"]
    # ok: spoofable-identity-header-py
    accept = request.headers.get("Accept")
    return ip, user, accept
