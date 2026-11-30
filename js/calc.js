// Pure calculations: weight trend, body fat, strength, energy.
import { daysBetween, addDays, parseDate } from './util.js';

/**
 * Exponentially smoothed weight trend (the "Hacker's Diet" method).
 * Daily water swings get smoothed out so you see the real direction.
 * alpha is per-day; gaps between weigh-ins are handled by compounding.
 * Input: [{date, kg}] sorted by date. Output: same rows with `trend`.
 */
export function weightTrend(rows, alpha = 0.1) {
  let t = null, prevDate = null;
  return rows.map(r => {
    if (t == null) t = r.kg;
    else {
      const gap = Math.max(1, daysBetween(prevDate, r.date));
      const a = 1 - Math.pow(1 - alpha, gap);
      t = t + a * (r.kg - t);
    }
    prevDate = r.date;
    return { ...r, trend: t };
  });
}

/** Trend value at or before a date (null if none). */
export function trendAt(trendRows, date) {
  let v = null;
  for (const r of trendRows) { if (r.date <= date) v = r.trend; else break; }
  return v;
}

/** kg per week, from a linear regression over trend values in the last `days`. */
export function weeklyRate(trendRows, endDate, days = 14) {
  const start = addDays(endDate, -days);
  const pts = trendRows.filter(r => r.date >= start && r.date <= endDate);
  if (pts.length < 3) return null;
  const xs = pts.map(p => daysBetween(start, p.date)), ys = pts.map(p => p.trend);
  const n = xs.length, mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) ** 2; }
  if (!den) return null;
  return (num / den) * 7;
}

/**
 * US Navy body-fat estimate from tape measurements (cm).
 * Men: waist measured at the navel. Women: waist at narrowest + hips at widest.
 */
export function navyBodyFat({ sex, heightCm, waist, neck, hips }) {
  if (!heightCm || !waist || !neck) return null;
  let bf;
  if (sex === 'female') {
    if (!hips || waist + hips - neck <= 0) return null;
    bf = 495 / (1.29579 - 0.35004 * Math.log10(waist + hips - neck) + 0.22100 * Math.log10(heightCm)) - 450;
  } else {
    if (waist - neck <= 0) return null;
    bf = 495 / (1.0324 - 0.19077 * Math.log10(waist - neck) + 0.15456 * Math.log10(heightCm)) - 450;
  }
  return bf > 2 && bf < 70 ? bf : null;
}

/** Estimated one-rep max (Epley). */
export function e1rm(kg, reps) {
  if (!kg || !reps) return null;
  if (reps === 1) return kg;
  return kg * (1 + reps / 30);
}

/** Mifflin-St Jeor BMR × activity — only used as a starting guess before real data exists. */
export function estimateTdee({ sex, heightCm, birthYear }, kg, activity = 1.45) {
  if (!heightCm || !birthYear || !kg) return null;
  const age = new Date().getFullYear() - birthYear;
  const bmr = 10 * kg + 6.25 * heightCm - 5 * age + (sex === 'female' ? -161 : 5);
  return bmr * activity;
}

/**
 * Adaptive maintenance ("true TDEE") from your own data:
 *   maintenance ≈ average intake − (trend change × 7700 kcal/kg) / days
 * Needs at least `minDays` days with food logged in the window.
 */
export function adaptiveTdee(trendRows, kcalByDate, endDate, days = 21, minDays = 10) {
  const start = addDays(endDate, -days);
  const logged = Object.entries(kcalByDate).filter(([d, k]) => d > start && d <= endDate && k > 300);
  if (logged.length < minDays) return { value: null, loggedDays: logged.length, needed: minDays };
  const t0 = trendAt(trendRows, start) ?? trendRows.find(r => r.date > start)?.trend;
  const t1 = trendAt(trendRows, endDate);
  if (t0 == null || t1 == null) return { value: null, loggedDays: logged.length, needed: minDays };
  const avgIn = logged.reduce((a, [, k]) => a + k, 0) / logged.length;
  const value = avgIn - ((t1 - t0) * 7700) / days;
  return { value, avgIntake: avgIn, loggedDays: logged.length, needed: minDays };
}

export function sumNutrients(entries) {
  const t = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  for (const e of entries) { t.kcal += e.kcal || 0; t.protein += e.protein || 0; t.carbs += e.carbs || 0; t.fat += e.fat || 0; }
  return t;
}

export function weekKey(dateS) {
  // Monday-start week key YYYY-MM-DD of that Monday.
  const d = parseDate(dateS);
  const dow = (d.getDay() + 6) % 7;
  return addDays(dateS, -dow);
}

/** Calorie target that loses `rateKgWk` per week from a maintenance estimate, rounded to 25 kcal. */
export function targetForRate(maintenance, rateKgWk) {
  if (!maintenance) return null;
  return Math.round((maintenance - (rateKgWk * 7700) / 7) / 25) * 25;
}

/** Highest e1RM per exercise (lowercased name) across workouts strictly before `date`. */
export function bestLiftsBefore(workouts, date) {
  const best = {};
  for (const w of workouts) {
    if (w.date >= date) continue;
    for (const e of w.exercises || []) {
      const k = (e.name || '').toLowerCase(); if (!k) continue;
      for (const s of e.sets || []) { const v = e1rm(s.kg, s.reps); if (v && v > (best[k] || 0)) best[k] = v; }
    }
  }
  return best;
}
