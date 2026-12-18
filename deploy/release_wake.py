"""Request a verified release check over a local, credential-checked socket.

The publisher sends no release data or command. The existing watcher discovers
and verifies releases independently, including when the fallback timer runs.
"""

import argparse
import logging
import math
import os
import socket
import struct
import subprocess
import time
from pathlib import Path


SOCKET_NAME = "\0opencigan.release-wake.v1"
COOLDOWN = 300.0
COMMAND = ("systemctl", "--user", "start", "--no-block", "opencigan-release-watch.service")
TIMER_CHECK = ("systemctl", "--user", "is-active", "--quiet", "opencigan-release-watch.timer")
WATCH_CHECK = ("systemctl", "--user", "show", "-p", "ActiveState", "--value", "opencigan-release-watch.service")


class WakeGate:
    def __init__(self, sender_uid, start, clock=time.monotonic, state=None):
        self.sender_uid = sender_uid
        self.start = start
        self.clock = clock
        self.state = state
        self.pending_path = state.with_suffix(".pending") if state is not None else None
        self.next_start = self.load_cooldown()
        self.pending = self.pending_path is not None and self.pending_path.is_file()

    def load_cooldown(self):
        if self.state is None:
            return 0.0
        try:
            deadline = float(self.state.read_text(encoding="ascii"))
            if not math.isfinite(deadline) or not 0 <= deadline <= self.clock() + COOLDOWN:
                raise ValueError("invalid cooldown")
            return deadline
        except FileNotFoundError:
            return 0.0
        except (OSError, ValueError):
            return self.clock() + COOLDOWN

    def reserve(self, now):
        self.next_start = now + COOLDOWN
        if self.state is not None:
            temporary = self.state.with_suffix(".tmp")
            temporary.write_text(str(self.next_start), encoding="ascii")
            os.replace(temporary, self.state)

    def request(self, uid):
        if uid != self.sender_uid:
            return False
        # Do not acknowledge until a restart can recover the queued check.
        if not self.pending and self.pending_path is not None:
            self.pending_path.touch(mode=0o600)
        self.pending = True
        return True

    def tick(self):
        now = self.clock()
        if self.pending and now >= self.next_start:
            # Reserve before starting, even if systemctl fails.
            try:
                self.reserve(now)
            except OSError:
                logging.warning("Release check cooldown could not be stored; periodic timer remains available")
                return
            if self.start() == "busy":
                return
            self.pending = False
            if self.pending_path is not None:
                try:
                    self.pending_path.unlink(missing_ok=True)
                except OSError:
                    logging.warning("Could not clear the queued release check marker")


def start_watcher():
    try:
        timer = subprocess.run(TIMER_CHECK, timeout=10, stdout=subprocess.DEVNULL,
                               stderr=subprocess.DEVNULL)
        if timer.returncode != 0:
            return "disabled"
        watcher = subprocess.run(WATCH_CHECK, check=True, timeout=10, capture_output=True, text=True)
        if watcher.stdout.strip() not in ("inactive", "failed"):
            return "busy"
        subprocess.run(COMMAND, check=True, timeout=10,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError):
        logging.warning("Release check could not be requested; periodic timer remains available")
    else:
        logging.info("Release check requested")


def peer_uid(connection):
    credentials = struct.Struct("=iII")  # Linux struct ucred: pid, uid, gid.
    _, uid, _ = credentials.unpack(connection.getsockopt(
        socket.SOL_SOCKET, socket.SO_PEERCRED, credentials.size))
    return uid


def accept_signal(connection, gate):
    with connection:
        try:
            if gate.request(peer_uid(connection)):
                # One byte acknowledges delivery to the gate, not deployment.
                connection.setblocking(False)
                connection.sendall(b"1")
        except OSError:
            pass


def serve(sender_uid, state):
    gate = WakeGate(sender_uid, start_watcher, state=state)
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as listener:
        listener.bind(SOCKET_NAME)
        listener.listen(8)
        listener.settimeout(1)
        while True:
            try:
                connection, _ = listener.accept()
            except TimeoutError:
                pass
            else:
                accept_signal(connection, gate)
            gate.tick()


def signal(receiver_uid):
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as connection:
        connection.settimeout(3)
        connection.connect(SOCKET_NAME)
        if peer_uid(connection) != receiver_uid:
            raise RuntimeError("Unexpected release check receiver")
        if connection.recv(1) != b"1":
            raise RuntimeError("Release check signal was not accepted")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    subcommands = parser.add_subparsers(dest="action", required=True)
    server = subcommands.add_parser("serve")
    server.add_argument("--sender-user", required=True)
    server.add_argument("--state", required=True, type=Path)
    client = subcommands.add_parser("signal")
    client.add_argument("--receiver-user", required=True)
    args = parser.parse_args()
    import pwd

    if args.action == "signal":
        signal(pwd.getpwnam(args.receiver_user).pw_uid)
    else:
        logging.basicConfig(level=logging.INFO, format="%(message)s")
        serve(pwd.getpwnam(args.sender_user).pw_uid, args.state)


if __name__ == "__main__":
    main()
