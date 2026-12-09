#!/usr/bin/env python3
"""Check the fashioncraft.design build. Standard library only, no network.

Builds the site into a temporary directory (or checks ``--site DIR``) and verifies the
three locales, relative links under both the apex and a project Pages path, the
responsive rules, the release-sync validation with generated fixtures, and that no
commercial garment CAD brand names appear in the site sources or output.
"""

from __future__ import annotations

import argparse
import codecs
import copy
import hashlib
import importlib.util
import json
import re
import subprocess
import sys
import tempfile
from html.parser import HTMLParser
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urljoin, urlsplit

ROOT = Path(__file__).resolve().parent.parent
BUILD_SCRIPT = ROOT / "scripts" / "build-site.py"

spec = importlib.util.spec_from_file_location("build_site", BUILD_SCRIPT)
site = importlib.util.module_from_spec(spec)
assert spec.loader is not None
spec.loader.exec_module(site)

LOCALES = {
    "index.html": {"lang": "en", "title": "Draft in 2D", "path": ""},
    "es/index.html": {"lang": "es", "title": "Traza en 2D", "path": "es/"},
    "zh-hans/index.html": {"lang": "zh-Hans", "title": "在 2D 中制版", "path": "zh-hans/"},
}
HREFLANG = {"en": "", "es": "es/", "zh-Hans": "zh-hans/", "x-default": ""}
# Brand names that must never appear, stored ROT13-encoded so this file passes its own scan.
BLOCKED_ROT13 = (
    "pyb3q", "pyb 3q", "zneirybhf qrfvtare", "qencrpensg", "qencrkq", "bcgvgrk", "yrpgen",
    "trefre", "oebjmjrne", "ifgvgpu", "fglyr3q", "inyragvan", "frnzyl",
)
SCAN_PATHS = ("site", "scripts/build-site.py", "scripts/test-site.py", ".github/workflows/pages.yml")

results: list[tuple[bool, str, str]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    results.append((bool(ok), name, detail))


class Page(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.html_attrs: dict = {}
        self.ids: set[str] = set()
        self.refs: list[tuple[str, str, str]] = []  # (tag, attr, value)
        self.links: list[dict] = []
        self.metas: list[dict] = []
        self.title = ""
        self._in_title = False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "html":
            self.html_attrs = a
        if "id" in a:
            self.ids.add(a["id"])
        if tag == "title":
            self._in_title = True
        if tag == "link":
            self.links.append(a)
        if tag == "meta":
            self.metas.append(a)
        if tag == "link" and a.get("rel") not in ("stylesheet", "icon", "apple-touch-icon"):
            return  # canonical and hreflang URLs are absolute by design
        for attr in ("href", "src"):
            if a.get(attr) is not None:
                self.refs.append((tag, attr, a[attr]))

    def handle_endtag(self, tag):
        if tag == "title":
            self._in_title = False

    def handle_data(self, data):
        if self._in_title:
            self.title += data


def parse(path: Path) -> Page:
    p = Page()
    p.feed(path.read_text("utf-8"))
    return p


def is_external(value: str) -> bool:
    return bool(re.match(r"^(https?:|mailto:|data:)", value))


def check_links(out: Path, pages: dict[str, Page]) -> None:
    for prefix in ("/", "/fashioncraft/"):
        broken: list[str] = []
        for rel, page in pages.items():
            page_url = f"https://host{prefix}{rel}"
            for tag, attr, value in page.refs:
                if is_external(value):
                    continue
                if value.startswith("/"):
                    broken.append(f"{rel}: root-absolute {attr}={value}")
                    continue
                if value.startswith("#"):
                    if value[1:] not in page.ids:
                        broken.append(f"{rel}: missing anchor {value}")
                    continue
                target = urlsplit(urljoin(page_url, value))
                if not target.path.startswith(prefix):
                    broken.append(f"{rel}: {value} escapes {prefix}")
                    continue
                local = target.path[len(prefix):]
                file = out / local
                if local == "" or local.endswith("/"):
                    file = out / local / "index.html"
                if not file.is_file():
                    broken.append(f"{rel}: {value} -> {target.path} missing")
                    continue
                if target.fragment and file.name == "index.html":
                    other = pages.get(str(file.relative_to(out)))
                    if other and target.fragment not in other.ids:
                        broken.append(f"{rel}: {value} anchor missing in target")
        check(f"relative links and assets resolve under {prefix}", not broken, "; ".join(broken[:8]))


def check_pages(out: Path, base_url: str) -> dict[str, Page]:
    pages: dict[str, Page] = {}
    cfg = json.loads((site.SRC / "site.json").read_text("utf-8"))
    sponsors_on = bool(cfg.get("funding_notes", {}).get("github_sponsors_active", False))
    kofi_url = cfg.get("links", {}).get("kofi")
    record = json.loads((out / "release.json").read_text("utf-8"))
    tag = record["tag"]
    check("release.json record is structurally valid", site.check_record(record)["tag"] == tag, tag)
    for rel, want in LOCALES.items():
        path = out / rel
        check(f"{rel} exists", path.is_file())
        if not path.is_file():
            continue
        page = pages[rel] = parse(path)
        text = path.read_text("utf-8")
        check(f"{rel} lang={want['lang']}", page.html_attrs.get("lang") == want["lang"], str(page.html_attrs.get("lang")))
        check(f"{rel} title", want["title"] in page.title, page.title)
        canon = [l.get("href") for l in page.links if l.get("rel") == "canonical"]
        check(f"{rel} canonical", canon == [f"{base_url}/{want['path']}"], str(canon))
        alt = {l.get("hreflang"): l.get("href") for l in page.links if l.get("rel") == "alternate"}
        check(f"{rel} reciprocal hreflang", alt == {k: f"{base_url}/{v}" for k, v in HREFLANG.items()}, str(alt))
        check(f"{rel} has #download and #support", {"download", "support"} <= page.ids)
        viewport = [m.get("content") for m in page.metas if m.get("name") == "viewport"]
        check(f"{rel} responsive viewport", viewport == ["width=device-width, initial-scale=1"], str(viewport))
        check(f"{rel} no unrendered placeholders", "{{" not in text and "{version}" not in text and "{sums}" not in text)
        hrefs = [v for _, a, v in page.refs if a == "href"]
        check(f"{rel} links all six {tag} release files", all(
            any(h == site.asset_url(tag, site.asset_name(tag[1:], k)) for h in hrefs) for k in site.ASSET_KEYS))
        check(f"{rel} demo video is a plain link (no iframe)", "<iframe" not in text and
              "https://www.youtube.com/watch?v=_x4w-mmZuvw" in hrefs)
        no_bad_sponsor = sponsors_on or "github.com/sponsors/" not in text
        no_bad_kofi = bool(kofi_url) or "ko-fi.com" not in text
        check(f"{rel} no unverified funding placeholder",
              "REPLACE_WITH" not in text and no_bad_kofi and no_bad_sponsor)
        lang_links = re.findall(r'<a href="([^"]+)" hreflang="([^"]+)"[^>]*data-lang-link', text)
        check(f"{rel} language switch uses relative links", len(lang_links) == 6 and all(
            not is_external(h) and not h.startswith("/") for h, _ in lang_links), str(lang_links[:3]))
    return pages


def check_hashes(out: Path) -> None:
    baseline = site.load_baseline()
    known = {a["sha256"] for a in baseline["assets"]}
    found = set()
    for rel in LOCALES:
        found |= set(re.findall(r"\b[0-9a-f]{64}\b", (out / rel).read_text("utf-8")))
    check("every SHA-256 shown is from the verified baseline", found and found <= known, str(found - known))
    sums = (site.SRC / "release-baseline.SHA256SUMS.txt").read_bytes()
    sums_entry = next(a for a in baseline["assets"] if a["key"] == site.SUMS_NAME)
    check("stored v0.2.6 SHA256SUMS.txt matches its recorded digest", hashlib.sha256(sums).hexdigest() == sums_entry["sha256"])


def check_css(out: Path) -> None:
    css = (out / "assets" / "style.css").read_text("utf-8")
    check("CSS has a <= 480px mobile breakpoint", re.search(r"@media\s*\(max-width:\s*480px\)", css) is not None)
    check("CSS has a desktop breakpoint", re.search(r"@media\s*\(min-width:\s*9\d\dpx\)", css) is not None)
    check("CSS does not use root-absolute url()", re.search(r"url\(\s*['\"]?/", css) is None)


# --------------------------------------------------------------------------- release fixtures


def fake_sha(text: str) -> str:
    return hashlib.sha256(("fixture:" + text).encode()).hexdigest()


def fixture(version: str = "0.2.7", *, manifest: bool = True) -> tuple[dict, bytes, bytes | None]:
    tag = "v" + version
    names = [site.asset_name(version, k) for k in site.PACKAGE_KEYS]
    sums = "".join(f"{fake_sha(n)}  {n}\n" for n in names).encode()
    assets = []
    for n in names:
        assets.append({"name": n, "state": "uploaded", "size": 1000 + len(n), "digest": "sha256:" + fake_sha(n),
                       "browser_download_url": site.asset_url(tag, n)})
    assets.append({"name": site.SUMS_NAME, "state": "uploaded", "size": len(sums),
                   "digest": "sha256:" + hashlib.sha256(sums).hexdigest(),
                   "browser_download_url": site.asset_url(tag, site.SUMS_NAME)})
    update = None
    if manifest:
        update = json.dumps({
            "version": version, "tag": tag, "notes_url": site.notes_url(tag),
            "assets": [{"name": n, "url": site.asset_url(tag, n), "sha256": fake_sha(n), "size": 1000 + len(n),
                        "os": "x", "arch": "x", "kind": "x"} for n in names],
        }).encode()
        assets.append({"name": site.UPDATE_NAME, "state": "uploaded", "size": len(update),
                       "digest": "sha256:" + hashlib.sha256(update).hexdigest(),
                       "browser_download_url": site.asset_url(tag, site.UPDATE_NAME)})
    api = {"tag_name": tag, "draft": False, "prerelease": False, "html_url": site.notes_url(tag),
           "published_at": "2026-12-20T12:00:00Z", "assets": assets}
    return api, sums, update


def rejects(api, sums, update, floor="v0.2.6") -> str | None:
    try:
        site.validate_release(api, sums, update, floor)
    except site.ReleaseRejected as err:
        return str(err)
    return None


def baseline_as_api() -> tuple[dict, bytes]:
    b = site.load_baseline()
    assets = [{"name": a["name"], "state": "uploaded", "size": a["size"], "digest": "sha256:" + a["sha256"],
               "browser_download_url": a["url"]} for a in b["assets"]]
    api = {"tag_name": b["tag"], "draft": False, "prerelease": False, "html_url": b["notes_url"],
           "published_at": b["published_at"], "assets": assets}
    return api, (site.SRC / "release-baseline.SHA256SUMS.txt").read_bytes()


def check_release_sync(tmp: Path) -> None:
    base = site.load_baseline()
    check("baseline record is v0.2.6 with five packages and the checksum file",
          base["tag"] == "v0.2.6" and [a["key"] for a in base["assets"]] == list(site.ASSET_KEYS))
    api, sums = baseline_as_api()
    try:
        rec = site.validate_release(api, sums, None, "v0.2.6")
        check("verified v0.2.6 baseline passes release validation", rec["assets"] == base["assets"], "assets differ")
    except site.ReleaseRejected as err:
        check("verified v0.2.6 baseline passes release validation", False, str(err))

    api, sums, update = fixture()
    try:
        rec = site.validate_release(api, sums, update, "v0.2.6")
        check("complete v0.2.7 fixture promotes", rec["tag"] == "v0.2.7" and len(rec["assets"]) == 6)
    except site.ReleaseRejected as err:
        check("complete v0.2.7 fixture promotes", False, str(err))

    cases = {}
    a = copy.deepcopy(api); a["assets"] = [x for x in a["assets"] if not x["name"].endswith(".dmg")]
    cases["missing macOS package"] = (a, sums, update)
    a = copy.deepcopy(api); a["assets"][0]["state"] = "starter"
    cases["asset still uploading"] = (a, sums, update)
    a = copy.deepcopy(api); a["assets"][1]["size"] = 0
    cases["zero-size asset"] = (a, sums, update)
    a = copy.deepcopy(api); a["assets"][2]["browser_download_url"] = "https://example.com/x"
    cases["unexpected download URL"] = (a, sums, update)
    a = copy.deepcopy(api); a["assets"].append(dict(a["assets"][0]))
    cases["duplicate asset"] = (a, sums, update)
    a = copy.deepcopy(api); a["prerelease"] = True
    cases["prerelease"] = (a, sums, update)
    a = copy.deepcopy(api); a["draft"] = True
    cases["draft"] = (a, sums, update)
    a = copy.deepcopy(api); a["tag_name"] = "v0.2.7-rc.1"
    cases["non-stable tag"] = (a, sums, update)
    cases["missing update.json for v0.2.7"] = (api, sums, None)
    bad_sums = sums.replace(fake_sha(site.asset_name("0.2.7", "linux-x86_64.tar.gz")).encode(), b"0" * 64)
    a = copy.deepcopy(api); a["assets"][5]["digest"] = "sha256:" + hashlib.sha256(bad_sums).hexdigest()
    cases["checksum disagrees with API digest"] = (a, bad_sums, update)
    cases["checksum file altered"] = (api, sums + b"\n# x\n", update)
    short = b"".join(l + b"\n" for l in sums.splitlines()[:-1])
    a = copy.deepcopy(api); a["assets"][5]["digest"] = None
    cases["checksum file missing a package"] = (a, short, update)
    m = json.loads(update); m["assets"][0]["sha256"] = "f" * 64; m = json.dumps(m).encode()
    a = copy.deepcopy(api); a["assets"][6]["digest"] = "sha256:" + hashlib.sha256(m).hexdigest()
    cases["update.json hash disagrees"] = (a, sums, m)
    for name, (a, s, u) in cases.items():
        reason = rejects(a, s, u)
        check(f"rejects {name}", reason is not None, "accepted")
    old, old_sums, _ = fixture("0.2.5", manifest=False)
    check("rejects downgrade below the baseline", rejects(old, old_sums, None) is not None)
    check("rejects downgrade below the deployed record", rejects(api, sums, update, "v0.2.8") is not None)

    # resolve_release keeps the last good record.
    def args(**kw):
        base_args = dict(release_json=None, sums=None, update_json=None, fetch_latest=False,
                         deployed_record=None, strict_release=False)
        base_args.update(kw)
        return SimpleNamespace(**base_args)

    good_dir, bad_dir = tmp / "fx-good", tmp / "fx-bad"
    for d, (a, s, u) in ((good_dir, (api, sums, update)), (bad_dir, cases["missing macOS package"])):
        d.mkdir()
        (d / "release.json").write_text(json.dumps(a))
        (d / site.SUMS_NAME).write_bytes(s)
        (d / site.UPDATE_NAME).write_bytes(u)
    rec, status = site.resolve_release(args(release_json=str(good_dir / "release.json")))
    check("resolve: valid v0.2.7 files promote", rec["tag"] == "v0.2.7" and status["source"] == "release-json", str(status))
    rec, status = site.resolve_release(args(release_json=str(bad_dir / "release.json")))
    check("resolve: incomplete release keeps baseline", rec["tag"] == "v0.2.6" and "rejected" in status, str(status))
    deployed = tmp / "deployed.json"
    deployed.write_text(json.dumps(site.validate_release(api, sums, update, "v0.2.6")))
    rec, status = site.resolve_release(args(release_json=str(bad_dir / "release.json"), deployed_record=str(deployed)))
    check("resolve: incomplete release keeps the deployed v0.2.7", rec["tag"] == "v0.2.7" and status["source"] == "deployed",
          str(status))
    base_dir = tmp / "fx-base"
    base_dir.mkdir()
    b_api, b_sums = baseline_as_api()
    (base_dir / "release.json").write_text(json.dumps(b_api))
    (base_dir / site.SUMS_NAME).write_bytes(b_sums)
    rec, status = site.resolve_release(args(release_json=str(base_dir / "release.json"), deployed_record=str(deployed)))
    check("resolve: refuses to go back from deployed v0.2.7 to v0.2.6", rec["tag"] == "v0.2.7" and "rejected" in status,
          str(status))
    try:
        site.resolve_release(args(release_json=str(bad_dir / "release.json"), strict_release=True))
        check("resolve: --strict-release fails on a bad release", False, "no error")
    except SystemExit:
        check("resolve: --strict-release fails on a bad release", True)

    # End-to-end CLI build with the v0.2.7 fixture.
    out = tmp / "cli-027"
    run = subprocess.run([sys.executable, str(BUILD_SCRIPT), "--out", str(out), "--release-json",
                          str(good_dir / "release.json"), "--no-live-refresh"], capture_output=True, text=True)
    page = (out / "index.html").read_text("utf-8") if (out / "index.html").is_file() else ""
    check("CLI: v0.2.7 fixture renders v0.2.7 links in every locale", run.returncode == 0 and all(
        "/releases/download/v0.2.7/fashioncraft-0.2.7-macos-universal.dmg" in (out / r).read_text("utf-8")
        for r in LOCALES) and "v0.2.6" not in page, run.stderr[-300:])
    try:
        site.resolve_release(args(release_json=str(bad_dir / "release.json"), deployed_record="http://127.0.0.1:1/release.json"))
        check("resolve: http:// deployed-record failure is not masked as missing file", False, "no error")
    except SystemExit:
        check("resolve: http:// deployed-record failure is not masked as missing file", True)
    try:
        site.resolve_release(args(release_json=str(bad_dir / "release.json"), deployed_record="ftp://example.invalid/release.json"))
        check("resolve: unsupported deployed-record URL scheme fails closed", False, "no error")
    except SystemExit:
        check("resolve: unsupported deployed-record URL scheme fails closed", True)
    app_js = (out / "assets" / "app.js").read_text("utf-8")
    check("app.js requires update.json for v0.2.7+", "needsManifest" in app_js and '"update.json"' in app_js)
    out = tmp / "cli-sponsors"
    run = subprocess.run([sys.executable, str(BUILD_SCRIPT), "--out", str(out), "--sponsors-active"],
                         capture_output=True, text=True)
    sp_page = (out / "index.html").read_text("utf-8") if (out / "index.html").is_file() else ""
    check("CLI: --sponsors-active renders Sponsors link and widget",
          run.returncode == 0 and "https://github.com/sponsors/opopina" in sp_page and 'data-active="true"' in sp_page,
          run.stderr[-300:])
    out = tmp / "cli-bad"
    run = subprocess.run([sys.executable, str(BUILD_SCRIPT), "--out", str(out), "--release-json",
                          str(bad_dir / "release.json")], capture_output=True, text=True)
    record = json.loads((out / "release.json").read_text()) if (out / "release.json").is_file() else {}
    check("CLI: incomplete fixture builds the v0.2.6 baseline and warns",
          run.returncode == 0 and record.get("tag") == "v0.2.6" and "kept v0.2.6" in run.stderr, run.stderr[-300:])


def check_brands() -> None:
    names = [codecs.decode(n, "rot13") for n in BLOCKED_ROT13]
    pattern = re.compile("|".join(re.escape(n) for n in names), re.IGNORECASE)
    hits = []
    for rel in SCAN_PATHS:
        p = ROOT / rel
        files = [p] if p.is_file() else sorted(x for x in p.rglob("*") if x.is_file()) if p.is_dir() else []
        for f in files:
            if f.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp", ".gif"):
                continue
            for i, line in enumerate(f.read_text("utf-8", errors="replace").splitlines(), 1):
                if pattern.search(line):
                    hits.append(f"{f.relative_to(ROOT)}:{i}")
    check("brand-name scan of site sources and scripts: 0 hits", not hits, ", ".join(hits[:10]))
    return None


def check_output_brands(out: Path) -> None:
    names = [codecs.decode(n, "rot13") for n in BLOCKED_ROT13]
    pattern = re.compile("|".join(re.escape(n) for n in names), re.IGNORECASE)
    hits = [str(f.relative_to(out)) for f in out.rglob("*") if f.is_file() and f.suffix in (".html", ".css", ".js", ".json", ".xml", ".txt")
            and pattern.search(f.read_text("utf-8", errors="replace"))]
    check("brand-name scan of the built site: 0 hits", not hits, ", ".join(hits))


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--site", help="check an existing build instead of building one")
    ap.add_argument("--base-url", default="https://fashioncraft.design")
    args = ap.parse_args()

    with tempfile.TemporaryDirectory(prefix="fc-site-test-") as tmpdir:
        tmp = Path(tmpdir)
        if args.site:
            out = Path(args.site).resolve()
        else:
            out = tmp / "site"
            run = subprocess.run([sys.executable, str(BUILD_SCRIPT), "--out", str(out), "--base-url", args.base_url],
                                 capture_output=True, text=True)
            check("default build succeeds", run.returncode == 0, run.stderr[-500:])
            if run.returncode != 0:
                return report()
        pages = check_pages(out, args.base_url.rstrip("/"))
        check_links(out, pages)
        if not args.site:
            check_hashes(out)
        check_css(out)
        check_output_brands(out)
        check_release_sync(tmp)
        check_brands()
    return report()


def report() -> int:
    failed = [r for r in results if not r[0]]
    for ok, name, detail in results:
        print(("ok   " if ok else "FAIL ") + name + ("" if ok or not detail else f"  [{detail}]"))
    print(f"\n{len(results) - len(failed)} passed, {len(failed)} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
