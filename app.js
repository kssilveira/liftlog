import {
  DEFAULT_STATE,
  cloneDefaultState,
  resolveActiveWindow,
  computeWarmups,
  computePlatesPerSide,
  evaluateBackupStatus,
  recommendNextSession,
  buildSessionTemplate,
  computePlankTimerState,
  evaluateLiftProgression,
  evaluateBodyweightTrend,
  estimate1RM,
  parseGymCsv,
  exportSessionsToCsv
} from './logic.js';

const APP_VERSION = 'v19';
const STORAGE_KEY = 'liftlog_state_v1';
const DRAFT_STORAGE_KEY = 'liftlog_draft_v1';
const STATE_UPDATED_KEY = 'liftlog_state_updated_v1';
const IDB_NAME = 'liftlog_db_v1';
const IDB_STORE = 'kv';

const SESSION_TYPES = [
  { id: 'thu_a', label: 'A · Squat' },
  { id: 'thu_b', label: 'B · Deadlift' },
  { id: 'tue_upper', label: 'Upper' },
  { id: 'weekend_home', label: 'Home 15m' },
  { id: 'thu_deload', label: 'Deload' },
  { id: 'thu_recov', label: 'Recovery' }
];

const CHART_METRICS = [
  { id: 'squat', label: 'Squat' },
  { id: 'bench', label: 'Bench' },
  { id: 'ohp', label: 'OHP' },
  { id: 'deadlift', label: 'Deadlift' },
  { id: 'bodyweight', label: 'BW' }
];

function normalizeState(parsed) {
  if (!parsed || typeof parsed !== 'object') return cloneDefaultState();
  return {
    settings: { ...DEFAULT_STATE.settings, ...(parsed.settings || {}) },
    lifts: {
      squat: { ...DEFAULT_STATE.lifts.squat, ...(parsed.lifts?.squat || {}) },
      bench: { ...DEFAULT_STATE.lifts.bench, ...(parsed.lifts?.bench || {}) },
      ohp: { ...DEFAULT_STATE.lifts.ohp, ...(parsed.lifts?.ohp || {}) },
      deadlift: { ...DEFAULT_STATE.lifts.deadlift, ...(parsed.lifts?.deadlift || {}) },
      pullups: { ...DEFAULT_STATE.lifts.pullups, ...(parsed.lifts?.pullups || {}) }
    },
    sessions: Array.isArray(parsed.sessions) ? parsed.sessions : []
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return cloneDefaultState();
    return normalizeState(JSON.parse(raw));
  } catch {
    return cloneDefaultState();
  }
}

function openStateDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined' || !indexedDB) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
    } catch (err) {
      reject(err);
    }
  });
}

async function readStateFromIdb() {
  try {
    const db = await openStateDb();
    return await new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(STORAGE_KEY);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  } catch {
    return null;
  }
}

async function writeStateToIdb(snapshot, updatedAt) {
  try {
    const db = await openStateDb();
    return await new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put({ state: snapshot, updatedAt }, STORAGE_KEY);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  } catch {
    return false;
  }
}

async function saveState() {
  let json;
  let snapshot;
  try {
    json = JSON.stringify(state);
    snapshot = JSON.parse(json);
  } catch (err) {
    return { ok: false, error: err };
  }

  const updatedAt = Date.now();
  let lsSaved = false;
  let localStorageError = null;

  try {
    localStorage.setItem(STORAGE_KEY, json);
    lsSaved = true;
  } catch (err) {
    localStorageError = err;
    try {
      localStorage.removeItem(DRAFT_STORAGE_KEY);
      localStorage.setItem(STORAGE_KEY, json);
      lsSaved = true;
      localStorageError = null;
    } catch (retryErr) {
      localStorageError = retryErr;
    }
  }

  if (lsSaved) {
    try {
      localStorage.setItem(STATE_UPDATED_KEY, String(updatedAt));
    } catch {
      // Ignore metadata write failure
    }
    writeStateToIdb(snapshot, updatedAt);
    return { ok: true, backend: 'localStorage' };
  }

  const idbSaved = await writeStateToIdb(snapshot, updatedAt);
  if (idbSaved) {
    return { ok: true, backend: 'indexedDB', localStorageError };
  }
  return { ok: false, error: localStorageError || new Error('Storage unavailable') };
}

async function hydrateStateFromIdb(hadRestoredDraft) {
  const record = await readStateFromIdb();
  if (!record || !record.state) return;

  let lsUpdatedAt = 0;
  try {
    lsUpdatedAt = Number(localStorage.getItem(STATE_UPDATED_KEY)) || 0;
  } catch {
    lsUpdatedAt = 0;
  }

  const idbUpdatedAt = Number(record.updatedAt) || 0;
  if (idbUpdatedAt <= lsUpdatedAt) return;

  state = normalizeState(record.state);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    localStorage.setItem(STATE_UPDATED_KEY, String(idbUpdatedAt));
  } catch {
    // localStorage may still be full; IndexedDB remains source of truth
  }

  try {
    if (hadRestoredDraft) {
      renderWorkoutTab();
    } else {
      applyRecommendedSession($('#workoutDateInput')?.value || todayIso());
    }
    renderHistoryTab();
    renderDataTab();
    renderBackupStatus();
  } catch (err) {
    console.error('Post-hydration render error:', err);
  }
}

function saveDraft() {
  try {
    const payload = {
      sessionType: activeSessionType,
      dateStr: $('#workoutDateInput')?.value || todayIso(),
      bwStr: $('#workoutBwInput')?.value || '',
      runStr: $('#workoutRunInput')?.value || '',
      notesStr: $('#workoutNotesInput')?.value || '',
      hangSec: Number($('#hangSecondsInput')?.value || hangElapsedSec || 0),
      draft
    };
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

function clearSavedDraft() {
  try {
    localStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

function restoreSavedDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return false;
    const saved = JSON.parse(raw);
    if (!saved || !saved.draft || !Array.isArray(saved.draft.exercises)) return false;

    const hasAnySet = saved.draft.exercises.some(
      (ex) => Array.isArray(ex.loggedReps) && ex.loggedReps.some((r) => r !== null)
    );
    const hasMeta = Boolean(saved.bwStr || saved.notesStr || (saved.hangSec && saved.hangSec > 0));
    if (!hasAnySet && !hasMeta) return false;

    activeSessionType = saved.sessionType || activeSessionType;
    draft = saved.draft;
    if (saved.dateStr) $('#workoutDateInput').value = saved.dateStr;
    if (saved.bwStr) $('#workoutBwInput').value = saved.bwStr;
    if (saved.runStr !== undefined) draft.customRun = saved.runStr;
    if (saved.notesStr) $('#workoutNotesInput').value = saved.notesStr;
    if (saved.hangSec > 0) {
      hangElapsedSec = saved.hangSec;
      $('#hangSecondsInput').value = String(saved.hangSec);
      $('#hangDisplay').textContent = formatClock(saved.hangSec);
    }
    return true;
  } catch {
    return false;
  }
}

function todayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

let state = loadState();
let activeTab = 'workout';
let activeSessionType = recommendNextSession(state, todayIso()).sessionType;
let draft = buildSessionTemplate(state, activeSessionType);
let chartMetric = 'squat';

// Hang stopwatch state
let hangRunning = false;
let hangStartMs = 0;
let hangElapsedSec = 0;
let hangInterval = null;

// Side plank / timed hold state
let plankTimer = null; // { exIdx, setIdx, holdSec, prepSec: 5, switchSec: 10, startMs, lastPhase, lastTickSec }
let plankInterval = null;

// Rest timer state (timestamp-based so screen lock never drifts)
const REST_NOTIF_TAG = 'liftlog-rest-timer';
const REST_NOTIF_ENABLED_KEY = 'liftlog_timer_notifs_v1';
const REST_NOTIF_PROMPTED_KEY = 'liftlog_timer_notifs_prompted_v1';
const REST_PROGRESS_NOTIF_MS = 5000;
const REST_ALARM_CHIME_MS = 1800;
const REST_ALARM_NOTIFY_MS = 3500;
const REST_ALARM_MAX_MS = 120000;

let restEndMs = 0;
let restRemainingSec = 0;
let restTotalSec = 0;
let restRunning = false;
let restAlarming = false;
let restInterval = null;
let restLabel = 'Rest Timer';
let restAudioCtx = null;
let restAlarmInterval = null;
let restAlarmNotifyInterval = null;
let restAlarmAutoStopTimeout = null;
let lastRestNotifUpdateMs = 0;
let swRegistration = null;
let swReloading = false;
let pendingSwReload = false;

const $ = (sel) => document.querySelector(sel);

function showToast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden', 'toast-show');
  void el.offsetWidth;
  el.classList.add('toast-show');
  clearTimeout(showToast._tid);
  showToast._tid = setTimeout(() => {
    el.classList.remove('toast-show');
    el.classList.add('hidden');
  }, 3600);
}

function hasActiveWorkoutTimer() {
  return Boolean(restRunning || restAlarming || plankTimer || hangRunning);
}

function applyPendingSwReload() {
  if (!pendingSwReload || swReloading || hasActiveWorkoutTimer()) return;
  swReloading = true;
  saveDraft();
  window.location.reload();
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const hadController = Boolean(navigator.serviceWorker.controller);

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || swReloading) return;
    if (hasActiveWorkoutTimer()) {
      pendingSwReload = true;
      showToast('Update ready — will reload after timer');
      return;
    }
    swReloading = true;
    saveDraft();
    window.location.reload();
  });

  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
    .then((reg) => {
      swRegistration = reg;
    })
    .catch(() => {});
}

async function getSwRegistration() {
  if (swRegistration) return swRegistration;
  if (!('serviceWorker' in navigator)) return null;
  try {
    swRegistration = await navigator.serviceWorker.ready;
    return swRegistration;
  } catch {
    return null;
  }
}

function applyRecommendedSession(dateStr = todayIso()) {
  const rec = recommendNextSession(state, dateStr);
  activeSessionType = rec.sessionType;
  draft = buildSessionTemplate(state, activeSessionType, dateStr);
  renderWorkoutTab();
}

function renderHeader() {
  const dateStr = $('#workoutDateInput')?.value || todayIso();
  const activeWin = resolveActiveWindow(state.settings, dateStr);
  const isW2 = activeWin === 'W2';
  const modeTag = state.settings.windowMode === 'manual' ? 'Manual' : 'Auto';
  const winBtn = $('#windowToggleBtn');
  winBtn.textContent = `${activeWin} · ${modeTag}`;
  winBtn.classList.toggle('w2', isW2);

  const rec = recommendNextSession(state, dateStr);
  $('#headerSub').textContent = `Suggested: ${rec.label} · ${rec.reason}`;
}

function renderSessionPills() {
  const wrap = $('#sessionTypePills');
  wrap.innerHTML = '';
  for (const t of SESSION_TYPES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `pill-btn${t.id === activeSessionType ? ' active' : ''}`;
    btn.textContent = t.label;
    btn.addEventListener('click', () => {
      stopPlankTimer({ logResult: false });
      resetHangStopwatch();
      resetSaveButton();
      activeSessionType = t.id;
      const dateStr = $('#workoutDateInput')?.value || todayIso();
      draft = buildSessionTemplate(state, activeSessionType, dateStr);
      clearSavedDraft();
      renderWorkoutTab();
    });
    wrap.appendChild(btn);
  }
}

function getLatestBodyweight() {
  for (const s of state.sessions) {
    if (typeof s.bodyweight === 'number' && s.bodyweight > 0) return s.bodyweight;
  }
  return null;
}

function renderExercises() {
  const list = $('#exerciseList');
  list.innerHTML = '';

  const bwInputVal = Number($('#workoutBwInput').value);
  const bw = bwInputVal > 0 ? bwInputVal : getLatestBodyweight();

  draft.exercises.forEach((ex, exIdx) => {
    const card = document.createElement('div');
    card.className = 'ex-card';

    const bwPct = bw && ex.weight > 0 ? `${Math.round((ex.weight / bw) * 100)}% BW` : '';
    const head = document.createElement('div');
    head.className = 'ex-head';
    const targetPrefix = ex.isDeload && !draft.isDeload
      ? `Auto-deload: ${ex.sets}×${ex.targetReps} @ 80%`
      : `Target: ${ex.sets}×${ex.targetReps}${ex.kind === 'timed' ? 's' : ''}`;
    head.innerHTML = `
      <div>
        <h3 class="ex-title">${ex.label}</h3>
        <div class="ex-target">${targetPrefix} · Rest ${Math.floor(ex.restSec / 60)}:${String(ex.restSec % 60).padStart(2, '0')}</div>
      </div>
      ${bwPct ? `<span class="bw-pill">${bwPct}</span>` : ''}
    `;
    card.appendChild(head);

    if (ex.kind !== 'timed') {
      const wRow = document.createElement('div');
      wRow.className = 'weight-row';
      const step = ex.step || 2.5;
      wRow.innerHTML = `
        <button type="button" class="step-btn" data-dir="-1">-${step}</button>
        <input type="number" step="0.5" min="0" inputmode="decimal" class="input weight-input" value="${ex.weight}" aria-label="${ex.label} weight in kg" />
        <button type="button" class="step-btn" data-dir="1">+${step}</button>
      `;
      const wInput = wRow.querySelector('input');
      wRow.querySelectorAll('.step-btn').forEach((b) => {
        b.addEventListener('click', () => {
          const dir = Number(b.dataset.dir);
          ex.weight = Math.max(0, Math.round((Number(ex.weight) + dir * step) * 100) / 100);
          saveDraft();
          renderExercises();
        });
      });
      wInput.addEventListener('change', () => {
        const val = Number(wInput.value);
        ex.weight = Number.isFinite(val) && val >= 0 ? val : 0;
        saveDraft();
        renderExercises();
      });
      card.appendChild(wRow);
    } else {
      const step = ex.step || 5;
      const isActive = plankTimer && plankTimer.exIdx === exIdx;
      const dRow = document.createElement('div');
      dRow.className = 'weight-row';
      dRow.innerHTML = `
        <button type="button" class="step-btn" data-dir="-1"${isActive ? ' disabled' : ''}>-${step}s</button>
        <input type="number" step="5" min="5" max="300" inputmode="numeric" class="input weight-input" value="${ex.targetReps}" aria-label="${ex.label} hold seconds"${isActive ? ' disabled' : ''} />
        <button type="button" class="step-btn" data-dir="1"${isActive ? ' disabled' : ''}>+${step}s</button>
      `;
      const dInput = dRow.querySelector('input');
      dRow.querySelectorAll('.step-btn').forEach((b) => {
        b.addEventListener('click', () => {
          const dir = Number(b.dataset.dir);
          ex.targetReps = Math.min(300, Math.max(5, Number(ex.targetReps) + dir * step));
          saveDraft();
          renderExercises();
        });
      });
      dInput.addEventListener('change', () => {
        const val = Math.round(Number(dInput.value));
        ex.targetReps = Number.isFinite(val) ? Math.min(300, Math.max(5, val)) : 40;
        saveDraft();
        renderExercises();
      });
      card.appendChild(dRow);

      const box = document.createElement('div');
      if (isActive) {
        const st = computePlankTimerState(plankTimer, Date.now() - plankTimer.startMs);
        const canSkip = st.phase === 'prep' || st.phase === 'switch';
        const stopLabel = st.completedHoldSec > 0 ? 'Stop & Log' : 'Cancel';
        box.className = `timed-box active phase-${st.phase}`;
        box.innerHTML = `
          <div class="timed-top">
            <div>
              <span class="timed-phase" id="timedPhaseLabel">${st.phaseLabel}</span>
              <span class="timed-hint">Set ${plankTimer.setIdx + 1}/${ex.sets}</span>
            </div>
            <div class="timed-clock" id="timedClock">${formatClock(st.remainingSec)}</div>
          </div>
          <div class="timed-progress">
            <div class="timed-progress-fill" id="timedProgressFill" style="width:${Math.round(st.phaseProgress * 100)}%"></div>
          </div>
          <div class="timed-controls">
            ${canSkip ? `<button type="button" class="btn btn-secondary" data-action="skip">Skip</button>` : ''}
            <button type="button" class="btn btn-ghost" data-action="stop">${stopLabel}</button>
          </div>
        `;
        const skipBtn = box.querySelector('[data-action="skip"]');
        if (skipBtn) skipBtn.addEventListener('click', skipPlankPhase);
        box.querySelector('[data-action="stop"]').addEventListener('click', () => {
          stopPlankTimer({ logResult: true });
        });
      } else {
        box.className = 'timed-box';
        box.innerHTML = `
          <div class="timed-top">
            <span class="timed-hint">5s prep · L ${ex.targetReps}s · 10s switch · R ${ex.targetReps}s</span>
            <button type="button" class="btn btn-secondary" data-action="start">Start ${ex.targetReps}s</button>
          </div>
        `;
        box.querySelector('[data-action="start"]').addEventListener('click', () => {
          startPlankTimer(exIdx);
        });
      }
      card.appendChild(box);
    }

    if (ex.kind === 'barbell') {
      const plates = computePlatesPerSide(ex.weight);
      const warmups = computeWarmups(ex.weight, { step: ex.step || 2.5 });
      if (plates.length || warmups.length) {
        const platesStr = plates.length ? `Plates/side: ${plates.join(' + ')} kg` : 'Empty 20kg bar';
        const warmupStr = warmups.length
          ? `Warm-up: ${warmups.map((w) => `${w.weight}×${w.reps}`).join(' → ')}`
          : '';
        const details = document.createElement('details');
        details.className = 'warmup-box';
        details.innerHTML = `<summary>${platesStr}${warmupStr ? ' · Warm-up ▾' : ''}</summary>${warmupStr ? `<div class="warmup-sets">${warmupStr}</div>` : ''}`;
        card.appendChild(details);
      }
    }

    const setsRow = document.createElement('div');
    setsRow.className = 'sets-row';
    ex.loggedReps.forEach((reps, setIdx) => {
      const pill = document.createElement('button');
      pill.type = 'button';
      const isDone = reps !== null && reps >= ex.targetReps;
      const isPartial = reps !== null && reps < ex.targetReps;
      pill.className = `set-pill${isDone ? ' done' : isPartial ? ' partial' : ''}`;
      pill.innerHTML = reps === null
        ? `<span>Set ${setIdx + 1}</span><small>tap (${ex.targetReps}${ex.kind === 'timed' ? 's' : ''})</small>`
        : `<span>${reps}${ex.kind === 'timed' ? 's' : ' reps'}</span><small>Set ${setIdx + 1}</small>`;

      pill.addEventListener('click', () => {
        if (reps === null) {
          ex.loggedReps[setIdx] = ex.targetReps;
          startRestTimer(ex.restSec, `${ex.label} Rest`);
        } else if (ex.kind === 'timed') {
          const decStep = ex.step || 5;
          ex.loggedReps[setIdx] = reps > decStep ? reps - decStep : null;
        } else if (reps > 0) {
          ex.loggedReps[setIdx] = reps - 1;
        } else {
          ex.loggedReps[setIdx] = null;
        }
        saveDraft();
        renderExercises();
      });
      setsRow.appendChild(pill);
    });
    card.appendChild(setsRow);

    // Live progression preview badge for tracked lifts
    if ((ex.kind === 'barbell' || ex.tracksProgression) && state.lifts[ex.key]) {
      const evalRes = evaluateLiftProgression(
        state.lifts[ex.key],
        ex.weight,
        ex.loggedReps,
        {
          isDeload: Boolean(draft.isDeload || ex.isDeload),
          isMaintenance: Boolean(draft.isMaintenance && !ex.isDeload)
        }
      );
      const badge = document.createElement('div');
      const tone =
        evalRes.status.startsWith('advance') || evalRes.status === 'maintained'
          ? 'ok'
          : evalRes.status.startsWith('miss') || evalRes.status.startsWith('plateau')
          ? 'warn'
          : evalRes.status === 'deload' || evalRes.status === 'deload_pending'
          ? 'info'
          : '';
      badge.className = `prog-badge ${tone}`;
      badge.textContent = evalRes.badgeText;
      card.appendChild(badge);
    } else if (ex.lastLog && ex.lastLog.reps?.length) {
      const badge = document.createElement('div');
      badge.className = 'prog-badge';
      if (ex.kind === 'timed') {
        badge.textContent = `Last (${ex.lastLog.date}): ${ex.lastLog.reps.map((r) => `${r}s`).join('/')}`;
      } else {
        const wPrefix = ex.lastLog.weight > 0 ? `+${ex.lastLog.weight}kg · ` : '';
        badge.textContent = `Last (${ex.lastLog.date}): ${wPrefix}${ex.lastLog.reps.join('/')}`;
      }
      card.appendChild(badge);
    }

    list.appendChild(card);
  });
}

function renderBwTrendBadge() {
  const badge = $('#bwTrendBadge');
  const pendingBwRaw = $('#workoutBwInput').value.trim();
  const pendingBw = pendingBwRaw ? Number(pendingBwRaw) : null;
  const pendingDate = $('#workoutDateInput').value || todayIso();

  const dateStr = $('#workoutDateInput').value || todayIso();
  const trend = evaluateBodyweightTrend(state.sessions, {
    window: resolveActiveWindow(state.settings, dateStr),
    targetBw: state.settings.targetBw,
    pendingBw,
    pendingDate
  });

  if (!trend.badgeText) {
    badge.className = 'prog-badge mt-10 hidden';
    badge.textContent = '';
    return;
  }

  badge.className = `prog-badge mt-10 ${trend.tone || ''}`.trim();
  badge.textContent = trend.badgeText;
}

function renderWorkoutTab() {
  renderHeader();
  renderSessionPills();

  const dateInput = $('#workoutDateInput');
  if (!dateInput.value) dateInput.value = todayIso();

  const bwInput = $('#workoutBwInput');
  const latestBw = getLatestBodyweight();
  bwInput.placeholder = latestBw ? String(latestBw) : '75.0';

  $('#maxHangCard').classList.toggle('hidden', !draft.showMaxHang);
  $('#runFieldWrap').classList.toggle('hidden', !draft.showRun);
  $('#workoutRunInput').value = draft.customRun !== undefined ? draft.customRun : (draft.defaultRun || '');
  checkSprintWarning();

  renderBwTrendBadge();
  renderExercises();
}

function checkSprintWarning() {
  const val = ($('#workoutRunInput').value || '').toLowerCase();
  const hasSprint = val.includes('20kmh') || val.includes('20 km') || val.includes('sprint');
  $('#sprintWarning').classList.toggle('hidden', !hasSprint);
}

function buildSxRString() {
  const exMap = Object.fromEntries(draft.exercises.map((e) => [e.key, e]));
  if (draft.type === 'thu_deload') return 'W1/W2 Deload: 2x5 @80%';
  if (draft.type === 'thu_recov') {
    const b = exMap.bench;
    const o = exMap.ohp;
    return `W1 Recov: Bn${b.sets}x${b.targetReps} Sh${o.sets}x${o.targetReps}`;
  }
  if (draft.type === 'tue_upper') return 'Upper Day';
  if (draft.type === 'weekend_home') return 'Home 15m';

  const prefix = resolveActiveWindow(state.settings, $('#workoutDateInput')?.value || todayIso());
  if (draft.type === 'thu_a') {
    const s = exMap.squat;
    const b = exMap.bench;
    const o = exMap.ohp;
    return `${prefix}-A: Sq${s.sets}x${s.targetReps} Bn${b.sets}x${b.targetReps} Sh${o.sets}x${o.targetReps}`;
  }
  if (draft.type === 'thu_b') {
    const d = exMap.deadlift;
    const o = exMap.ohp;
    const b = exMap.bench;
    return `${prefix}-B: DL${d.sets}x${d.targetReps} Sh${o.sets}x${o.targetReps} Bn${b.sets}x${b.targetReps}`;
  }
  return draft.title;
}

const DEFAULT_SAVE_BTN_LABEL = 'Save Workout & Update Next Targets';

function resetSaveButton() {
  clearTimeout(flashSaveButton._tid);
  const btn = $('#saveWorkoutBtn');
  if (!btn) return;
  btn.classList.remove('btn-saved');
  btn.disabled = false;
  btn.textContent = DEFAULT_SAVE_BTN_LABEL;
}

function flashSaveButton(label = '✓ Workout Saved!') {
  clearTimeout(flashSaveButton._tid);
  const btn = $('#saveWorkoutBtn');
  if (!btn) return;
  btn.classList.add('btn-saved');
  btn.disabled = true;
  btn.textContent = label;
  flashSaveButton._tid = setTimeout(resetSaveButton, 1600);
}

let isSavingWorkout = false;

async function saveWorkout() {
  if (isSavingWorkout) return;
  isSavingWorkout = true;
  try {
    const dateStr = $('#workoutDateInput').value || todayIso();
    const bwRaw = $('#workoutBwInput').value.trim();
    const bw = bwRaw ? Number(bwRaw) : null;
    const runStr = draft.showRun ? $('#workoutRunInput').value.trim() : '';
    const notesStr = $('#workoutNotesInput').value.trim();
    const rawHangSec = hangRunning
      ? getCurrentHangSec()
      : Number($('#hangSecondsInput').value || hangElapsedSec || 0);
    const hangSec = draft.showMaxHang && Number.isFinite(rawHangSec) && rawHangSec > 0 ? rawHangSec : 0;

    const sessionExercises = {};
    const progressionSummary = [];

    for (const ex of draft.exercises) {
      const logged = ex.loggedReps.filter((r) => r !== null);
      if (logged.length === 0) continue;

      sessionExercises[ex.key] = {
        weight: ex.weight,
        reps: [...ex.loggedReps]
      };

      if ((ex.kind === 'barbell' || ex.tracksProgression) && state.lifts[ex.key]) {
        const res = evaluateLiftProgression(
          state.lifts[ex.key],
          ex.weight,
          ex.loggedReps,
          {
            isDeload: Boolean(draft.isDeload || ex.isDeload),
            isMaintenance: Boolean(draft.isMaintenance && !ex.isDeload)
          }
        );
        state.lifts[ex.key] = res.nextLift;
        progressionSummary.push(`${ex.label}: ${res.status}`);
      } else if (ex.key === 'pullups' && state.lifts.pullups) {
        state.lifts.pullups.weight = ex.weight;
      }
    }

    if (Object.keys(sessionExercises).length === 0 && !runStr && !bw && !(hangSec > 0)) {
      showToast('Tap at least one set or enter bodyweight/hang/run first');
      return;
    }

    if (draft.type === 'thu_a') state.settings.nextLower = 'B';
    else if (draft.type === 'thu_b') state.settings.nextLower = 'A';

    state.settings.sessionsSinceExport = (state.settings.sessionsSinceExport || 0) + 1;

    const newSession = {
      id: `${dateStr}-${Date.now()}`,
      date: dateStr,
      sxr: buildSxRString(),
      type: draft.type,
      bodyweight: bw && bw > 0 ? bw : null,
      exercises: sessionExercises,
      run: runStr,
      maxHangSec: hangSec > 0 ? hangSec : null,
      notes: notesStr
    };

    state.sessions.unshift(newSession);
    state.sessions.sort((a, b) => String(b?.date ?? '').localeCompare(String(a?.date ?? '')));
    const persist = await saveState();
    if (!persist.ok) {
      const errName = persist.error?.name || 'StorageError';
      const errMsg = persist.error?.message || 'Could not persist workout';
      console.error('saveState failed:', persist.error);
      showToast(`Save failed (${errName}): ${errMsg}`);
      return;
    }
    clearSavedDraft();

    // Reset form and stop active timers for next session
    stopPlankTimer({ logResult: false });
    dismissRestTimer();
    resetHangStopwatch();
    $('#workoutBwInput').value = '';
    $('#workoutNotesInput').value = '';
    applyRecommendedSession($('#workoutDateInput').value || todayIso());

    try {
      renderHistoryTab();
      renderDataTab();
      renderBackupStatus();
    } catch (err) {
      console.error('Post-save render error:', err);
    }

    flashSaveButton();
    const fallbackNote = persist.backend === 'indexedDB' ? ' · saved to offline DB (localStorage full)' : '';
    showToast(`Saved ${dateStr}! (${progressionSummary.length ? progressionSummary.join(' · ') : 'Logged'})${fallbackNote}`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (err) {
    console.error('saveWorkout failed:', err);
    showToast(`Save failed: ${err?.name || 'Error'}: ${err?.message || err}`);
  } finally {
    isSavingWorkout = false;
  }
}

// Max Hang Stopwatch
function formatClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function getCurrentHangSec() {
  return hangRunning
    ? hangElapsedSec + Math.floor((Date.now() - hangStartMs) / 1000)
    : hangElapsedSec;
}

function updateHangDisplay() {
  $('#hangDisplay').textContent = formatClock(getCurrentHangSec());
}

function resetHangStopwatch() {
  clearInterval(hangInterval);
  hangRunning = false;
  hangElapsedSec = 0;
  $('#hangToggleBtn').textContent = 'Start Hang';
  $('#hangDisplay').textContent = '00:00';
  $('#hangSecondsInput').value = '';
}

// Side plank / timed hold timer
function playToneSequence(notes, vibratePattern = null) {
  try {
    if (vibratePattern && navigator.vibrate) navigator.vibrate(vibratePattern);
  } catch {
    // Vibration optional
  }
  try {
    const ctx = unlockRestAudio();
    if (!ctx) return;
    const base = ctx.currentTime;
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = n.type || 'triangle';
      osc.frequency.setValueAtTime(n.freq, base + n.start);
      gain.gain.setValueAtTime(0.001, base + n.start);
      gain.gain.linearRampToValueAtTime(n.gain ?? 0.2, base + n.start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, base + n.start + n.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(base + n.start);
      osc.stop(base + n.start + n.dur + 0.02);
    }
  } catch {
    // Audio optional
  }
}

function playPlankTick() {
  playToneSequence([{ freq: 660, start: 0, dur: 0.06, gain: 0.12 }]);
}

function playPlankGoCue() {
  playToneSequence(
    [
      { freq: 660, start: 0, dur: 0.12, gain: 0.22 },
      { freq: 990, start: 0.13, dur: 0.2, gain: 0.24 }
    ],
    [140]
  );
}

function playPlankSwitchCue() {
  playToneSequence(
    [
      { freq: 880, start: 0, dur: 0.18, gain: 0.24 },
      { freq: 660, start: 0.2, dur: 0.22, gain: 0.24 }
    ],
    [220, 100, 220]
  );
}

function playPlankDoneCue() {
  playToneSequence(
    [
      { freq: 880, start: 0, dur: 0.16, gain: 0.24 },
      { freq: 1174.66, start: 0.17, dur: 0.16, gain: 0.24 },
      { freq: 1318.5, start: 0.34, dur: 0.32, gain: 0.26 }
    ],
    [300, 120, 300, 120, 300]
  );
}

function startPlankTimer(exIdx) {
  unlockRestAudio();
  if (restAlarming) {
    stopRestAlarm({ dismissBar: true });
  } else if (restRunning) {
    dismissRestTimer();
  }
  const ex = draft.exercises[exIdx];
  if (!ex) return;
  const emptyIdx = ex.loggedReps.findIndex((r) => r === null);
  const setIdx = emptyIdx !== -1 ? emptyIdx : ex.loggedReps.length - 1;
  clearInterval(plankInterval);
  plankTimer = {
    exIdx,
    setIdx,
    holdSec: Math.max(5, Number(ex.targetReps) || 40),
    prepSec: 5,
    switchSec: 10,
    startMs: Date.now(),
    lastPhase: 'prep',
    lastTickSec: null
  };
  plankInterval = setInterval(tickPlankTimer, 200);
  renderExercises();
}

function skipPlankPhase() {
  if (!plankTimer) return;
  const st = computePlankTimerState(plankTimer, Date.now() - plankTimer.startMs);
  if (st.phase !== 'prep' && st.phase !== 'switch') return;
  plankTimer.startMs -= st.phaseRemainingMs + 20;
  tickPlankTimer();
}

function stopPlankTimer({ logResult = false } = {}) {
  clearInterval(plankInterval);
  plankInterval = null;
  if (!plankTimer) return;
  const cur = plankTimer;
  const st = computePlankTimerState(cur, Date.now() - cur.startMs);
  plankTimer = null;

  if (logResult) {
    const ex = draft.exercises[cur.exIdx];
    if (ex && st.completedHoldSec > 0) {
      ex.loggedReps[cur.setIdx] = st.completedHoldSec;
      saveDraft();
      startRestTimer(ex.restSec, `${ex.label} Rest`);
      showToast(`Logged ${st.completedHoldSec}s (Set ${cur.setIdx + 1})`);
    } else {
      showToast('Side plank timer cancelled');
    }
    renderExercises();
  } else if ($('#exerciseList')) {
    renderExercises();
  }
  applyPendingSwReload();
}

function tickPlankTimer() {
  if (!plankTimer) {
    clearInterval(plankInterval);
    plankInterval = null;
    return;
  }
  const st = computePlankTimerState(plankTimer, Date.now() - plankTimer.startMs);

  if (st.phase !== plankTimer.lastPhase) {
    plankTimer.lastPhase = st.phase;
    plankTimer.lastTickSec = null;
    if (st.phase === 'left' || st.phase === 'right') {
      playPlankGoCue();
      renderExercises();
    } else if (st.phase === 'switch') {
      playPlankSwitchCue();
      renderExercises();
    } else if (st.phase === 'done') {
      const cur = plankTimer;
      clearInterval(plankInterval);
      plankInterval = null;
      plankTimer = null;
      playPlankDoneCue();
      const ex = draft.exercises[cur.exIdx];
      if (ex) {
        ex.loggedReps[cur.setIdx] = cur.holdSec;
        saveDraft();
        renderExercises();
        startRestTimer(ex.restSec, `${ex.label} Rest`);
        showToast(`Set ${cur.setIdx + 1} complete (${cur.holdSec}s/side)!`);
      } else {
        renderExercises();
      }
      return;
    }
  }

  if (
    (st.phase === 'prep' || st.phase === 'switch') &&
    st.remainingSec <= 3 &&
    st.remainingSec >= 1 &&
    st.remainingSec !== plankTimer.lastTickSec
  ) {
    plankTimer.lastTickSec = st.remainingSec;
    playPlankTick();
  }

  const clockEl = $('#timedClock');
  const labelEl = $('#timedPhaseLabel');
  const fillEl = $('#timedProgressFill');
  if (clockEl) clockEl.textContent = formatClock(st.remainingSec);
  if (labelEl) labelEl.textContent = st.phaseLabel;
  if (fillEl) fillEl.style.width = `${Math.round(st.phaseProgress * 100)}%`;
}

// Rest Timer
function unlockRestAudio() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!restAudioCtx || restAudioCtx.state === 'closed') {
      restAudioCtx = new Ctx();
    }
    if (restAudioCtx.state === 'suspended') {
      restAudioCtx.resume().catch(() => {});
    }
    return restAudioCtx;
  } catch {
    return null;
  }
}

function playAlarmBurst() {
  try {
    if (navigator.vibrate) navigator.vibrate([350, 150, 350]);
  } catch {
    // Vibration optional
  }
  try {
    const ctx = unlockRestAudio();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.setValueAtTime(1174.66, now + 0.14);
    osc.frequency.setValueAtTime(880, now + 0.28);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.02);
    gain.gain.setValueAtTime(0.24, now + 0.36);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.5);
  } catch {
    // Audio optional
  }
}

function isNotifSupported() {
  return 'Notification' in window && 'serviceWorker' in navigator;
}

function isRestNotifEnabled() {
  return (
    isNotifSupported() &&
    Notification.permission === 'granted' &&
    localStorage.getItem(REST_NOTIF_ENABLED_KEY) !== '0'
  );
}

function renderRestNotifBtn() {
  const btn = $('#restNotifBtn');
  if (!btn) return;
  if (!isNotifSupported()) {
    btn.classList.add('hidden');
    return;
  }
  btn.classList.remove('hidden');
  const on = isRestNotifEnabled();
  btn.textContent = on ? '🔔' : '🔕';
  btn.classList.toggle('notif-on', on);
  btn.classList.toggle('notif-off', !on);
  btn.setAttribute('aria-pressed', String(on));
  btn.title = on ? 'Timer notifications on (tap to mute)' : 'Enable timer notifications';
}

function maybeAutoRequestNotifPermission() {
  if (!isNotifSupported()) return;
  if (Notification.permission !== 'default') return;
  if (localStorage.getItem(REST_NOTIF_PROMPTED_KEY) === '1') return;
  localStorage.setItem(REST_NOTIF_PROMPTED_KEY, '1');
  Notification.requestPermission()
    .then((perm) => {
      renderRestNotifBtn();
      if (perm === 'granted' && restRunning) {
        showRestProgressNotification(true);
      }
    })
    .catch(() => {});
}

async function closeRestNotification() {
  const reg = await getSwRegistration();
  if (!reg || !reg.getNotifications) return;
  try {
    const list = await reg.getNotifications({ tag: REST_NOTIF_TAG });
    for (const n of list) n.close();
  } catch {
    // Ignore
  }
}

function formatProgressBar(remainingSec, totalSec) {
  const total = Math.max(1, totalSec || remainingSec || 1);
  const pct = Math.max(0, Math.min(100, Math.round(((total - remainingSec) / total) * 100)));
  const filled = Math.round(pct / 10);
  return `${'▓'.repeat(filled)}${'░'.repeat(10 - filled)} ${pct}%`;
}

async function showRestProgressNotification(force = false) {
  if (!isRestNotifEnabled()) return;
  const now = Date.now();
  if (!force && now - lastRestNotifUpdateMs < REST_PROGRESS_NOTIF_MS) return;
  lastRestNotifUpdateMs = now;

  const reg = await getSwRegistration();
  if (!reg || !reg.showNotification) return;

  try {
    if (restRunning) {
      const endTimeStr = new Date(restEndMs).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });
      await reg.showNotification(`${restLabel} · ${formatClock(restRemainingSec)}`, {
        body: `${formatProgressBar(restRemainingSec, restTotalSec)} · Ends at ${endTimeStr}`,
        tag: REST_NOTIF_TAG,
        renotify: false,
        silent: true,
        icon: './icons/icon-192.png',
        badge: './icons/icon-192.png',
        data: { phase: 'progress' },
        actions: [
          { action: 'add30', title: '+30s' },
          { action: 'dismiss', title: 'Cancel' }
        ]
      });
    } else if (!restAlarming && restRemainingSec > 0) {
      await reg.showNotification(`${restLabel} (Paused · ${formatClock(restRemainingSec)})`, {
        body: formatProgressBar(restRemainingSec, restTotalSec),
        tag: REST_NOTIF_TAG,
        renotify: false,
        silent: true,
        icon: './icons/icon-192.png',
        badge: './icons/icon-192.png',
        data: { phase: 'paused' },
        actions: [
          { action: 'resume', title: 'Resume' },
          { action: 'dismiss', title: 'Cancel' }
        ]
      });
    }
  } catch {
    // Notification optional
  }
}

async function showRestAlarmNotification() {
  if (!isRestNotifEnabled()) return;
  const reg = await getSwRegistration();
  if (!reg || !reg.showNotification) return;

  try {
    await reg.showNotification('Rest complete — next set!', {
      body: `${restLabel} finished`,
      tag: REST_NOTIF_TAG,
      renotify: true,
      silent: false,
      requireInteraction: true,
      vibrate: [400, 180, 400, 180, 400],
      icon: './icons/icon-192.png',
      badge: './icons/icon-192.png',
      data: { phase: 'alarm' },
      actions: [
        { action: 'stop', title: 'Stop Alarm' },
        { action: 'add30', title: '+30s' }
      ]
    });
  } catch {
    // Notification optional
  }
}

function clearRestAlarmTimers() {
  clearInterval(restAlarmInterval);
  clearInterval(restAlarmNotifyInterval);
  clearTimeout(restAlarmAutoStopTimeout);
  restAlarmInterval = null;
  restAlarmNotifyInterval = null;
  restAlarmAutoStopTimeout = null;
}

function stopRestAlarm({ dismissBar = false } = {}) {
  restAlarming = false;
  clearRestAlarmTimers();
  try {
    if (navigator.vibrate) navigator.vibrate(0);
  } catch {
    // Ignore
  }
  closeRestNotification();
  if (dismissBar) {
    restRunning = false;
    restRemainingSec = 0;
    clearInterval(restInterval);
  }
  renderRestTimer();
  if (dismissBar) applyPendingSwReload();
}

function startRestAlarm() {
  clearRestAlarmTimers();
  restAlarming = true;
  restRunning = false;
  restRemainingSec = 0;
  clearInterval(restInterval);
  renderRestTimer();
  showToast('Rest complete — next set!');

  playAlarmBurst();
  showRestAlarmNotification();

  restAlarmInterval = setInterval(() => {
    if (!restAlarming) return;
    playAlarmBurst();
  }, REST_ALARM_CHIME_MS);

  restAlarmNotifyInterval = setInterval(() => {
    if (!restAlarming) return;
    if (document.visibilityState !== 'visible') {
      showRestAlarmNotification();
    }
  }, REST_ALARM_NOTIFY_MS);

  restAlarmAutoStopTimeout = setTimeout(() => {
    if (restAlarming) {
      stopRestAlarm({ dismissBar: false });
    }
  }, REST_ALARM_MAX_MS);
}

function dismissRestTimer() {
  if (restAlarming) {
    stopRestAlarm({ dismissBar: true });
    return;
  }
  restRunning = false;
  restRemainingSec = 0;
  restTotalSec = 0;
  clearInterval(restInterval);
  closeRestNotification();
  $('#restTimerBar').classList.add('hidden');
  renderRestTimer();
  applyPendingSwReload();
}

function extendRestTimer(extraSec = 30) {
  unlockRestAudio();
  if (restAlarming) {
    stopRestAlarm({ dismissBar: false });
    startRestTimer(extraSec, restLabel);
  } else if (restRunning) {
    restEndMs += extraSec * 1000;
    restTotalSec += extraSec;
    tickRestTimer();
    showRestProgressNotification(true);
  } else {
    startRestTimer((restRemainingSec || 90) + extraSec, restLabel);
  }
}

function renderRestTimer() {
  const bar = $('#restTimerBar');
  if (!restRunning && !restAlarming && restRemainingSec <= 0) {
    bar.classList.remove('alarming');
    bar.classList.add('hidden');
    return;
  }
  bar.classList.remove('hidden');
  bar.classList.toggle('alarming', restAlarming);
  $('#restTimerLabel').textContent = restAlarming ? `${restLabel} — Done!` : restLabel;
  $('#restTimerClock').textContent = formatClock(restAlarming ? 0 : restRemainingSec);
  const pauseBtn = $('#restPauseBtn');
  if (restAlarming) {
    pauseBtn.textContent = 'Stop';
    pauseBtn.classList.add('btn-stop');
  } else {
    pauseBtn.textContent = restRunning ? 'Pause' : 'Resume';
    pauseBtn.classList.remove('btn-stop');
  }
  renderRestNotifBtn();
}

function tickRestTimer() {
  if (!restRunning) return;
  const rem = Math.ceil((restEndMs - Date.now()) / 1000);
  if (rem <= 0) {
    startRestAlarm();
  } else {
    restRemainingSec = rem;
    $('#restTimerClock').textContent = formatClock(rem);
    showRestProgressNotification(false);
  }
}

function startRestTimer(seconds, label = 'Rest Timer', { preserveTotal = false } = {}) {
  unlockRestAudio();
  if (restAlarming) {
    stopRestAlarm({ dismissBar: false });
  }
  restLabel = label;
  restRemainingSec = seconds;
  restTotalSec = preserveTotal && restTotalSec > seconds ? restTotalSec : seconds;
  restEndMs = Date.now() + seconds * 1000;
  restRunning = true;
  clearInterval(restInterval);
  restInterval = setInterval(tickRestTimer, 250);
  renderRestTimer();
  maybeAutoRequestNotifPermission();
  showRestProgressNotification(true);
}

// History & SVG Chart
function renderChartPills() {
  const wrap = $('#chartLiftPills');
  wrap.innerHTML = '';
  for (const m of CHART_METRICS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `pill-btn${m.id === chartMetric ? ' active' : ''}`;
    btn.textContent = m.label;
    btn.addEventListener('click', () => {
      chartMetric = m.id;
      renderHistoryTab();
    });
    wrap.appendChild(btn);
  }
}

function getMetricSeries(metric) {
  const pts = [];
  const chronological = [...state.sessions].sort((a, b) => String(a?.date ?? '').localeCompare(String(b?.date ?? '')));
  for (const s of chronological) {
    if (metric === 'bodyweight') {
      if (typeof s.bodyweight === 'number' && s.bodyweight > 0) {
        pts.push({ date: s.date, val: s.bodyweight, bw: s.bodyweight, reps: 1 });
      }
    } else {
      const ex = s.exercises?.[metric];
      if (ex && typeof ex.weight === 'number' && ex.weight > 0) {
        const rep = Array.isArray(ex.reps) && ex.reps[0] ? ex.reps[0] : parseRepsFromSxR(s.sxr);
        pts.push({ date: s.date, val: ex.weight, bw: s.bodyweight, reps: rep || 1 });
      }
    }
  }
  return pts;
}

function parseRepsFromSxR(sxr) {
  const m = /x(\d+)/i.exec(sxr || '');
  return m ? Number(m[1]) : 1;
}

function renderSvgChart(pts) {
  const wrap = $('#historyChartWrap');
  if (pts.length === 0) {
    wrap.innerHTML = `<p class="muted-text">No entries for this metric yet. Log a workout or import your CSV in Data.</p>`;
    return;
  }

  const w = 500;
  const h = 165;
  const padL = 38;
  const padR = 14;
  const padT = 16;
  const padB = 24;

  const vals = pts.map((p) => p.val);
  const targetBw = chartMetric === 'bodyweight' && Number(state.settings.targetBw) > 0
    ? Number(state.settings.targetBw)
    : null;
  let minV = Math.min(...vals, ...(targetBw !== null ? [targetBw] : []));
  let maxV = Math.max(...vals, ...(targetBw !== null ? [targetBw] : []));
  if (minV === maxV) {
    minV -= 5;
    maxV += 5;
  } else {
    const margin = (maxV - minV) * 0.12;
    minV -= margin;
    maxV += margin;
  }

  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const coords = pts.map((p, i) => {
    const x = pts.length === 1 ? padL + plotW / 2 : padL + (i / (pts.length - 1)) * plotW;
    const y = padT + (1 - (p.val - minV) / (maxV - minV)) * plotH;
    return { x, y, ...p };
  });

  const targetLine = targetBw !== null
    ? (() => {
        const ty = padT + (1 - (targetBw - minV) / (maxV - minV)) * plotH;
        return `<line x1="${padL}" y1="${ty.toFixed(1)}" x2="${w - padR}" y2="${ty.toFixed(1)}" stroke="#f59e0b" stroke-width="1.4" stroke-dasharray="5 4" />
                <text x="${w - padR}" y="${Math.max(11, ty - 4).toFixed(1)}" fill="#f59e0b" font-size="10" text-anchor="end">Target ${targetBw}kg</text>`;
      })()
    : '';

  const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const dots = coords
    .slice(-25)
    .map((c) => `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3.2" fill="#38bdf8" />`)
    .join('');

  const firstDate = pts[0].date.slice(2);
  const lastDate = pts[pts.length - 1].date.slice(2);

  wrap.innerHTML = `
    <svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Progress chart">
      <line x1="${padL}" y1="${padT}" x2="${w - padR}" y2="${padT}" stroke="#1e293b" stroke-dasharray="3 3" />
      <line x1="${padL}" y1="${padT + plotH / 2}" x2="${w - padR}" y2="${padT + plotH / 2}" stroke="#1e293b" stroke-dasharray="3 3" />
      <line x1="${padL}" y1="${h - padB}" x2="${w - padR}" y2="${h - padB}" stroke="#1e293b" />
      <text x="4" y="${padT + 4}" fill="#94a3b8" font-size="11">${maxV.toFixed(1)}</text>
      <text x="4" y="${h - padB}" fill="#94a3b8" font-size="11">${minV.toFixed(1)}</text>
      <text x="${padL}" y="${h - 6}" fill="#94a3b8" font-size="10">${firstDate}</text>
      <text x="${w - padR}" y="${h - 6}" fill="#94a3b8" font-size="10" text-anchor="end">${lastDate}</text>
      ${targetLine}
      ${pts.length > 1 ? `<polyline fill="none" stroke="#22c55e" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${polyline}" />` : ''}
      ${dots}
    </svg>
  `;
}

function renderHistoryTab() {
  renderChartPills();
  const pts = getMetricSeries(chartMetric);
  const latest = pts.length ? pts[pts.length - 1] : null;
  const best = pts.length ? Math.max(...pts.map((p) => p.val)) : null;
  const bestE1rm =
    chartMetric !== 'bodyweight' && pts.length
      ? Math.max(...pts.map((p) => estimate1RM(p.val, p.reps)))
      : null;
  const latestBw = getLatestBodyweight();
  const pctBw =
    chartMetric !== 'bodyweight' && latest && (latest.bw || latestBw)
      ? Math.round((latest.val / (latest.bw || latestBw)) * 100)
      : null;

  $('#historyStatsGrid').innerHTML = `
    <div class="stat-box"><span class="stat-val">${latest ? latest.val : '-'}</span><span class="stat-lbl">Latest kg</span></div>
    <div class="stat-box"><span class="stat-val">${best ?? '-'}</span><span class="stat-lbl">Best kg</span></div>
    <div class="stat-box"><span class="stat-val">${bestE1rm ?? '-'}</span><span class="stat-lbl">Est 1RM</span></div>
    <div class="stat-box"><span class="stat-val">${pctBw ? `${pctBw}%` : '-'}</span><span class="stat-lbl">% BW</span></div>
  `;

  const histBwBadge = $('#historyBwBadge');
  if (chartMetric === 'bodyweight') {
    const trend = evaluateBodyweightTrend(state.sessions, {
      window: resolveActiveWindow(state.settings, todayIso()),
      targetBw: state.settings.targetBw
    });
    if (trend.badgeText) {
      histBwBadge.className = `prog-badge ${trend.tone || ''}`.trim();
      histBwBadge.textContent = trend.badgeText;
    } else {
      histBwBadge.className = 'prog-badge hidden';
      histBwBadge.textContent = '';
    }
  } else {
    histBwBadge.className = 'prog-badge hidden';
    histBwBadge.textContent = '';
  }

  renderSvgChart(pts);

  $('#historyCountLabel').textContent = `${state.sessions.length} sessions`;
  const list = $('#historyList');
  list.innerHTML = '';

  if (state.sessions.length === 0) {
    list.innerHTML = `<div class="card muted-text">No logged workouts yet. Log your first session or import your CSV from the Data tab.</div>`;
    return;
  }

  for (const s of state.sessions.slice(0, 80)) {
    const card = document.createElement('div');
    card.className = 'hist-card';
    const ex = s.exercises || {};
    const chips = [];
    for (const [key, label] of [
      ['squat', 'Sq'],
      ['bench', 'Bn'],
      ['ohp', 'OHP'],
      ['deadlift', 'DL'],
      ['row', 'Row'],
      ['pullups', 'Pull'],
      ['pushups', 'Push'],
      ['split_squat', 'Split'],
      ['side_plank', 'Plank']
    ]) {
      if (!ex[key]) continue;
      const item = ex[key];
      const cleanReps = Array.isArray(item.reps) ? item.reps.filter((r) => r !== null) : [];
      let valStr = '';
      if (key === 'side_plank') {
        valStr = cleanReps.map((r) => `${r}s`).join('/');
      } else if (key === 'pullups' || key === 'pushups' || key === 'split_squat') {
        if (item.weight > 0) {
          valStr = cleanReps.length ? `+${item.weight}kg (${cleanReps.join('/')})` : `${item.weight}kg`;
        } else if (cleanReps.length) {
          valStr = cleanReps.join('/');
        } else {
          valStr = item.note || '';
        }
      } else {
        const repStr = cleanReps.length ? ` (${cleanReps.join('/')})` : '';
        valStr = item.weight !== undefined && item.weight !== null ? `${item.weight}kg${repStr}` : (item.note || '');
      }
      if (!valStr) continue;
      chips.push(`<span class="lift-chip"><strong>${label}</strong> ${valStr}</span>`);
    }

    card.innerHTML = `
      <div class="hist-top">
        <div>
          <span class="hist-date">${s.date}</span>
          ${s.bodyweight ? `<span class="muted-text"> · ${s.bodyweight} kg</span>` : ''}
          <div class="hist-sxr">${s.sxr || s.type || ''}</div>
        </div>
        <button type="button" class="del-btn" title="Delete session" aria-label="Delete session">🗑</button>
      </div>
      ${chips.length ? `<div class="hist-lifts">${chips.join('')}</div>` : ''}
      ${(s.run || s.maxHangSec || s.notes) ? `<div class="hist-extra">${[s.run ? `🏃 ${s.run}` : '', s.maxHangSec ? `⏱ Hang ${s.maxHangSec}s` : '', s.notes].filter(Boolean).join(' · ')}</div>` : ''}
    `;

    card.querySelector('.del-btn').addEventListener('click', () => {
      if (confirm(`Delete workout on ${s.date}?`)) {
        state.sessions = state.sessions.filter((item) => item.id !== s.id);
        saveState();
        renderHistoryTab();
        showToast('Session deleted');
      }
    });
    list.appendChild(card);
  }
}

function renderBackupStatus() {
  const status = evaluateBackupStatus(state.settings, state.sessions.length, todayIso());
  const badge = $('#backupStatusBadge');
  const dot = $('#dataNavDot');
  if (badge) {
    if (!status.text) {
      badge.className = 'prog-badge mt-10 hidden';
      badge.textContent = '';
    } else {
      badge.className = `prog-badge mt-10 ${status.tone || ''}`.trim();
      badge.textContent = status.text;
    }
  }
  if (dot) {
    dot.classList.toggle('hidden', !status.due);
  }
}

// Data Tab
function renderDataTab() {
  const targetBwInp = $('#targetBwInput');
  if (targetBwInp) {
    targetBwInp.value = state.settings.targetBw > 0 ? String(state.settings.targetBw) : '';
  }

  const winSel = $('#windowModeSelect');
  if (winSel) {
    if (state.settings.windowMode === 'manual') {
      winSel.value = state.settings.window === 'W2' ? 'manual-W2' : 'manual-W1';
    } else {
      winSel.value = state.settings.hemisphere === 'south' ? 'auto-south' : 'auto-north';
    }
  }

  renderBackupStatus();

  const wrap = $('#targetEditorList');
  wrap.innerHTML = '';

  for (const key of ['squat', 'bench', 'ohp', 'deadlift', 'pullups']) {
    const l = state.lifts[key];
    const row = document.createElement('div');
    row.className = 'target-row';
    row.innerHTML = `
      <div class="target-row-head">
        <span>${l.label}</span>
        <span class="muted-text">Fails: ${l.failStreak || 0}${l.postDeloadRetry ? ' · Post-deload retry' : ''}</span>
      </div>
      <div class="target-inputs">
        <label>Weight
          <input type="number" step="0.5" min="0" value="${l.weight}" data-field="weight" />
        </label>
        <label>Sets
          <input type="number" min="1" max="6" value="${l.sets}" data-field="sets" />
        </label>
        <label>Reps
          <input type="number" min="1" max="15" value="${l.reps}" data-field="reps" />
        </label>
        <label>Step
          <select data-field="step">
            <option value="2.5" ${l.step === 2.5 ? 'selected' : ''}>2.5 kg</option>
            <option value="1" ${l.step === 1 ? 'selected' : ''}>1.0 kg</option>
          </select>
        </label>
      </div>
    `;

    row.querySelectorAll('input, select').forEach((inp) => {
      inp.addEventListener('change', () => {
        const field = inp.dataset.field;
        l[field] = Number(inp.value);
        saveState();
        draft = buildSessionTemplate(state, activeSessionType, $('#workoutDateInput')?.value || todayIso());
        renderWorkoutTab();
        showToast(`Updated ${l.label} target`);
      });
    });
    wrap.appendChild(row);
  }
}

function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// Wiring
function initEvents() {
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = btn.dataset.tab;
      document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${activeTab}`));
      if (activeTab === 'history') renderHistoryTab();
      if (activeTab === 'data') renderDataTab();
    });
  });

  $('#windowToggleBtn').addEventListener('click', () => {
    const dateStr = $('#workoutDateInput')?.value || todayIso();
    const currentWin = resolveActiveWindow(state.settings, dateStr);
    const nextWin = currentWin === 'W1' ? 'W2' : 'W1';
    state.settings.windowMode = 'manual';
    state.settings.window = nextWin;
    saveState();
    draft = buildSessionTemplate(state, activeSessionType, dateStr);
    renderWorkoutTab();
    renderDataTab();
    showToast(
      nextWin === 'W2'
        ? 'Manual Window 2 (Outdoor 2x5 maintenance)'
        : 'Manual Window 1 (Strength 3x5→3x8)'
    );
  });

  $('#windowModeSelect').addEventListener('change', () => {
    const val = $('#windowModeSelect').value;
    if (val === 'auto-north') {
      state.settings.windowMode = 'auto';
      state.settings.hemisphere = 'north';
    } else if (val === 'auto-south') {
      state.settings.windowMode = 'auto';
      state.settings.hemisphere = 'south';
    } else if (val === 'manual-W1') {
      state.settings.windowMode = 'manual';
      state.settings.window = 'W1';
    } else if (val === 'manual-W2') {
      state.settings.windowMode = 'manual';
      state.settings.window = 'W2';
    }
    saveState();
    const dateStr = $('#workoutDateInput')?.value || todayIso();
    draft = buildSessionTemplate(state, activeSessionType, dateStr);
    renderWorkoutTab();
    renderHistoryTab();
    showToast(`Season window: ${val}`);
  });

  $('#timerOpenBtn').addEventListener('click', () => {
    if ($('#restTimerBar').classList.contains('hidden')) {
      restLabel = 'Rest Timer';
      restRemainingSec = restRemainingSec || 120;
      restTotalSec = restTotalSec || restRemainingSec;
      $('#restTimerBar').classList.remove('hidden');
      renderRestTimer();
    } else {
      $('#restTimerBar').classList.add('hidden');
    }
  });

  $('#workoutBwInput').addEventListener('input', () => {
    saveDraft();
    renderBwTrendBadge();
    renderExercises();
  });
  $('#workoutDateInput').addEventListener('change', () => {
    const dateStr = $('#workoutDateInput').value || todayIso();
    if (state.settings.windowMode !== 'manual') {
      draft = buildSessionTemplate(state, activeSessionType, dateStr);
      renderWorkoutTab();
    } else {
      renderHeader();
      renderBwTrendBadge();
    }
    saveDraft();
  });
  $('#workoutRunInput').addEventListener('input', () => {
    draft.customRun = $('#workoutRunInput').value;
    checkSprintWarning();
    saveDraft();
  });
  $('#workoutNotesInput').addEventListener('input', saveDraft);

  $('#targetBwInput').addEventListener('change', () => {
    const raw = $('#targetBwInput').value.trim();
    const val = raw ? Number(raw) : null;
    state.settings.targetBw = val && Number.isFinite(val) && val > 0 ? val : null;
    saveState();
    renderWorkoutTab();
    renderHistoryTab();
    showToast(state.settings.targetBw ? `Target BW set to ${state.settings.targetBw} kg` : 'Bodyweight goal disabled');
  });
  $('#saveWorkoutBtn').addEventListener('click', saveWorkout);

  $('#hangToggleBtn').addEventListener('click', () => {
    if (hangRunning) {
      hangElapsedSec += Math.floor((Date.now() - hangStartMs) / 1000);
      hangRunning = false;
      clearInterval(hangInterval);
      $('#hangToggleBtn').textContent = 'Resume Hang';
      $('#hangSecondsInput').value = String(hangElapsedSec);
      updateHangDisplay();
      saveDraft();
      applyPendingSwReload();
    } else {
      hangStartMs = Date.now();
      hangRunning = true;
      $('#hangToggleBtn').textContent = 'Stop Hang';
      clearInterval(hangInterval);
      hangInterval = setInterval(updateHangDisplay, 250);
    }
  });
  $('#hangSecondsInput').addEventListener('change', saveDraft);
  $('#hangResetBtn').addEventListener('click', () => {
    resetHangStopwatch();
    saveDraft();
  });

  $('#restNotifBtn').addEventListener('click', async () => {
    if (!isNotifSupported()) {
      showToast('Notifications not supported in this browser');
      return;
    }
    if (Notification.permission === 'denied') {
      showToast('Notifications blocked — enable them in browser settings');
      return;
    }
    if (Notification.permission === 'default') {
      localStorage.setItem(REST_NOTIF_PROMPTED_KEY, '1');
      try {
        const perm = await Notification.requestPermission();
        if (perm === 'granted') {
          localStorage.setItem(REST_NOTIF_ENABLED_KEY, '1');
          renderRestNotifBtn();
          showToast('Timer notifications enabled');
          if (restAlarming) showRestAlarmNotification();
          else if (restRunning || restRemainingSec > 0) showRestProgressNotification(true);
        } else {
          renderRestNotifBtn();
          showToast('Timer notifications not granted');
        }
      } catch {
        // Ignore
      }
      return;
    }

    const nextEnabled = !isRestNotifEnabled();
    localStorage.setItem(REST_NOTIF_ENABLED_KEY, nextEnabled ? '1' : '0');
    renderRestNotifBtn();
    if (nextEnabled) {
      showToast('Timer notifications enabled');
      if (restAlarming) showRestAlarmNotification();
      else if (restRunning || restRemainingSec > 0) showRestProgressNotification(true);
    } else {
      closeRestNotification();
      showToast('Timer notifications muted');
    }
  });

  $('#restAdd30Btn').addEventListener('click', () => {
    extendRestTimer(30);
  });
  $('#restPauseBtn').addEventListener('click', () => {
    unlockRestAudio();
    if (restAlarming) {
      stopRestAlarm({ dismissBar: true });
      return;
    }
    if (restRunning) {
      restRemainingSec = Math.max(1, Math.ceil((restEndMs - Date.now()) / 1000));
      restRunning = false;
      clearInterval(restInterval);
      renderRestTimer();
      showRestProgressNotification(true);
    } else if (restRemainingSec > 0) {
      startRestTimer(restRemainingSec, restLabel, { preserveTotal: true });
    }
  });
  $('#restDismissBtn').addEventListener('click', () => {
    dismissRestTimer();
  });
  document.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      startRestTimer(Number(btn.dataset.sec), 'Rest Timer');
    });
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (swRegistration) swRegistration.update().catch(() => {});
      applyPendingSwReload();
      if (plankTimer) tickPlankTimer();
      if (restRunning) {
        tickRestTimer();
      } else if (restAlarming) {
        renderRestTimer();
      }
    }
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data?.type !== 'REST_TIMER_ACTION') return;
      const { action } = event.data;
      if (action === 'stop') {
        stopRestAlarm({ dismissBar: true });
      } else if (action === 'dismiss') {
        dismissRestTimer();
      } else if (action === 'add30') {
        extendRestTimer(30);
      } else if (action === 'resume' && !restRunning && !restAlarming && restRemainingSec > 0) {
        startRestTimer(restRemainingSec, restLabel, { preserveTotal: true });
      }
    });
  }

  // CSV & JSON Import/Export
  $('#importCsvInput').addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const { sessions: imported, skippedFutureCount } = parseGymCsv(text, { todayStr: todayIso() });
    const existingDates = new Set(state.sessions.map((s) => s.date));
    let added = 0;
    for (const s of imported) {
      if (!existingDates.has(s.date)) {
        state.sessions.push(s);
        existingDates.add(s.date);
        added++;
      }
    }
    state.sessions.sort((a, b) => b.date.localeCompare(a.date));
    saveState();
    stopPlankTimer({ logResult: false });
    clearSavedDraft();
    applyRecommendedSession();
    renderHistoryTab();
    renderBackupStatus();
    showToast(`Imported ${added} sessions (skipped ${skippedFutureCount} future rows)`);
    ev.target.value = '';
  });

  $('#exportCsvBtn').addEventListener('click', () => {
    const csv = exportSessionsToCsv(state.sessions);
    downloadFile(`liftlog-export-${todayIso()}.csv`, csv, 'text/csv;charset=utf-8');
    state.settings.lastExportDate = todayIso();
    state.settings.sessionsSinceExport = 0;
    saveState();
    renderBackupStatus();
    showToast('Exported CSV');
  });

  $('#exportJsonBtn').addEventListener('click', () => {
    downloadFile(
      `liftlog-backup-${todayIso()}.json`,
      JSON.stringify(state, null, 2),
      'application/json'
    );
    state.settings.lastExportDate = todayIso();
    state.settings.sessionsSinceExport = 0;
    saveState();
    renderBackupStatus();
    showToast('Exported JSON backup');
  });

  $('#importJsonInput').addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || !parsed.lifts || !Array.isArray(parsed.sessions)) {
        throw new Error('Invalid backup format');
      }
      state = {
        settings: { ...DEFAULT_STATE.settings, ...(parsed.settings || {}) },
        lifts: {
          squat: { ...DEFAULT_STATE.lifts.squat, ...(parsed.lifts?.squat || {}) },
          bench: { ...DEFAULT_STATE.lifts.bench, ...(parsed.lifts?.bench || {}) },
          ohp: { ...DEFAULT_STATE.lifts.ohp, ...(parsed.lifts?.ohp || {}) },
          deadlift: { ...DEFAULT_STATE.lifts.deadlift, ...(parsed.lifts?.deadlift || {}) },
          pullups: { ...DEFAULT_STATE.lifts.pullups, ...(parsed.lifts?.pullups || {}) }
        },
        sessions: parsed.sessions
      };
      saveState();
      stopPlankTimer({ logResult: false });
      clearSavedDraft();
      applyRecommendedSession();
      renderHistoryTab();
      renderDataTab();
      showToast(`Restored ${state.sessions.length} sessions from JSON`);
    } catch {
      showToast('Invalid JSON backup file');
    }
    ev.target.value = '';
  });

  $('#resetDataBtn').addEventListener('click', () => {
    if (!confirm('Reset all LiftLog workouts and targets to defaults?')) return;
    if (!confirm('Are you sure? Export a backup first if you want to keep your logs.')) return;
    state = cloneDefaultState();
    saveState();
    stopPlankTimer({ logResult: false });
    clearSavedDraft();
    applyRecommendedSession();
    renderHistoryTab();
    renderDataTab();
    showToast('All data reset to defaults');
  });
}

const versionEl = $('#appVersion');
if (versionEl) versionEl.textContent = APP_VERSION;
registerServiceWorker();
initEvents();
renderRestNotifBtn();
const hadRestoredDraft = restoreSavedDraft();
if (hadRestoredDraft) {
  renderWorkoutTab();
  showToast('Resumed in-progress workout');
} else {
  applyRecommendedSession();
}
renderBackupStatus();
hydrateStateFromIdb(hadRestoredDraft);
