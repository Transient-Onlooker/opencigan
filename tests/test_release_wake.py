import os
import socket
import subprocess
import unittest
from unittest.mock import Mock, patch

from deploy.release_wake import COOLDOWN, COMMAND, WakeGate, accept_signal, peer_uid, start_watcher


class ReleaseWakeTests(unittest.TestCase):
    def test_only_authorized_peer_can_request_and_repeated_requests_coalesce(self):
        now = [100.0]
        start = Mock()
        gate = WakeGate(2000, start, lambda: now[0])
        gate.request(2001)
        gate.tick()
        start.assert_not_called()
        gate.request(2000)
        gate.tick()
        start.assert_called_once_with()
        for _ in range(100):
            gate.request(2000)
            gate.tick()
        start.assert_called_once_with()
        now[0] += COOLDOWN
        gate.tick()
        self.assertEqual(start.call_count, 2)
        now[0] += COOLDOWN
        gate.tick()
        self.assertEqual(start.call_count, 2)

    def test_failed_start_is_bounded_and_cannot_change_command(self):
        now = [100.0]
        with patch("deploy.release_wake.subprocess.run", side_effect=subprocess.TimeoutExpired(COMMAND, 10)) as run:
            gate = WakeGate(2000, start_watcher, lambda: now[0])
            with self.assertLogs(level="WARNING"):
                gate.request(2000)
                gate.tick()
            gate.request(2000)
            gate.tick()
            run.assert_called_once_with(COMMAND, check=True, timeout=10,
                                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    @unittest.skipUnless(hasattr(socket, "SO_PEERCRED"), "requires Linux peer credentials")
    def test_peer_identity_comes_from_kernel(self):
        client, server = socket.socketpair(socket.AF_UNIX)
        with client, server:
            client.sendall(b"2000:arbitrary command")
            self.assertEqual(peer_uid(server), os.getuid())

    @unittest.skipUnless(hasattr(socket, "SO_PEERCRED"), "requires Linux peer credentials")
    def test_accepted_connection_acknowledges_and_unauthorized_connection_does_not(self):
        start = Mock()
        gate = WakeGate(os.getuid(), start)
        client, server = socket.socketpair(socket.AF_UNIX)
        with client:
            accept_signal(server, gate)
            self.assertEqual(client.recv(1), b"1")
        gate.tick()
        start.assert_called_once_with()

        gate = WakeGate(os.getuid() + 1, start)
        client, server = socket.socketpair(socket.AF_UNIX)
        with client:
            accept_signal(server, gate)
            self.assertEqual(client.recv(1), b"")
        gate.tick()
        start.assert_called_once_with()
