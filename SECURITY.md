# Security

local-design is a **local** editor and export tool. It is not a multi-user network service.

## Local HTTP server

`local-design open` and `npm run dev` bind to loopback (`127.0.0.1` by default). Every request is checked:

- **Host** must be `127.0.0.1`, `localhost`, or `[::1]`, with the configured port. Other hosts return 403 (DNS rebinding).
- **Origin**, when present, must be the matching `http://` loopback origin. Other origins return 403 (CSRF).
- A **per-process random token** is injected into the served editor page and required on every `/api` call (`X-Local-Design-Token` header, or `token` query on GET routes that cannot set headers). Missing token: 401. Wrong token: 403.
- Write requests require `Content-Type: application/json`.
- `GET /api/document` is read-only: a missing file is 404 and is never created.
- Document paths must end with `.design.json`.
- Document and watch paths are allowed only if they are inside the workspace (the directory of `--file`, or `--workspace` / `LOCAL_DESIGN_WORKSPACE`, or the process working directory when neither is set), **or** they were chosen through a native New/Open dialog in this server process (session allowlist), **or** they are on the recent-file list, still exist, and end with `.design.json`. The client cannot send a raw path for a new location.
- Recent files are stored in the OS user config directory (`~/.config/local-design/recent.json` on Linux, `~/Library/Application Support/local-design/recent.json` on macOS, `%APPDATA%\local-design\recent.json` on Windows). Missing paths are dropped from the list. Limit: 8.
- Opening a document makes **that file's directory** the asset root for `/api/asset` for that document (same document-directory jail as before).
- **HTTP export** does not take a client output path. The editor opens a native save/folder dialog on the server; the API stores an opaque handle for that process and writes only there. Unknown or expired handles are rejected. Batch files stay inside the chosen folder; a `..` pattern is rejected. Existing files require confirmation (`409` `code: "exists"`) unless the native save dialog already confirmed replace. Directories are never overwritten or deleted as files. CLI and MCP still take `--out` / `--out-dir` / `outPath` / `outDir`.

Do not expose this server on a public interface. Do not share a running editor URL with untrusted pages.

## Desktop and selection sharing

The Electron window uses a sandboxed renderer with context isolation and Node integration disabled. Its in-memory session adds a random header for that window’s loopback origin. Requests without the header cannot fetch the desktop editor page.

**Share with MCP** is optional and scoped to an open document. It stores frame and layer IDs, save state and a timestamp under `selections/` beside the recent-file list. The directory name is a hash of the resolved path. Other processes running as the same user can read this data. The editor refreshes it every 15 seconds and requests deletion when sharing stops. A crash can leave files on disk. The MCP tool ignores entries older than 90 seconds. Turning sharing off does not revoke an MCP client’s existing filesystem access.

The editor compares a content digest before writing to catch stale saves. This is an optimistic check. It cannot lock out an unrelated writer between the check and the rename.

## Images

- Editor `/api/asset` and export only read files inside the **document directory** (plus optional `--asset-root` / `LOCAL_DESIGN_ASSET_ROOTS` on CLI/MCP export).
- Paths are compared with **realpaths**, so symlinks cannot escape.
- Only PNG, JPEG, GIF, WebP, and SVG bytes are served by `/api/asset` or embedded on export.
- `file:` URLs are rejected.
- Remote `http(s)` images may display in the editor (the browser loads them). Export **does not** fetch remote images; use a local file or a data URL.

## Reporting

Use GitHub private vulnerability reporting (the repository **Security** tab → **Report a vulnerability**). Do not open a public issue for an unfixed remote code execution path.
