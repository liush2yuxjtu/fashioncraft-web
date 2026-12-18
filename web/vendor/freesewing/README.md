# Rebuild the FreeSewing browser bundle

Run from the repository root:

```sh
npm ci --prefix web/vendor/freesewing
npm run build --prefix web/vendor/freesewing
```

The build produces `web/vendor/freesewing.bundle.mjs`. The source distribution and the
static studio both include [THIRD_PARTY_LICENSES.txt](../THIRD_PARTY_LICENSES.txt).
When changing a dependency, inspect the esbuild metafile for inputs that contribute
bytes to the output and update the runtime notices for those packages. Use the npm
package license files when present and the pinned upstream source otherwise.
