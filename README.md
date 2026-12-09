# Cadence

Real-time cross-device task management workspace paired with live CPU, memory, network observability, runtime, and device security telemetry.

Cadence combines an owner-isolated Cloud Firestore workspace with a Node.js + Express telemetry backend that streams host hardware, Linux `/proc` network counters, and runtime metrics over Server-Sent Events (SSE) every second.

---

## Features

### Live Dashboard
- **Real-Time Operations Command Center**: Animated radial CPU/RAM/completion rings, orbital connected-device constellation, interactive `Bars` / `Trend` live telemetry chart, and Task Pipeline donut breakdown.
- **Tactical Problem Filter & Quick Remediation**: Filter active attention items across compute, runtime, overdue tasks, devices, and security, with one-click task logging.

### Network Observability
- **Single-Pane Network Telemetry**: Live RX/TX throughput (kbps/Mbps), packet rates (`pkt/s`), interface health matrix (`All Interfaces`, `External Only`, `Issues Only`), and cumulative RX/TX error/drop counters sampled from `/proc/net/dev` and `os.networkInterfaces()`.
- **Dynamic L2/L3 Topology & Root-Cause Inspector**: Interactive SVG dependency map linking the browser workstation, host NICs, server host, active TCP listening ports (`/proc/net/tcp` & `/proc/net/udp`), and DNS resolver nodes.
- **Active DNS & Endpoint Probing**: On-demand reachability checks via `/api/network/probe` and `/api/health` round-trip timing, plus JSON export.

### Synchronized Task Workspace
- **Real-Time Multi-Device Sync**: Tasks created, updated, or archived on one device sync immediately across all signed-in sessions via Cloud Firestore (`onSnapshot`).
- **List & Board Views**: Switch between a sortable task list and a 3-column Kanban workflow (`To Do`, `In Progress`, `Done`), plus Workspace Tools (Focus Timer, batch Markdown/CSV/JSON import & export, Archive Manager).
- **Rich Task Controls & Shortcuts**: Priorities (`low`, `medium`, `high`, `urgent`), custom lists, due dates, notes, bulk actions, draft auto-save in `localStorage`, and `n` keyboard shortcut to open the `+ New Task` modal.

### System Monitor, Devices & Security Posture
- **1-Second SSE Telemetry Stream**: Subscribes to `/api/system/stream` with a 300-sample (5-minute) rolling history window, per-core CPU breakdown, V8 heap stats, event loop delay (`mean`, `p99`, `max`), and configurable alert thresholds.
- **Connected Devices**: Tracks active browser/device sessions with OS platform, browser engine, CPU cores, approximate RAM, heartbeat status, rename, and remote revocation.
- **Live Device Security & Smart Protection**: Evaluates HTTPS/Web Crypto context, Google email verification, browser permission posture (`navigator.permissions`), and host security checks from `/api/system/security-scan`, persisting immutable audit reports to Firestore.

### Dynamic Themes & Bilingual UI
- **Adaptive & Palette Themes**: Live telemetry-reactive theme mode (`Live`) or manual palettes (`Cobalt`, `Emerald`, `Indigo`, `Amber`, `Rose`) that style the entire workspace frame, with Light & Dark appearance toggles.
- **Bilingual Interface**: Instant switching between **English** and **Myanmar (`မြန်မာ`)**, backed by bundled `Pyidaungsu-Regular` and `Pyidaungsu-Bold` WOFF2 fonts.

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide React, Motion
- **Backend**: Node.js (v22.18+ for native `node server.ts` execution), Express 4, `tsx` (for development)
- **Authentication & Database**: Firebase Authentication (Google Sign-In via `signInWithPopup`) & Cloud Firestore
- **Telemetry**: Node.js `os`, `v8`, `fs`, `dns/promises`, and `perf_hooks` (`monitorEventLoopDelay`) over Server-Sent Events (SSE)

---

## Project Structure

```text
├── server.ts                        # Express server, SSE telemetry sampler, DNS probe, and Vite dev middleware
├── firebase-blueprint.json          # Firestore schema blueprint (UserProfile, Task, DeviceSession, SecurityScan)
├── firestore.rules                  # Hardened owner-isolated Firestore security rules
├── firestore.rules.test.ts          # Firestore security rules test suite
├── firebase-applet-config.json      # Firebase Web SDK project & database configuration
├── eslint.config.mjs                # ESLint config including @firebase/eslint-plugin-security-rules
├── index.html                       # App entry point
├── public/fonts/                    # Pyidaungsu Regular & Bold WOFF2 fonts
└── src/
    ├── App.tsx                      # Main workspace shell, sidebar navigation, theme presets, and modal state
    ├── index.css                    # Tailwind CSS v4 theme palettes, embossed headings, and animations
    ├── types/app.ts                 # Shared TypeScript interfaces
    ├── hooks/
    │   ├── useRealtimeWorkspace.ts  # Firebase Auth + real-time Firestore subscriptions & mutations
    │   └── useSystemTelemetry.ts    # SSE client, history buffer, pause/resume, and threshold tracking
    ├── lib/
    │   ├── firebase.ts              # Firebase initialization, named DB binding, and Firestore error reporting
    │   ├── i18n.tsx                 # English & Myanmar dictionaries and LanguageProvider
    │   ├── securityScan.ts          # Client-side & host security audit runner
    │   ├── device.ts                # Client device detection and session ID helpers
    │   ├── theme.ts                 # Dynamic theme presets and adaptive mood resolution
    │   ├── validation.ts            # Input limits and task validation
    │   └── formatters.ts            # Byte, uptime, and relative time formatters
    └── components/
        ├── LiveDashboardView.tsx          # Default home dashboard with radial gauges, charts, and attention queue
        ├── NetworkObservabilityView.tsx   # Single-pane network topology, bandwidth analytics, probes, and NIC matrix
        ├── TasksWorkspace.tsx             # Synchronized task list/board, + New Task toolbar, and filters
        ├── TaskEditorModal.tsx            # Create/edit task modal with local draft persistence
        ├── WorkspaceToolsPanel.tsx        # Focus Timer, batch Import/Export, and Archive manager
        ├── SystemTelemetryView.tsx        # Deep-dive CPU cores, memory, runtime latency, and alert thresholds
        ├── LiveMetricChart.tsx            # Real-time SVG telemetry chart
        ├── CompactSystemWidget.tsx        # Sidebar live CPU & memory status widget
        ├── DevicesView.tsx                # Active & historical device session management
        ├── SecurityScanView.tsx           # Live security posture dashboard and immutable scan history
        ├── ActivityView.tsx               # Synchronized task replication log
        └── ErrorBoundary.tsx              # Top-level React error boundary
```

---

## API Endpoints

All API routes are served by `server.ts`:

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Health check returning `{ ok: true, timestamp }`. |
| `GET` | `/api/system/stats` | Returns the latest `SystemSnapshot` (including `networkTelemetry`) and up to 300 historical points (5 minutes). |
| `GET` | `/api/system/stream` | Server-Sent Events (`text/event-stream`) pushing a `SystemSnapshot` every 1,000 ms. |
| `GET` | `/api/network/probe` | Performs server-side DNS lookup timing (`hostname`, `localhost`, `dns.google`) and returns active listening TCP ports and interface counts. |
| `GET` | `/api/system/security-scan` | Runs live host security checks (OpenSSL, process UID, RAM/heap headroom, event loop p99, disk capacity, `dist/.env` isolation, HTTP policy, network surface). |

---

## Complete Firebase Setup Guide

Cadence uses **Firebase Authentication (Google Sign-In)** and **Cloud Firestore** (client SDK with owner-isolated security rules — no `firebase-admin` service account is required).

### Step 1: Create or Select a Firebase Project
1. Open the [Firebase Console](https://console.firebase.google.com/).
2. Click **Create a project** (or select your existing Google Cloud / Firebase project).
3. Complete the project creation wizard and note your **Project ID** (for example, `my-cadence-project`).

### Step 2: Enable Google Authentication & Authorized Domains
Cadence authenticates users with `GoogleAuthProvider` and `signInWithPopup` in `src/lib/firebase.ts`, and `firestore.rules` requires `request.auth.token.email_verified == true`.

1. In the Firebase Console sidebar, go to **Build > Authentication** and click **Get started**.
2. Open the **Sign-in method** tab, click **Google**, toggle **Enable**, set a **Project support email**, and click **Save**.
3. Open **Authentication > Settings > Authorized domains** and verify that every domain serving Cadence is listed:
   - `localhost` (for local development)
   - Your production hostname (for example, `*.run.app` Cloud Run URL or your custom domain)

> **Important:** If your production domain is missing from **Authorized domains**, clicking **Sign in with Google** will fail with `auth/unauthorized-domain`.

### Step 3: Create a Cloud Firestore Database
1. In the Firebase Console sidebar, go to **Build > Firestore Database** and click **Create database**.
2. Choose **Standard edition** or **Enterprise edition** and select a Cloud Firestore location near your users.
3. Choose **Start in production mode** (we will deploy Cadence's hardened `firestore.rules` in Step 5).
4. Note the **Database ID**:
   - Standard default databases use `(default)`.
   - Named databases (such as AI Studio-provisioned Enterprise databases) use a custom ID (for example, `ai-studio-<uuid>`).

### Step 4: Register a Web App & Configure `firebase-applet-config.json`
1. In the Firebase Console, click the gear icon next to **Project Overview** and open **Project settings**.
2. Under **Your apps**, click the **Web (`</>`)** icon to register a web app, then copy the generated `firebaseConfig` object.
3. Update `firebase-applet-config.json` in the project root with your project's values:

```json
{
  "projectId": "YOUR_FIREBASE_PROJECT_ID",
  "appId": "YOUR_FIREBASE_APP_ID",
  "apiKey": "YOUR_FIREBASE_WEB_API_KEY",
  "authDomain": "YOUR_FIREBASE_PROJECT_ID.firebaseapp.com",
  "firestoreDatabaseId": "(default)",
  "storageBucket": "YOUR_FIREBASE_PROJECT_ID.firebasestorage.app",
  "messagingSenderId": "YOUR_MESSAGING_SENDER_ID",
  "measurementId": "",
  "oAuthClientId": "",
  "recaptchaSiteKey": ""
}
```

> **Critical (`firestoreDatabaseId`):** `src/lib/firebase.ts` initializes Firestore with `getFirestore(app, firebaseConfig.firestoreDatabaseId)`. If you use a named Firestore database instead of `(default)`, set `firestoreDatabaseId` to that exact database ID; otherwise Firestore will report `"the client is offline"` or `NOT_FOUND`.

### Step 5: Validate and Deploy Firestore Security Rules
All user data in Cadence is strictly owner-isolated under `/users/{userId}` as defined in `firebase-blueprint.json` and enforced by `firestore.rules`:

- `/users/{userId}` — Private `UserProfile` (owner `get`/`create`/`update` only; `list` and `delete` denied).
- `/users/{userId}/tasks/{taskId}` — Synchronized `Task` documents with field-level schema validation and action-scoped `update` rules.
- `/users/{userId}/devices/{deviceId}` — Registered `DeviceSession` heartbeats and hardware metadata.
- `/users/{userId}/securityScans/{scanId}` — Immutable `SecurityScan` audit records (`allow update: if false`).

Before deploying `firestore.rules` to your own Firebase project:

1. **Lint the rules locally** (uses `@firebase/eslint-plugin-security-rules` configured in `eslint.config.mjs`):
   ```bash
   npx eslint firestore.rules
   ```
2. **Install the Firebase CLI and authenticate** (if not already installed):
   ```bash
   npm install -g firebase-tools
   firebase login
   ```
3. **Target your Firebase project**:
   ```bash
   firebase use YOUR_FIREBASE_PROJECT_ID
   ```
4. **Create `firebase.json` in the repository root** if deploying via the Firebase CLI (omit `"database"` if using `(default)`):
   ```json
   {
     "firestore": {
       "database": "YOUR_FIRESTORE_DATABASE_ID",
       "rules": "firestore.rules"
     }
   }
   ```
5. **Deploy the rules**:
   ```bash
   firebase deploy --only firestore:rules
   ```

> **Quota & Troubleshooting Notes:**
> - **Permission Denied**: Verify `firestore.rules` is deployed to the exact `firestoreDatabaseId` configured in `firebase-applet-config.json` and that the signed-in Google account has a verified email (`email_verified == true`).
> - **Free-Tier Quotas**: Firestore Enterprise Spark/free-tier caps reset daily at midnight Pacific Time (50k read units, 40k write units, 50k real-time update units per day). Always review `firestore.rules` before sharing your deployment broadly.

---

## Step-by-Step Deployment Guide

### 1. Prerequisites
- **Node.js `22.18+`** (recommended, as `npm start` executes `node server.ts` directly using Node's native TypeScript type stripping) — or **Node.js `20+`** if starting the server with `npx tsx server.ts`
- **npm** (or **Bun**)
- A configured Firebase project (see [Complete Firebase Setup Guide](#complete-firebase-setup-guide) above)

### 2. Install Dependencies
```bash
npm install
```

### 3. Configure Environment Variables
Copy `.env.example` to `.env` when running outside AI Studio or with custom server settings:

```bash
cp .env.example .env
```

Supported environment variables:

| Variable | Required | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `PORT` | No | `3000` | Port Express listens on (`0.0.0.0:$PORT`). |
| `NODE_ENV` | Prod only | `development` | Set to `production` so `server.ts` serves the built `dist/` bundle instead of Vite dev middleware. |
| `APP_URL` | Optional | — | Public HTTPS URL where Cadence is hosted. |
| `GEMINI_API_KEY` | Optional | — | Server-side Gemini API key if extending backend AI endpoints (never expose this with a `VITE_` prefix). |

> **Security Note:** Never place `.env` or `.env.local` inside `dist/`. Cadence's `/api/system/security-scan` endpoint explicitly checks for leaked `.env` files inside `dist/`, and `server.ts` serves `dist/` with `{ dotfiles: 'ignore' }`.

### 4. Local Development & Pre-Deploy Verification
Run Cadence locally (Express + Vite middleware on `http://localhost:3000`):

```bash
npm run dev
```

Before building or deploying to production, run all checks:

```bash
# 1. TypeScript type check
npm run lint

# 2. Firestore security rules lint
npx eslint firestore.rules

# 3. Build production client bundle into dist/
npm run build
```

### 5. Run the Production Server Locally
Test the exact production build locally before deploying:

```bash
NODE_ENV=production PORT=3000 npm start
```

Verify that `server.ts` responds cleanly:
- Open `http://localhost:3000` in your browser.
- `GET http://localhost:3000/api/health` returns `{"ok":true,"timestamp":...}`.
- `GET http://localhost:3000/api/network/probe` returns DNS latency and listening ports.

---

## Cloud & Container Deployment Options

Because Cadence uses a Node.js backend (`server.ts`) for live Linux `/proc` network telemetry, OS CPU/RAM sampling, DNS probing, and 1-second SSE streams, deploy it as a **Node.js web service or container** rather than static-only hosting.

### Option A: Deploy to Google Cloud Run (Recommended)
1. **Create a `Dockerfile`** in the project root:
   ```dockerfile
   FROM node:22-slim AS builder
   WORKDIR /app
   COPY package*.json ./
   RUN npm ci
   COPY . .
   RUN npm run build

   FROM node:22-slim AS runner
   WORKDIR /app
   ENV NODE_ENV=production
   ENV PORT=3000
   COPY package*.json ./
   RUN npm ci --omit=dev
   COPY --from=builder /app/dist ./dist
   COPY server.ts firebase-applet-config.json ./
   EXPOSE 3000
   USER node
   CMD ["npm", "start"]
   ```
2. **Deploy with `gcloud`**:
   ```bash
   gcloud run deploy cadence \
     --source . \
     --region asia-southeast1 \
     --port 3000 \
     --allow-unauthenticated \
     --timeout 3600
   ```
   > `--timeout 3600` keeps long-lived `/api/system/stream` SSE connections healthy without premature gateway disconnects.
3. **Allowlist the Cloud Run URL in Firebase**:
   - Copy the deployed `https://cadence-xxxx.a.run.app` URL.
   - Add its hostname to **Firebase Console > Authentication > Settings > Authorized domains**.

### Option B: Deploy on a Linux VPS with Nginx Reverse Proxy
If running on Ubuntu/Debian behind Nginx or Caddy:

1. Build and run Cadence with a process manager (such as `systemd` or `pm2`) using `NODE_ENV=production PORT=3000 npm start`.
2. Configure **HTTPS (TLS)** (via Let's Encrypt / Certbot or Caddy) so `window.isSecureContext` and `crypto.subtle` remain active for browser security checks and Google Sign-In.
3. **Disable proxy buffering for SSE** in your Nginx server block so 1-second telemetry events arrive immediately:
   ```nginx
   server {
       listen 443 ssl http2;
       server_name cadence.example.com;

       location /api/system/stream {
           proxy_pass http://127.0.0.1:3000;
           proxy_http_version 1.1;
           proxy_set_header Connection "";
           proxy_set_header Host $host;
           proxy_set_header X-Forwarded-Proto $scheme;
           proxy_buffering off;
           proxy_cache off;
           proxy_read_timeout 3600s;
       }

       location / {
           proxy_pass http://127.0.0.1:3000;
           proxy_http_version 1.1;
           proxy_set_header Host $host;
           proxy_set_header X-Forwarded-Proto $scheme;
       }
   }
   ```

---

## Post-Deployment Verification Checklist

After deployment, verify each layer in the live environment:

1. **API & Telemetry**: Visit `/api/health`, `/api/system/stats`, and `/api/network/probe`, and confirm the **Live Dashboard** and **Network Observability** views show `Live 1s telemetry stream`.
2. **Authentication**: Click **Sign in with Google** and verify the popup completes without `auth/unauthorized-domain`.
3. **Firestore Sync**: Create a task in **Tasks** and confirm it persists across page reloads and syncs to a second browser session under **Devices**.
4. **Security Audit**: Open **Security** and click **Run Security Scan** to confirm HTTPS (`isSecureContext`), Web Crypto, HTTP security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`), non-root process status, and zero `.env` exposure in `dist/`.

---

## License

Apache-2.0
