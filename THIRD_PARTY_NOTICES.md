# Third-Party Notices

This package redistributes third-party software.

## BusyBox

- Component: BusyBox WebAssembly runtime used by the shell worker
- Upstream project: [BusyBox](https://www.busybox.net/)
- Local build/reference repo: `../busybox-wasm`
- License: `GPL-2.0-only`

BusyBox assets are shipped in:

- `dist/assets/busybox/busybox.js`
- `dist/assets/busybox/busybox.wasm`

The package build also ships corresponding BusyBox-related source and build materials in:

- `dist/third_party/busybox-wasm/README.md`
- `dist/third_party/busybox-wasm/Makefile`
- `dist/third_party/busybox-wasm/.config`
- `dist/third_party/busybox-wasm/em-shell.c`
- `dist/third_party/busybox-wasm/em-shell.h`
- `dist/third_party/busybox-wasm/em-shell.js`
- `dist/third_party/busybox-wasm/nanozip.c`
- `dist/third_party/busybox-wasm/diff3.h`
- `dist/third_party/busybox-wasm/source/busybox.tar.bz2`
- `dist/third_party/busybox-wasm/source/diff3prog.c`
- `dist/third_party/busybox-wasm/source/miniz.zip`

Those files are copied during `pnpm run build` from the sibling `../busybox-wasm` workspace.

## Pyodide

- Component: Python runtime assets used by the Python worker
- Upstream project: [Pyodide](https://pyodide.org/)
- License: see the copied upstream license files within `dist/assets/pyodide/`

Pyodide assets are copied from `node_modules/pyodide/` into `dist/assets/pyodide/`.
