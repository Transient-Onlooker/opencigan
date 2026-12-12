import hashlib
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import Mock, call, patch

from deploy.prepare_component import prepare
from deploy.timetable_probe import verify_week


class CandidateWeekTests(unittest.TestCase):
    def test_missing_current_week_probes_next_week_with_original_fields(self):
        fetch = Mock(side_effect=[RuntimeError("선택한 주의 시간표를 제공하지 않습니다"),
                                  {"schoolId": "1:A", "weekStart": "2026-12-14", "stale": False,
                                   "records": [{"originalSubject": None, "originalTeacher": None}]}])
        self.assertEqual(verify_week(fetch, "1:A", "2026-12-07", today=date(2026, 12, 12)), "2026-12-14")
        self.assertEqual(fetch.call_args_list, [call("1:A", "2026-12-07", include_original=True),
                                                call("1:A", "2026-12-14", include_original=True)])

    def test_no_retry_for_network_or_parser_failure(self):
        for message in ("upstream timeout", "Unable to parse Comcigan update data"):
            with self.subTest(message=message):
                fetch = Mock(side_effect=RuntimeError(message))
                with self.assertRaisesRegex(RuntimeError, message):
                    verify_week(fetch, "1:A", "2026-12-07", today=date(2026, 12, 12))
                fetch.assert_called_once()

    def test_next_week_must_also_pass_live_validation(self):
        fetch = Mock(side_effect=[RuntimeError("선택한 주의 시간표를 제공하지 않습니다"),
                                  {"schoolId": "1:A", "weekStart": "2026-12-07", "stale": False, "records": []}])
        with self.assertRaisesRegex(ValueError, "Invalid candidate timetable"):
            verify_week(fetch, "1:A", "2026-12-07", today=date(2026, 12, 12))


class PrepareComponentTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.release = self.root / "release"
        python = self.release / ".venv/bin/python"
        python.parent.mkdir(parents=True)
        python.touch()
        self.sha = "a" * 40
        self.content = b"verified\n"
        self.manifest = {"repo": "Transient-Onlooker/pycomcigan", "tag": "1.4.6", "version": "1.4.6",
                         "git_sha": self.sha, "origin": "upstream", "dependencies": {"pycryptodomex": ">=3.23,<4"},
                         "files": {"__init__.py": hashlib.sha256(self.content).hexdigest()}}

    @patch("deploy.prepare_component.load_release")
    def test_existing_component_is_not_overwritten(self, load):
        load.return_value = self.manifest
        destination = self.root / "components" / self.sha
        destination.mkdir(parents=True)
        (destination / "sentinel").write_text("keep")
        with self.assertRaisesRegex(ValueError, "already exists"):
            prepare("1.4.6", self.sha, destination.parent, self.release, "1:A", "2026-11-23")
        self.assertEqual((destination / "sentinel").read_text(), "keep")

    @patch("deploy.prepare_component.subprocess.check_output")
    @patch("deploy.prepare_component.run")
    @patch("deploy.prepare_component.load_release")
    def test_failed_live_check_never_publishes_component(self, load, run, output):
        load.return_value = self.manifest
        output.side_effect = [self.sha, RuntimeError("live check failed")]
        def fake_run(command, **kwargs):
            if command[0] == "git" and command[1] == "clone":
                package = Path(command[-1]) / "pycomcigan"
                package.mkdir(parents=True)
                (package / "__init__.py").write_bytes(self.content)
        run.side_effect = fake_run
        with self.assertRaisesRegex(RuntimeError, "live check failed"):
            prepare("1.4.6", self.sha, self.root / "components", self.release, "1:A", "2026-11-23")
        self.assertFalse((self.root / "components" / self.sha).exists())
        self.assertEqual(run.call_args.kwargs["env"]["SHUTTER_MAX_LOAD"], "0")
