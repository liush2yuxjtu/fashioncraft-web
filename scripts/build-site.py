#!/usr/bin/env python3
"""Build the static fashioncraft.design website. Standard library only.

The site is generated from ``site/src``: one shared template, one string table per
locale and one validated release record. Every internal link is relative, so the same
output works at the apex domain (https://fashioncraft.design/) and under a project
Pages path (https://opopina.github.io/fashioncraft/).

Release record selection, in order:

* ``--release-json FILE``: a GitHub REST "release" object read from disk, with the
  release's ``SHA256SUMS.txt`` (``--sums``) and, from v0.2.7 on, ``update.json``
  (``--update-json``). Missing paths default to files beside ``FILE``.
* ``--fetch-latest``: read ``/repos/opopina/fashioncraft/releases/latest`` and the
  same-tag checksum file (and ``update.json`` from v0.2.7 on) over HTTPS.
* otherwise the verified baseline in ``site/src/release-baseline.json``.

A candidate is promoted only if it is a stable ``vMAJOR.MINOR.PATCH`` tag that is not
a draft or prerelease, lists every expected package and checksum file exactly once
with state ``uploaded``, a positive size and the expected download URL, has one
well-formed SHA-256 entry per package that agrees with the API digests, agrees with
``update.json`` where that manifest is required, and is not older than the baseline or
the deployed record. Otherwise the build keeps the last good record (the deployed
record when known, else the baseline) and reports why. ``--strict-release`` turns a
rejection into a failed build.
"""

from __future__ import annotations

import argparse
import hashlib
import html
import json
import os
import re
import shutil
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "site" / "src"
DEFAULT_OUT = ROOT / "dist" / "site"
MARKER = ".fashioncraft-site"

REPO = "opopina/fashioncraft"
REPO_URL = f"https://github.com/{REPO}"
API_LATEST = f"https://api.github.com/repos/{REPO}/releases/latest"

PACKAGE_KEYS = (
    "windows-x64.msi",
    "windows-x64-portable.zip",
    "macos-universal.dmg",
    "linux-x86_64.AppImage",
    "linux-x86_64.tar.gz",
)
SUMS_NAME = "SHA256SUMS.txt"
UPDATE_NAME = "update.json"
ASSET_KEYS = PACKAGE_KEYS + (SUMS_NAME,)
# Releases from this version on publish the desktop updater manifest beside the sums.
UPDATE_MANIFEST_SINCE = (0, 2, 7)

OS_ORDER = ("windows", "macos", "linux")
OS_LABEL = {"windows": "Windows", "macos": "macOS", "linux": "Linux"}
OS_PACKAGES = {
    "windows": ("windows-x64.msi", "windows-x64-portable.zip"),
    "macos": ("macos-universal.dmg",),
    "linux": ("linux-x86_64.AppImage", "linux-x86_64.tar.gz"),
}

STABLE_TAG = re.compile(r"^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$")
HEX64 = re.compile(r"^[0-9a-f]{64}$")
SUMS_LINE = re.compile(r"^([0-9A-Fa-f]{64}) [ *](\S(?:.*\S)?)$")
MAX_DOWNLOAD = 4 * 1024 * 1024


class ReleaseRejected(Exception):
    """A release candidate failed validation; the reason is the message."""


# --------------------------------------------------------------------------- release


def parse_tag(tag: object) -> tuple[int, int, int] | None:
    if not isinstance(tag, str):
        return None
    m = STABLE_TAG.match(tag)
    return tuple(int(x) for x in m.groups()) if m else None  # type: ignore[return-value]


def asset_name(version: str, key: str) -> str:
    return key if key in (SUMS_NAME, UPDATE_NAME) else f"fashioncraft-{version}-{key}"


def asset_url(tag: str, name: str) -> str:
    return f"{REPO_URL}/releases/download/{tag}/{name}"


def notes_url(tag: str) -> str:
    return f"{REPO_URL}/releases/tag/{tag}"


def _positive_int(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value > 0


def parse_sums(data: bytes | str) -> dict[str, str]:
    """Parse ``sha256sum`` output into ``{filename: lowercase hex}``."""
    text = data.decode("utf-8") if isinstance(data, bytes) else data
    sums: dict[str, str] = {}
    for number, raw in enumerate(text.splitlines(), 1):
        line = raw.strip()
        if not line:
            continue
        m = SUMS_LINE.match(line)
        if not m:
            raise ReleaseRejected(f"{SUMS_NAME} line {number} is not '<64 hex>  <file>'")
        digest, name = m.group(1).lower(), m.group(2)
        if name in sums and sums[name] != digest:
            raise ReleaseRejected(f"{SUMS_NAME} lists {name} twice with different hashes")
        sums[name] = digest
    return sums


def needs_update_manifest(version: tuple[int, int, int]) -> bool:
    return version >= UPDATE_MANIFEST_SINCE


def validate_release(
    api: object,
    sums_data: bytes | str,
    update_data: bytes | str | None = None,
    floor_tag: str | None = None,
) -> dict:
    """Validate a GitHub REST release object and return a normalized record."""
    if not isinstance(api, dict):
        raise ReleaseRejected("release metadata is not a JSON object")
    tag = api.get("tag_name")
    version = parse_tag(tag)
    if version is None:
        raise ReleaseRejected(f"tag {tag!r} is not a stable vMAJOR.MINOR.PATCH tag")
    assert isinstance(tag, str)
    if api.get("draft") is not False:
        raise ReleaseRejected(f"{tag} is a draft or does not say draft=false")
    if api.get("prerelease") is not False:
        raise ReleaseRejected(f"{tag} is a prerelease or does not say prerelease=false")
    floor = parse_tag(floor_tag)
    if floor is not None and version < floor:
        raise ReleaseRejected(f"{tag} would downgrade the site from {floor_tag}")
    if api.get("html_url") not in (None, notes_url(tag)):
        raise ReleaseRejected(f"{tag} release page URL is unexpected: {api.get('html_url')!r}")

    ver = tag[1:]
    required = list(ASSET_KEYS) + ([UPDATE_NAME] if needs_update_manifest(version) else [])
    assets = api.get("assets")
    if not isinstance(assets, list):
        raise ReleaseRejected(f"{tag} has no asset list")

    found: dict[str, dict] = {}
    for key in required:
        name = asset_name(ver, key)
        matches = [a for a in assets if isinstance(a, dict) and a.get("name") == name]
        if len(matches) != 1:
            raise ReleaseRejected(f"{tag} lists {name} {len(matches)} times (expected once)")
        asset = matches[0]
        if asset.get("state") != "uploaded":
            raise ReleaseRejected(f"{name} state is {asset.get('state')!r}, not 'uploaded'")
        if not _positive_int(asset.get("size")):
            raise ReleaseRejected(f"{name} has no positive size")
        if asset.get("browser_download_url") != asset_url(tag, name):
            raise ReleaseRejected(f"{name} download URL is unexpected")
        digest = asset.get("digest")
        if digest is not None:
            if not (isinstance(digest, str) and digest.startswith("sha256:") and HEX64.match(digest[7:])):
                raise ReleaseRejected(f"{name} API digest is malformed")
        found[key] = asset

    sums_bytes = sums_data.encode("utf-8") if isinstance(sums_data, str) else sums_data
    sums_digest = found[SUMS_NAME].get("digest")
    sums_sha = hashlib.sha256(sums_bytes).hexdigest()
    if sums_digest is not None and sums_digest != f"sha256:{sums_sha}":
        raise ReleaseRejected(f"{SUMS_NAME} content does not match its API digest")
    sums = parse_sums(sums_bytes)

    record_assets = []
    for key in PACKAGE_KEYS:
        name = asset_name(ver, key)
        sha = sums.get(name)
        if sha is None:
            raise ReleaseRejected(f"{SUMS_NAME} has no entry for {name}")
        digest = found[key].get("digest")
        if digest is not None and digest != f"sha256:{sha}":
            raise ReleaseRejected(f"{name} checksum differs from its API digest")
        record_assets.append(
            {"key": key, "name": name, "url": asset_url(tag, name), "size": found[key]["size"], "sha256": sha}
        )
    record_assets.append(
        {
            "key": SUMS_NAME,
            "name": SUMS_NAME,
            "url": asset_url(tag, SUMS_NAME),
            "size": found[SUMS_NAME]["size"],
            "sha256": sums_sha,
        }
    )

    if needs_update_manifest(version):
        if update_data is None:
            raise ReleaseRejected(f"{tag} needs {UPDATE_NAME} but none was read")
        _validate_update_manifest(tag, update_data, found[UPDATE_NAME], record_assets)

    published = api.get("published_at")
    return {
        "tag": tag,
        "version": ver,
        "notes_url": notes_url(tag),
        "published_at": published if isinstance(published, str) else None,
        "assets": record_assets,
    }


def _validate_update_manifest(tag: str, data: bytes | str, api_asset: dict, assets: list[dict]) -> None:
    raw = data.encode("utf-8") if isinstance(data, str) else data
    digest = api_asset.get("digest")
    if digest is not None and digest != "sha256:" + hashlib.sha256(raw).hexdigest():
        raise ReleaseRejected(f"{UPDATE_NAME} content does not match its API digest")
    try:
        manifest = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as err:
        raise ReleaseRejected(f"{UPDATE_NAME} is not valid JSON: {err}") from None
    if not isinstance(manifest, dict):
        raise ReleaseRejected(f"{UPDATE_NAME} is not a JSON object")
    if manifest.get("version") != tag[1:]:
        raise ReleaseRejected(f"{UPDATE_NAME} version {manifest.get('version')!r} differs from {tag}")
    if manifest.get("tag", tag) != tag:
        raise ReleaseRejected(f"{UPDATE_NAME} tag {manifest.get('tag')!r} differs from {tag}")
    if manifest.get("notes_url", notes_url(tag)) != notes_url(tag):
        raise ReleaseRejected(f"{UPDATE_NAME} notes_url differs from the release page")
    entries = manifest.get("assets")
    if not isinstance(entries, list):
        raise ReleaseRejected(f"{UPDATE_NAME} has no asset list")
    for asset in assets:
        if asset["key"] == SUMS_NAME:
            continue
        matches = [e for e in entries if isinstance(e, dict) and e.get("name") == asset["name"]]
        if len(matches) != 1:
            raise ReleaseRejected(f"{UPDATE_NAME} lists {asset['name']} {len(matches)} times (expected once)")
        entry = matches[0]
        if entry.get("url") != asset["url"]:
            raise ReleaseRejected(f"{UPDATE_NAME} URL for {asset['name']} differs from the release")
        if entry.get("sha256") != asset["sha256"]:
            raise ReleaseRejected(f"{UPDATE_NAME} hash for {asset['name']} differs from {SUMS_NAME}")
        if entry.get("size") != asset["size"]:
            raise ReleaseRejected(f"{UPDATE_NAME} size for {asset['name']} differs from the release")


def check_record(record: object, what: str = "release record") -> dict:
    """Structural check of a normalized record (baseline or previously deployed)."""
    if not isinstance(record, dict):
        raise ReleaseRejected(f"{what} is not a JSON object")
    tag = record.get("tag")
    if parse_tag(tag) is None:
        raise ReleaseRejected(f"{what} tag {tag!r} is not stable")
    assert isinstance(tag, str)
    if record.get("version") != tag[1:] or record.get("notes_url") != notes_url(tag):
        raise ReleaseRejected(f"{what} version or notes URL does not match {tag}")
    assets = record.get("assets")
    if not isinstance(assets, list) or [a.get("key") for a in assets if isinstance(a, dict)] != list(ASSET_KEYS):
        raise ReleaseRejected(f"{what} must list exactly {', '.join(ASSET_KEYS)} in order")
    for asset in assets:
        name = asset_name(tag[1:], asset["key"])
        if asset.get("name") != name or asset.get("url") != asset_url(tag, name):
            raise ReleaseRejected(f"{what} has an unexpected name or URL for {asset['key']}")
        if not _positive_int(asset.get("size")):
            raise ReleaseRejected(f"{what} has no positive size for {name}")
        if not (isinstance(asset.get("sha256"), str) and HEX64.match(asset["sha256"])):
            raise ReleaseRejected(f"{what} has no valid SHA-256 for {name}")
    return {k: record[k] for k in ("tag", "version", "notes_url", "published_at", "assets") if k in record}


def load_baseline() -> dict:
    return check_record(json.loads((SRC / "release-baseline.json").read_text("utf-8")), "baseline")


def http_get(url: str, max_bytes: int = MAX_DOWNLOAD) -> bytes:
    headers = {"User-Agent": "fashioncraft-site-build"}
    if url.startswith("https://api.github.com/"):
        headers["Accept"] = "application/vnd.github+json"
        headers["X-GitHub-Api-Version"] = "2022-11-28"
        token = os.environ.get("GITHUB_TOKEN")
        if token:
            headers["Authorization"] = f"Bearer {token}"
    if not url.startswith("https://"):
        raise ReleaseRejected(f"refusing non-HTTPS URL {url}")
    request = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(request, timeout=20) as response:  # follows redirects
        body = response.read(max_bytes + 1)
    if len(body) > max_bytes:
        raise ReleaseRejected(f"{url} is larger than {max_bytes} bytes")
    return body


def fetch_latest(floor_tag: str | None) -> dict:
    api = json.loads(http_get(API_LATEST).decode("utf-8"))
    tag = api.get("tag_name") if isinstance(api, dict) else None
    version = parse_tag(tag)
    if version is None:
        raise ReleaseRejected(f"latest tag {tag!r} is not a stable vMAJOR.MINOR.PATCH tag")
    assert isinstance(tag, str)
    sums = http_get(asset_url(tag, SUMS_NAME))
    update = http_get(asset_url(tag, UPDATE_NAME)) if needs_update_manifest(version) else None
    return validate_release(api, sums, update, floor_tag)


def load_release_files(release_json: Path, sums: Path | None, update: Path | None, floor_tag: str | None) -> dict:
    api = json.loads(release_json.read_text("utf-8"))
    sums_path = sums or release_json.with_name(SUMS_NAME)
    update_path = update or release_json.with_name(UPDATE_NAME)
    update_data = update_path.read_bytes() if update_path.is_file() else None
    return validate_release(api, sums_path.read_bytes(), update_data, floor_tag)


def load_deployed(source: str) -> dict | None:
    """Read a previously deployed ``release.json``. ``None`` means none deployed (404)."""
    if source.startswith("http://"):
        source = "https://" + source[len("http://"):]
    try:
        if source.startswith("https://"):
            url = source.rstrip("/") if source.endswith(".json") else source.rstrip("/") + "/release.json"
            data = http_get(url)
        elif "://" in source:
            raise ValueError(f"unsupported deployed-record URL scheme: {source!r}")
        else:
            data = Path(source).read_bytes()
    except urllib.error.HTTPError as err:
        if err.code == 404:
            return None
        raise
    except FileNotFoundError:
        return None
    return check_record(json.loads(data.decode("utf-8")), "deployed record")


def resolve_release(args: argparse.Namespace) -> tuple[dict, dict]:
    """Pick the release record for this build. Returns ``(record, status)``."""
    baseline = load_baseline()
    fallback, floor = baseline, baseline["tag"]
    deployed_unknown = None
    if args.deployed_record:
        try:
            deployed = load_deployed(args.deployed_record)
        except (ReleaseRejected, OSError, ValueError) as err:
            deployed, deployed_unknown = None, str(err)
        if deployed and parse_tag(deployed["tag"]) >= parse_tag(baseline["tag"]):
            fallback, floor = deployed, deployed["tag"]

    if not (args.release_json or args.fetch_latest):
        return fallback, {"source": "deployed" if fallback is not baseline else "baseline", "tag": fallback["tag"]}

    try:
        if args.release_json:
            record = load_release_files(Path(args.release_json), args.sums and Path(args.sums),
                                        args.update_json and Path(args.update_json), floor)
            source = "release-json"
        else:
            record = fetch_latest(floor)
            source = "github"
        return record, {"source": source, "tag": record["tag"]}
    except (ReleaseRejected, OSError, ValueError) as err:
        reason = str(err) or err.__class__.__name__
    if args.strict_release:
        raise SystemExit(f"release sync failed: {reason}")
    if deployed_unknown is not None:
        raise SystemExit(
            f"release sync failed ({reason}) and the deployed record could not be read "
            f"({deployed_unknown}); keeping the live deployment"
        )
    status = {
        "source": "deployed" if fallback is not baseline else "baseline",
        "tag": fallback["tag"],
        "rejected": reason,
    }
    return fallback, status


# --------------------------------------------------------------------------- render

PLACEHOLDER = re.compile(r"\{\{\s*([\w.:\-]+)\s*\}\}")


def esc(value: object) -> str:
    return html.escape(str(value), quote=True)


def inline(text: str) -> str:
    """Escape text, then allow **strong** and `code`."""
    out = esc(text)
    out = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", out)
    out = re.sub(r"`([^`]+)`", r"<code>\1</code>", out)
    return out


def render_template(template: str, strings: dict, ctx: dict, links: dict) -> str:
    def sub(m: re.Match) -> str:
        name = m.group(1)
        if name.startswith("t."):
            return inline(strings[name[2:]])
        if name.startswith("a."):
            return esc(strings[name[2:]])
        if name.startswith("links."):
            return esc(links[name[6:]])
        if name not in ctx:
            raise KeyError(f"template placeholder {name!r} has no value")
        return ctx[name]

    return PLACEHOLDER.sub(sub, template)


def size_label(size: int) -> str:
    return f"{size / 1048576:.1f} MB"


def rel_href(from_path: str, to_path: str) -> str:
    """Relative link between two locale directories ('' is the site root)."""
    if from_path == to_path:
        return "./"
    up = "../" * from_path.count("/")
    return (up + to_path) if (up or to_path) else "./"


def verify_command(os_key: str, name: str) -> str:
    if os_key == "windows":
        return f"Get-FileHash -Algorithm SHA256 -LiteralPath '.\\{name}'"
    if os_key == "macos":
        return f'shasum -a 256 "{name}"'
    return f'sha256sum "{name}"'


def os_card(os_key: str, assets: dict, s: dict) -> str:
    primary, *alts = OS_PACKAGES[os_key]

    def sha_row(key: str) -> str:
        ident = "sha-" + re.sub(r"[^a-z0-9]+", "-", key.lower())
        return (
            f'   <div class="sha"><span class="h">{esc(s["dl.sha"])}</span>'
            f'<code id="{ident}" data-asset-sha="{esc(key)}">{esc(assets[key]["sha256"])}</code>'
            f'<button type="button" class="copy" data-copy-target="{ident}" hidden>{esc(s["dl.copy"])}</button></div>'
        )

    def meta(key: str) -> str:
        a = assets[key]
        return (
            f'<span data-asset-name="{esc(key)}">{esc(a["name"])}</span> · '
            f'<span data-asset-size="{esc(key)}">{esc(size_label(a["size"]))}</span>'
        )

    lines = [
        f'  <article class="os-card" id="os-{os_key}" data-os-card="{os_key}">',
        f"   <h3>{OS_LABEL[os_key]}</h3>",
        f'   <p class="req">{inline(s[f"dl.{os_key}_req"])}</p>',
        f'   <a class="dl-main" data-asset="{esc(primary)}" href="{esc(assets[primary]["url"])}">'
        f'<span class="dl-main-t">{inline(s[f"dl.{os_key}"])}</span>'
        f'<span class="dl-main-f">{meta(primary)}</span></a>',
        sha_row(primary),
    ]
    for key in alts:
        lines += [
            f'   <p class="dl-alt"><a data-asset="{esc(key)}" href="{esc(assets[key]["url"])}">'
            f'{inline(s[f"dl.{os_key}_alt"])}</a> <span class="meta">{meta(key)}</span></p>',
            sha_row(key),
        ]
    lines += [f'   <p class="hint">{inline(s[f"dl.{os_key}_hint"])}</p>', "  </article>"]
    return "\n".join(lines)


def demo_card(video: dict, title: str, desc: str, root: str, s: dict) -> str:
    url = f"https://www.youtube.com/watch?v={video['id']}"
    return (
        '   <article class="demo-card">\n'
        f'    <a class="vid" href="{esc(url)}" rel="noopener"><img src="{root}assets/{esc(video["poster"])}" '
        f'width="1280" height="720" alt="" loading="lazy">'
        '<span class="play" aria-hidden="true"><svg width="18" height="20" viewBox="0 0 26 28"><path d="M5 3l18 11L5 25z" fill="#efe9dc"/></svg></span>'
        f'<span class="vcap"><i>{esc(video["duration"])}</i>YouTube</span></a>\n'
        f'    <h3><a href="{esc(url)}" rel="noopener">{inline(title)}</a></h3>\n'
        f"    <p>{inline(desc)}</p>\n"
        "   </article>"
    )


def load_strings(locales: list[dict]) -> dict[str, dict]:
    tables = {}
    for loc in locales:
        tables[loc["code"]] = json.loads((SRC / "i18n" / f"{loc['code']}.json").read_text("utf-8"))
    ref = set(tables["en"])
    for code, table in tables.items():
        missing, extra = ref - set(table), set(table) - ref
        if missing or extra:
            raise SystemExit(f"i18n/{code}.json key mismatch: missing {sorted(missing)}, extra {sorted(extra)}")
    return tables


def render_locale(loc: dict, cfg: dict, s: dict, record: dict, base_url: str, opts: dict) -> str:
    template = (SRC / "template.html").read_text("utf-8")
    links = cfg["links"]
    root = "../" * loc["path"].count("/")
    assets = {a["key"]: a for a in record["assets"]}
    tag = record["tag"]
    locales = cfg["locales"]
    sums_link = f'<a data-asset="{SUMS_NAME}" href="{esc(assets[SUMS_NAME]["url"])}">{SUMS_NAME}</a>'

    def with_sums(key: str) -> str:
        return inline(s[key]).replace("{sums}", sums_link)

    lang_links = "\n".join(
        f'   <a href="{rel_href(loc["path"], other["path"])}" hreflang="{other["hreflang"]}" lang="{other["lang"]}"'
        + (' aria-current="page"' if other["code"] == loc["code"] else "")
        + f' data-lang-link>{esc(other["label"])}</a>'
        for other in locales
    )
    alternates = [
        f'<link rel="alternate" hreflang="{o["hreflang"]}" href="{esc(base_url + "/" + o["path"])}">' for o in locales
    ]
    default = next(o for o in locales if o["code"] == cfg["default_locale"])
    alternates.append(f'<link rel="alternate" hreflang="x-default" href="{esc(base_url + "/" + default["path"])}">')

    videos = cfg["videos"]
    demo_cards = "\n".join(
        [
            demo_card(videos["hero"], s["demo.hero_t"], s["demo.hero_d"], root, s),
            demo_card(videos["cargo"], s["demo.cargo_t"], s["demo.cargo_d"], root, s),
            demo_card(videos["vest"], s["demo.vest_t"], s["demo.vest_d"], root, s),
        ]
    )

    sponsors_on = bool(opts["sponsors_active"])
    notes = []
    if not sponsors_on:
        notes.append(f'    <p class="pending">{inline(s["support.sponsors_pending"])}</p>')
    if not links.get("kofi"):
        notes.append(f'    <p class="pending">{inline(s["support.kofi_pending"])}</p>')
    sponsor_link = (
        f'     <a class="cta cta-chalk" href="{esc(links["github_sponsors"])}" data-sponsor-base>{inline(s["support.sponsor"])}</a>\n'
        if sponsors_on
        else ""
    )
    kofi_link = (
        f'     <a class="cta cta-thread" href="{esc(links["kofi"])}">{inline(s["support.kofi"])}</a>\n'
        if links.get("kofi")
        else ""
    )
    fuel_widget = (
        '   <div class="fuel" data-fuel data-active="true" hidden>\n'
        f'    <p class="fuel-h">{inline(s["support.widget"])}</p>\n'
        f'    <div class="fseg" role="group" aria-label="{esc(s["support.frequency"])}">\n'
        f'     <button type="button" data-freq="monthly" aria-pressed="true">{inline(s["support.monthly"])}</button>\n'
        f'     <button type="button" data-freq="once" aria-pressed="false">{inline(s["support.once"])}</button>\n'
        '    </div>\n'
        '    <div class="amts">\n'
        '     <button type="button" data-amt="5" aria-pressed="false">$5</button>\n'
        '     <button type="button" data-amt="15" aria-pressed="true">$15</button>\n'
        '     <button type="button" data-amt="50" aria-pressed="false">$50</button>\n'
        f'     <label class="cust">$<input type="number" min="1" max="10000" step="1" inputmode="numeric" placeholder="{esc(s["support.custom"])}" aria-label="{esc(s["support.custom_label"])}" data-custom></label>\n'
        '    </div>\n'
        f'    <p><a class="cta cta-thread" href="{esc(links["github_sponsors"])}" data-fuel-cta data-cta-monthly="{esc(s["support.cta_monthly"])}" data-cta-once="{esc(s["support.cta_once"])}" data-cta-invalid="{esc(s["support.invalid"])}">{inline(s["support.sponsor"])}</a></p>\n'
        f'    <p class="fee">{inline(s["support.fee"])}</p>\n'
        '   </div>'
        if sponsors_on
        else ""
    )

    msi = assets["windows-x64.msi"]
    variants = {key: s[f"var.{key}"] for key in PACKAGE_KEYS}
    published = (record.get("published_at") or "")[:10]
    dl_title = inline(s["dl.title"]).replace("{version}", f"<span data-release-tag>{esc(tag)}</span>")
    if published:
        when = f'<time data-release-date datetime="{esc(published)}">{esc(published)}</time>'
        dl_title += f' <small class="pub">{inline(s["dl.published"]).replace("{date}", when)}</small>'

    ctx = {
        "lang": esc(loc["lang"]),
        "root": root,
        "repo": esc(REPO),
        "live_release": "on" if opts["live_refresh"] else "off",
        "canonical": esc(base_url + "/" + loc["path"]),
        "hreflang_links": "\n".join(alternates),
        "og_locale": {"en": "en_US", "es": "es_ES", "zh-hans": "zh_CN"}.get(loc["code"], "en_US"),
        "og_image": esc(f"{base_url}/assets/fashioncraft-workspace.jpg"),
        "asset_version": opts["asset_version"],
        "release_tag": esc(tag),
        "release_notes": esc(record["notes_url"]),
        "lang_links": lang_links,
        "quick_default_url": esc(msi["url"]),
        "quick_default_title": esc(s["quick.download_for"].replace("{os}", "Windows")),
        "quick_default_size": esc(size_label(msi["size"])),
        "quick_default_name": esc(msi["name"]),
        "quick_default_sha": esc(msi["sha256"]),
        "quick_default_cmd": esc(verify_command("windows", msi["name"])),
        "video_hero_url": esc(f"https://www.youtube.com/watch?v={videos['hero']['id']}"),
        "video_hero_poster": esc(videos["hero"]["poster"]),
        "video_hero_duration": esc(videos["hero"]["duration"]),
        "demo_cards": demo_cards,
        "dl_title": dl_title,
        "os_cards": "\n".join(os_card(k, assets, s) for k in OS_ORDER),
        "dl_verify_text": with_sums("dl.verify_text"),
        "verify_intro": with_sums("verify.intro"),
        "name_msi": esc(msi["name"]),
        "name_dmg": esc(assets["macos-universal.dmg"]["name"]),
        "name_appimage": esc(assets["linux-x86_64.AppImage"]["name"]),
        "sponsor_link": sponsor_link,
        "kofi_link": kofi_link,
        "fuel_widget": fuel_widget,
        "funding_notes": "\n".join(notes),
        "variant_labels": f' data-variants="{esc(json.dumps(variants, ensure_ascii=False))}"',
    }
    return render_template(template, s, ctx, links)


def sitemap(cfg: dict, base_url: str) -> str:
    rows = ['<?xml version="1.0" encoding="UTF-8"?>',
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">']
    for loc in cfg["locales"]:
        rows.append(f"  <url><loc>{esc(base_url + '/' + loc['path'])}</loc>")
        for other in cfg["locales"]:
            rows.append(
                f'    <xhtml:link rel="alternate" hreflang="{other["hreflang"]}" href="{esc(base_url + "/" + other["path"])}"/>'
            )
        rows.append("  </url>")
    rows.append("</urlset>")
    return "\n".join(rows) + "\n"


def prepare_out(out: Path) -> None:
    if out.exists():
        if not out.is_dir():
            raise SystemExit(f"{out} exists and is not a directory")
        if any(out.iterdir()) and not (out / MARKER).is_file():
            raise SystemExit(f"{out} is not empty and was not made by this script; refusing to replace it")
        shutil.rmtree(out)
    out.mkdir(parents=True)
    (out / MARKER).write_text("Generated by scripts/build-site.py\n", "utf-8")


def build(out: Path, record: dict, status: dict, base_url: str, live_refresh: bool = True,
          sponsors_active: bool | None = None) -> None:
    cfg = json.loads((SRC / "site.json").read_text("utf-8"))
    base_url = base_url.rstrip("/")
    strings = load_strings(cfg["locales"])
    digest = hashlib.sha256()
    for name in ("style.css", "app.js"):
        digest.update((SRC / "assets" / name).read_bytes())
    opts = {
        "live_refresh": live_refresh,
        "asset_version": digest.hexdigest()[:10],
        "sponsors_active": cfg["funding_notes"].get("github_sponsors_active", False)
        if sponsors_active is None else sponsors_active,
    }
    prepare_out(out)
    shutil.copytree(SRC / "assets", out / "assets")
    for loc in cfg["locales"]:
        target = out / loc["path"] / "index.html"
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(render_locale(loc, cfg, strings[loc["code"]], record, base_url, opts), "utf-8")
    (out / "release.json").write_text(json.dumps({**record, "sync": status}, indent=2) + "\n", "utf-8")
    (out / "sitemap.xml").write_text(sitemap(cfg, base_url), "utf-8")
    (out / "robots.txt").write_text(f"User-agent: *\nAllow: /\nSitemap: {base_url}/sitemap.xml\n", "utf-8")
    (out / ".nojekyll").write_text("", "utf-8")


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--out", default=str(DEFAULT_OUT), help="output directory (default: dist/site)")
    p.add_argument("--base-url", default=None, help="absolute site URL for canonical/hreflang (default: site.json)")
    p.add_argument("--release-json", help="GitHub REST release object on disk")
    p.add_argument("--sums", help="SHA256SUMS.txt for --release-json (default: beside it)")
    p.add_argument("--update-json", help="update.json for --release-json (default: beside it)")
    p.add_argument("--fetch-latest", "--live-github", action="store_true", dest="fetch_latest",
                   help="read the latest release from the GitHub API")
    p.add_argument("--deployed-record", help="URL or path of the deployed release.json (downgrade floor)")
    p.add_argument("--strict-release", action="store_true", help="fail instead of keeping the last good record")
    p.add_argument("--no-live-refresh", action="store_true", help="disable the optional in-browser release check")
    p.add_argument("--sponsors-active", action="store_true", help="show the amount picker (preview)")
    args = p.parse_args(argv)

    cfg = json.loads((SRC / "site.json").read_text("utf-8"))
    base_url = (args.base_url or cfg["base_url"]).rstrip("/")
    if not re.match(r"^https?://[^/\s]+(/[^\s]*)?$", base_url):
        raise SystemExit(f"--base-url must be an absolute http(s) URL, got {base_url!r}")
    record, status = resolve_release(args)
    out = Path(args.out).resolve()
    build(out, record, status, base_url, not args.no_live_refresh, True if args.sponsors_active else None)
    if "rejected" in status:
        message = f"release sync kept {status['tag']}: {status['rejected']}"
        print(f"::warning title=Release sync::{message}" if os.environ.get("GITHUB_ACTIONS") else f"warning: {message}",
              file=sys.stderr)
    print(f"built {out} with {record['tag']} ({status['source']})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
