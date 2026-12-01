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

## Phase 2 additions
- **Weekly check-in**: an automatic report each week with a verdict against your goal pace, eating and
  training stats, personal bests, measurement changes, this week's photo next to last week's, coaching
  tips, a one-tap calorie target update based on your real maintenance, and a weekly note
- **Goal pace** (0.25–1 kg a week) drives suggested targets
- **Consistency calendar**: 12 weeks of what you logged each day
- **Per-exercise strength charts**: tap an exercise in Progress
- **Photos**: side-by-side mode and a timelapse video you can save
- **About 880 more Indian recipes** from the Indian Nutrient Databank (INDB, 2024)

## Phase 3: AI
- **Meal scanner**: Food → Scan meal. Take a photo and/or describe the meal and get an editable list of foods
  with calories and macros.
- **AI coach**: in each weekly check-in, a personal review based on your week's numbers and your note.
- **Providers** (Settings → AI assistant):
  - *Copy and paste* (free, default): LeanLog copies a prompt; paste it and the photo into any AI chat app, then paste the reply back.
  - *Google Gemini*: your own key from Google AI Studio; has a free tier (Google may use free-tier requests to improve its products).
  - *Anthropic Claude*: your own key, pay as you go. Opus 5.5, Sonnet 5.5 or Haiku 5.5.
- Keys stay on the device (never synced or backed up) and requests go straight from the browser to the provider.

## Files
- `js/foods-data.js`: the hand-written food library (easy to add to)
- `js/foods-usda.js`: ~7,200 generic foods and drinks from USDA FoodData Central (public domain), loaded on first search
- `js/foods-indb.js`: recipes from the Indian Nutrient Databank, converted per serving (source and notes at the top)
- `js/ai.js`: AI providers, prompts and reply parsing
- `js/sync.js`: Google Drive sync (see SETUP-GOOGLE-DRIVE.md)
- `js/calc.js`: trend, body fat, maintenance maths
- `sw.js`: offline cache. Bump `VERSION` when you change files.

## Privacy
Everything is stored on your device (IndexedDB) and, if you connect it, in a hidden app folder in your own
Google Drive. There's no other server. Food searches send only the search words or barcode to Open Food Facts.
