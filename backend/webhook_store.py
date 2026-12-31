"""SQLite subscription and delivery queue; not exposed until connected to the API."""

import hashlib
import json
import os
import re
import secrets
import sqlite3
import time
from contextlib import closing
from datetime import date as date_type, datetime, timedelta, timezone

from backend.webhook_delivery import validate_destination
from backend.webhook_templates import render_template


class SubscriptionLimitError(Exception):
    pass


MAX_PENDING_PER_SUBSCRIPTION = 1000
MAX_DELIVERY_RECORDS = 50000
MAX_DELIVERY_PAYLOAD_BYTES = 16 * 1024 * 1024
MAX_SUBSCRIPTIONS = 500
MAX_DELIVERY_ATTEMPTS = 6
DELIVERY_RETENTION_SECONDS = 30 * 24 * 60 * 60


def delivery_capacity_available(db):
    return db.execute("SELECT COUNT(*) FROM webhook_deliveries").fetchone()[0] < MAX_DELIVERY_RECORDS


def delivery_payload_capacity_available(db, body_size, transaction_bytes=None):
    if transaction_bytes is not None and transaction_bytes:
        stored_bytes = transaction_bytes[0]
    else:
        stored_bytes = db.execute("SELECT COALESCE(SUM(length(body)), 0) FROM webhook_deliveries").fetchone()[0]
        if transaction_bytes is not None:
            transaction_bytes.append(stored_bytes)
    return stored_bytes + body_size <= MAX_DELIVERY_PAYLOAD_BYTES


def validate_filters(filters):
    if not isinstance(filters, dict) or set(filters) - {"subject", "teacher", "weekday", "period", "type", "quietHours"}:
        raise ValueError("invalid filters")
    for key, value in filters.items():
        if key in ("subject", "teacher"):
            if not isinstance(value, str) or not value.strip() or len(value) > 50:
                raise ValueError("invalid filter")
        elif key in ("weekday", "period"):
            if type(value) is not int or not 1 <= value <= (5 if key == "weekday" else 20):
                raise ValueError("invalid filter")
        elif key == "quietHours":
            if (not isinstance(value, dict) or set(value) != {"start", "end"}
                    or any(not isinstance(value[k], str) or not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", value[k]) for k in ("start", "end"))
                    or value["start"] == value["end"]):
                raise ValueError("invalid quiet hours")
        elif value not in ("added", "deleted", "changed"):
            raise ValueError("invalid filter")
    return filters


def quiet_until(now, quiet_hours):
    if not quiet_hours:
        return None
    local = datetime.fromtimestamp(now, timezone(timedelta(hours=9)))
    current = local.hour * 60 + local.minute
    start = int(quiet_hours["start"][:2]) * 60 + int(quiet_hours["start"][3:])
    end = int(quiet_hours["end"][:2]) * 60 + int(quiet_hours["end"][3:])
    if not (start <= current < end if start < end else current >= start or current < end):
        return None
    target = local.replace(hour=end // 60, minute=end % 60, second=0, microsecond=0)
    if start > end and current >= start:
        target += timedelta(days=1)
    return target.timestamp()


def enqueue_observed_change(db, school, grade, classroom, date, period, kind, before, after, change_id, now, transaction_bytes=None):
    columns = {row["name"] for row in db.execute("PRAGMA table_info(webhook_subscriptions)")}
    template_column = "template_json" if "template_json" in columns else "NULL"
    subscriptions = db.execute(f"SELECT id, provider, filters_json, {template_column} AS template_json "
                               "FROM webhook_subscriptions WHERE school=? AND grade=? AND classroom=?",
                              (school, grade, classroom)).fetchall()
    if not subscriptions:
        return

    def lesson(value):
        if value is None:
            return "없음"
        return " · ".join(part for part in (value.get("subject"), value.get("teacher")) if part) or "정보 없음"

    values = {"school": school.split(":", 1)[-1], "grade": grade, "classroom": classroom,
              "date": date, "period": period, "type": kind,
              "before": lesson(before), "after": lesson(after)}
    text = f"{values['school']} {grade}학년 {classroom}반 · {date} {period}교시 ({kind})\n{lesson(before)} → {lesson(after)}"
    # Google Chat interprets angle-bracket tokens as mentions; Discord disables all mentions explicitly.
    safe_text = text.replace("<", "＜").replace(">", "＞")[:1800]
    scheduled = (os.environ.get("OPENCIGAN_SCHEDULER_ENABLED") == "1" and
                 db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='scheduled_settings'").fetchone() is not None)
    for subscription in subscriptions:
        if scheduled:
            setting = db.execute("SELECT mode FROM scheduled_settings WHERE subscription_id=? AND active=1",
                                 (subscription["id"],)).fetchone()
            if setting and setting["mode"] != "immediate":
                continue
        filters = json.loads(subscription["filters_json"])
        if any(filters.get(key) is not None and filters[key] != value for key, value in
               (("period", period), ("type", kind), ("weekday", date_type.fromisoformat(date).isoweekday()))):
            continue
        if any(filters.get(key) and not any(filters[key] in (value or {}).get(key, "") for value in (before, after))
               for key in ("subject", "teacher")):
            continue
        event_id = f"change_{change_id}"
        if db.execute("SELECT 1 FROM webhook_deliveries WHERE subscription_id=? AND event_id=?", (subscription["id"], event_id)).fetchone():
            continue
        raw_template = subscription["template_json"]
        template = json.loads(raw_template) if isinstance(raw_template, str) and raw_template else None
        if template:
            try:
                payload = render_template(subscription["provider"], template["template"], values,
                                          discord_embed=template["discordEmbed"])
            except ValueError:
                payload = {"content": safe_text, "allowed_mentions": {"parse": []}} if subscription["provider"] == "discord" else {"text": safe_text}
        else:
            payload = {"content": safe_text, "allowed_mentions": {"parse": []}} if subscription["provider"] == "discord" else {"text": safe_text}
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        pending = db.execute("SELECT COUNT(*) FROM webhook_deliveries WHERE subscription_id=? AND state IN ('pending', 'leased')", (subscription["id"],)).fetchone()[0]
        if (pending >= MAX_PENDING_PER_SUBSCRIPTION or not delivery_capacity_available(db)
                or not delivery_payload_capacity_available(db, len(body), transaction_bytes)):
            db.execute("UPDATE webhook_subscriptions SET dropped_events=dropped_events+1 WHERE id=?", (subscription["id"],))
            continue
        inserted = db.execute("INSERT OR IGNORE INTO webhook_deliveries(subscription_id, event_id, body, next_at) VALUES (?, ?, ?, ?)",
                              (subscription["id"], event_id, body, now)).rowcount
        if inserted and transaction_bytes is not None:
            transaction_bytes[0] += len(body)


class WebhookStore:
    def __init__(self, path):
        self.path = str(path)
        if self.path == ":memory:":
            raise ValueError("webhook queue requires a persistent database")
        try:
            fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        except FileExistsError:
            pass
        else:
            os.close(fd)
        with closing(self._connect()) as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS webhook_subscriptions (
                    id TEXT PRIMARY KEY, token_hash TEXT NOT NULL, school TEXT NOT NULL,
                    grade INTEGER NOT NULL, classroom INTEGER NOT NULL, destination TEXT NOT NULL,
                    provider TEXT NOT NULL, signing_secret BLOB NOT NULL
                );
                CREATE TABLE IF NOT EXISTS webhook_deliveries (
                    id INTEGER PRIMARY KEY, subscription_id TEXT NOT NULL REFERENCES webhook_subscriptions(id) ON DELETE CASCADE,
                    event_id TEXT NOT NULL, body BLOB NOT NULL, state TEXT NOT NULL DEFAULT 'pending',
                    attempts INTEGER NOT NULL DEFAULT 0, next_at REAL NOT NULL,
                    lease_token TEXT, lease_until REAL, last_status INTEGER,
                    UNIQUE(subscription_id, event_id)
                );
                CREATE INDEX IF NOT EXISTS webhook_ready ON webhook_deliveries(state, next_at, lease_until);
                CREATE INDEX IF NOT EXISTS webhook_subscription_state ON webhook_deliveries(subscription_id, state);
            """)
            db.execute("BEGIN IMMEDIATE")
            try:
                columns = {row["name"] for row in db.execute("PRAGMA table_info(webhook_subscriptions)")}
                if "dropped_events" not in columns:
                    db.execute("ALTER TABLE webhook_subscriptions ADD COLUMN dropped_events INTEGER NOT NULL DEFAULT 0")
                if "last_test_at" not in columns:
                    db.execute("ALTER TABLE webhook_subscriptions ADD COLUMN last_test_at REAL")
                if "filters_json" not in columns:
                    db.execute("ALTER TABLE webhook_subscriptions ADD COLUMN filters_json TEXT NOT NULL DEFAULT '{}' ")
                if "template_json" not in columns:
                    db.execute("ALTER TABLE webhook_subscriptions ADD COLUMN template_json TEXT")
                db.execute("COMMIT")
            except BaseException:
                db.execute("ROLLBACK")
                raise

    def _connect(self):
        db = sqlite3.connect(self.path, timeout=10, isolation_level=None)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        return db

    @staticmethod
    def _token_hash(token):
        if not isinstance(token, str) or not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
            return ""
        return hashlib.sha256(token.encode("ascii")).hexdigest()

    def create(self, school, grade, classroom, destination):
        provider = validate_destination(destination)
        if not isinstance(school, str) or not re.fullmatch(r"[0-9]+:[^:\x00-\x1f\x7f]{1,50}", school):
            raise ValueError("invalid school")
        if type(grade) is not int or not 1 <= grade <= 6 or type(classroom) is not int or not 1 <= classroom <= 99:
            raise ValueError("invalid class")
        identifier, token = secrets.token_urlsafe(18), secrets.token_urlsafe(32)
        with closing(self._connect()) as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                if db.execute("SELECT COUNT(*) FROM webhook_subscriptions").fetchone()[0] >= MAX_SUBSCRIPTIONS:
                    raise SubscriptionLimitError()
                db.execute("INSERT INTO webhook_subscriptions(id, token_hash, school, grade, classroom, destination, provider, signing_secret) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                           (identifier, self._token_hash(token), school, grade, classroom, destination, provider, secrets.token_bytes(32)))
                db.execute("COMMIT")
            except BaseException:
                db.execute("ROLLBACK")
                raise
        return {"id": identifier, "token": token, "provider": provider}

    def get(self, identifier, token):
        with closing(self._connect()) as db:
            row = db.execute("SELECT id, school, grade, classroom, provider, dropped_events, filters_json FROM webhook_subscriptions WHERE id=? AND token_hash=?",
                             (identifier, self._token_hash(token))).fetchone()
        if not row:
            return None
        result = dict(row)
        result["filters"] = json.loads(result.pop("filters_json"))
        return result

    def rotate(self, identifier, token, new_token):
        new_hash = self._token_hash(new_token)
        if not new_hash or new_hash == self._token_hash(token):
            raise ValueError("invalid new token")
        with closing(self._connect()) as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                updated = db.execute("UPDATE webhook_subscriptions SET token_hash=? WHERE id=? AND token_hash=?",
                                     (new_hash, identifier, self._token_hash(token))).rowcount == 1
                db.execute("COMMIT")
                return {"rotated": True} if updated else None
            except BaseException:
                db.execute("ROLLBACK")
                raise

    def update_filters(self, identifier, token, filters):
        validate_filters(filters)
        with closing(self._connect()) as db:
            return db.execute("UPDATE webhook_subscriptions SET filters_json=? WHERE id=? AND token_hash=?",
                              (json.dumps(filters, ensure_ascii=False), identifier, self._token_hash(token))).rowcount == 1

    def update_destination(self, identifier, token, destination):
        provider = validate_destination(destination)
        with closing(self._connect()) as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                row = db.execute("SELECT provider FROM webhook_subscriptions WHERE id=? AND token_hash=?",
                                 (identifier, self._token_hash(token))).fetchone()
                if row is None:
                    db.execute("COMMIT")
                    return False
                if row["provider"] != provider:
                    raise ValueError("provider cannot be changed")
                db.execute("UPDATE webhook_subscriptions SET destination=? WHERE id=?", (destination, identifier))
                db.execute("COMMIT")
                return True
            except BaseException:
                db.execute("ROLLBACK")
                raise

    def get_template(self, identifier, token):
        with closing(self._connect()) as db:
            row = db.execute("SELECT provider, template_json FROM webhook_subscriptions WHERE id=? AND token_hash=?",
                             (identifier, self._token_hash(token))).fetchone()
        if row is None:
            return None
        if row["template_json"] is None:
            return {"template": None, "discordEmbed": False, "provider": row["provider"]}
        return {**json.loads(row["template_json"]), "provider": row["provider"]}

    def update_template(self, identifier, token, template, discord_embed=False):
        if type(discord_embed) is not bool:
            raise ValueError("invalid format")
        stored = {"template": template, "discordEmbed": discord_embed}
        with closing(self._connect()) as db:
            row = db.execute("SELECT provider FROM webhook_subscriptions WHERE id=? AND token_hash=?",
                             (identifier, self._token_hash(token))).fetchone()
            if row is None:
                return None
            render_template(row["provider"], template,
                            {key: "sample" for key in ("school", "grade", "classroom", "date", "period", "type", "before", "after")},
                            discord_embed=discord_embed)
            updated = db.execute("UPDATE webhook_subscriptions SET template_json=? WHERE id=? AND token_hash=?",
                                 (json.dumps(stored, ensure_ascii=False), identifier, self._token_hash(token))).rowcount
            if updated != 1:
                return None
        return {**stored, "provider": row["provider"]}

    def reset_template(self, identifier, token):
        with closing(self._connect()) as db:
            return db.execute("UPDATE webhook_subscriptions SET template_json=NULL WHERE id=? AND token_hash=?",
                              (identifier, self._token_hash(token))).rowcount == 1

    def preview_template(self, identifier, token, template, discord_embed=False, *, subject=None):
        if type(discord_embed) is not bool:
            raise ValueError("invalid format")
        if subject is not None and (not isinstance(subject, str) or not subject.strip() or len(subject) > 50
                                    or any(ord(char) < 32 or ord(char) == 127 for char in subject)):
            raise ValueError("invalid subject")
        with closing(self._connect()) as db:
            row = db.execute("SELECT provider, school, grade, classroom FROM webhook_subscriptions WHERE id=? AND token_hash=?",
                             (identifier, self._token_hash(token))).fetchone()
        if row is None:
            return None
        values = {"school": row["school"].split(":", 1)[-1], "grade": row["grade"],
                  "classroom": row["classroom"], "date": "2026-01-15", "period": 1,
                  "type": "changed", "before": "수학 · 김교사", "after": "과학 · 이교사"}
        if subject is not None:
            values.update({"period": "1, 3", "type": "수업 준비", "before": "",
                           "after": f"{subject.strip()} · 1교시, 3교시"})
        return render_template(row["provider"], template, values, discord_embed=discord_embed)

    def delete(self, identifier, token):
        with closing(self._connect()) as db:
            return db.execute("DELETE FROM webhook_subscriptions WHERE id=? AND token_hash=?", (identifier, self._token_hash(token))).rowcount == 1

    def deliveries(self, identifier, token):
        with closing(self._connect()) as db:
            if not db.execute("SELECT 1 FROM webhook_subscriptions WHERE id=? AND token_hash=?", (identifier, self._token_hash(token))).fetchone():
                return None
            rows = db.execute("""SELECT event_id, state, attempts, next_at, last_status FROM webhook_deliveries
                                 WHERE subscription_id=? ORDER BY id DESC LIMIT 50""", (identifier,)).fetchall()
        return [dict(row) for row in rows]

    def enqueue_test(self, identifier, token, now=None, *, template=None, discord_embed=False, subject=None):
        if template is None:
            if subject is not None or discord_embed is not False:
                raise ValueError('invalid test template')
            custom_payload = None
        else:
            if subject is None:
                raise ValueError('subject required')
            custom_payload = self.preview_template(identifier, token, template, discord_embed, subject=subject)
            if custom_payload is None:
                return None
            if 'content' in custom_payload:
                custom_payload['content'] = '[테스트] ' + custom_payload['content']
            elif 'text' in custom_payload:
                custom_payload['text'] = '[테스트] ' + custom_payload['text']
            else:
                custom_payload['embeds'][0]['description'] = '[테스트] ' + custom_payload['embeds'][0]['description']
        now = time.time() if now is None else now
        with closing(self._connect()) as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                row = db.execute("SELECT provider, last_test_at FROM webhook_subscriptions WHERE id=? AND token_hash=?",
                                 (identifier, self._token_hash(token))).fetchone()
                if not row:
                    db.execute("COMMIT")
                    return None
                recent = row["last_test_at"] is not None and row["last_test_at"] > now - 60
                pending = db.execute("SELECT COUNT(*) FROM webhook_deliveries WHERE subscription_id=? AND state IN ('pending', 'leased')", (identifier,)).fetchone()[0]
                if recent:
                    db.execute("COMMIT")
                    return False
                event_id = "test_" + secrets.token_urlsafe(18)
                text = "OpenCigan 테스트 알림입니다. 이 메시지는 시간표 변경이 아닙니다."
                payload = custom_payload if custom_payload is not None else ({"content": text, "allowed_mentions": {"parse": []}} if row["provider"] == "discord" else {"text": text})
                body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
                if (pending >= MAX_PENDING_PER_SUBSCRIPTION or not delivery_capacity_available(db)
                        or not delivery_payload_capacity_available(db, len(body))):
                    db.execute("COMMIT")
                    return False
                db.execute("INSERT INTO webhook_deliveries(subscription_id, event_id, body, next_at) VALUES (?, ?, ?, ?)", (identifier, event_id, body, now))
                db.execute("UPDATE webhook_subscriptions SET last_test_at=? WHERE id=?", (now, identifier))
                db.execute("COMMIT")
                return event_id
            except BaseException:
                db.execute("ROLLBACK")
                raise

    def enqueue(self, identifier, event_id, body, now=None):
        if not isinstance(event_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", event_id):
            raise ValueError("invalid event ID")
        if not isinstance(body, bytes) or not body or len(body) > 65536:
            raise ValueError("invalid body")
        try:
            json.loads(body)
        except (ValueError, UnicodeDecodeError):
            raise ValueError("invalid JSON body") from None
        with closing(self._connect()) as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                existing = db.execute("SELECT 1 FROM webhook_deliveries WHERE subscription_id=? AND event_id=?",
                                      (identifier, event_id)).fetchone()
                if existing:
                    db.execute("COMMIT")
                    return False
                if (db.execute("SELECT COUNT(*) FROM webhook_deliveries WHERE subscription_id=? AND state IN ('pending', 'leased')", (identifier,)).fetchone()[0] >= MAX_PENDING_PER_SUBSCRIPTION
                        or not delivery_capacity_available(db)
                        or not delivery_payload_capacity_available(db, len(body))):
                    db.execute("COMMIT")
                    return False
                inserted = db.execute("INSERT OR IGNORE INTO webhook_deliveries(subscription_id, event_id, body, next_at) VALUES (?, ?, ?, ?)",
                                      (identifier, event_id, body, time.time() if now is None else now)).rowcount == 1
                db.execute("COMMIT")
                return inserted
            except BaseException:
                db.execute("ROLLBACK")
                raise

    def claim(self, now=None, lease_seconds=60):
        now = time.time() if now is None else now
        lease_token = secrets.token_urlsafe(18)
        with closing(self._connect()) as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                db.execute("DELETE FROM webhook_deliveries WHERE state IN ('delivered', 'failed', 'canceled') AND next_at<?", (now - DELIVERY_RETENTION_SECONDS,))
                db.execute("UPDATE webhook_deliveries SET state='failed', next_at=?, lease_token=NULL, lease_until=NULL WHERE state='leased' AND lease_until<=? AND attempts>=?", (now, now, MAX_DELIVERY_ATTEMPTS))
                today = datetime.fromtimestamp(now, timezone(timedelta(hours=9))).date().isoformat()
                for table, mode_filter in (("scheduled_occurrences", " AND o.mode='subject_prep'"),
                                           ("scheduled_subject_occurrences", "")):
                    if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone():
                        db.execute(f"""UPDATE webhook_deliveries SET state='canceled', next_at=?, lease_token=NULL, lease_until=NULL
                            WHERE state IN ('pending', 'leased') AND EXISTS (
                                SELECT 1 FROM {table} o WHERE o.subscription_id=webhook_deliveries.subscription_id
                                AND o.event_id=webhook_deliveries.event_id AND o.scheduled_date<?{mode_filter})""", (now, today))
                while True:
                    row = db.execute("""SELECT d.id, d.event_id, d.body, d.attempts, s.destination, s.signing_secret, s.filters_json
                        FROM webhook_deliveries d JOIN webhook_subscriptions s ON s.id=d.subscription_id
                        WHERE (d.state='pending' AND d.next_at<=?) OR (d.state='leased' AND d.lease_until<=?)
                        ORDER BY d.next_at, d.id LIMIT 1""", (now, now)).fetchone()
                    if not row:
                        break
                    resume_at = None if row["event_id"].startswith("test_") else quiet_until(now, json.loads(row["filters_json"]).get("quietHours"))
                    if resume_at is None:
                        break
                    db.execute("UPDATE webhook_deliveries SET state='pending', next_at=?, lease_token=NULL, lease_until=NULL WHERE id=?", (resume_at, row["id"]))
                if row:
                    db.execute("UPDATE webhook_deliveries SET state='leased', attempts=attempts+1, lease_token=?, lease_until=? WHERE id=?",
                               (lease_token, now + lease_seconds, row["id"]))
                db.execute("COMMIT")
            except BaseException:
                db.execute("ROLLBACK")
                raise
        return {**dict(row), "leaseToken": lease_token, "attempt": row["attempts"] + 1} if row else None

    def finish(self, delivery_id, lease_token, result, now=None, max_attempts=MAX_DELIVERY_ATTEMPTS):
        now = time.time() if now is None else now
        with closing(self._connect()) as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                row = db.execute("SELECT attempts FROM webhook_deliveries WHERE id=? AND state='leased' AND lease_token=?", (delivery_id, lease_token)).fetchone()
                if not row:
                    db.execute("COMMIT")
                    return False
                if result["delivered"]:
                    state, next_at = "delivered", now
                elif result["retryable"] and row["attempts"] < max_attempts:
                    delay = min(3600, max(2 ** row["attempts"] * 15, result.get("retryAfter") or 0))
                    state, next_at = "pending", now + delay
                else:
                    state, next_at = "failed", now
                db.execute("UPDATE webhook_deliveries SET state=?, next_at=?, last_status=?, lease_token=NULL, lease_until=NULL WHERE id=?",
                           (state, next_at, result.get("status"), delivery_id))
                db.execute("COMMIT")
                return True
            except BaseException:
                db.execute("ROLLBACK")
                raise
