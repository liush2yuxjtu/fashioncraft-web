# fashioncraft.design

The project website is a static site generated from this folder by
[`scripts/build-site.py`](../scripts/build-site.py) (Python 3 standard library only) and deployed
to GitHub Pages by [`.github/workflows/pages.yml`](../.github/workflows/pages.yml). Generated HTML is
never committed.

```text
site/src/
  template.html                     shared markup for every locale
  i18n/en.json, es.json, zh-hans.json   one string table per locale (same keys)
  site.json                         locales, links, funding status, demo videos
  release-baseline.json             verified v0.2.6 release record
  release-baseline.SHA256SUMS.txt   the v0.2.6 checksum file it was verified against
  assets/                           style.css, app.js, icons and posters
```

English is served at `/`, Spanish at `/es/` and Simplified Chinese at `/zh-hans/`. Every page has a
self-referencing canonical URL and reciprocal `hreflang` links (`en`, `es`, `zh-Hans`,
`x-default` = English). All internal links, stylesheets, scripts and images are relative, so the
same build works at `https://fashioncraft.design/` and at `https://opopina.github.io/fashioncraft/`.
Only canonical, `hreflang`, `og:` and sitemap URLs use `--base-url`.

## Preview locally

```sh
python3 scripts/build-site.py --out /tmp/fc-site
python3 -m http.server 8000 --directory /tmp/fc-site
# open http://localhost:8000/ , /es/ and /zh-hans/
```

To preview under a subpath, serve the parent folder of a build named after the repository, for
example `--out /tmp/pages/fashioncraft` and `python3 -m http.server 8000 --directory /tmp/pages`, then
open `http://localhost:8000/fashioncraft/`.

Options:

| Option | Effect |
| --- | --- |
| `--out DIR` | Output folder (default `dist/site`). A non-empty folder not made by this script is never replaced. |
| `--base-url URL` | Absolute URL for canonical, `hreflang`, Open Graph and the sitemap (default `https://fashioncraft.design`). |
| `--fetch-latest` (`--live-github`) | Read the latest release from the GitHub REST API and its same-tag `SHA256SUMS.txt` (and `update.json` from v0.2.7). |
| `--release-json FILE` | Use a saved REST release object; `--sums` and `--update-json` default to files beside it. |
| `--deployed-record URL\|FILE` | The live `release.json`; its tag is the downgrade floor and the fallback record. |
| `--strict-release` | Fail instead of keeping the last good record. |
| `--no-live-refresh` | Leave out the optional in-browser check for a newer release. |
| `--sponsors-active` | Show the sponsorship amount picker even while `site.json` marks Sponsors inactive (preview only). |

Run the checks with `python3 scripts/test-site.py` (builds into a temporary folder, no network), or
`python3 scripts/test-site.py --site DIR` for an existing build.

## Release sync

The pages always carry one complete release record: tag, release notes, five packages, sizes,
SHA-256 values and the checksum file, all pinned to the same tag. With JavaScript disabled, all three
systems, every package link and every checksum remain in the HTML.

A candidate release replaces the record only when all of these hold:

- the tag is a stable `vMAJOR.MINOR.PATCH`, with `draft` and `prerelease` both `false`;
- `windows-x64.msi`, `windows-x64-portable.zip`, `macos-universal.dmg`,
  `linux-x86_64.AppImage`, `linux-x86_64.tar.gz` and `SHA256SUMS.txt` each appear exactly once with
  state `uploaded`, a positive size and the expected `github.com/.../releases/download/<tag>/` URL;
- `SHA256SUMS.txt` has one well-formed 64-hex entry per package, and it and the packages agree with
  the API `digest` fields where present;
- from v0.2.7 on, `update.json` is also present and its version, tag, notes URL, names, URLs, sizes
  and hashes agree with the release (see the updater contract);
- the tag is not older than the baseline or the deployed record.

Otherwise the build keeps the deployed record (or the v0.2.6 baseline on the first deploy) and
prints a warning. If the sync fails and the deployed record cannot be read, the build stops so the
live site stays as it is. The built `release.json` records which source was used and any rejection.

`assets/app.js` may also ask the public REST API for a newer release once per browser session
(3-second timeout, no credentials, no token). It swaps tag, notes, links, sizes and hashes as a group
only when the same checks pass on the metadata it can read, and keeps the HTML on any error, rate
limit (`403`/`429`), older tag or incomplete release. Set `--no-live-refresh` to drop it.

To refresh the baseline after a release, regenerate `release-baseline.json` and
`release-baseline.SHA256SUMS.txt` from the published release. Never type hashes by hand.

## Deploy on GitHub Pages

1. Enable **Settings › Pages › Build and deployment › Source: GitHub Actions** before merging `.github/workflows/pages.yml` into `main` so the first push run succeeds.
2. Run **Actions › Website (GitHub Pages) › Run workflow** once. The site appears at
   `https://opopina.github.io/fashioncraft/`.
3. The workflow runs on pushes to `main` that touch the site, every six hours to pick up newly
   published releases, and on demand (run it after publishing a release for an immediate update).
4. For the custom domain, verify `fashioncraft.design` in the account's Pages settings, set it under
   **Settings › Pages › Custom domain**, add the Pages `A` records for `@` and a `www` CNAME to
   `opopina.github.io` at the DNS provider, then enable **Enforce HTTPS**. No `CNAME` file is needed
   with Actions deployments.
5. Optional: set the repository variable `SITE_BASE_URL` to change the canonical base URL.

## Funding links

`site.json` keeps `github_sponsors_active` and `kofi` honest. While `github_sponsors_active` is
`false`, the Sponsors button and amount picker stay hidden and a note explains that GitHub Sponsors
is being set up (`--sponsors-active` previews both). Ko-fi is not linked until a verified page
exists: set `links.kofi` to its URL and the button appears in every locale.

## Writing and assets

Copy follows the project's editorial rules: describe features as desktop features, keep the early
alpha note beside the downloads, keep the optional Assistant's billing separate from project
funding, and name no commercial garment CAD products. `scripts/test-site.py` scans the site sources
and the build for those names. Images come from the project's own screenshots and video posters.
