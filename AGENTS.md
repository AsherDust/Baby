# Repository Guidelines

## Project Structure & Module Organization

This is a static, browser-only app with no build step. `index.html` is the entry point; `js/core/` holds page-independent logic and `js/app/` holds the interface. Scripts attach to the shared `Baby` namespace, so their order in `index.html` matters. Styles are grouped in `css/`; hand-written content and generated data live in `data/`; source generators are in `scripts/`. Tests are split between `tests/unit.test.js`, other top-level test files, and isolated pages under `tests/browser/`.

## Build, Test, and Development Commands

- `python3 -m http.server 8000` serves the app locally at `http://localhost:8000`.
- `sh tests/run.sh` runs logic, service-worker, and offline generator checks on macOS using its JavaScriptCore and Python.
- `sh tests/browser/run.sh` runs all page checks in headless Chrome; pass suite names (for example, `records sync`) to select checks. Use `contrast:dark` for dark mode.
- `sh tests/browser/shot.sh today 390x844 's=main&w=390' 2` captures a page screenshot.

## Coding Style & Naming Conventions

Follow nearby code: JavaScript uses two-space indentation, semicolons, single quotes, and `camelCase`; constants use the existing uppercase style. Keep reusable logic in `js/core/` and UI behavior in `js/app/`. Add new wording to `lang/zh.js` when using translation keys. When adding a script or stylesheet, register it in both `index.html` and `FILES` in `sw.js`; bump `CACHE` after moving or renaming files. Document saved-data merge behavior in `SCHEMA` in `js/core/merge.js` whenever adding a data field.

## Testing Guidelines

Use descriptive test names and extend the relevant unit or browser suite. Browser tests clear and seed storage and must run only on localhost; `storage` exercises IndexedDB. Run the focused browser suites while iterating, then the full relevant script before submitting. Browser checks require Chrome; `tests/run.sh` requires macOS JavaScriptCore.

## Agent Work Files

Keep work-in-progress artifacts created during repository work under `work/YYYY-MM-DD/`, using the date the task starts. Continue an existing task in its original folder. Store plans, to-do lists, result notes, research notes, screenshots, and temporary test pages there; do not put them in the repository root or source directories. Use relative image links in notes (for example, `images/01-example.png`) so the folder remains portable. `work/` is excluded through `.git/info/exclude`; do not stage or commit its contents. Screenshots may be captured first in `/tmp/baby-shots/`, then copy selected images into that task's `images/` folder.

## Commit & Pull Request Guidelines

Recent commits use short, sentence-case imperative subjects such as “Add…”, “Fix…”, or “Drop…”. Keep each change focused. PRs should explain user-visible behavior and implementation impact, list checks run, and include screenshots for visual changes. Call out saved-data or cloud-sync effects; link a related issue when one exists.
