import hmac
import json
import logging
import os
import sqlite3
from datetime import date
from urllib.parse import parse_qs

from backend.http_core import json_response

LOGGER = logging.getLogger("opensigan.admin")


def _school_names(identifiers, current_cache, school_name_store_factory):
    cache_conflicts = set()
    if current_cache is not None:
        cached_names, cache_conflicts = current_cache.school_names(
            identifiers, with_conflicts=True
        )
    else:
        cached_names = {}
    stored_names = {}
    stored_conflicts = set()
    if school_name_store_factory is not None:
        try:
            school_name_store = school_name_store_factory()
            if school_name_store is not None:
                stored_names, stored_conflicts = school_name_store.names(
                    identifiers, with_conflicts=True
                )
        except Exception:
            LOGGER.warning("persistent school name lookup failed", exc_info=False)
            # Without the store we cannot know whether a cached ID is conflicted.
            return {}

    names = {}
    for datatype, school_ids in identifiers.items():
        for school_id in school_ids:
            key = (datatype, school_id)
            cached_name = cached_names.get(key)
            stored_name = stored_names.get(key)
            if (key in cache_conflicts or key in stored_conflicts
                    or (cached_name and stored_name and cached_name != stored_name)):
                names[key] = None
            else:
                names[key] = cached_name or stored_name
    return names


def access_log_admin(method, query_string, request_headers, headers, access_log_store, recorder,
                     current_cache=None, school_name_store_factory=None):
    if method not in ('GET', 'HEAD'):
        return json_response(405, headers, {"error": "지원하지 않는 메서드입니다", "code": "method_not_allowed"})
    token = os.environ.get('OPENCIGAN_ADMIN_TOKEN', '')
    supplied = (request_headers or {}).get('Authorization', '')
    if not token or not hmac.compare_digest(supplied.encode(), ('Bearer ' + token).encode()):
        headers['WWW-Authenticate'] = 'Bearer realm="Opencigan access logs"'
        return json_response(401, headers, {"error": "인증이 필요합니다", "code": "unauthorized"})
    try:
        values = parse_qs(query_string, keep_blank_values=True, max_num_fields=20)
        allowed = {'client_ip', 'school_id', 'grade', 'class', 'start_day', 'end_day', 'route', 'status', 'origin_class', 'cache_status', 'cursor', 'limit', 'format'}
        if set(values) - allowed or any(len(items) != 1 or len(items[0]) > 255 for items in values.values()):
            raise ValueError('조회 조건이 올바르지 않습니다')
        filters = {key: item[0] for key, item in values.items() if key not in ('cursor', 'limit', 'format') and item[0]}
        for key in ('start_day', 'end_day'):
            if key in filters and date.fromisoformat(filters[key]).isoformat() != filters[key]:
                raise ValueError('날짜를 확인하세요')
        if filters.get('start_day', '') > filters.get('end_day', '9999-12-31'):
            raise ValueError('날짜 범위를 확인하세요')
        for key, low, high in [('grade', 1, 6), ('class', 1, 99), ('status', 100, 599)]:
            if key in filters and (not filters[key].isdigit() or not low <= int(filters[key]) <= high):
                raise ValueError('숫자 조건을 확인하세요')
        cursor = values.get('cursor', [None])[0]
        if cursor is not None and (not cursor.isdigit() or int(cursor) <= 0):
            raise ValueError('커서를 확인하세요')
        if 'origin_class' in filters and filters['origin_class'] not in ('frontend', 'external', 'unknown'):
            raise ValueError('출처 조건을 확인하세요')
        limit = int(values.get('limit', ['50'])[0])
        if not 1 <= limit <= 100:
            raise ValueError('조회 건수는 1~100입니다')
        output = values.get('format', ['json'])[0]
        if output not in ('json', 'csv'):
            raise ValueError('형식을 확인하세요')
        store = access_log_store()
        if store is None:
            return json_response(503, headers, {"error": "접속 로그가 비활성화되어 있습니다", "code": "access_logs_disabled"})
        if output == 'csv':
            headers['Content-Type'] = 'text/csv; charset=utf-8'
            headers['Content-Disposition'] = 'attachment; filename="opencigan-access.csv"'
            return 200, headers, ('\ufeff' + store.export_csv(filters, limit=5000)).encode()
        result = store.query(filters, cursor=cursor, limit=limit)
        if current_cache is not None or school_name_store_factory is not None:
            identifiers = {}
            for item in result['items']:
                if item.get('datatype') in ('timetable', 'meals') and item.get('school_id'):
                    identifiers.setdefault(item['datatype'], set()).add(item['school_id'])
            names = _school_names(identifiers, current_cache, school_name_store_factory)
            for item in result['items']:
                item['school_name'] = names.get((item.get('datatype'), item.get('school_id')))
        result['dropped'] = recorder.dropped
        return 200, headers, json.dumps(result, ensure_ascii=False).encode()
    except (ValueError, TypeError):
        return json_response(400, headers, {"error": "조회 조건이 올바르지 않습니다", "code": "invalid_request"})
    except (OSError, sqlite3.Error):
        return json_response(503, headers, {"error": "접속 로그를 불러오지 못했습니다", "code": "access_logs_unavailable"})


def school_usage_admin(method, query_string, request_headers, headers, access_log_store,
                       current_cache=None, school_name_store_factory=None):
    if method not in ('GET', 'HEAD'):
        return json_response(405, headers, {"error": "지원하지 않는 메서드입니다", "code": "method_not_allowed"})
    token = os.environ.get('OPENCIGAN_ADMIN_TOKEN', '')
    supplied = (request_headers or {}).get('Authorization', '')
    if not token or not hmac.compare_digest(supplied.encode(), ('Bearer ' + token).encode()):
        headers['WWW-Authenticate'] = 'Bearer realm="Opencigan school usage"'
        return json_response(401, headers, {"error": "인증이 필요합니다", "code": "unauthorized"})
    try:
        values = parse_qs(query_string, keep_blank_values=True, max_num_fields=4)
        if set(values) - {'days', 'limit'} or any(len(items) != 1 for items in values.values()):
            raise ValueError('invalid query')
        days = int(values['days'][0]) if 'days' in values else None
        limit = int(values.get('limit', ['100'])[0])
        store = access_log_store()
        if store is None:
            return json_response(503, headers, {"error": "접속 로그가 비활성화되어 있습니다", "code": "access_logs_disabled"})
        if days is None:
            days = min(7, store.retention_days)
        result = store.school_usage(days, limit=limit)
        if current_cache is not None or school_name_store_factory is not None:
            identifiers = {}
            for item in result["items"]:
                identifiers.setdefault(item["datatype"], set()).add(item["school_id"])
            names = _school_names(identifiers, current_cache, school_name_store_factory)
            for item in result["items"]:
                item["school_name"] = names.get((item["datatype"], item["school_id"]))
        body = json.dumps(result, ensure_ascii=False).encode()
        headers['Content-Length'] = str(len(body))
        return 200, headers, body
    except (ValueError, TypeError):
        return json_response(400, headers, {"error": "조회 조건이 올바르지 않습니다", "code": "invalid_request"})
    except (OSError, sqlite3.Error):
        return json_response(503, headers, {"error": "접속 로그를 불러오지 못했습니다", "code": "access_logs_unavailable"})


def access_anomaly_review(method, query_string, request_headers, headers, access_log_store):
    def bad_request(message):
        return json_response(400, headers, {"error": message, "code": "invalid_request"})

    def unavailable():
        return json_response(503, headers, {"error": "접속 로그가 비활성화되어 있습니다", "code": "access_logs_disabled"})

    if method not in ("GET", "HEAD"):
        return json_response(405, headers, {"error": "지원하지 않는 메서드입니다", "code": "method_not_allowed"})

    token = os.environ.get("OPENCIGAN_ADMIN_TOKEN", "")
    supplied = (request_headers or {}).get("Authorization", "")
    if not token or not hmac.compare_digest(supplied.encode(), ("Bearer " + token).encode()):
        headers["WWW-Authenticate"] = 'Bearer realm="Opencigan access log anomalies"'
        return json_response(401, headers, {"error": "인증이 필요합니다", "code": "unauthorized"})

    try:
        values = parse_qs(query_string, keep_blank_values=True, max_num_fields=10)
        allowed = {"window_hours", "max_requests_per_ip", "max_error_ratio", "max_distinct_schools", "min_requests", "max_status_errors"}
        if set(values) - allowed or any(len(items) != 1 or len(items[0]) > 32 for items in values.values()):
            raise ValueError("invalid query")
        window_hours = int(values.get("window_hours", ["24"])[0])
        if not 1 <= window_hours <= 720:
            raise ValueError("invalid window")
        max_requests_per_ip = int(values.get("max_requests_per_ip", ["1000"])[0])
        if not 1 <= max_requests_per_ip <= 100000:
            raise ValueError("invalid volume threshold")
        max_error_ratio = float(values.get("max_error_ratio", ["0.5"])[0])
        if not 0 < max_error_ratio <= 1:
            raise ValueError("invalid error ratio")
        max_distinct_schools = int(values.get("max_distinct_schools", ["50"])[0])
        if not 1 <= max_distinct_schools <= 100000:
            raise ValueError("invalid school threshold")
        min_requests = int(values.get("min_requests", ["20"])[0])
        if not 0 <= min_requests <= 1000000:
            raise ValueError("invalid minimum")
        max_status_errors = int(values["max_status_errors"][0]) if "max_status_errors" in values else None
        if max_status_errors is not None and not 1 <= max_status_errors <= 100000:
            raise ValueError("invalid status threshold")
        store = access_log_store()
        if store is None:
            return unavailable()
        findings = store.review_anomalies(
            window_hours=window_hours, max_requests_per_ip=max_requests_per_ip,
            max_error_ratio=max_error_ratio, max_distinct_schools=max_distinct_schools,
            min_requests=min_requests, max_status_errors=max_status_errors,
        )
    except ValueError:
        return bad_request("숫자 형식이나 범위가 올바르지 않습니다")
    except (OSError, sqlite3.Error):
        return json_response(503, headers, {"error": "접속 로그를 불러오지 못했습니다", "code": "access_logs_unavailable"})
    thresholds = {"max_requests_per_ip": max_requests_per_ip, "max_error_ratio": max_error_ratio, "max_distinct_schools": max_distinct_schools, "min_requests": min_requests}
    if max_status_errors is not None:
        thresholds["max_status_errors"] = max_status_errors
    return json_response(200, headers, {"findings": findings, "window_hours": window_hours, "thresholds": thresholds})
