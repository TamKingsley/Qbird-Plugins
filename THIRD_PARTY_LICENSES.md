# Third-party licenses

The build inlines the following packages into `build/<package>/preview.html`. Their licenses apply
to those bundles even though the source of this repository is MIT.

| Package | Version | License | Used by | Notes |
| --- | --- | --- | --- | --- |
| docx-preview | 0.3.7 | Apache-2.0 | office-preview | Renders OOXML wordprocessing documents |
| jszip | 3.10.2 | MIT OR GPL-3.0-or-later | office-preview (via docx-preview) | Used under the MIT option |
| xlsx (SheetJS Community Edition) | 0.18.5 | Apache-2.0 | office-preview | Reads xlsx/xls workbooks |
| fflate | 0.8.4 | MIT | office-preview (via docx-preview) | Deflate helpers |

Apache-2.0 obligations: keep this file, keep the license text and any `NOTICE` content shipped with
the package, and state that the files were modified (they were bundled and minified). The full
license texts are available in each package's `node_modules/<name>` folder at build time and in the
corresponding upstream repositories.

No package here is a "preview-only" stripped build from an unofficial fork; all of them come from
their upstream npm releases.
