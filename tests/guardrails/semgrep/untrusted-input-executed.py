import os
import subprocess


def run(user_arg):
    # ruleid: shell-string-from-variable-py
    subprocess.run(f"ls {user_arg}", shell=True)
    # ruleid: shell-string-from-variable-py
    os.system("ls " + user_arg)
    # ok: shell-string-from-variable-py
    subprocess.run("ls -la", shell=True)
    # ok: shell-string-from-variable-py
    subprocess.run(["ls", "-la", user_arg])
