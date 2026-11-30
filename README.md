# LeanLog

A fat-loss tracker covering weight, food, workouts, daily photos and body measurements in one place.
It works offline, installs to your phone's home screen, and syncs phone and laptop through your Google Drive.

## Run it on your laptop
```
python -m http.server 8770 --directory leanlog
```
Then open http://localhost:8770.

## What's in phase 1
- **Today**: trend weight, weekly rate, weeks to goal, calories and macros left, photo, workout, measurements
- **Food**: about 230 built-in foods (mostly Indian, home-style portions), your recent foods, your own
  foods, packaged foods by barcode or name (Open Food Facts), quick add, copy yesterday's meal, saved "usual meals"
- **Train**: workout journal with sets, reps and kg, "last time" hints, a one-tap "fill from last time",
  cardio (minutes and km), notes, and estimated 1-rep max
- **Photos**: front, side and back camera with a ghost overlay of your last photo, a timer, before/after slider, timeline
- **Progress**: weight trend chart, calories chart, true maintenance from your own data, body fat
  (US Navy tape method or your scale's number), measurements, strength, and a weekly summary
- **Settings**: profile, suggested targets, Google Drive sync, backup and restore

## Files
- `js/foods-data.js`: the food library (easy to add to)
- `js/sync.js`: Google Drive sync (see SETUP-GOOGLE-DRIVE.md)
- `js/calc.js`: trend, body fat, maintenance maths
- `sw.js`: offline cache. Bump `VERSION` when you change files.

## Privacy
Everything is stored on your device (IndexedDB) and, if you connect it, in a hidden app folder in your own
Google Drive. There's no other server. Food searches send only the search words or barcode to Open Food Facts.
