export const DEFAULT_STATE = {
  settings: {
    window: 'W1', // 'W1' = Strength, 'W2' = Outdoor Maintenance
    windowMode: 'auto', // 'auto' | 'manual'
    hemisphere: 'north', // 'north' | 'south'
    nextLower: 'A', // 'A' = Squat, 'B' = Deadlift
    unit: 'kg',
    targetBw: 80,
    lastExportDate: null,
    sessionsSinceExport: 0
  },
  lifts: {
    squat: {
      label: 'Squat',
      weight: 80,
      sets: 3,
      reps: 5,
      minReps: 5,
      maxReps: 8,
      step: 2.5,
      restSec: 180,
      failStreak: 0,
      postDeloadRetry: false,
      block: 'normal'
    },
    bench: {
      label: 'Bench',
      weight: 60,
      sets: 3,
      reps: 5,
      minReps: 5,
      maxReps: 8,
      step: 2.5,
      restSec: 120,
      failStreak: 0,
      postDeloadRetry: false,
      block: 'normal'
    },
    ohp: {
      label: 'OHP',
      weight: 35,
      sets: 3,
      reps: 6,
      minReps: 6,
      maxReps: 10,
      step: 2.5,
      restSec: 120,
      failStreak: 0,
      postDeloadRetry: false,
      block: 'normal'
    },
    deadlift: {
      label: 'Deadlift',
      weight: 105,
      sets: 3,
      reps: 4,
      minReps: 4,
      maxReps: 6,
      step: 2.5,
      restSec: 180,
      failStreak: 0,
      postDeloadRetry: false,
      block: 'normal'
    },
    pullups: {
      label: 'Pull-ups',
      weight: 0,
      sets: 3,
      reps: 6,
      minReps: 6,
      maxReps: 10,
      step: 2.5,
      restSec: 120,
      failStreak: 0,
      postDeloadRetry: false,
      block: 'normal'
    }
  },
  sessions: []
};

export function cloneDefaultState() {
  return JSON.parse(JSON.stringify(DEFAULT_STATE));
}

export function roundToStep(value, step = 2.5) {
  const num = Number(value);
  const s = Number(step) || 2.5;
  if (!Number.isFinite(num)) return 0;
  return Math.round(num / s) * s;
}

export function estimate1RM(weight, reps) {
  const w = Number(weight);
  const r = Number(reps);
  if (!Number.isFinite(w) || w <= 0) return 0;
  if (!Number.isFinite(r) || r <= 1) return w;
  return Math.round(w * (1 + r / 30) * 10) / 10;
}

export function resolveActiveWindow(settings = {}, dateStr = null) {
  if (settings?.windowMode === 'manual') {
    return settings.window === 'W2' ? 'W2' : 'W1';
  }
  const iso = dateStr || new Date().toISOString().slice(0, 10);
  const m = Number((iso || '').split('-')[1]) || 1;
  const isAprToSep = m >= 4 && m <= 9;
  if (settings?.hemisphere === 'south') {
    return isAprToSep ? 'W1' : 'W2';
  }
  return isAprToSep ? 'W2' : 'W1';
}

export function computeWarmups(workingWeight, { barWeight = 20, step = 2.5 } = {}) {
  const w = Number(workingWeight);
  if (!Number.isFinite(w) || w <= barWeight) return [];

  const warmups = [{ weight: barWeight, reps: w <= barWeight + 5 ? 5 : 8 }];
  const w60 = roundToStep(w * 0.6, step);
  if (w60 > barWeight && w60 <= w - step) {
    warmups.push({ weight: w60, reps: 5 });
  }
  const prevW = warmups[warmups.length - 1].weight;
  const w80 = roundToStep(w * 0.8, step);
  if (w80 > prevW && w80 <= w - step) {
    warmups.push({ weight: w80, reps: 3 });
  }
  return warmups;
}

export function computePlatesPerSide(
  totalWeight,
  { barWeight = 20, plates = [20, 15, 10, 5, 2.5, 1.25, 0.5] } = {}
) {
  const total = Number(totalWeight);
  if (!Number.isFinite(total) || total <= barWeight) return [];
  let rem = Math.round(((total - barWeight) / 2) * 100) / 100;
  const out = [];
  for (const p of plates) {
    while (rem >= p - 1e-6) {
      out.push(p);
      rem = Math.round((rem - p) * 100) / 100;
    }
  }
  return out;
}

export function evaluateBackupStatus(settings = {}, sessionCount = 0, todayStr = null) {
  if (!sessionCount || sessionCount <= 0) {
    return { due: false, tone: '', text: '' };
  }
  const sessionsSinceExport = settings?.sessionsSinceExport || 0;
  const lastExportDate =
    typeof settings?.lastExportDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(settings.lastExportDate)
      ? settings.lastExportDate
      : null;
  if (!lastExportDate) {
    if (sessionCount >= 3) {
      return {
        due: true,
        tone: 'warn',
        text: `No backup yet (${sessionCount} sessions) — export JSON or CSV`
      };
    }
    return { due: false, tone: 'info', text: 'Not exported yet' };
  }
  const iso = todayStr || new Date().toISOString().slice(0, 10);
  const toDays = (d) => {
    const [y, m, day] = d.split('-').map(Number);
    return Date.UTC(y, m - 1, day) / 86400000;
  };
  const daysSince = Math.max(0, Math.round(toDays(iso) - toDays(lastExportDate)));
  if (daysSince >= 30 || sessionsSinceExport >= 5) {
    return {
      due: true,
      tone: 'warn',
      text: `Backup due — last export ${daysSince}d ago (${sessionsSinceExport} new sessions)`
    };
  }
  return {
    due: false,
    tone: 'ok',
    text: `Last backup: ${lastExportDate}`
  };
}

export function evaluateBodyweightTrend(
  sessions,
  { window = 'W1', targetBw = 80, pendingBw = null, pendingDate = null } = {}
) {
  const target = Number(targetBw);
  if (!Number.isFinite(target) || target <= 0) {
    return { status: 'disabled', tone: '', ratePerWeek: null, recentAvg: null, badgeText: '' };
  }

  const byDate = new Map();
  for (const s of sessions || []) {
    if (s && s.date && typeof s.bodyweight === 'number' && Number.isFinite(s.bodyweight) && s.bodyweight > 0) {
      byDate.set(s.date, s.bodyweight);
    }
  }
  const pending = Number(pendingBw);
  if (pendingDate && Number.isFinite(pending) && pending > 0) {
    byDate.set(pendingDate, pending);
  }

  const points = Array.from(byDate.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, bw]) => ({ date, bw }));

  if (points.length < 3) {
    const latest = points.length ? points[points.length - 1].bw : null;
    return {
      status: 'need_data',
      tone: 'info',
      ratePerWeek: null,
      recentAvg: latest,
      badgeText: `Log 3+ weekly weigh-ins for trend feedback (target: ${target} kg)`
    };
  }

  const slice = points.slice(-4);
  const recent = slice.slice(-2);
  const prior = slice.slice(0, slice.length - 2);

  const avg = (arr, fn) => arr.reduce((sum, x) => sum + fn(x), 0) / arr.length;
  const toDays = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    return Date.UTC(y, m - 1, d) / 86400000;
  };

  const recentAvg = Math.round(avg(recent, (p) => p.bw) * 100) / 100;
  const priorAvg = avg(prior, (p) => p.bw);
  const deltaDays = Math.max(7, avg(recent, (p) => toDays(p.date)) - avg(prior, (p) => toDays(p.date)));
  const ratePerWeek = Math.round(((recentAvg - priorAvg) / deltaDays) * 7 * 100) / 100;
  const rateStr = `${ratePerWeek >= 0 ? '+' : ''}${ratePerWeek.toFixed(2)}`;

  if (window === 'W2') {
    const lowBound = Math.round((target - 2) * 10) / 10;
    if (recentAvg < target - 2) {
      return {
        status: 'w2_low',
        tone: 'warn',
        ratePerWeek,
        recentAvg,
        badgeText: `Drifting low (${recentAvg.toFixed(1)} kg) → add extra carbs on run days (hold ${lowBound}–${target} kg)`
      };
    }
    if (recentAvg > target + 0.8) {
      return {
        status: 'w2_high',
        tone: 'warn',
        ratePerWeek,
        recentAvg,
        badgeText: `Trending high (${recentAvg.toFixed(1)} kg) → trim 1 slice bread or 1 glass milk/day`
      };
    }
    return {
      status: 'w2_hold',
      tone: 'ok',
      ratePerWeek,
      recentAvg,
      badgeText: `Holding summer range (${recentAvg.toFixed(1)} kg · target ${lowBound}–${target} kg)`
    };
  }

  if (recentAvg >= target + 0.8) {
    return {
      status: 'above_target',
      tone: 'warn',
      ratePerWeek,
      recentAvg,
      badgeText: `Above target (${recentAvg.toFixed(1)} / ${target} kg) → trim 1 slice bread or 1 glass milk/day`
    };
  }
  if (recentAvg >= target - 0.5) {
    return {
      status: 'at_target',
      tone: 'info',
      ratePerWeek,
      recentAvg,
      badgeText: `At target (${recentAvg.toFixed(1)} / ${target} kg) — hold steady`
    };
  }
  if (ratePerWeek < 0.1) {
    return {
      status: 'too_slow',
      tone: 'warn',
      ratePerWeek,
      recentAvg,
      badgeText: `Flat/slow (${rateStr} kg/wk · avg ${recentAvg.toFixed(1)} kg) → add +1 slice bread or 1 glass milk/day`
    };
  }
  if (ratePerWeek > 0.35) {
    return {
      status: 'too_fast',
      tone: 'warn',
      ratePerWeek,
      recentAvg,
      badgeText: `Gaining fast (${rateStr} kg/wk · avg ${recentAvg.toFixed(1)} kg) → trim 1 slice bread or 1 glass milk/day`
    };
  }
  return {
    status: 'on_track',
    tone: 'ok',
    ratePerWeek,
    recentAvg,
    badgeText: `On track (${rateStr} kg/wk · avg ${recentAvg.toFixed(1)} → ${target} kg)`
  };
}

export function recommendNextSession(state, todayStr) {
  const targetDateStr = todayStr || new Date().toISOString().slice(0, 10);
  const toDays = (iso) => {
    const [y, m, d] = iso.split('-').map(Number);
    return Date.UTC(y, m - 1, d) / 86400000;
  };
  const [ty, tm, td] = targetDateStr.split('-').map(Number);
  const targetUtc = new Date(Date.UTC(ty, tm - 1, td));
  const todayDays = targetUtc.getTime() / 86400000;
  const dow = targetUtc.getUTCDay();
  const isWeekend = dow === 0 || dow === 6;

  const pastSessions = [...(state?.sessions || [])]
    .filter((s) => s && s.date && s.date <= targetDateStr)
    .sort((a, b) => b.date.localeCompare(a.date));

  const lastSession = pastSessions[0] || null;
  const daysSinceLast = lastSession ? Math.round(todayDays - toDays(lastSession.date)) : null;

  const lastLowerSession =
    pastSessions.find((s) => {
      if (s.type === 'thu_deload') return false;
      const ex = s.exercises || {};
      return (ex.squat?.weight > 0) || (ex.deadlift?.weight > 0);
    }) || null;

  const daysSinceLower = lastLowerSession
    ? Math.round(todayDays - toDays(lastLowerSession.date))
    : null;

  const hasSq = Boolean(lastLowerSession?.exercises?.squat?.weight > 0);
  const hasDl = Boolean(lastLowerSession?.exercises?.deadlift?.weight > 0);
  const lastLowerWasOnlySq = hasSq && !hasDl;
  const lastLowerWasOnlyDl = hasDl && !hasSq;

  let preferredMain = state?.settings?.nextLower === 'B' ? 'thu_b' : 'thu_a';
  if (lastLowerWasOnlySq) preferredMain = 'thu_b';
  else if (lastLowerWasOnlyDl) preferredMain = 'thu_a';

  const lifts = state?.lifts || {};
  const stalledLifts = ['squat', 'bench', 'ohp', 'deadlift'].filter(
    (k) => (lifts[k]?.failStreak || 0) >= 2
  );

  if (stalledLifts.length >= 2) {
    return {
      sessionType: 'thu_deload',
      label: 'Deload',
      reason: '2+ lifts stalled — 1-wk deload due',
      preferredMain
    };
  }

  if (lastSession && daysSinceLast >= 14) {
    return {
      sessionType: 'thu_deload',
      label: 'Deload',
      reason: `${daysSinceLast}d since last lift — ease back in`,
      preferredMain
    };
  }

  const singleStalledKey = stalledLifts.length === 1 ? stalledLifts[0] : null;
  const sessionHasLift = (type, key) => {
    if (!key) return false;
    if (type === 'thu_a') return key === 'squat' || key === 'bench' || key === 'ohp';
    if (type === 'thu_b') return key === 'deadlift' || key === 'bench' || key === 'ohp';
    if (type === 'tue_upper') return key === 'bench' || key === 'ohp';
    return false;
  };
  const deloadSuffix = (type) =>
    singleStalledKey && sessionHasLift(type, singleStalledKey)
      ? ` · ${lifts[singleStalledKey].label} deload`
      : '';

  if (lastLowerSession && daysSinceLower < 4) {
    const whenStr = daysSinceLower === 0 ? 'today' : `${daysSinceLower}d ago`;
    if (isWeekend) {
      return {
        sessionType: 'weekend_home',
        label: 'Home 15m',
        reason: `Lower trained ${whenStr} · optional home session`,
        preferredMain
      };
    }
    return {
      sessionType: 'tue_upper',
      label: 'Upper',
      reason: `Lower trained ${whenStr} · keep 4d+ between heavy lower${deloadSuffix('tue_upper')}`,
      preferredMain
    };
  }

  const label = preferredMain === 'thu_b' ? 'B · Deadlift' : 'A · Squat';
  let reason = 'Ready to start';
  if (lastLowerSession) {
    const lowerTag = lastLowerWasOnlySq
      ? 'last Squat'
      : lastLowerWasOnlyDl
      ? 'last Deadlift'
      : 'last lower';
    reason = `${lowerTag} ${daysSinceLower}d ago`;
  }
  reason += deloadSuffix(preferredMain);

  return {
    sessionType: preferredMain,
    label,
    reason,
    preferredMain
  };
}

export function getLastExerciseLog(sessions, exerciseKey, sessionType = null) {
  if (!Array.isArray(sessions) || !exerciseKey) return null;
  const sorted = [...sessions]
    .filter((s) => s && s.date && (!sessionType || s.type === sessionType))
    .sort((a, b) => b.date.localeCompare(a.date));

  for (const session of sorted) {
    const ex = session.exercises?.[exerciseKey];
    if (!ex || !Array.isArray(ex.reps)) continue;
    const cleanReps = ex.reps.filter((r) => typeof r === 'number' && Number.isFinite(r));
    if (cleanReps.length === 0) continue;
    return {
      date: session.date,
      weight: Number(ex.weight) || 0,
      reps: cleanReps,
      maxRep: Math.max(...cleanReps),
      minRep: Math.min(...cleanReps),
      firstRep: cleanReps[0]
    };
  }
  return null;
}

export function computePlankTimerState(config = {}, elapsedMs = 0) {
  const rawHold = Number(config?.holdSec);
  const holdSec = Math.max(5, Math.round(Number.isFinite(rawHold) && rawHold > 0 ? rawHold : 40));
  const rawPrep = config?.prepSec === undefined || config?.prepSec === null ? 5 : Number(config.prepSec);
  const prepSec = Math.max(0, Math.round(Number.isFinite(rawPrep) ? rawPrep : 5));
  const rawSwitch = config?.switchSec === undefined || config?.switchSec === null ? 10 : Number(config.switchSec);
  const switchSec = Math.max(0, Math.round(Number.isFinite(rawSwitch) ? rawSwitch : 10));
  const elapsed = Math.max(0, Number(elapsedMs) || 0);

  const t1 = prepSec * 1000;
  const t2 = t1 + holdSec * 1000;
  const t3 = t2 + switchSec * 1000;
  const t4 = t3 + holdSec * 1000;

  let phase;
  let phaseLabel;
  let phaseTotalSec;
  let phaseRemainingMs;
  let phaseProgress;
  let completedHoldSec;

  if (elapsed < t1) {
    phase = 'prep';
    phaseLabel = 'Get Ready';
    phaseTotalSec = prepSec;
    phaseRemainingMs = t1 - elapsed;
    phaseProgress = t1 > 0 ? elapsed / t1 : 1;
    completedHoldSec = 0;
  } else if (elapsed < t2) {
    phase = 'left';
    phaseLabel = 'Left Side';
    phaseTotalSec = holdSec;
    phaseRemainingMs = t2 - elapsed;
    phaseProgress = (elapsed - t1) / (holdSec * 1000);
    completedHoldSec = Math.floor((elapsed - t1) / 1000);
  } else if (elapsed < t3) {
    phase = 'switch';
    phaseLabel = 'Switch Sides';
    phaseTotalSec = switchSec;
    phaseRemainingMs = t3 - elapsed;
    phaseProgress = switchSec > 0 ? (elapsed - t2) / (switchSec * 1000) : 1;
    completedHoldSec = holdSec;
  } else if (elapsed < t4) {
    phase = 'right';
    phaseLabel = 'Right Side';
    phaseTotalSec = holdSec;
    phaseRemainingMs = t4 - elapsed;
    phaseProgress = (elapsed - t3) / (holdSec * 1000);
    completedHoldSec = Math.min(holdSec, Math.max(1, Math.floor((elapsed - t3) / 1000)));
  } else {
    phase = 'done';
    phaseLabel = 'Complete';
    phaseTotalSec = 0;
    phaseRemainingMs = 0;
    phaseProgress = 1;
    completedHoldSec = holdSec;
  }

  const remainingSec = phase === 'done' ? 0 : Math.ceil(phaseRemainingMs / 1000);
  phaseProgress = Math.max(0, Math.min(1, phaseProgress));

  return {
    phase,
    phaseLabel,
    remainingSec,
    phaseTotalSec,
    phaseProgress,
    completedHoldSec,
    phaseRemainingMs
  };
}

export function buildSessionTemplate(state, sessionType, dateStr = null) {
  const activeWin = resolveActiveWindow(state?.settings, dateStr);
  const isW2 = activeWin === 'W2';
  const lifts = state?.lifts || DEFAULT_STATE.lifts;

  const makeBarbellEntry = (key, overrides = {}, allowAutoDeload = false) => {
    const base = lifts[key];
    const autoDeload = Boolean(allowAutoDeload && !isW2 && (base.failStreak || 0) >= 2);
    const sets = overrides.sets ?? (autoDeload ? 2 : isW2 ? 2 : base.sets);
    const reps = overrides.reps ?? (autoDeload ? 5 : isW2 ? 5 : base.reps);
    const weight =
      overrides.weight ?? (autoDeload ? roundToStep(base.weight * 0.8, 2.5) : base.weight);
    return {
      key,
      label: base.label,
      kind: 'barbell',
      tracksProgression: true,
      isDeload: Boolean(overrides.isDeload ?? autoDeload),
      weight,
      sets,
      targetReps: reps,
      step: base.step || 2.5,
      restSec: autoDeload ? Math.min(120, base.restSec || 120) : base.restSec || 120,
      loggedReps: new Array(sets).fill(null)
    };
  };

  const makePullupsEntry = (overrides = {}, allowAutoDeload = false) => {
    const base = { ...DEFAULT_STATE.lifts.pullups, ...(lifts.pullups || {}) };
    const autoDeload = Boolean(allowAutoDeload && !isW2 && (base.failStreak || 0) >= 2);
    const isDeload = Boolean(overrides.isDeload ?? autoDeload);
    const sets = overrides.sets ?? (isDeload ? 2 : isW2 ? 2 : base.sets);
    const reps =
      overrides.reps ??
      (isDeload
        ? base.weight > 0
          ? 5
          : Math.max(4, Math.floor(base.reps * 0.7))
        : isW2
        ? Math.max(5, Math.min(base.reps, 8))
        : base.reps);
    const weight =
      overrides.weight ??
      (isDeload && base.weight > 0 ? roundToStep(base.weight * 0.8, 2.5) : base.weight);
    return {
      key: 'pullups',
      label: base.label || 'Pull-ups',
      kind: 'bodyweight',
      tracksProgression: overrides.tracksProgression ?? true,
      isDeload,
      weight,
      sets,
      targetReps: reps,
      step: base.step || 2.5,
      restSec: isDeload ? 90 : base.restSec || 120,
      loggedReps: new Array(sets).fill(null)
    };
  };

  switch (sessionType) {
    case 'thu_a':
      return {
        type: 'thu_a',
        title: isW2 ? 'Session A (W2 Maint)' : 'Session A (Squat)',
        isDeload: false,
        isMaintenance: isW2,
        defaultRun: isW2 ? '10 km steady' : '5 km easy',
        exercises: [
          makeBarbellEntry('squat', {}, true),
          makeBarbellEntry('bench', {}, true),
          makeBarbellEntry('ohp', {}, true),
          makePullupsEntry({}, true)
        ],
        showMaxHang: true,
        showRun: true
      };

    case 'thu_b':
      return {
        type: 'thu_b',
        title: isW2 ? 'Session B (W2 Maint)' : 'Session B (Deadlift)',
        isDeload: false,
        isMaintenance: isW2,
        defaultRun: isW2 ? '10 km steady' : '5 km easy',
        exercises: [
          makeBarbellEntry('deadlift', {}, true),
          makeBarbellEntry('ohp', {}, true),
          makeBarbellEntry('bench', {}, true),
          makePullupsEntry({}, true)
        ],
        showMaxHang: true,
        showRun: true
      };

    case 'thu_recov':
      return {
        type: 'thu_recov',
        title: 'Recovery (Upper)',
        isDeload: false,
        isMaintenance: true,
        defaultRun: '5 km easy',
        exercises: [
          makeBarbellEntry('bench'),
          makeBarbellEntry('ohp'),
          makePullupsEntry({ tracksProgression: false })
        ],
        showMaxHang: true,
        showRun: true
      };

    case 'thu_deload': {
      const rec = recommendNextSession(state, dateStr);
      const activeLower = rec.preferredMain === 'thu_b' ? 'deadlift' : 'squat';
      return {
        type: 'thu_deload',
        title: 'Deload (2x5 @80%)',
        isDeload: true,
        isMaintenance: false,
        defaultRun: isW2 ? '6-8 km easy' : '5 km easy',
        exercises: [
          makeBarbellEntry(activeLower, {
            sets: 2,
            reps: 5,
            isDeload: true,
            weight: roundToStep(lifts[activeLower].weight * 0.8, 2.5)
          }),
          makeBarbellEntry('bench', {
            sets: 2,
            reps: 5,
            isDeload: true,
            weight: roundToStep(lifts.bench.weight * 0.8, 2.5)
          }),
          makeBarbellEntry('ohp', {
            sets: 2,
            reps: 5,
            isDeload: true,
            weight: roundToStep(lifts.ohp.weight * 0.8, 2.5)
          }),
          makePullupsEntry({
            isDeload: true,
            sets: 2,
            reps: Math.max(4, Math.floor((lifts.pullups?.reps ?? 6) * 0.7)),
            weight: (lifts.pullups?.weight ?? 0) > 0 ? roundToStep(lifts.pullups.weight * 0.8, 2.5) : 0
          })
        ],
        showMaxHang: true,
        showRun: true
      };
    }

    case 'tue_upper':
      return {
        type: 'tue_upper',
        title: 'Upper Day',
        isDeload: false,
        isMaintenance: isW2,
        defaultRun: isW2 ? '5 km hill/easy' : '5 km easy',
        exercises: [
          makeBarbellEntry('bench', {}, true),
          makeBarbellEntry('ohp', {}, true),
          makePullupsEntry({}, true)
        ],
        showMaxHang: true,
        showRun: true
      };

    case 'weekend_home': {
      const lastPull = getLastExerciseLog(state?.sessions, 'pullups', 'weekend_home');
      const lastPush = getLastExerciseLog(state?.sessions, 'pushups', 'weekend_home');
      const lastSplit = getLastExerciseLog(state?.sessions, 'split_squat', 'weekend_home');
      const lastPlank = getLastExerciseLog(state?.sessions, 'side_plank', 'weekend_home');
      const toLastLog = (entry) =>
        entry ? { date: entry.date, reps: entry.reps, weight: entry.weight } : null;

      return {
        type: 'weekend_home',
        title: 'Home Session (15 min)',
        isDeload: false,
        isMaintenance: true,
        defaultRun: '',
        exercises: [
          {
            ...makePullupsEntry({ tracksProgression: false, restSec: 90 }),
            lastLog: toLastLog(lastPull)
          },
          {
            key: 'pushups',
            label: 'Push-ups',
            kind: 'bodyweight',
            weight: 0,
            sets: 3,
            targetReps: lastPush ? Math.max(1, lastPush.maxRep) : 15,
            step: 2.5,
            restSec: 90,
            loggedReps: [null, null, null],
            lastLog: toLastLog(lastPush)
          },
          {
            key: 'split_squat',
            label: 'Split Squats / Rev Lunges (per leg)',
            kind: 'bodyweight',
            weight: 0,
            sets: 3,
            targetReps: lastSplit ? Math.max(1, lastSplit.maxRep) : 10,
            step: 2.5,
            restSec: 90,
            loggedReps: [null, null, null],
            lastLog: toLastLog(lastSplit)
          },
          {
            key: 'side_plank',
            label: 'Side Planks (sec/side)',
            kind: 'timed',
            weight: 0,
            sets: 2,
            targetReps: lastPlank ? Math.max(5, Math.min(300, lastPlank.maxRep)) : 40,
            step: 5,
            restSec: 60,
            loggedReps: [null, null],
            lastLog: toLastLog(lastPlank)
          }
        ],
        showMaxHang: true,
        showRun: false
      };
    }

    default:
      return buildSessionTemplate(state, 'thu_a');
  }
}

export function evaluateLiftProgression(
  lift,
  loggedWeight,
  loggedRepsArray,
  opts = { isDeload: false, isMaintenance: false }
) {
  const nextLift = { ...lift };
  const isDeload = Boolean(opts?.isDeload);
  const isMaintenance = Boolean(opts?.isMaintenance);
  const cleanReps = (loggedRepsArray || []).filter((r) => r !== null && r !== undefined);
  const fmtW = (w) => {
    const n = Number(w) || 0;
    if (lift.label === 'Pull-ups') return n === 0 ? 'BW' : `+${n}kg`;
    return `${n}kg`;
  };

  if (cleanReps.length === 0) {
    return {
      nextLift,
      status: isDeload ? 'deload_pending' : 'pending',
      badgeText:
        isDeload && lift.failStreak >= 2
          ? `Auto-deload (2 misses) — retry ${lift.sets}x${lift.reps} @ ${fmtW(lift.weight)} next`
          : `Target: ${lift.sets}x${lift.reps} @ ${fmtW(lift.weight)}`
    };
  }

  if (isDeload) {
    nextLift.postDeloadRetry = lift.failStreak >= 2;
    nextLift.failStreak = 0;
    return {
      nextLift,
      status: 'deload',
      badgeText: nextLift.postDeloadRetry
        ? `Auto-deload (2×5 @ 80%) — retry ${lift.sets}x${lift.reps} @ ${fmtW(lift.weight)} next`
        : `Deload logged — resume ${lift.sets}x${lift.reps} @ ${fmtW(lift.weight)}`
    };
  }

  if (isMaintenance) {
    const w = Number(loggedWeight);
    if (Number.isFinite(w) && w >= 0) {
      nextLift.weight = w;
    }
    return {
      nextLift,
      status: 'maintained',
      badgeText: `Maintained @ ${fmtW(nextLift.weight)} (RPE 7–8)`
    };
  }

  const w = Number(loggedWeight);
  const hitAllSets =
    cleanReps.length >= lift.sets &&
    cleanReps.slice(0, lift.sets).every((r) => Number(r) >= lift.reps) &&
    Number.isFinite(w) &&
    w >= lift.weight;

  if (hitAllSets) {
    nextLift.weight = w;
    nextLift.failStreak = 0;
    nextLift.postDeloadRetry = false;
    if (lift.reps < lift.maxReps) {
      nextLift.reps = lift.reps + 1;
      return {
        nextLift,
        status: 'advance_reps',
        badgeText: `Clean → next: ${nextLift.sets}x${nextLift.reps} @ ${fmtW(nextLift.weight)}`
      };
    }
    const step = lift.step || 2.5;
    nextLift.weight = Math.round((w + step) * 100) / 100;
    nextLift.reps = lift.minReps;
    return {
      nextLift,
      status: 'advance_weight',
      badgeText: `Top reps hit → next: ${nextLift.sets}x${nextLift.reps} @ ${fmtW(nextLift.weight)}`
    };
  }

  // Missed target
  if (lift.postDeloadRetry) {
    const step = lift.step || 2.5;
    nextLift.failStreak = 0;
    nextLift.postDeloadRetry = false;
    if (lift.sets < 4) {
      nextLift.weight = roundToStep(lift.weight * 0.9, step);
      nextLift.sets = 4;
      nextLift.reps = lift.minReps;
      return {
        nextLift,
        status: 'plateau_4sets',
        badgeText: `Plateau → drop 10% & move to 4x${nextLift.reps} @ ${fmtW(nextLift.weight)}`
      };
    }
    // Already at 4 sets: switch block between normal/strength (3-5) and hypertrophy (8-10)
    const toHypertrophy = lift.block !== 'hypertrophy';
    nextLift.block = toHypertrophy ? 'hypertrophy' : 'strength';
    nextLift.minReps = toHypertrophy ? 8 : 3;
    nextLift.maxReps = toHypertrophy ? 10 : 5;
    nextLift.reps = nextLift.minReps;
    nextLift.weight = roundToStep(lift.weight * 0.9, step);
    return {
      nextLift,
      status: 'plateau_block',
      badgeText: `4-set plateau → switch to ${nextLift.block} 4x${nextLift.minReps}–${nextLift.maxReps} @ ${fmtW(nextLift.weight)}`
    };
  }

  nextLift.failStreak = (lift.failStreak || 0) + 1;
  if (nextLift.failStreak === 1) {
    return {
      nextLift,
      status: 'miss_repeat',
      badgeText: `Missed — repeat ${lift.sets}x${lift.reps} @ ${fmtW(lift.weight)} next`
    };
  }

  const deloadWeight = roundToStep(lift.weight * 0.8, 2.5);
  return {
    nextLift,
    status: 'miss_deload',
    badgeText: `2nd miss — take 1-wk deload (2x5 @ ${fmtW(deloadWeight)})`
  };
}

// RFC-4180 CSV parser supporting quoted commas and CRLF/LF
export function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const MONTHS = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12
};

function formatIsoDate(year, month, day) {
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

function parseMonthDayYear(str) {
  const clean = (str || '').trim();
  if (!clean) return null;
  // ISO YYYY-MM-DD
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (iso) {
    return { year: Number(iso[1]), month: Number(iso[2]), day: Number(iso[3]) };
  }
  // "Dec 10, 2026" or "Dec 10"
  const m = /^([A-Za-z]{3})\s+(\d{1,2})(?:,\s*(\d{4}))?$/.exec(clean);
  if (!m) return null;
  const month = MONTHS[m[1].toLowerCase()];
  if (!month) return null;
  return {
    year: m[3] ? Number(m[3]) : null,
    month,
    day: Number(m[2])
  };
}

function toNumOrNull(val) {
  const s = (val ?? '').toString().trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function parseGymCsv(csvText, opts = {}) {
  const includeFuture = Boolean(opts.includeFuture);
  const todayStr = opts.todayStr || new Date().toISOString().slice(0, 10);
  const rows = parseCsvRows(csvText);
  if (rows.length <= 1) return { sessions: [], skippedFutureCount: 0 };

  const header = rows[0].map((h) => h.trim().toLowerCase());
  const hasNotesCol = header.includes('week_notes') || header.length >= 15;

  const rawEntries = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.every((c) => !c || !c.trim())) continue;
    const parsedDate = parseMonthDayYear(r[1]);
    if (!parsedDate) continue;

    const body = toNumOrNull(r[2]);
    const squat = toNumOrNull(r[3]);
    const bench = toNumOrNull(r[4]);
    const rowOrPullupsRaw = (r[5] ?? '').trim();
    const rowNum = toNumOrNull(rowOrPullupsRaw);
    const sh = toNumOrNull(r[6]);
    const dead = toNumOrNull(r[7]);
    const run = (r[8] ?? '').trim();
    const notes = hasNotesCol ? (r[14] ?? '').trim() : '';

    rawEntries.push({
      sxr: (r[0] ?? '').trim(),
      parsedDate,
      body,
      squat,
      bench,
      rowNum,
      pullupsText: rowNum === null ? rowOrPullupsRaw : '',
      sh,
      dead,
      run,
      notes
    });
  }

  // Reconstruct exact years (reverse-chronological sheet convention)
  const resolvedDates = new Array(rawEntries.length).fill(null);
  const explicitIdx = rawEntries.findIndex((e) => e.parsedDate.year !== null);

  if (explicitIdx !== -1) {
    // Walk down from first explicit row, then up if needed
    for (let i = 0; i < rawEntries.length; i++) {
      if (rawEntries[i].parsedDate.year !== null) {
        const d = rawEntries[i].parsedDate;
        resolvedDates[i] = { year: d.year, month: d.month, day: d.day };
      }
    }
    for (let i = 1; i < rawEntries.length; i++) {
      if (!resolvedDates[i] && resolvedDates[i - 1]) {
        const prev = resolvedDates[i - 1];
        const cur = rawEntries[i].parsedDate;
        const year = cur.month > prev.month ? prev.year - 1 : prev.year;
        resolvedDates[i] = { year, month: cur.month, day: cur.day };
      }
    }
    for (let i = rawEntries.length - 2; i >= 0; i--) {
      if (!resolvedDates[i] && resolvedDates[i + 1]) {
        const next = resolvedDates[i + 1];
        const cur = rawEntries[i].parsedDate;
        const year = cur.month < next.month ? next.year + 1 : next.year;
        resolvedDates[i] = { year, month: cur.month, day: cur.day };
      }
    }
  } else {
    // Dateless Mon D format (original gym - main.csv)
    // Anchor on the newest row that has any lift or bodyweight logged
    let anchorIdx = rawEntries.findIndex(
      (e) => e.squat !== null || e.bench !== null || e.sh !== null || e.dead !== null || e.body !== null
    );
    if (anchorIdx === -1) anchorIdx = 0;

    const [tYear, tMonth, tDay] = todayStr.split('-').map(Number);
    const todayDate = new Date(Date.UTC(tYear, tMonth - 1, tDay));
    const anchorMd = rawEntries[anchorIdx].parsedDate;
    const candidate = new Date(Date.UTC(tYear, anchorMd.month - 1, anchorMd.day));
    const diffDays = (candidate - todayDate) / 86400000;
    const anchorYear = diffDays > 14 ? tYear - 1 : tYear;

    resolvedDates[anchorIdx] = { year: anchorYear, month: anchorMd.month, day: anchorMd.day };
    for (let i = anchorIdx - 1; i >= 0; i--) {
      const next = resolvedDates[i + 1];
      const cur = rawEntries[i].parsedDate;
      const year = cur.month < next.month ? next.year + 1 : next.year;
      resolvedDates[i] = { year, month: cur.month, day: cur.day };
    }
    for (let i = anchorIdx + 1; i < rawEntries.length; i++) {
      const prev = resolvedDates[i - 1];
      const cur = rawEntries[i].parsedDate;
      const year = cur.month > prev.month ? prev.year - 1 : prev.year;
      resolvedDates[i] = { year, month: cur.month, day: cur.day };
    }
  }

  const sessions = [];
  let skippedFutureCount = 0;

  for (let i = 0; i < rawEntries.length; i++) {
    const e = rawEntries[i];
    const d = resolvedDates[i];
    if (!d) continue;
    const iso = formatIsoDate(d.year, d.month, d.day);

    const hasAnyLift =
      e.squat !== null || e.bench !== null || e.sh !== null || e.dead !== null || e.body !== null;
    if (!hasAnyLift) {
      if (iso > todayStr) skippedFutureCount++;
      continue;
    }

    // Future pre-filled template rows have no bodyweight logged yet
    if (!includeFuture && iso > todayStr && e.body === null) {
      skippedFutureCount++;
      continue;
    }

    const exercises = {};
    if (e.squat !== null) exercises.squat = { weight: e.squat };
    if (e.bench !== null) exercises.bench = { weight: e.bench };
    if (e.sh !== null) exercises.ohp = { weight: e.sh };
    if (e.dead !== null) exercises.deadlift = { weight: e.dead };
    if (e.rowNum !== null) {
      exercises.row = { weight: e.rowNum };
    } else if (e.pullupsText) {
      exercises.pullups = { note: e.pullupsText };
    }

    sessions.push({
      id: `${iso}-${i}`,
      date: iso,
      sxr: e.sxr,
      type: inferSessionType(e.sxr, e.squat !== null, e.dead !== null),
      bodyweight: e.body,
      exercises,
      run: e.run,
      maxHangSec: null,
      notes: e.notes
    });
  }

  sessions.sort((a, b) => b.date.localeCompare(a.date));
  return { sessions, skippedFutureCount };
}

function inferSessionType(sxr, hasSquat, hasDead) {
  const s = (sxr || '').toLowerCase();
  if (s.includes('deload')) return 'thu_deload';
  if (s.includes('recov')) return 'thu_recov';
  if (s.includes('tue') || s.includes('upper')) return 'tue_upper';
  if (s.includes('home') || s.includes('weekend')) return 'weekend_home';
  if (s.includes('w1-a') || s.includes('w2-a') || (hasSquat && !hasDead)) return 'thu_a';
  if (s.includes('w1-b') || s.includes('w2-b') || (hasDead && !hasSquat)) return 'thu_b';
  return 'legacy';
}

function sanitizeCsvField(value) {
  const str = (value ?? '').toString();
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function exportSessionsToCsv(sessions) {
  const header = ['SxR', 'date', 'body', 'squat', 'bench', 'pullups', 'sh', 'dead', 'run', 'notes'];
  const sorted = [...(sessions || [])].sort((a, b) => b.date.localeCompare(a.date));

  const lines = [header.join(',')];
  for (const s of sorted) {
    const ex = s.exercises || {};
    const pullupsVal = ex.pullups
      ? (ex.pullups.reps ? ex.pullups.reps.join('/') : (ex.pullups.note || ''))
      : (ex.row?.weight ?? '');
    const row = [
      s.sxr || s.type || '',
      s.date || '',
      s.bodyweight ?? '',
      ex.squat?.weight ?? '',
      ex.bench?.weight ?? '',
      pullupsVal,
      ex.ohp?.weight ?? '',
      ex.deadlift?.weight ?? '',
      s.run || '',
      s.notes || ''
    ].map(sanitizeCsvField);
    lines.push(row.join(','));
  }
  return lines.join('\n') + '\n';
}
