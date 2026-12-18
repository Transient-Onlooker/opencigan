import os
import socket
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from deploy.release_wake import (
    COOLDOWN, COMMAND, TIMER_CHECK, WATCH_CHECK, WakeGate,
    accept_signal, peer_uid, signal, start_watcher,
)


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
        results = [subprocess.CompletedProcess(TIMER_CHECK, 0),
                   subprocess.CompletedProcess(WATCH_CHECK, 0, stdout="inactive\n"),
                   subprocess.TimeoutExpired(COMMAND, 10)]
        with patch("deploy.release_wake.subprocess.run", side_effect=results) as run:
            gate = WakeGate(2000, start_watcher, lambda: now[0])
            with self.assertLogs(level="WARNING"):
                gate.request(2000)
                gate.tick()
            gate.request(2000)
            gate.tick()
            self.assertEqual(run.call_count, 3)
            self.assertEqual(run.call_args.args, (COMMAND,))

    def test_cooldown_survives_restart(self):
        now = [100.0]
        start = Mock()
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory) / "cooldown"
            gate = WakeGate(2000, start, lambda: now[0], state)
            gate.request(2000)
            gate.tick()
            gate = WakeGate(2000, start, lambda: now[0], state)
            gate.request(2000)
            gate.tick()
            start.assert_called_once_with()
            now[0] += COOLDOWN
            gate.tick()
            self.assertEqual(start.call_count, 2)

    def test_queued_check_survives_restart_before_start_and_while_busy(self):
        now = [100.0]
        start = Mock(side_effect=["busy", None])
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory) / "cooldown"
            gate = WakeGate(2000, start, lambda: now[0], state)
            self.assertTrue(gate.request(2000))
            gate = WakeGate(2000, start, lambda: now[0], state)
            gate.tick()
            start.assert_called_once_with()

            gate = WakeGate(2000, start, lambda: now[0], state)
            gate.tick()
            start.assert_called_once_with()
            now[0] += COOLDOWN
            gate.tick()
            self.assertEqual(start.call_count, 2)

            gate = WakeGate(2000, start, lambda: now[0], state)
            now[0] += COOLDOWN
            gate.tick()
            self.assertEqual(start.call_count, 2)

    @unittest.skipUnless(hasattr(socket, "SO_PEERCRED"), "requires Linux peer credentials")
    def test_socket_does_not_acknowledge_when_pending_cannot_be_recorded(self):
        start = Mock()
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory) / "missing-parent" / "cooldown"
            gate = WakeGate(os.getuid(), start, state=state)
            client, server = socket.socketpair(socket.AF_UNIX)
            with client:
                accept_signal(server, gate)
                self.assertEqual(client.recv(1), b"")
            gate.tick()
        start.assert_not_called()

    def test_busy_watcher_retains_one_followup(self):
        now = [100.0]
        start = Mock(side_effect=["busy", None])
        gate = WakeGate(2000, start, lambda: now[0])
        gate.request(2000)
        gate.tick()
        start.assert_called_once_with()
        now[0] += COOLDOWN
        gate.tick()
        self.assertEqual(start.call_count, 2)
        now[0] += COOLDOWN
        gate.tick()
        self.assertEqual(start.call_count, 2)

    def test_stopped_timer_prevents_event_start(self):
        with patch("deploy.release_wake.subprocess.run", return_value=subprocess.CompletedProcess(TIMER_CHECK, 3)) as run:
            self.assertEqual(start_watcher(), "disabled")
            self.assertEqual(run.call_args.args, (TIMER_CHECK,))
            run.assert_called_once()

    def test_active_watcher_does_not_start_again(self):
        results = [subprocess.CompletedProcess(TIMER_CHECK, 0),
                   subprocess.CompletedProcess(WATCH_CHECK, 0, stdout="activating\n")]
        with patch("deploy.release_wake.subprocess.run", side_effect=results) as run:
            self.assertEqual(start_watcher(), "busy")
            self.assertEqual(run.call_count, 2)

    @unittest.skipUnless(hasattr(socket, "AF_UNIX"), "requires Unix domain sockets")
    def test_client_rejects_wrong_receiver(self):
        with patch("deploy.release_wake.socket.socket") as factory, patch("deploy.release_wake.peer_uid", return_value=999):
            connection = factory.return_value.__enter__.return_value
            with self.assertRaisesRegex(RuntimeError, "Unexpected release check receiver"):
                signal(2000)
            connection.recv.assert_not_called()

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
