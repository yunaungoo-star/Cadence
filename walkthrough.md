# Security Summary

A full bug, deployment-readiness, and web security review was completed across the Cadence client application, Express telemetry server, Vite build configuration, and Firestore security rules.

## Reviewed Files

- **Server & Build**: `server.ts`, `vite.config.ts`, `package.json`, `tsconfig.json`, `index.html`, `.env.example`
- **Firestore & Rules**: `firestore.rules`, `firebase-blueprint.json`, `firebase-applet-config.json`, `eslint.config.mjs`, `src/lib/firebase.ts`
- **Client State, Validation & Device Telemetry**: `src/hooks/useRealtimeWorkspace.ts`, `src/lib/validation.ts`, `src/lib/device.ts`, `src/lib/securityScan.ts`
- **UI & Export Surfaces**: `src/App.tsx`, `src/components/WorkspaceToolsPanel.tsx`, `src/components/ErrorBoundary.tsx`, `src/components/SecurityScanView.tsx`

## Issues Resolved

| Issue | Severity | Where Fixed | Resolution |
| :--- | :--- | :--- | :--- |
| Spreadsheet formula injection on CSV export | Medium | `src/components/WorkspaceToolsPanel.tsx` (`escapeCsvCell`) | Strips line breaks and prefixes cells whose trimmed start begins with `=`, `+`, `-`, `@`, or `\t` with a single quote (`'`) before CSV quoting. |
| Unmatched `/api/*` paths returning HTML fallback | Low | `server.ts` | Added an explicit `app.use('/api', ...)` JSON `404` handler before Vite middleware and production static serving, plus `503` guard when `dist/index.html` is absent and `dotfiles: 'ignore'` on static files. |
| Unbounded SSE telemetry connections | Low | `server.ts` (`/api/system/stream`) | Capped concurrent telemetry SSE clients at `100`, returning HTTP `503` if capacity is reached. |
| Missing email / unverified account cascading writes | Medium | `src/hooks/useRealtimeWorkspace.ts` (`ensureUserProfile`, `onAuthStateChanged`) | Validates non-empty email (`>= 3` chars) and `emailVerified === true` before initializing profile/device sync, surfaces a non-fatal auth notice if missing, and aborts stale/failed profile setup before attaching listeners. |
| Device metadata bounds & crash on deleted device rename | Low | `src/lib/device.ts`, `src/hooks/useRealtimeWorkspace.ts` | Clamped `cpuCores` (`0..1024`) and `memoryGB` (`0..4096`) with `Number.isFinite` checks, sanitized `platform`/`browser` with non-empty fallbacks, and updated `renameCurrentDevice` to create the document if absent rather than throwing on `updateDoc`. |
| Unconstrained avatar URL scheme | Low | `src/hooks/useRealtimeWorkspace.ts`, `src/App.tsx` | Restricted persisted and rendered `photoURL` values to `https://` URLs. |
| Vite 8 native config loader deprecation warning | Low | `vite.config.ts` | Replaced `__dirname` with ESM `fileURLToPath(import.meta.url)` so production builds complete cleanly without deprecation warnings. |

## Safeguards Verified

- **Owner-Isolated Firestore Access**: `firestore.rules` enforces default-deny globally, requires verified authentication (`request.auth.token.email_verified == true`) for all writes, enforces strict owner equality (`request.auth.uid == userId`), disallows collection listing on `/users`, enforces server timestamps (`request.time`), restricts allowed keys/diffs per operation, and validates field formats and lengths. `npx eslint firestore.rules` passes with zero errors.
- **HTTP Response Hardening**: `server.ts` disables `X-Powered-By`, sets `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: camera=(), microphone=(), geolocation=()`, and adds `Cache-Control: no-store` plus `Cross-Origin-Resource-Policy: same-origin` on `/api/*` routes while preserving preview iframe compatibility.
- **XSS & Secret Boundaries**: All UI views render user content through React's default text escaping with zero raw HTML injection (`dangerouslySetInnerHTML` is unused). No API secrets or credentials exist in client code or static build output (`dist/`).
- **Dependency Audit Assessment**: `bun audit` flags two transitive advisories in upstream packages: `@grpc/grpc-js@1.9.16` (pulled transitively by `firebase` for Node gRPC transport; Cadence only uses browser Firestore WebChannel/REST SDKs) and `cross-spawn@7.0.6` (pulled by `eslint` dev/rules tooling; Windows batch-file specific and outside the Linux runtime). Neither is reachable in Cadence's runtime or production build.

## PoC Verification

### 1. CSV Formula Neutralization (`src/components/WorkspaceToolsPanel.tsx`)
- **Simulated Input**: Task title `=HYPERLINK("https://example.com","Click")` or `  +1+1` exported via **Workspace Tools -> Import & Export -> Download CSV**.
- **Trace**: `escapeCsvCell()` collapses `\r`/`\n` to spaces, checks `/^[=+\-@\t]/.test(safe.trimStart())`, and prepends `'`, producing `"'=HYPERLINK(""https://example.com"",""Click"")"` and `"'  +1+1"`. Spreadsheet applications treat the cell strictly as literal text rather than evaluating a formula.

### 2. Unmatched API Route Handling (`server.ts`)
- **Request**: `GET /api/nonexistent` against the production server (`NODE_ENV=production`).
- **Response**: Matches `app.use('/api', ...)` prior to the SPA fallback and returns HTTP `404` with `Content-Type: application/json` (`{"error":"API endpoint not found"}`), `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, and no `X-Powered-By` header.
