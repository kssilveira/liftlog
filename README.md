# LiftLog

![LiftLog](./icons/og-image.png)

Zero-dependency, offline-first PWA for hybrid strength + running tracking, hosted on GitHub Pages and stored privately in your browser's `localStorage`.

**Live App:** [kssilveira.github.io/liftlog](https://kssilveira.github.io/liftlog/)

## Features

- **2×6-Month Hybrid Structure:**
  - **Window 1 (Strength — Oct–Mar Northern / Apr–Sep Southern Hemisphere):** Straight-set strength ladders (`3×5 → 3×8` Squat/Bench, `3×4 → 3×6` Deadlift, `3×6 → 3×10` OHP) alternating Squat (Session A) and Deadlift (Session B) so recovery stays high.
  - **Window 2 (Outdoor 10K — Apr–Sep Northern / Oct–Mar Southern Hemisphere):** `2×5 @ RPE 7–8` strength maintenance alongside outdoor running.
- **Extra Session Presets:** Upper Recovery, 1-Week Deload (`2×5 @ 80%`), Upper Day, and 15-min Home Session (Pull-ups, Push-ups, Split Squats, Side Planks).
- **Auto-Progression State Machine:** Advances reps, adds weight at the top of the ladder, warns after 2 consecutive misses to deload, and shifts to `-10%` / `4 sets` on a post-deload plateau.
- **Built-in Rest Timer, Max Hang Stopwatch & Side Plank Timer:** Timestamp-based countdown (survives screen lock), Web Audio chime + vibration, guided Left/Switch/Right side plank holds, and one-tap set logging.
- **Offline Training Guide Tab:** Built-in reference for the 2×6-month schedule, 1–2 RIR calibration, squat-depth & running ramp cues, weekend 15-min home workout, and 3-meal nutrition portions.
- **History & Charts:** Inline SVG progress charts (Squat, Bench, OHP, Deadlift, Bodyweight) and estimated 1RM.
- **CSV & JSON Import/Export:** Import your existing Google Sheets CSV locally without storing personal data in this public repo.

## Privacy

This repository contains **only app code**. All workout logs and personal bodyweight data live strictly in your device's `localStorage`. Use **Data → Export JSON / Export CSV** regularly for backups.

## Install as a PWA

- **Android (Chrome):** Open `https://kssilveira.github.io/liftlog/`, tap `⋮` → **Install app** (or **Add to Home screen**).
- **iOS (Safari):** Open the URL in Safari, tap **Share** → **Add to Home Screen**.

## Local Development

```bash
./serve.sh        # or ./serve.sh 3000
```

Then open `http://localhost:8080` (or the port you passed).

## Versioning & PWA Updates

The current app version is shown in the footer (`#appVersion`). When shipping a release, bump the version in all three places together:

- `CACHE_NAME` in `sw.js` (e.g. `liftlog-v18` → `liftlog-v19`)
- `APP_VERSION` in `app.js` (e.g. `v18` → `v19`)
- `<span id="appVersion">` in `index.html`

Installed PWAs pick up updates automatically: `sw.js` bypasses the HTTP cache on install, uses **network-first** (with a 3s timeout and offline cache fallback) for HTML/JS/CSS/manifest and cache-first for icons, and activates immediately via `skipWaiting()` and `clients.claim()`. Meanwhile `app.js` registers it with `updateViaCache: 'none'`, calls `update()` when returning to the foreground, saves any in-progress workout draft, and reloads on `controllerchange`. If a rest, plank, or max hang timer is actively running, the reload is deferred until that timer finishes or stops.
