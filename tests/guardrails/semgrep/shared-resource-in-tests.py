import socket


def test_server(tmp_path):
    s = socket.socket()
    # ruleid: fixed-resource-in-test-py
    s.bind(("127.0.0.1", 8080))
    # ok: fixed-resource-in-test-py
    s.bind(("127.0.0.1", 0))
    # ruleid: fixed-resource-in-test-py
    state = "/tmp/server-state"
    # ok: fixed-resource-in-test-py
    state2 = tmp_path / "state"
    return state, state2
