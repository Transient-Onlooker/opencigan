import unittest

from backend.scheduled_store import ScheduledStore


class ScheduledSubjectOptionsTests(unittest.TestCase):
    def test_subject_options_preserve_explicit_schedule_and_default_message(self):
        options = [
            {"subject": "체육", "time": "07:30", "message": "{period}교시 준비"},
            {"subject": "음악", "time": "08:00", "message": None},
        ]
        self.assertEqual(ScheduledStore._validate_subject_options(["체육", "음악"], options), options)

    def test_rejects_mismatched_subjects_invalid_times_and_templates(self):
        for option in (
            {"subject": "음악", "time": "07:30", "message": None},
            {"subject": "체육", "time": "25:00", "message": None},
            {"subject": "체육", "time": "07:30", "message": "{unknown}"},
            {"subject": "체육", "time": "07:30", "message": ""},
            {"subject": "체육", "time": "07:30", "message": None, "extra": True},
        ):
            with self.subTest(option=option), self.assertRaises(ValueError):
                ScheduledStore._validate_subject_options(["체육"], [option])
        with self.assertRaises(ValueError):
            ScheduledStore._validate_subject_options(["체육"], [])


if __name__ == "__main__":
    unittest.main()
