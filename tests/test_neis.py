import asyncio
import json
import socket
import threading
import time
import unittest
from types import SimpleNamespace
from unittest.mock import patch
from datetime import date
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlsplit

from backend.neis import (
    Meal,
    NEISAPIError,
    NEISClient,
    NEISNetworkError,
    NEISResponseError,
    School,
)


def response(endpoint, rows, count=None):
    return json.dumps({endpoint: [
        {"head": [{"list_total_count": len(rows) if count is None else count},
                  {"RESULT": {"CODE": "INFO-000", "MESSAGE": "정상"}}]},
        {"row": rows},
    ]}, ensure_ascii=False).encode("utf-8")


class NEISTests(unittest.TestCase):
    def test_async_pagination_uses_one_shared_deadline(self):
        calls = []
        first_rows = [{"ATPT_OFCDC_SC_CODE": "A10", "SD_SCHUL_CODE": f"{i:07d}",
                       "SCHUL_NM": "School"} for i in range(1000)]
        pages = [response("schoolInfo", first_rows, count=1001),
                 response("schoolInfo", [{"ATPT_OFCDC_SC_CODE": "A10", "SD_SCHUL_CODE": "0001001",
                                           "SCHUL_NM": "School"}], count=1001)]

        async def fetch_page(url, timeout, deadline):
            calls.append((parse_qs(urlsplit(url).query), timeout, deadline))
            return pages.pop(0)

        client = NEISClient("key")
        with patch("backend.neis.time", SimpleNamespace(monotonic=lambda: 50.0)):
            result = asyncio.run(client.search_schools_async("School", fetch_page))
        self.assertEqual(len(result), 1001)
        self.assertEqual([call[0]["pIndex"] for call in calls], [["1"], ["2"]])
        self.assertEqual(calls[0][2], calls[1][2])
        self.assertEqual(calls[0][2], 62.0)

    def test_async_pagination_stops_before_starting_page_after_deadline(self):
        from backend import neis
        clock = [100.0]
        calls = []
        async def fetch_page(url, timeout, deadline):
            calls.append(deadline)
            clock[0] += 13
            return response("schoolInfo", [{"ATPT_OFCDC_SC_CODE": "A10", "SD_SCHUL_CODE": "0000001",
                                             "SCHUL_NM": "School"}], count=2)
        with patch("backend.neis.time", SimpleNamespace(monotonic=lambda: clock[0])):
            with self.assertRaises(NEISNetworkError):
                asyncio.run(NEISClient("key").search_schools_async("School", fetch_page))
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0], 112.0)

    def test_async_page_rejects_response_if_parsing_exceeds_deadline(self):
        clock = [100.0]
        async def fetch_page(url, timeout, deadline):
            return b"{}"
        def slow_parse(*_args, **_kwargs):
            clock[0] += 13
            return [], 0
        with patch("backend.neis.time", SimpleNamespace(monotonic=lambda: clock[0])), \
                patch.object(NEISClient, "_request", side_effect=slow_parse):
            with self.assertRaises(NEISNetworkError):
                asyncio.run(NEISClient("key").search_schools_async("School", fetch_page))

    def test_slow_response_body_is_interrupted_at_deadline(self):
        from backend import neis
        receiver, sender = socket.socketpair()
        self.addCleanup(receiver.close)
        self.addCleanup(sender.close)
        class SlowResponse:
            fp = SimpleNamespace(raw=SimpleNamespace(_sock=receiver))
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def read(self, size):
                data = bytearray()
                while True:
                    chunk = receiver.recv(1)
                    if not chunk:
                        return bytes(data)
                    data.extend(chunk)
        stop = threading.Event()
        def drip():
            while not stop.wait(0.02):
                try:
                    sender.sendall(b"x")
                except OSError:
                    return
        thread = threading.Thread(target=drip, daemon=True)
        thread.start()
        token = neis._deadline.set(time.monotonic() + 0.15)
        try:
            with patch("backend.neis.build_opener") as opener:
                opener.return_value.open.return_value = SlowResponse()
                with self.assertRaises(TimeoutError):
                    neis._transport("https://example.invalid", 1)
        finally:
            neis._deadline.reset(token)
            stop.set()
            thread.join(timeout=1)

    def test_paginated_requests_share_one_deadline(self):
        times = iter([0.0, 1.0, 5.0, 6.0, 12.0])
        timeouts = []
        def transport(url, timeout):
            timeouts.append(timeout)
            return response("schoolInfo", [{"unused": True}], count=3)
        with patch("backend.neis.time.monotonic", side_effect=lambda: next(times)):
            with self.assertRaises(NEISNetworkError):
                NEISClient("key", transport=transport).search_schools("Example")
        self.assertEqual(timeouts, [8.0, 6.0])

    def test_school_candidates_preserve_duplicate_names_and_codes(self):
        rows = [
            {"ATPT_OFCDC_SC_CODE": "A10", "SD_SCHUL_CODE": "1000001", "SCHUL_NM": "가람고등학교", "ORG_RDNMA": "서울"},
            {"ATPT_OFCDC_SC_CODE": "B10", "SD_SCHUL_CODE": "2000001", "SCHUL_NM": "가람고등학교", "ORG_RDNMA": "부산"},
        ]
        calls = []

        def transport(url, timeout):
            calls.append((url, timeout))
            return response("schoolInfo", rows)

        client = NEISClient.from_environment(environ={"NEIS_API_KEY": "test-key"}, transport=transport)
        candidates = client.search_schools("가람고등학교")
        self.assertEqual([(s.office_code, s.school_code, s.address) for s in candidates],
                         [("A10", "1000001", "서울"), ("B10", "2000001", "부산")])
        query = parse_qs(urlsplit(calls[0][0]).query)
        self.assertEqual(query["SCHUL_NM"], ["가람고등학교"])
        self.assertEqual(query["KEY"], ["test-key"])
        self.assertEqual(calls[0][1], 8.0)
        self.assertNotIn("test-key", repr(candidates))

    def test_meals_are_normalized_and_include_allergy_markers(self):
        seen = []

        def transport(url, timeout):
            seen.append(parse_qs(urlsplit(url).query))
            return response("mealServiceDietInfo", [{"MLSV_YMD": "20261110", "MMEAL_SC_NM": "중식",
                "DDISH_NM": "밥<br/>계란(1.5.)", "CAL_INFO": "700 Kcal", "ORPLC_INFO": "쌀: 국내산"},
                {"MLSV_YMD": "20261111", "DDISH_NM": "두부(5.)"}])

        client = NEISClient("key", transport=transport)
        meals = client.get_meals(School("A10", "1000001", "학교"), date(2026, 11, 10), date(2026, 11, 11))
        self.assertEqual(meals, [Meal("2026-11-10", "중식", "밥<br/>계란(1.5.)", "700 Kcal", "쌀: 국내산"),
                                 Meal("2026-11-11", "", "두부(5.)")])
        self.assertEqual(seen[0]["ATPT_OFCDC_SC_CODE"], ["A10"])
        self.assertEqual(seen[0]["SD_SCHUL_CODE"], ["1000001"])
        self.assertEqual(seen[0]["MLSV_TO_YMD"], ["20261111"])

    def test_no_data_for_schools_and_meals(self):
        empty = json.dumps({"RESULT": {"CODE": "INFO-200", "MESSAGE": "해당하는 데이터가 없습니다."}})
        client = NEISClient("key", transport=lambda url, timeout: empty)
        self.assertEqual(client.search_schools("없는 학교"), [])
        self.assertEqual(client.get_meals(School("A10", "1", "학교"), date(2026, 1, 1), date(2026, 1, 1)), [])

    def test_meals_reject_missing_or_blank_menu(self):
        for fields in [{}, {"DDISH_NM": None}, {"DDISH_NM": ""}, {"DDISH_NM": "   "}]:
            with self.subTest(fields=fields):
                row = {"MLSV_YMD": "20261110", **fields}
                valid = {"MLSV_YMD": "20261110", "DDISH_NM": "계란(1.5.)"}
                client = NEISClient("key", transport=lambda url, timeout: response("mealServiceDietInfo", [valid, row]))
                with self.assertRaises(NEISResponseError):
                    client.get_meals(School("A10", "1000001", "학교"), date(2026, 11, 10), date(2026, 11, 10))

    def test_meals_reject_dates_outside_requested_range(self):
        for meal_date in ["20261109", "20261112"]:
            with self.subTest(meal_date=meal_date):
                row = {"MLSV_YMD": meal_date, "DDISH_NM": "계란(1.5.)"}
                client = NEISClient("key", transport=lambda url, timeout: response("mealServiceDietInfo", [row]))
                with self.assertRaises(NEISResponseError):
                    client.get_meals(School("A10", "1000001", "학교"), date(2026, 11, 10), date(2026, 11, 11))

    def test_pagination_returns_all_candidates(self):
        def transport(url, timeout):
            page = parse_qs(urlsplit(url).query)["pIndex"][0]
            row = {"ATPT_OFCDC_SC_CODE": "A10", "SD_SCHUL_CODE": page.zfill(7), "SCHUL_NM": "학교"}
            return response("schoolInfo", [row], count=2)
        candidates = NEISClient("key", transport=transport).search_schools("학교", office_code="A10")
        self.assertEqual([s.school_code for s in candidates], ["0000001", "0000002"])

    def test_school_search_rejects_identifiers_unusable_by_meal_api(self):
        valid = {"ATPT_OFCDC_SC_CODE": "A10", "SD_SCHUL_CODE": "1000001", "SCHUL_NM": "학교"}
        for field, value in [("ATPT_OFCDC_SC_CODE", "A1"), ("ATPT_OFCDC_SC_CODE", "a10"),
                             ("SD_SCHUL_CODE", "12345"), ("SD_SCHUL_CODE", "123456x"),
                             ("SCHUL_NM", "  ")]:
            with self.subTest(field=field, value=value):
                payload = response("schoolInfo", [{**valid, field: value}])
                client = NEISClient("key", transport=lambda url, timeout: payload)
                with self.assertRaises(NEISResponseError):
                    client.search_schools("학교")

    def test_api_error_is_distinct_from_empty_data(self):
        for data in [
            {"RESULT": {"CODE": "ERROR-290", "MESSAGE": "invalid key"}},
            {"schoolInfo": [{"head": [{"RESULT": {"CODE": "ERROR-300"}}]}]},
        ]:
            with self.subTest(data=data):
                client = NEISClient("secret", transport=lambda url, timeout: json.dumps(data))
                with self.assertRaises(NEISAPIError) as error:
                    client.search_schools("학교")
                self.assertNotIn("secret", str(error.exception))

    def test_network_errors_are_distinct_and_hide_request_url(self):
        for error in [URLError("https://example.test/?KEY=secret"), TimeoutError(),
                      HTTPError("https://example.test/?KEY=secret", 429, "error", None, None)]:
            with self.subTest(error=type(error).__name__):
                def transport(url, timeout):
                    raise error
                with self.assertRaises(NEISNetworkError) as caught:
                    NEISClient("secret", transport=transport).search_schools("학교")
                self.assertNotIn("secret", str(caught.exception))
                self.assertTrue(caught.exception.__suppress_context__)

    def test_network_error_preserves_exception_constructor(self):
        self.assertEqual(NEISNetworkError().args, ())
        self.assertEqual(NEISNetworkError("one", "two").args, ("one", "two"))

    def test_cache_observes_sanitized_network_failure_categories(self):
        from backend.cache import Cache

        cases = [
            (HTTPError("https://example.test/?KEY=secret", 429, "private", None, None), "http"),
            (TimeoutError("private secret"), "timeout"),
            (URLError(TimeoutError("private secret")), "timeout"),
            (URLError("private secret"), "network"),
        ]
        for error, expected in cases:
            with self.subTest(expected=expected, error=type(error).__name__):
                def transport(url, timeout):
                    raise error
                client = NEISClient("secret", transport=transport)
                cache = Cache(retry_delay=0)
                with self.assertLogs("opensigan.cache", level="WARNING") as logs:
                    with self.assertRaises(NEISNetworkError):
                        cache.get(("meals", "school", "date"), lambda: client.search_schools("school"))
                self.assertIn("failure_kind=" + expected, logs.output[0])
                self.assertNotIn("secret", logs.output[0])
                self.assertNotIn("private", logs.output[0])
                self.assertEqual(cache.observations()["meals"]["lastFailureKind"], expected)
                self.assertEqual(cache.observations()["meals"]["lastFailureHttpStatus"], 429 if isinstance(error, HTTPError) else None)

    def test_malformed_response_is_not_empty(self):
        payloads = [b"not json", b"[]", b"{}", response("schoolInfo", [{}]),
                    response("schoolInfo", [], count=2)]
        for payload in payloads:
            with self.subTest(payload=payload):
                with self.assertRaises(NEISResponseError):
                    NEISClient("key", transport=lambda url, timeout: payload).search_schools("학교")

    def test_invalid_inputs_fail_without_network(self):
        with self.assertRaises(ValueError):
            NEISClient.from_environment(environ={})
        client = NEISClient("key", transport=lambda url, timeout: self.fail("unexpected request"))
        with self.assertRaises(ValueError):
            client.search_schools("  ")
        with self.assertRaises(ValueError):
            client.get_meals(School("", "1", "학교"), date(2026, 1, 1), date(2026, 1, 1))
        with self.assertRaises(ValueError):
            client.get_meals(School("A10", "1", "학교"), date(2026, 1, 2), date(2026, 1, 1))


    def test_nutrition_is_optional_bounded_and_keeps_meal_constructor_positions(self):
        rows = [
            {"MLSV_YMD": "20261110", "DDISH_NM": "rice", "NTR_INFO": "carbohydrate 80<br/>protein 20"},
            {"MLSV_YMD": "20261111", "DDISH_NM": "soup", "NTR_INFO": None},
            {"MLSV_YMD": "20261112", "DDISH_NM": "fruit", "NTR_INFO": "x" * 5000},
        ]
        client = NEISClient("key", transport=lambda url, timeout: response("mealServiceDietInfo", rows))
        meals = client.get_meals(School("A10", "1000001", "school"), date(2026, 11, 10), date(2026, 11, 12))
        self.assertEqual(meals[0].nutrition, rows[0]["NTR_INFO"])
        self.assertIsNone(meals[1].nutrition)
        self.assertEqual(len(meals[2].nutrition), 4000)
        self.assertEqual(Meal("d", "t", "m", "cal", "origin").nutrition, None)

    def test_nutrition_ignores_non_string_values_and_normalizes_blank(self):
        rows = [
            {"MLSV_YMD": "20261110", "DDISH_NM": "rice", "NTR_INFO": {"protein": 4}},
            {"MLSV_YMD": "20261111", "DDISH_NM": "soup", "NTR_INFO": "   "},
        ]
        client = NEISClient("key", transport=lambda url, timeout: response("mealServiceDietInfo", rows))
        meals = client.get_meals(School("A10", "1000001", "school"), date(2026, 11, 10), date(2026, 11, 11))
        self.assertEqual([meal.nutrition for meal in meals], [None, None])

    def test_pagination_rejects_unreasonable_count_and_nonprogress(self):
        for count in [100_001, -1]:
            with self.subTest(count=count):
                client = NEISClient("key", transport=lambda url, timeout: response("schoolInfo", [], count=count))
                with self.assertRaises(NEISResponseError):
                    client.search_schools("school")

        calls = []
        def empty_page(url, timeout):
            calls.append(url)
            return response("schoolInfo", [], count=3)
        with self.assertRaises(NEISResponseError):
            NEISClient("key", transport=empty_page).search_schools("school")
        self.assertEqual(len(calls), 1)


if __name__ == "__main__":
    unittest.main()
