# LiftLog

![LiftLog](./icons/og-image.png)

Zero-dependency, offline-first PWA for hybrid strength + running tracking, hosted on GitHub Pages and stored privately in your browser's `localStorage`.

**Live App:** [kssilveira.github.io/liftlog](https://kssilveira.github.io/liftlog/)

## Features

- **2×6-Month Hybrid Structure:**
  - **Window 1 (Oct 1 – Mar 31):** Straight-set strength ladders (`3×5 → 3×8` Squat/Bench, `3×4 → 3×6` Deadlift, `3×6 → 3×10` OHP) alternating Squat (Week A) and Deadlift (Week B) so lower-back fatigue never stacks.
  - **Window 2 (Apr 1 – Sep 30):** `2×5 @ RPE 7–8` strength maintenance alongside outdoor 10K build.
- **Extra Session Presets:** Back Recovery, 1-Week Deload (`2×5 @ 80%`), Missed-Tuesday Upper-Only, and Weekend 15-min Home Session (Pull-ups, Push-ups, Split Squats, Side Planks).
- **Auto-Progression State Machine:** Advances reps, adds weight at the top of the ladder, warns after 2 consecutive misses to deload, and shifts to `-10%` / `4 sets` on a post-deload plateau.
- **Built-in Rest Timer & Max Hang Stopwatch:** Timestamp-based countdown (survives screen lock), Web Audio chime + vibration, and one-tap set logging.
- **Offline Training Guide Tab:** Built-in reference for the 2×6-month schedule, Tuesday Body Pump tweaks, 1–2 RIR calibration, squat-depth & lower-back safety checks, weekend 15-min home workout, and 3-meal nutrition portions.
- **History & Charts:** Inline SVG progress charts (Squat, Bench, OHP, Deadlift, Bodyweight) and estimated 1RM.
- **CSV & JSON Import/Export:** Import your existing Google Sheets CSV locally without storing personal data in this public repo.

## Privacy

This repository contains **only app code**. All workout logs and personal bodyweight data live strictly in your device's `localStorage`. Use **Data → Export JSON / Export CSV** regularly for backups.

## Fork / Self-Host

To host your own copy, fork this repository, go to **Settings → Pages**, and set **Source** to **Deploy from a branch** (`main` / `/ (root)`).

## Install as a PWA

- **Android (Chrome):** Open `https://kssilveira.github.io/liftlog/`, tap `⋮` → **Install app** (or **Add to Home screen**).
- **iOS (Safari):** Open the URL in Safari, tap **Share** → **Add to Home Screen**.

## Local Development

```bash
./serve.sh        # or ./serve.sh 3000
```

Then open `http://localhost:8080` (or the port you passed).
