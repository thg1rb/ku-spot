import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location("sonar_export", Path(__file__).with_name("sonar-export.py"))
sonar = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sonar)


def file(key, path, complexity, language):
    return {
        "key": key,
        "path": path,
        "language": language,
        "measures": [
            {"metric": "cognitive_complexity", "value": str(complexity)},
            {"metric": "lines_to_cover", "value": "10"},
            {"metric": "uncovered_lines", "value": "3"},
        ],
    }


class PaginationTests(unittest.TestCase):
    def test_visits_every_page(self):
        api = sonar.Sonar(9010)
        api.request = Mock(side_effect=[
            {"issues": [{"key": "one"}], "paging": {"total": 2}},
            {"issues": [{"key": "two"}], "paging": {"total": 2}},
        ])
        self.assertEqual(list(api.pages("/api/issues/search", "issues", components="ku-spot")),
                         [{"key": "one"}, {"key": "two"}])
        self.assertEqual(api.request.call_args.args[1], {"components": "ku-spot", "p": 2, "ps": 100})

    def test_fails_instead_of_exporting_truncated_data(self):
        api = sonar.Sonar(9010)
        api.request = Mock(return_value={"issues": [], "paging": {"total": 1}})
        with self.assertRaisesRegex(ValueError, "0 of 1"):
            list(api.pages("/api/issues/search", "issues"))


class ExportTests(unittest.TestCase):
    def setUp(self):
        self.files = [
            file("web-low", "apps/web/src/A.ts", 3, "ts"),
            file("web-high", "apps/web/src/B.tsx", 12, "ts"),
            file("api", "apps/api/internal/a.go", 7, "go"),
            file("ai", "apps/ai/src/b.py", 6, "py"),
        ]
        self.api = Mock()
        self.api.request.side_effect = lambda path, _params: {
            "/api/measures/component": {"component": {"key": "ku-spot", "measures": []}},
            "/api/qualitygates/project_status": {"projectStatus": {"status": "ERROR"}},
        }[path]
        self.api.pages.side_effect = lambda path, *_args, **_kwargs: iter({
            "/api/components/tree": self.files,
            "/api/measures/component_tree": self.files,
            "/api/issues/search": [{"key": "i1", "component": "api", "rule": "go:S1", "line": 5}],
            "/api/hotspots/search": [{"key": "h1", "component": "ku-spot:apps/ai/src/b.py"}],
        }[path])

    def test_groups_issues_and_ranks_files(self):
        report = sonar.collect(self.api)
        services = report["services"]
        self.assertEqual(services["api"]["issues"], 1)
        self.assertEqual(services["ai"]["security_hotspots"], 1)
        self.assertEqual(services["web"]["lines"]["pct"], 70)
        self.assertEqual(
            [f["key"] for f in services["web"]["hotspots"]["cognitive_complexity"]],
            ["web-high", "web-low"],
        )
        self.assertEqual(report["issues"][0]["line"], 5)

    def test_writes_json_and_markdown(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            with patch.object(sonar, "OUTPUT", output):
                sonar.export(self.api, {"task_id": "test"})
            report = json.loads((output / "sonar-report.json").read_text())
            markdown = (output / "sonar-summary.md").read_text()
        self.assertEqual(report["analysis"]["task_id"], "test")
        self.assertEqual(report["services"]["api"]["languages"], {"go": 1})
        self.assertIn("| web | 2 | 0 | 0 | 70.00% |", markdown)
        self.assertIn("apps/web/src/B.tsx", markdown)
        self.assertIn("Advisory quality gate result — ERROR", markdown)

    def test_rejects_missing_language_coverage(self):
        self.files.pop()
        with self.assertRaisesRegex(ValueError, "positive py coverage"):
            sonar.export(self.api, {"task_id": "test"})

    def test_stops_on_failed_compute_task(self):
        self.api.request.side_effect = None
        self.api.request.return_value = {"task": {"status": "FAILED"}}
        with self.assertRaisesRegex(ValueError, "task abc ended with FAILED"):
            sonar.await_analysis(self.api, "abc")
