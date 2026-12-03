"""Persistent, ambiguity-aware school-name mappings."""

import re
import os
import sqlite3
import threading
import uuid
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path


MAX_ENTRIES = 10_000
NAME_TTL = timedelta(days=30)
CONFLICT_TTL = timedelta(days=90)
VALID_DATATYPES = frozenset(("timetable", "meals"))
_TIMETABLE_ID = re.compile(r"[0-9]+:[^:\x00-\x1f\x7f]{1,50}\Z")
_MEALS_ID = re.compile(r"[A-Z][0-9]{2}:[0-9]{7}\Z")
_CONTROL_CHARS = re.compile(r"[\x00-\x1f\x7f]")


class SchoolNameStore:
    """Store successful, validated upstream search observations in SQLite."""

    def __init__(self, path, *, read_only=False):
        self.path = str(path)
        self._memory_uri = None
        self._memory_anchor = None
        self._lock = threading.RLock()
        self._read_only = read_only
        if read_only:
            return
        if self.path == ":memory:":
            self._memory_uri = f"file:school-names-{uuid.uuid4().hex}?mode=memory&cache=shared"
            self._memory_anchor = sqlite3.connect(self._memory_uri, uri=True)
        else:
            Path(self.path).parent.mkdir(parents=True, exist_ok=True)
            try:
                descriptor = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            except FileExistsError:
                pass
            else:
                os.close(descriptor)
        with closing(self._connect()) as db:
            if self._memory_uri is None:
                db.execute("PRAGMA journal_mode=WAL")
            db.execute("""
                CREATE TABLE IF NOT EXISTS school_names (
                    datatype TEXT NOT NULL CHECK(datatype IN ('timetable', 'meals')),
                    school_id TEXT NOT NULL,
                    name TEXT,
                    ambiguous INTEGER NOT NULL CHECK(ambiguous IN (0, 1)),
                    observed_at TEXT NOT NULL,
                    PRIMARY KEY (datatype, school_id),
                    CHECK((ambiguous = 1 AND name IS NULL) OR
                          (ambiguous = 0 AND name IS NOT NULL))
                )
            """)
            db.execute("CREATE INDEX IF NOT EXISTS school_names_observed_at ON school_names(observed_at)")

    def _connect(self):
        if self._read_only:
            db = sqlite3.connect(Path(self.path).absolute().as_uri() + "?mode=ro", uri=True, timeout=10, isolation_level=None)
        elif self._memory_uri:
            db = sqlite3.connect(self._memory_uri, uri=True, timeout=10, isolation_level=None)
        else:
            db = sqlite3.connect(self.path, timeout=10, isolation_level=None)
        db.execute("PRAGMA busy_timeout=10000")
        return db

    def close(self):
        with self._lock:
            if self._memory_anchor is not None:
                self._memory_anchor.close()
                self._memory_anchor = None

    @staticmethod
    def _timestamp():
        return datetime.now(timezone.utc).isoformat()

    @staticmethod
    def _cutoff(now, ttl):
        return (now - ttl).isoformat()

    @staticmethod
    def _purge_expired(db, now):
        conflict_cutoff = SchoolNameStore._cutoff(now, CONFLICT_TTL)
        db.execute(
            "DELETE FROM school_names WHERE observed_at < ?",
            (conflict_cutoff,),
        )

    @staticmethod
    def _validate_datatype(datatype):
        if not isinstance(datatype, str) or datatype not in VALID_DATATYPES:
            raise ValueError("datatype must be 'timetable' or 'meals'")

    @staticmethod
    def _validate_school(datatype, school):
        if not isinstance(school, dict):
            raise ValueError("each school must be an object")
        school_id = school.get("id")
        name = school.get("name")
        id_pattern = _TIMETABLE_ID if datatype == "timetable" else _MEALS_ID
        if not isinstance(school_id, str) or not id_pattern.fullmatch(school_id):
            raise ValueError("school id is invalid for its datatype")
        if (not isinstance(name, str) or not name or name != name.strip()
                or len(name) > 50 or _CONTROL_CHARS.search(name)):
            raise ValueError("school name is invalid")
        if datatype == "timetable" and school_id.split(":", 1)[1] != name:
            raise ValueError("timetable school id and name do not match")
        return school_id, name

    def observe(self, datatype, schools):
        """Observe one successfully validated batch from the named source.

        Any disagreement for an ID makes it ambiguous until its observations
        expire. Later observations cannot overwrite or clear that state.
        """
        self._validate_datatype(datatype)
        if not isinstance(schools, (list, tuple)) or len(schools) > MAX_ENTRIES:
            raise ValueError("schools must be a bounded list or tuple")

        names_by_id = {}
        for school in schools:
            school_id, name = self._validate_school(datatype, school)
            names_by_id.setdefault(school_id, set()).add(name)

        observed_at = self._timestamp()
        now = datetime.fromisoformat(observed_at)
        with self._lock, closing(self._connect()) as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                self._purge_expired(db, now)
                existing_ids = {
                    row[0] for row in db.execute(
                        "SELECT school_id FROM school_names WHERE datatype=?", (datatype,)
                    )
                }
                additions = set(names_by_id) - existing_ids
                active_count = db.execute("SELECT COUNT(*) FROM school_names").fetchone()[0]
                if active_count + len(additions) > MAX_ENTRIES:
                    db.execute("COMMIT")
                    raise OverflowError("school name store capacity reached with unexpired entries")

                for school_id, names in names_by_id.items():
                    current = db.execute(
                        "SELECT name, ambiguous FROM school_names WHERE datatype=? AND school_id=?",
                        (datatype, school_id),
                    ).fetchone()
                    conflict = len(names) != 1
                    incoming_name = next(iter(names)) if not conflict else None
                    if current is None:
                        db.execute(
                            "INSERT INTO school_names(datatype, school_id, name, ambiguous, observed_at) "
                            "VALUES (?, ?, ?, ?, ?)",
                            (datatype, school_id, incoming_name, int(conflict), observed_at),
                        )
                    elif current[1] or conflict or current[0] != incoming_name:
                        db.execute(
                            "UPDATE school_names SET name=NULL, ambiguous=1, observed_at=? "
                            "WHERE datatype=? AND school_id=?",
                            (observed_at, datatype, school_id),
                        )
                    else:
                        db.execute(
                            "UPDATE school_names SET observed_at=? WHERE datatype=? AND school_id=?",
                            (observed_at, datatype, school_id),
                        )
                db.execute("COMMIT")
            except BaseException:
                if db.in_transaction:
                    db.execute("ROLLBACK")
                raise

    def names(self, identifiers, with_conflicts=False):
        """Return fresh names and, optionally, fresh ambiguity tombstones.

        The conflict set contains typed keys that callers must exclude from any
        other name source, including their process-local search cache.
        """
        if not isinstance(identifiers, dict):
            raise ValueError("identifiers must be a mapping")

        requested = {}
        for datatype, school_ids in identifiers.items():
            self._validate_datatype(datatype)
            if isinstance(school_ids, (str, bytes)):
                raise ValueError("school identifiers must be a collection")
            try:
                values = set(school_ids)
            except TypeError:
                raise ValueError("school identifiers must be iterable") from None
            id_pattern = _TIMETABLE_ID if datatype == "timetable" else _MEALS_ID
            if any(not isinstance(value, str) or not id_pattern.fullmatch(value) for value in values):
                raise ValueError("school id is invalid for its datatype")
            requested[datatype] = values
        if not requested or not any(requested.values()):
            return ({}, set()) if with_conflicts else {}

        now = datetime.now(timezone.utc)
        name_cutoff = self._cutoff(now, NAME_TTL)
        conflict_cutoff = self._cutoff(now, CONFLICT_TTL)
        result = {}
        conflicts = set()
        with self._lock, closing(self._connect()) as db:
            db.execute("BEGIN" if self._read_only else "BEGIN IMMEDIATE")
            try:
                if not self._read_only:
                    self._purge_expired(db, now)
                for datatype, school_ids in requested.items():
                    for school_id in school_ids:
                        row = db.execute(
                            "SELECT name, ambiguous, observed_at FROM school_names WHERE datatype=? AND school_id=? "
                            "AND observed_at>=?",
                            (datatype, school_id, conflict_cutoff),
                        ).fetchone()
                        if row is not None and row[1]:
                            conflicts.add((datatype, school_id))
                        elif row is not None and row[0] is not None and row[2] >= name_cutoff:
                            result[(datatype, school_id)] = row[0]
                        elif row is not None:
                            # Do not let a fresh cache bypass an older identity before
                            # the queued observation has checked for reassignment.
                            conflicts.add((datatype, school_id))
                db.execute("COMMIT")
            except BaseException:
                if db.in_transaction:
                    db.execute("ROLLBACK")
                raise
        return (result, conflicts) if with_conflicts else result
