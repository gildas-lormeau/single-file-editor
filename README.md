# SingleFile editor (beta)

A page to remove, replace, edit or add files in a page saved by SingleFile as an HTML, self-extracting or ZIP file. In an HTML file, it replaces the data URIs in place and keeps the other bytes; the text of the page is edited with short names in place of the data. In the other formats, it rebuilds the archive with the settings of the original: universal mode, PNG and PDF faces, password, metadata. Everything runs in the browser.

## Run

```sh
npm install
npm start
```

Then open http://127.0.0.1:8080/. The folder `lib/` holds the bundles of single-file-core. `npm run build` builds them again from the version in `package.json`, `npm run dev` from a working copy in `../single-file-core`.

## Files

- `src/archive-editor.js`: the engine, without any interface: `openArchive(data, { password })` and `saveArchive(archive, { removed, replaced, added })`.
- `src/page-editor.js`: the engine for plain HTML files, with the same functions.
- `src/data-uris.js`: finds the data URIs of pages, stylesheets and SVG images, also inside one another, and writes them back. Both engines use it.
- `src/names.js`: file names and types.
- `src/editor.js`: picks the engine.
- `src/app.js`: the interface.

## Tests

```sh
npm run lint
npm test
npx playwright install chromium firefox webkit
npm run test:ui
```

`npm test` needs Deno. `npm run test:ui -- chromium page.html` runs in one browser only, and also removes the fonts of a real page (it must hold at least two of them) and compares what is displayed.

## Limits

- Data URIs in scripts, comments and texts are left alone, and so are those of a `srcdoc` frame that are not in base64.
- Archives written since May 2019, by SingleFileZ or SingleFile, are recognized (`test/old-archives`). An archive with an unknown part around the ZIP data can be opened but not saved, so that nothing is lost silently.
- Files holding several pages are refused.
- The page must be named `index.html` in the archive.
- The bootstrap code of the file is replaced with the one of the current core.
- A proof of existence (`.ots`) of the original does not apply to the edited copy.

## License

GNU AGPL v3 or later, see `LICENSE`. The bundles in `lib/` also hold zip.js and fflate, see `THIRD-PARTY-LICENSES.txt`. The icon is based on the logo of SingleFile; `resources/icon.svg` is its source, `index.html` holds a copy so that the page loads nothing else.
