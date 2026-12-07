#!/usr/bin/env python3
"""Scan KU Spot locally and export its SonarQube analysis as JSON and Markdown."""

import argparse
import base64
import json
import os
import secrets
import subprocess
import sys
import tempfile
import time
from collections import Counter
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

from quality_reports import OUTPUT, ROOT, rate, write_json

PROJECT = "ku-spot"
STATE = OUTPUT / ".sonar-token"
SERVICES = ("web", "api", "ai", "other")
METRICS = (
    "ncloc", "bugs", "vulnerabilities", "code_smells", "security_hotspots",
    "duplicated_lines_density", "duplicated_lines", "lines", "coverage", "line_coverage",
    "branch_coverage", "lines_to_cover", "uncovered_lines", "conditions_to_cover",
    "uncovered_conditions", "cognitive_complexity", "sqale_index",
)


class NoRedirect(HTTPRedirectHandler):
    """Keep credentials on the explicitly configured loopback service."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Sonar:
    def __init__(self, port, authorization=""):
        self.url = f"http://127.0.0.1:{port}"
        self.authorization = authorization
        self.opener = build_opener(ProxyHandler({}), NoRedirect())

    def request(self, path, params=None, *, post=False):
        data = urlencode(params or {})
        url = self.url + path
        if data and not post:
            url += "?" + data
        headers = {"Authorization": self.authorization} if self.authorization else {}
        request = Request(url, data.encode() if post else None, headers=headers)
        with self.opener.open(request, timeout=30) as response:
            body = response.read()
            return json.loads(body) if body else {}

    def pages(self, path, key, **params):
        page = 1
        received = 0
        while True:
            data = self.request(path, {**params, "p": page, "ps": 100})
            entries = data[key]
            paging = data["paging"]
            received += len(entries)
            yield from entries
            if received >= paging["total"]:
                return
            if not entries:
                raise ValueError(f"{path} stopped after {received} of {paging['total']} results")
            page += 1


def service(path):
    parts = path.split("/")
    return parts[1] if len(parts) > 2 and parts[0] == "apps" and parts[1] in SERVICES else "other"


def measures(payload):
    return {item["metric"]: float(item["value"]) for item in payload.get("measures", []) if "value" in item}


def summarize_files(files):
    result = {}
    for name in SERVICES:
        group = [file for file in files if service(file["path"]) == name]
        totals = Counter()
        for file in group:
            metrics = file["metrics"]
            totals.update({key: int(value) for key, value in metrics.items()})
        line = rate(totals["lines_to_cover"] - totals["uncovered_lines"], totals["lines_to_cover"])
        branch = rate(totals["conditions_to_cover"] - totals["uncovered_conditions"],
                      totals["conditions_to_cover"])
        result[name] = {
            "files": len(group),
            "languages": dict(Counter(file.get("language", "unknown") for file in group)),
            "metrics": {
                key: totals[key] for key in (
                    "ncloc", "bugs", "vulnerabilities", "code_smells", "security_hotspots",
                    "cognitive_complexity", "sqale_index", "duplicated_lines",
                )
            },
            "lines": line,
            "branches": branch,
            "duplication_pct": rate(totals["duplicated_lines"], totals["lines"])["pct"],
            "hotspots": {
                metric: sorted(
                    (file for file in group if file["metrics"].get(metric, 0) > 0),
                    key=lambda file: (-file["metrics"][metric], file["path"]),
                )[:5]
                for metric in ("cognitive_complexity", "duplicated_lines_density", "uncovered_lines")
            },
        }
    return result


def collect(api):
    measure_params = {"component": PROJECT, "metricKeys": ",".join(METRICS)}
    project = api.request("/api/measures/component", measure_params)["component"]
    file_params = {"component": PROJECT, "qualifiers": "FIL", "strategy": "leaves"}
    inventory = list(api.pages("/api/components/tree", "components", **file_params))
    file_metrics = {item["key"]: measures(item) for item in api.pages(
        "/api/measures/component_tree", "components", **file_params, metricKeys=",".join(METRICS)
    )}
    files = [
        {**item, "metrics": file_metrics.get(item["key"], {})}
        for item in sorted(inventory, key=lambda item: item["path"])
    ]
    by_key = {item["key"]: item["path"] for item in files}
    issues = list(api.pages("/api/issues/search", "issues", components=PROJECT,
                            issueStatuses="OPEN,CONFIRMED"))
    hotspots = list(api.pages("/api/hotspots/search", "hotspots", project=PROJECT))
    services = summarize_files(files)
    for kind, entries in (("issues", issues), ("security_hotspots", hotspots)):
        counts = Counter()
        for entry in entries:
            component = entry.get("component", "")
            path = by_key.get(component, component.removeprefix(f"{PROJECT}:"))
            entry.update(path=path, service=service(path))
            counts[entry["service"]] += 1
        for name in SERVICES:
            services[name][kind] = counts[name]
    gate = api.request("/api/qualitygates/project_status", {"projectKey": PROJECT})["projectStatus"]
    return {
        "project": project,
        "quality_gate": gate,
        "metrics": measures(project),
        "services": services,
        "files": files,
        "issues": issues,
        "security_hotspots": hotspots,
    }


def render(report):
    gate_status = report["quality_gate"]["status"]
    rows = ["# SonarQube audit", "", f"Advisory quality gate result — {gate_status}", "", "## Project measures", ""]
    rows.extend(f"- `{metric}` — {value:g}" for metric, value in sorted(report["metrics"].items()))
    rows.extend([
        "", "## Services", "",
        "| Service | Source files | Open findings | Security hotspots | Line coverage |",
        "| --- | ---: | ---: | ---: | ---: |",
    ])
    for name, data in report["services"].items():
        percent = data["lines"]["pct"]
        coverage = "—" if percent is None else f"{percent:.2f}%"
        rows.append(f"| {name} | {data['files']} | {data['issues']} | {data['security_hotspots']} | {coverage} |")
    for name, data in report["services"].items():
        if not data["files"]:
            continue
        rows.extend(["", f"### {name} hotspots", ""])
        for metric, files in data["hotspots"].items():
            rows.extend(f"- `{metric}` — {file['metrics'][metric]:g} in `{file['path']}`" for file in files)
    return "\n".join(rows) + "\n"


def export(api, analysis=None):
    report = collect(api)
    if analysis:
        report["analysis"] = analysis
        expected = {"web": "ts", "api": "go", "ai": "py"}
        for name, language in expected.items():
            data = report["services"][name]
            if not data["languages"].get(language) or not any(
                file.get("language") == language
                and service(file["path"]) == name
                and file["metrics"].get("lines_to_cover", 0) > file["metrics"].get("uncovered_lines", 0)
                for file in report["files"]
            ):
                raise ValueError(f"SonarQube did not import positive {language} coverage for {name}")
    write_json(OUTPUT / "sonar-report.json", report)
    (OUTPUT / "sonar-summary.md").write_text(render(report))
    print("Wrote .quality/sonar-report.json and .quality/sonar-summary.md")


def save_state(state):
    with tempfile.NamedTemporaryFile(mode="w", dir=OUTPUT, delete=False) as temporary:
        json.dump(state, temporary)
    os.replace(temporary.name, STATE)


def basic(password):
    return "Basic " + base64.b64encode(f"admin:{password}".encode()).decode()


def valid(api, authorization):
    api.authorization = authorization
    return api.request("/api/authentication/validate").get("valid", False)


def token_for(api, provision):
    supplied = os.getenv("SONAR_TOKEN")
    if supplied:
        return supplied
    state = json.loads(STATE.read_text()) if STATE.exists() else {}
    if state.get("token") and valid(api, "Bearer " + state["token"]):
        return state["token"]
    if not provision:
        raise ValueError("run make quality-scan first or supply SONAR_TOKEN")

    password = state.get("password") or secrets.token_urlsafe(32)
    if not valid(api, basic(password)):
        if not valid(api, basic("admin")):
            raise ValueError("SonarQube credentials unavailable; supply a valid SONAR_TOKEN")
        save_state({"password": password})
        api.request("/api/users/change_password",
                    {"login": "admin", "previousPassword": "admin", "password": password}, post=True)
        api.authorization = basic(password)

    # Revoke a preceding local token if provisioning was interrupted after creation.
    token_name = "ku-spot-local-quality"
    existing = api.request("/api/user_tokens/search", {"login": "admin"})["userTokens"]
    if any(token["name"] == token_name for token in existing):
        api.request("/api/user_tokens/revoke", {"login": "admin", "name": token_name}, post=True)
    token = api.request("/api/user_tokens/generate",
                        {"name": token_name, "type": "USER_TOKEN"}, post=True)["token"]
    save_state({"password": password, "token": token})
    return token


def await_analysis(api, task_id):
    deadline = time.monotonic() + 300
    while time.monotonic() < deadline:
        task = api.request("/api/ce/task", {"id": task_id})["task"]
        if task["status"] == "SUCCESS":
            return task
        if task["status"] in {"FAILED", "CANCELED"}:
            raise ValueError(f"Compute Engine task {task_id} ended with {task['status']}")
        time.sleep(2)
    raise ValueError(f"timed out waiting for Compute Engine task {task_id}")


def scan(api, token):
    for name in ("sonar-report.json", "sonar-summary.md"):
        (OUTPUT / name).unlink(missing_ok=True)
    subprocess.run([ROOT / "scripts/quality-coverage.sh"], check=True, cwd=ROOT)
    work = ROOT / ".scannerwork"
    work.mkdir(exist_ok=True)
    report = work / "report-task.txt"
    report.unlink(missing_ok=True)
    subprocess.run([
        "docker", "compose", "-p", "ku-spot-quality", "-f", "compose.quality.yaml",
        "run", "--rm", "--no-deps", "--user", f"{os.getuid()}:{os.getgid()}",
        "-e", "SONAR_TOKEN", "sonar-scanner",
    ], cwd=ROOT, env={**os.environ, "SONAR_TOKEN": token}, check=True)
    properties = dict(line.split("=", 1) for line in report.read_text().splitlines() if "=" in line)
    task = await_analysis(api, properties["ceTaskId"])
    export(api, {"task_id": task["id"], "analysis_id": task["analysisId"]})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scan", action="store_true", help="generate coverage and scan before exporting")
    args = parser.parse_args()
    port = int(os.getenv("SONAR_PORT", "9010"))
    if not 1 <= port <= 65535:
        parser.error("SONAR_PORT must be a valid TCP port")
    OUTPUT.mkdir(exist_ok=True)
    api = Sonar(port)
    try:
        if api.request("/api/system/status")["status"] != "UP":
            raise ValueError("SonarQube is still starting; run make quality-up")
        token = token_for(api, provision=args.scan)
        api.authorization = "Bearer " + token
        if args.scan:
            scan(api, token)
        else:
            export(api)
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        print(f"SonarQube audit failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
