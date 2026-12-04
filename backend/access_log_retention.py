"""Remove expired access-log rows, including on days without requests."""

import os
import sqlite3
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path

from backend.access_logs import SEOUL


def purge(path, retention_days, today=None):
    if not 1 <= retention_days <= 90:
        raise ValueError("Invalid access-log retention")
    day = today or datetime.now(SEOUL).date()
    cutoff = (day - timedelta(days=retention_days - 1)).isoformat()
    uri = Path(path).absolute().as_uri() + "?mode=rw"
    with closing(sqlite3.connect(uri, uri=True, timeout=5)) as db:
        with db:
            db.execute("DELETE FROM access_logs WHERE day < ?", (cutoff,))


def main():
    path = os.environ.get("OPENCIGAN_ACCESS_LOG_DB", "").strip()
    if not path:
        raise SystemExit("Access-log database is not configured")
    purge(path, int(os.environ.get("OPENCIGAN_ACCESS_LOG_RETENTION_DAYS", "7")))
    print("Access-log retention completed")


if __name__ == "__main__":
    main()
