# Security notes

- **API keys** are stored on the server only: AES-256-GCM encrypted in SQLite with a key derived from `APP_SECRET` (or `DATA_DIR/.secret`). Environment variables take priority. The browser only ever sees "set ••••1234". Keys are never included in backups.
- **Logs**: every log line and every error shown to the user passes through a redactor that removes known keys and key-like strings.
- **Network exposure**: the server listens on `127.0.0.1` unless `HOST` says otherwise, and refuses to start on any other address without `APP_PASSWORD`. Login uses a signed, HTTP-only, SameSite=Lax cookie (30 days) with a timing-safe password check and a short lockout after 5 wrong attempts.
- **Paid requests**: refused by the server in Free-only mode (default). Otherwise each needs an approval whose amount covers the server's own estimate. Automatic runs never use paid providers. Every request and blocked attempt is recorded on the Cost page.
- **Files**: uploads are checked with FFprobe, stored under random ids, and served only by id. ZIP imports reject entries that would escape the import folder. Paths stored in the database are relative to `DATA_DIR` and checked before use.
- **FFmpeg**: no user text is placed in filter strings; captions and overlays go through an escaped ASS subtitle file.
- **Headers**: nosniff, SAMEORIGIN framing, same-origin referrers.
- **Piper / local Stable Diffusion settings** let the app owner choose a program path and a local URL. Anyone who can sign in can change them, so keep `APP_PASSWORD` private.

Known dependency advisories (Dec 2026): `effect` via the Prisma CLI (build-time tooling only) and `minimatch` via `archiver`'s glob helper (this app never passes user input to globs). Neither is reachable from requests. Run `npm audit` after updates.
