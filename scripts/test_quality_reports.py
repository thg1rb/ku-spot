import unittest

from quality_reports import go_blocks, lint_findings


class CoverageTests(unittest.TestCase):
    def test_merges_coverage_of_same_go_block_from_multiple_packages(self):
        location = "module/file.go:8.2,9.3"
        self.assertEqual(
            go_blocks(["mode: atomic", f"{location} 2 0", f"{location} 2 3", f"{location} 2 1"]),
            {location: (2, 4)},
        )

    def test_rejects_inconsistent_go_block_lengths(self):
        with self.assertRaisesRegex(ValueError, "inconsistent"):
            go_blocks(["mode: atomic", "file.go:8.2,9.3 2 0", "file.go:8.2,9.3 3 1"])


class LintTests(unittest.TestCase):
    def test_counts_knip_unused_files_and_exports(self):
        report = {"issues": [
            {"file": "unused.ts", "files": [{"name": "unused.ts"}], "types": []},
            {"file": "used.ts", "exports": [{"name": "unusedExport"}]},
        ]}
        self.assertEqual(lint_findings("web-knip", report), [
            ("files", "finding", "unused.ts"), ("exports", "finding", "used.ts"),
        ])
