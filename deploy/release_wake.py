"""Request a verified release check over a local, credential-checked socket.

The publisher sends no release data or command. The existing watcher discovers
and verifies releases independently, including when the fallback timer runs.
"""

import argparse
import logging
import socket
import struct
import subprocess
import time


SOCKET_NAME = "\0opencigan.release-wake.v1"
COOLDOWN = 300.0
COMMAND = ("systemctl", "--user", "start", "--no-block", "opencigan-release-watch.service")


class WakeGate:
    def __init__(self, sender_uid, start, clock=time.monotonic):
        self.sender_uid = sender_uid
        self.start = start
        self.clock = clock
        self.next_start = 0.0
        self.pending = False

    def request(self, uid):
        if uid == self.sender_uid:
            self.pending = True
            return True
        return False

    def tick(self):
        now = self.clock()
        if self.pending and now >= self.next_start:
            self.pending = False
            # Reserve before starting, even if systemctl fails.
            self.next_start = now + COOLDOWN
            self.start()


def start_watcher():
    try:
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


def serve(sender_uid):
    gate = WakeGate(sender_uid, start_watcher)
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


def signal():
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as connection:
        connection.settimeout(3)
        connection.connect(SOCKET_NAME)
        if connection.recv(1) != b"1":
            raise RuntimeError("Release check signal was not accepted")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    subcommands = parser.add_subparsers(dest="action", required=True)
    server = subcommands.add_parser("serve")
    server.add_argument("--sender-user", required=True)
    subcommands.add_parser("signal")
    args = parser.parse_args()
    if args.action == "signal":
        signal()
    else:
        import pwd

        logging.basicConfig(level=logging.INFO, format="%(message)s")
        serve(pwd.getpwnam(args.sender_user).pw_uid)


if __name__ == "__main__":
    main()
