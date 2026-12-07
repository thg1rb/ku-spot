"""Normalize native local coverage and advisory tool outputs."""

import json
import os
import re
import subprocess
import sys
from collections import Counter, defaultdict
from pathlib import Path
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / ".quality"


def read_json(path):
    return json.loads(path.read_text())


def write_json(path, data):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    temporary.replace(path)


def relative(path, base=ROOT):
    candidate = (base / path).resolve()
    return candidate.relative_to(ROOT).as_posix() if candidate.is_relative_to(ROOT) else str(path)


def rate(covered, total):
    return {"covered": covered, "total": total, "pct": round(100 * covered / total, 2) if total else None}


def coverage_summary(files):
    totals = {}
    for metric in ("lines", "branches", "statements"):
        values = [metrics[metric] for metrics in files.values() if metrics.get(metric) is not None]
        totals[metric] = (
            rate(sum(v["covered"] for v in values), sum(v["total"] for v in values)) if values else None
        )

    def lowest(metric):
        candidates = [(path, metrics[metric]) for path, metrics in files.items()
                      if metrics.get(metric) and metrics[metric]["pct"] is not None]
        candidates.sort(key=lambda item: (item[1]["pct"], -item[1]["total"], item[0]))
        return [{"file": path, **counts} for path, counts in candidates[:10]]

    return {"totals": totals, "lowest": {metric: lowest(metric) for metric in totals}, "files": files}


def web_coverage():
    base = ROOT / "apps/web"
    report = read_json(base / "coverage/coverage-summary.json")
    return {
        relative(path, base): {key: rate(info[key]["covered"], info[key]["total"])
                               for key in ("lines", "branches", "statements")}
        for path, info in report.items() if path != "total"
    }


def go_blocks(lines):
    if not lines or lines[0] != "mode: atomic":
        raise ValueError("expected an atomic Go coverage profile")
    blocks = {}
    for row in lines[1:]:
        location, statements, count = row.rsplit(maxsplit=2)
        size, hits = blocks.get(location, (int(statements), 0))
        if size != int(statements):
            raise ValueError(f"inconsistent Go coverage block {location}")
        blocks[location] = size, hits + int(count)
    return blocks


def go_coverage():
    base = ROOT / "apps/api"
    module = (base / "go.mod").read_text().splitlines()[0].removeprefix("module ")
    profile = base / "coverage.out"
    blocks = go_blocks(profile.read_text().splitlines())
    covered = Counter()
    totals = Counter()
    for location, (statements, count) in blocks.items():
        file = location.rsplit(":", 1)[0]
        path = relative(file.removeprefix(module + "/"), base)
        totals[path] += statements
        if count:
            covered[path] += statements
    # With -coverpkg, several test binaries can report the same source block.
    profile.write_text("mode: atomic\n" + "".join(
        f"{location} {size} {hits}\n" for location, (size, hits) in blocks.items()
    ))
    return {path: {"statements": rate(covered[path], total)} for path, total in totals.items()}


def ai_coverage():
    base = ROOT / "apps/ai"
    root = ElementTree.parse(base / "coverage.xml").getroot()
    files = {}
    for entry in root.findall(".//class"):
        filename = entry.attrib["filename"]
        source = base / "src/ku_spot_ai"
        candidates = [base / filename, source / filename]
        path = next((item for item in candidates if item.is_file()), None)
        if path is None:
            raise ValueError(f"cannot resolve Python coverage file {filename}")
        lines = entry.findall("lines/line")
        conditions = [re.search(r"\((\d+)/(\d+)\)", line.attrib.get("condition-coverage", ""))
                      for line in lines]
        branch_hits = sum(int(match[1]) for match in conditions if match)
        branch_total = sum(int(match[2]) for match in conditions if match)
        files[relative(path)] = {
            "lines": rate(sum(int(line.attrib["hits"]) > 0 for line in lines), len(lines)),
            "branches": rate(branch_hits, branch_total),
        }
        # SonarScanner sees the repository at /usr/src, regardless of the host path.
        entry.set("filename", relative(path))
    sources = root.find("sources")
    if sources is not None:
        sources.clear()
        ElementTree.SubElement(sources, "source").text = "."
    ElementTree.ElementTree(root).write(base / "coverage.xml", encoding="utf-8", xml_declaration=True)
    return files


def coverage():
    suites = {name: coverage_summary(read()) for name, read in
              (("web", web_coverage), ("api", go_coverage), ("ai", ai_coverage))}
    if any(not service["files"] for service in suites.values()):
        raise ValueError("coverage is missing for at least one service")
    suites["api"]["postgres_integration"] = bool(os.getenv("KU_SPOT_TEST_DATABASE_URL"))
    write_json(OUTPUT / "coverage-summary.json", {
        "commit": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip(),
        "services": suites,
    })


def lint_findings(tool, report):
    """Return (rule, severity, file) tuples from each tool's native schema."""
    if tool == "web-eslint-audit":
        return [(m.get("ruleId") or ("fatal" if m.get("fatal") else "unclassified"),
                 "error" if m["severity"] == 2 else "warning", item["filePath"])
                for item in report for m in item["messages"]]
    if tool == "web-knip":
        findings = [("files", "finding", entry.get("name", "") if isinstance(entry, dict) else entry)
                    for entry in report.get("files", [])]
        for item in report["issues"]:
            for rule, entries in item.items():
                if rule != "file":
                    findings.extend((rule, "finding", item["file"]) for _ in entries)
        return findings
    if tool == "api-golangci-audit":
        return [(i["FromLinter"], i.get("Severity") or "finding", i["Pos"]["Filename"])
                for i in report["Issues"] or []]
    if tool == "ai-ruff-audit":
        return [(i.get("code") or "syntax", "violation", i["filename"]) for i in report]
    return [(i.get("rule") or "unclassified", i["severity"], i["file"])
            for i in report["generalDiagnostics"]]


def lint(arguments):
    results = {}
    lines = ["# Advisory lint audit", "", "| Tool | Status | Findings |", "| --- | --- | ---: |"]
    for argument in arguments:
        tool, status = argument.split(":")
        errors = Counter()
        findings = []
        try:
            report = read_json(OUTPUT / f"{tool}.json")
            findings = lint_findings(tool, report)
            if tool == "web-eslint-audit" and any(m.get("fatal") for i in report for m in i["messages"]):
                errors["ESLint fatal diagnostic"] += 1
            if tool == "api-golangci-audit" and any(
                entry.get("Level", "").lower() == "error" for entry in report.get("Report", {}).get("Logs", []) or []
            ):
                errors["golangci-lint reported an execution error"] += 1
        except (OSError, ValueError, TypeError, AttributeError, KeyError) as error:
            errors[str(error)] += 1
        if int(status) not in (0, 1) or (status == "1" and not findings):
            errors[f"unexpected exit {status}"] += 1
        base = ROOT / "apps" / tool.split("-")[0]
        files = defaultdict(Counter)
        for rule, _, path in findings:
            files[relative(path, base)][rule] += 1
        result = {
            "status": "error" if errors else "ok",
            "exit_code": int(status),
            "findings": len(findings),
            "by_rule": dict(Counter(rule for rule, _, _ in findings).most_common()),
            "by_severity": dict(Counter(severity for _, severity, _ in findings).most_common()),
            "by_file": {path: dict(rules) for path, rules in sorted(files.items())},
            "errors": list(errors),
        }
        results[tool] = result
        lines.append(f"| {tool} | {result['status']} | {len(findings)} |")
    for tool, data in results.items():
        lines.extend(["", f"## {tool}", ""])
        lines.extend(f"- `{rule}` — {count}" for rule, count in data["by_rule"].items())
        lines.extend(f"- Severity `{severity}` — {count}" for severity, count in data["by_severity"].items())
        lines.extend(f"- `{path}` — {sum(rules.values())}" for path, rules in data["by_file"].items())
        lines.extend(f"- Error — {error}" for error in data["errors"])
    write_json(OUTPUT / "lint-audit-summary.json", results)
    (OUTPUT / "lint-audit-summary.md").write_text("\n".join(lines) + "\n")
    return int(any(result["errors"] for result in results.values()))


if __name__ == "__main__":
    if sys.argv[1] == "coverage":
        coverage()
    else:
        sys.exit(lint(sys.argv[2:]))
