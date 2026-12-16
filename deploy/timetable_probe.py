"""Fresh timetable gate for the candidate parser."""
from datetime import date, datetime, timedelta, timezone


def verify_week(fetch, school, week, *, today=None):
    if today is None:
        today = datetime.now(timezone(timedelta(hours=9))).date()
    start = date.fromisoformat(week)
    current = today - timedelta(days=today.weekday())
    try:
        result = fetch(school, week, include_original=True)
    except RuntimeError as exc:
        # The running backend may predate this probe. Match its exact
        # unavailable-week error; all other upstream failures stay fatal.
        if start != current or str(exc) != "선택한 주의 시간표를 제공하지 않습니다":
            raise
        week = (current + timedelta(days=7)).isoformat()
        result = fetch(school, week, include_original=True)
    records = result.get("records")
    if (result.get("schoolId") != school or result.get("weekStart") != week
            or result.get("stale") is not False or not isinstance(records, list)
            or not all("originalSubject" in row and "originalTeacher" in row for row in records)):
        raise ValueError("Invalid candidate timetable")
    return week
