import unittest
from unittest.mock import patch
from urllib.request import Request

from backend import comcigan_proxy


class DirectComciganTimeoutTests(unittest.TestCase):
    def test_direct_requests_use_remaining_shared_budget_without_environment_proxy(self):
        import pycomcigan.helpers as helpers

        response = object()
        with patch.dict("os.environ", {"OPENCIGAN_COMCIGAN_PROXY": ""}, clear=False), \
             patch.object(helpers, "urlopen", helpers.urlopen), \
             patch.object(comcigan_proxy, "_configured", False), \
             patch.object(comcigan_proxy, "UPSTREAM_BUDGET_SECONDS", 0.05), \
             patch.object(comcigan_proxy, "build_opener") as build_opener:
            opener = build_opener.return_value
            opener.open.return_value = response
            comcigan_proxy.configure_comcigan_proxy()

            request = Request("http://comci.net:4082/st")
            with comcigan_proxy.comcigan_budget():
                opened = helpers.urlopen(request, timeout=30)

            build_opener.assert_called_once()
            self.assertEqual(build_opener.call_args.args[0].proxies, {})
            opener.open.assert_called_once()
            actual_request, = opener.open.call_args.args
            self.assertEqual(actual_request.full_url, "http://comci.net:4082/st")
            self.assertEqual(actual_request.host, "comci.net:4082")
            self.assertLessEqual(opener.open.call_args.kwargs["timeout"], 0.05)
            self.assertIsInstance(opened, comcigan_proxy._DeadlineResponse)
            self.assertIs(opened._response, response)


if __name__ == "__main__":
    unittest.main()
