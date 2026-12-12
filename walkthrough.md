# Security Summary

A full UI/UX, deployment-readiness, and API security review was completed across the Cadence client application, Express telemetry server, Vite build configuration, Firestore security rules, and project documentation.

## Reviewed Files

- **Server & Build**: `server.ts`, `vite.config.ts`, `package.json`, `tsconfig.json`, `index.html`, `.env.example`, `SECURITY.md`
- **Firestore & Rules**: `firestore.rules`, `firebase-blueprint.json`, `firebase-applet-config.json`, `eslint.config.mjs`, `src/lib/firebase.ts`
- **Client State, Validation & Device Telemetry**: `src/hooks/useRealtimeWorkspace.ts`, `src/hooks/useSystemTelemetry.ts`, `src/lib/validation.ts`, `src/lib/device.ts`, `src/lib/securityScan.ts`, `src/lib/theme.ts`
- **UI & Export Surfaces**: `src/App.tsx`, `src/components/LiveDashboardView.tsx`, `src/components/TasksWorkspace.tsx`, `src/components/WorkspaceToolsPanel.tsx`, `src/components/NetworkObservabilityView.tsx`, `src/components/SystemTelemetryView.tsx`, `src/components/SecurityScanView.tsx`, `src/components/DevicesView.tsx`, `src/components/ErrorBoundary.tsx`

## Issues Resolved

| Issue | Severity | Where Fixed | Resolution |
| :--- | :--- | :--- | :--- |
| Permissive `/api/*` HTTP methods & unguarded JSON parse errors | Medium | `server.ts` | Added an `/api` method guard before body parsing returning HTTP `405` (`Allow: GET, HEAD`) JSON on mutating methods, scoped `express.json({ limit: '64kb' })` to `/api`, added structured JSON `400`/`413` error handling, and added a final error handler that omits stack traces. |
| Single-client SSE stream exhaustion & incomplete broadcast cleanup | Medium | `server.ts` (`/api/system/stream`) | Enforced a `15`-stream per-IP cap alongside the `100`-stream global cap (`503`), wired idempotent cleanup across `req.close`, `res.close`, `res.error`, and periodic broadcast write errors via `sseCleanupHandlers`, and `.unref()`ed background intervals. |
| Unthrottled DNS probe & `/proc` host scan endpoints | Low | `server.ts` | Added per-IP sliding-window rate limiters returning `429` + `Retry-After` on `/api/network/probe`, `/api/system/security-scan`, and `/api/system/stats`. |
| Missing `Strict-Transport-Security` header behind HTTPS proxy | Low | `server.ts` | Sets `Strict-Transport-Security: max-age=31536000; includeSubDomains` when `req.secure` or HTTPS `X-Forwarded-Proto` is present while preserving iframe preview compatibility. |
| Verbose error fallback & missing async rejection catches | Low | `src/components/ErrorBoundary.tsx`, `TasksWorkspace.tsx`, `WorkspaceToolsPanel.tsx`, `SecurityScanView.tsx`, `DevicesView.tsx` | Truncated fallback error details without exposing internal Firestore paths, and added explicit `catch` handlers with user-facing feedback across quick-add, batch import, archive, security scan, and device actions. |
| Safari/mobile Blob URL revocation race on JSON exports | Low | `src/components/NetworkObservabilityView.tsx`, `src/components/SystemTelemetryView.tsx` | Appended export anchor tags cleanly and delayed `URL.revokeObjectURL` by `1000ms`. |
| Placeholder GitHub security policy boilerplate | Low | `SECURITY.md` | Replaced default `5.1.x`/`4.0.x` template text with an accurate Cadence (`main` / `0.0.x`) vulnerability reporting policy. |
| Spreadsheet formula injection on CSV export | Medium | `src/components/WorkspaceToolsPanel.tsx` (`escapeCsvCell`) | Strips line breaks and prefixes cells whose trimmed start begins with `=`, `+`, `-`, `@`, or `\t` with a single quote (`'`) before CSV quoting. |
| Unmatched `/api/*` paths returning HTML fallback | Low | `server.ts` | Added an explicit `app.use('/api', ...)` JSON `404` handler before Vite middleware and production static serving, plus `503` guard when `dist/index.html` is absent and `dotfiles: 'ignore'` on static files. |
| Missing email / unverified account cascading writes | Medium | `src/hooks/useRealtimeWorkspace.ts` (`ensureUserProfile`, `onAuthStateChanged`) | Validates non-empty email (`>= 3` chars) and `emailVerified === true` before initializing profile/device sync, surfaces a non-fatal auth notice if missing, and aborts stale/failed profile setup before attaching listeners. |
| Device metadata bounds & crash on deleted device rename | Low | `src/lib/device.ts`, `src/hooks/useRealtimeWorkspace.ts` | Clamped `cpuCores` (`0..1024`) and `memoryGB` (`0..4096`) with `Number.isFinite` checks, sanitized `platform`/`browser` with non-empty fallbacks, and updated `renameCurrentDevice` to create the document if absent rather than throwing on `updateDoc`. |
| Unconstrained avatar URL scheme | Low | `src/hooks/useRealtimeWorkspace.ts`, `src/App.tsx` | Restricted persisted and rendered `photoURL` values to `https://` URLs. |

## Safeguards Verified

- **Owner-Isolated Firestore Access**: `firestore.rules` enforces default-deny globally, requires verified authentication (`request.auth.token.email_verified == true`) for all writes, enforces strict owner equality (`request.auth.uid == userId`), disallows collection listing on `/users`, enforces server timestamps (`request.time`), restricts allowed keys/diffs per operation, and validates field formats and lengths. `npx eslint firestore.rules` passes with zero errors.
- **HTTP Response Hardening**: `server.ts` disables `X-Powered-By`, sets `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: camera=(), microphone=(), geolocation=()`, adds `Strict-Transport-Security` when served over HTTPS, and sets `Cache-Control: no-store` plus `Cross-Origin-Resource-Policy: same-origin` on `/api/*` routes while preserving preview iframe compatibility.
- **XSS & Secret Boundaries**: All UI views render user content through React's default text escaping with zero raw HTML injection (`dangerouslySetInnerHTML` is unused). No API secrets or credentials exist in client code or static build output (`dist/`).
- **Dependency Audit Assessment**: `bun audit` flags 9 transitive advisories across 4 upstream packages: `@grpc/grpc-js@1.9.16` (via `firebase > @firebase/firestore-compat`; Node gRPC unused in browser WebChannel SDK), `websocket-driver@0.8.1` (3 high advisories via `firebase > @firebase/database-compat`; Realtime Database unused), `cross-spawn@7.0.6` (via `eslint` dev tooling; Windows batch-file specific and outside the Linux runtime), and `minimatch@11.0.9` (low severity via `eslint` dev tooling). None are reachable in Cadence's runtime or production bundle.

## PoC Verification

### 1. API Method Guard & Structured Error Handling (`server.ts`)
- **Request**: `POST /api/health` with `-H "Content-Type: application/json" -d '{"broken":'` against the running server on `http://127.0.0.1:3000`.
- **Expected & Observed Behavior**: Intercepted by the `/api` method guard prior to body parsing and returns HTTP `405` with `Allow: GET, HEAD`, `Content-Type: application/json`, and `{"error":"Method not allowed"}` (no HTML stack trace or server version leakage).

### 2. Unmatched API Route Handling (`server.ts`)
- **Request**: `GET /api/nonexistent` against the running server on `http://127.0.0.1:3000`.
- **Response**: Matches `app.use('/api', ...)` prior to Vite/SPA fallback and returns HTTP `404` with `Content-Type: application/json` (`{"error":"API endpoint not found"}`), `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, `Cross-Origin-Resource-Policy: same-origin`, and no `X-Powered-By` header.

### 3. Endpoint Rate Limiting & Transport Policy (`server.ts`)
- **Request**: `GET /api/network/probe` with `-H "X-Forwarded-Proto: https"`, followed by sustained burst polling exceeding `30` requests within `30s`.
- **Response**: Initial requests return `200` JSON with `Strict-Transport-Security: max-age=31536000; includeSubDomains`; requests beyond `30 / 30s` return HTTP `429` JSON with `Retry-After` header.

### 4. CSV Formula Neutralization (`src/components/WorkspaceToolsPanel.tsx`)
- **Simulated Input**: Task title `=HYPERLINK("https://example.com","Click")` or `  +1+1` exported via **Workspace Tools -> Import & Export -> Download CSV**.
- **Trace**: `escapeCsvCell()` collapses `\r`/`\n` to spaces, checks `/^[=+\-@\t]/.test(safe.trimStart())`, and prepends `'`, producing `"'=HYPERLINK(""https://example.com"",""Click"")"` and `"'  +1+1"`. Spreadsheet applications treat the cell strictly as literal text rather than evaluating a formula.
