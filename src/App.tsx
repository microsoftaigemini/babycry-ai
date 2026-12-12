import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Baby,
  Bell,
  BellOff,
  History,
  Lock,
  Mic,
  MicOff,
  Moon,
  Music2,
  Square,
  Sun,
  Timer,
  WifiOff,
} from 'lucide-react';
import {
  AudioCaptureManager,
  generateSyntheticCryTestSignal,
  type CaptureState,
} from './audio/audioCaptureManager';
import { SoothingSynthesizer, type SoothingSoundType } from './audio/soothingSynth';
import { AcousticVisualizer } from './components/AcousticVisualizer';
import { CaregiverGuideAndSoother } from './components/CaregiverGuideAndSoother';
import { EmotionDashboard } from './components/EmotionDashboard';
import { CryClassifier } from './ml/cryClassifier';
import {
  CRY_CLASSES,
  type BabyAgeGroup,
  type CryClassLabel,
  type CryPredictionResult,
} from './ml/cryTypes';
import {
  startNativeMonitorService,
  stopNativeMonitorService,
} from './native/cryMonitorService';
import {
  clearCryHistory,
  getAllCareEvents,
  getAllCryEpisodes,
  saveCareEvent,
  saveCryEpisode,
  updateCryEpisode,
  type CareEvent,
  type CareEventType,
  type CryEpisode,
} from './storage/cryHistoryDb';

const CryHistoryPanel = lazy(() =>
  import('./components/CryHistoryPanel').then((m) => ({ default: m.CryHistoryPanel }))
);

const SENSITIVITY_STORAGE_KEY = 'babycry_vad_sensitivity_db';
const AGE_GROUP_STORAGE_KEY = 'babycry_age_group';
const THEME_STORAGE_KEY = 'babycry_theme';
const SUSTAINED_ALERT_MS = 10_000;
const ALERT_COOLDOWN_MS = 60_000;
const MIN_EPISODE_FRAMES = 2;
const QUICK_SCAN_MS = 6_500;

type MobileTab = 'monitor' | 'soothe' | 'history';
type MonitorMode = 'continuous' | 'quick_scan';

interface ActiveEpisodeTracker {
  id: string;
  startTime: number;
  lastUpdateTime: number;
  emotionVotes: Record<CryClassLabel, number>;
  confidenceSum: number;
  sampleCount: number;
  peakDbfs: number;
  alertSent: boolean;
}

const SOUND_LABELS: Record<SoothingSoundType, string> = {
  pink: 'Pink Noise',
  brown: 'Brown Noise',
  heartbeat: '65 BPM Heartbeat',
};

function getDominantVote(votes: Record<CryClassLabel, number>): CryClassLabel {
  let best: CryClassLabel = 'Hungry';
  let bestScore = -1;
  for (const cls of CRY_CLASSES) {
    if (cls === 'Calm / Ambient') continue;
    const score = votes[cls] ?? 0;
    if (score > bestScore) {
      bestScore = score;
      best = cls;
    }
  }
  return best;
}

function loadSavedSensitivity(): number {
  try {
    const raw = localStorage.getItem(SENSITIVITY_STORAGE_KEY);
    if (!raw) return -45;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= -70 && parsed <= -20) {
      return parsed;
    }
  } catch {
    // Ignore storage access error
  }
  return -45;
}

function loadSavedAgeGroup(): BabyAgeGroup {
  try {
    const raw = localStorage.getItem(AGE_GROUP_STORAGE_KEY);
    if (raw === '0-3m' || raw === '3-6m' || raw === '6-12m') {
      return raw;
    }
  } catch {
    // Ignore storage access error
  }
  return '0-3m';
}

function loadSavedDarkTheme(): boolean {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'light') return false;
    if (raw === 'dark') return true;
  } catch {
    // Ignore storage access error
  }
  return false;
}

function playGentleAlertChime(): void {
  try {
    if ('vibrate' in navigator) {
      navigator.vibrate([180, 90, 180]);
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = ctx.currentTime + idx * 0.16;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.08, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.28);
    });
    window.setTimeout(() => void ctx.close(), 900);
  } catch {
    // Ignore audio context restrictions
  }
}

export function App() {
  const classifierRef = useRef<CryClassifier | null>(null);
  const captureRef = useRef<AudioCaptureManager | null>(null);
  const synthRef = useRef<SoothingSynthesizer | null>(null);
  const activeEpisodeRef = useRef<ActiveEpisodeTracker | null>(null);
  const lastAlertTimeRef = useRef<number>(0);
  const quickScanTimerRef = useRef<number | null>(null);

  const [isDarkTheme, setIsDarkTheme] = useState<boolean>(loadSavedDarkTheme);
  const [monitorMode, setMonitorMode] = useState<MonitorMode>('continuous');
  const [quickScanEndsAt, setQuickScanEndsAt] = useState<number | null>(null);
  const [quickScanSecondsLeft, setQuickScanSecondsLeft] = useState<number | null>(null);

  const [mobileTab, setMobileTab] = useState<MobileTab>('monitor');
  const [sensitivityDb, setSensitivityDb] = useState<number>(loadSavedSensitivity);
  const [babyAgeGroup, setBabyAgeGroup] = useState<BabyAgeGroup>(loadSavedAgeGroup);
  const [sustainedAlertEnabled, setSustainedAlertEnabled] = useState<boolean>(false);
  const sustainedAlertRef = useRef<boolean>(false);

  const [activeSound, setActiveSound] = useState<SoothingSoundType | null>(null);
  const [sleepTimerMinutes, setSleepTimerMinutes] = useState<number | null>(30);
  const [sleepTimerEndsAt, setSleepTimerEndsAt] = useState<number | null>(null);
  const [sleepTimerSecondsLeft, setSleepTimerSecondsLeft] = useState<number | null>(null);

  const sootherGuardActive = activeSound !== null;
  const effectiveSensitivityDb = useMemo(
    () => (sootherGuardActive ? Math.min(-22, sensitivityDb + 8) : sensitivityDb),
    [sensitivityDb, sootherGuardActive]
  );
  const effectiveSensitivityRef = useRef<number>(effectiveSensitivityDb);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDarkTheme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, isDarkTheme ? 'dark' : 'light');
    } catch {
      // Ignore storage access error
    }
  }, [isDarkTheme]);

  useEffect(() => {
    effectiveSensitivityRef.current = effectiveSensitivityDb;
  }, [effectiveSensitivityDb]);

  useEffect(() => {
    sustainedAlertRef.current = sustainedAlertEnabled;
  }, [sustainedAlertEnabled]);

  useEffect(() => {
    try {
      localStorage.setItem(SENSITIVITY_STORAGE_KEY, String(sensitivityDb));
    } catch {
      // Ignore storage access error
    }
  }, [sensitivityDb]);

  useEffect(() => {
    try {
      localStorage.setItem(AGE_GROUP_STORAGE_KEY, babyAgeGroup);
    } catch {
      // Ignore storage access error
    }
  }, [babyAgeGroup]);

  const [modelStatus, setModelStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [modelError, setModelError] = useState<string | null>(null);

  const [captureState, setCaptureState] = useState<CaptureState>('idle');
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [warmupProgress, setWarmupProgress] = useState<number>(0);
  const [sampleRate, setSampleRate] = useState<number>(48_000);
  const [wakeLockActive, setWakeLockActive] = useState<boolean>(false);

  const [prediction, setPrediction] = useState<CryPredictionResult | null>(null);
  const [activeCryDurationMs, setActiveCryDurationMs] = useState<number>(0);

  const [sootherVolume, setSootherVolume] = useState<number>(0.5);
  const [episodes, setEpisodes] = useState<CryEpisode[]>([]);
  const [careEvents, setCareEvents] = useState<CareEvent[]>([]);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const refreshHistory = useCallback(async () => {
    try {
      const [epList, careList] = await Promise.all([
        getAllCryEpisodes(),
        getAllCareEvents(),
      ]);
      setEpisodes(epList);
      setCareEvents(careList);
    } catch {
      // Ignore IndexedDB read failure in restricted environments
    }
  }, []);

  const finalizeActiveEpisode = useCallback(async () => {
    const tracker = activeEpisodeRef.current;
    if (!tracker) return;
    activeEpisodeRef.current = null;
    setActiveCryDurationMs(0);

    if (tracker.sampleCount < MIN_EPISODE_FRAMES) {
      return;
    }

    const durationMs = Math.max(1500, tracker.lastUpdateTime - tracker.startTime);
    const dominantEmotion = getDominantVote(tracker.emotionVotes);
    const episode: CryEpisode = {
      id: tracker.id,
      startTime: tracker.startTime,
      endTime: tracker.lastUpdateTime,
      durationMs,
      dominantEmotion,
      confidence: tracker.confidenceSum / Math.max(1, tracker.sampleCount),
      peakDbfs: tracker.peakDbfs,
      sampleCount: tracker.sampleCount,
    };

    try {
      await saveCryEpisode(episode);
      await refreshHistory();
    } catch {
      // Ignore storage write errors
    }
  }, [refreshHistory]);

  const handlePredictionResult = useCallback(
    (result: CryPredictionResult, trackEpisode = true) => {
      setPrediction(result);

      if (!trackEpisode) {
        return;
      }

      if (result.label !== 'Calm / Ambient') {
        const now = result.timestamp;
        if (!activeEpisodeRef.current) {
          const votes = {} as Record<CryClassLabel, number>;
          for (const cls of CRY_CLASSES) votes[cls] = 0;
          votes[result.label] = result.confidence;

          activeEpisodeRef.current = {
            id: `ep-${now}-${Math.random().toString(36).slice(2, 7)}`,
            startTime: now,
            lastUpdateTime: now,
            emotionVotes: votes,
            confidenceSum: result.confidence,
            sampleCount: 1,
            peakDbfs: result.dbfs,
            alertSent: false,
          };
          setActiveCryDurationMs(0);
        } else {
          const ep = activeEpisodeRef.current;
          ep.lastUpdateTime = now;
          ep.emotionVotes[result.label] =
            (ep.emotionVotes[result.label] ?? 0) + result.confidence;
          ep.confidenceSum += result.confidence;
          ep.sampleCount += 1;
          ep.peakDbfs = Math.max(ep.peakDbfs, result.dbfs);

          if (
            sustainedAlertRef.current &&
            !ep.alertSent &&
            now - ep.startTime >= SUSTAINED_ALERT_MS &&
            now - lastAlertTimeRef.current >= ALERT_COOLDOWN_MS
          ) {
            ep.alertSent = true;
            lastAlertTimeRef.current = now;
            playGentleAlertChime();
          }
        }
      } else if (activeEpisodeRef.current) {
        void finalizeActiveEpisode();
      }
    },
    [finalizeActiveEpisode]
  );

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (activeEpisodeRef.current) {
        setActiveCryDurationMs(Date.now() - activeEpisodeRef.current.startTime);
      }
      if (sleepTimerEndsAt !== null && activeSound !== null) {
        const secs = Math.max(0, Math.ceil((sleepTimerEndsAt - Date.now()) / 1000));
        setSleepTimerSecondsLeft(secs);
      } else {
        setSleepTimerSecondsLeft(null);
      }
      if (quickScanEndsAt !== null) {
        const secs = Math.max(0, Math.ceil((quickScanEndsAt - Date.now()) / 1000));
        setQuickScanSecondsLeft(secs);
      } else {
        setQuickScanSecondsLeft(null);
      }
    }, 300);
    return () => window.clearInterval(timer);
  }, [sleepTimerEndsAt, activeSound, quickScanEndsAt]);

  useEffect(() => {
    const classifier = new CryClassifier();
    classifierRef.current = classifier;
    const synth = new SoothingSynthesizer();
    synth.setOnAutoStop(() => {
      setActiveSound(null);
      setSleepTimerEndsAt(null);
      setSleepTimerSecondsLeft(null);
    });
    synthRef.current = synth;

    classifier
      .init()
      .then(() => {
        setModelStatus('ready');
        setModelError(null);
      })
      .catch((err) => {
        setModelStatus('error');
        setModelError(
          err instanceof Error ? err.message : 'Failed to initialize offline model.'
        );
      });

    void refreshHistory();

    captureRef.current = new AudioCaptureManager({
      onStateChange: (state, err) => {
        setCaptureState(state);
        if (err) setCaptureError(err);
        else if (state === 'listening') setCaptureError(null);
      },
      onWarmupProgress: (prog) => setWarmupProgress(prog),
      onWakeLockChange: (active) => setWakeLockActive(active),
      onWindowReady: (window48k) => {
        void classifier
          .classify(window48k, effectiveSensitivityRef.current)
          .then((res) => handlePredictionResult(res, true))
          .catch((err) => {
            setCaptureError(
              err instanceof Error ? err.message : 'Audio classification failed.'
            );
          });
      },
    });

    return () => {
      if (quickScanTimerRef.current !== null) {
        window.clearTimeout(quickScanTimerRef.current);
      }
      void stopNativeMonitorService();
      void captureRef.current?.stop();
      void synthRef.current?.dispose();
      classifier.dispose();
    };
  }, [handlePredictionResult, refreshHistory]);

  const stopMonitoringSession = useCallback(async () => {
    if (quickScanTimerRef.current !== null) {
      window.clearTimeout(quickScanTimerRef.current);
      quickScanTimerRef.current = null;
    }
    setQuickScanEndsAt(null);
    setQuickScanSecondsLeft(null);
    await captureRef.current?.stop();
    await stopNativeMonitorService();
    classifierRef.current?.resetSmoothing();
    await finalizeActiveEpisode();
  }, [finalizeActiveEpisode]);

  const handleToggleMonitoring = async () => {
    const manager = captureRef.current;
    if (!manager) return;

    if (captureState === 'listening' || captureState === 'starting') {
      await stopMonitoringSession();
    } else {
      try {
        setCaptureError(null);
        await startNativeMonitorService();
        await manager.start();
        setSampleRate(manager.getSampleRate());

        if (monitorMode === 'quick_scan') {
          setQuickScanEndsAt(Date.now() + QUICK_SCAN_MS);
          setQuickScanSecondsLeft(Math.ceil(QUICK_SCAN_MS / 1000));
          quickScanTimerRef.current = window.setTimeout(() => {
            void stopMonitoringSession();
          }, QUICK_SCAN_MS);
        }
      } catch {
        await stopMonitoringSession();
      }
    }
  };

  const handleRunSyntheticTest = async () => {
    const classifier = classifierRef.current;
    if (!classifier || modelStatus !== 'ready') return;
    const testWindow = generateSyntheticCryTestSignal();
    const res = await classifier.classify(testWindow, effectiveSensitivityDb);
    handlePredictionResult(res, false);
    setMobileTab('monitor');
  };

  const handleToggleSound = async (sound: SoothingSoundType) => {
    const synth = synthRef.current;
    if (!synth) return;
    await synth.play(sound, sleepTimerMinutes);
    const nextSound = synth.getActiveSound();
    setActiveSound(nextSound);
    if (nextSound && sleepTimerMinutes) {
      setSleepTimerEndsAt(Date.now() + sleepTimerMinutes * 60 * 1000);
      setSleepTimerSecondsLeft(sleepTimerMinutes * 60);
    } else {
      setSleepTimerEndsAt(null);
      setSleepTimerSecondsLeft(null);
    }
  };

  const handleSleepTimerChange = (minutes: number | null) => {
    setSleepTimerMinutes(minutes);
    synthRef.current?.setSleepTimer(minutes);
    if (activeSound && minutes) {
      setSleepTimerEndsAt(Date.now() + minutes * 60 * 1000);
      setSleepTimerSecondsLeft(minutes * 60);
    } else {
      setSleepTimerEndsAt(null);
      setSleepTimerSecondsLeft(null);
    }
  };

  const handleStopActiveSound = async () => {
    if (!activeSound) return;
    await synthRef.current?.stop();
    setActiveSound(null);
    setSleepTimerEndsAt(null);
    setSleepTimerSecondsLeft(null);
  };

  const handleVolumeChange = (vol: number) => {
    setSootherVolume(vol);
    synthRef.current?.setVolume(vol);
  };

  const handleClearHistory = async () => {
    await clearCryHistory();
    await refreshHistory();
  };

  const handleUpdateEpisode = async (episode: CryEpisode) => {
    await updateCryEpisode(episode);
    await refreshHistory();
  };

  const handleLogCareEvent = async (type: CareEventType) => {
    await saveCareEvent({
      id: `care-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type,
      timestamp: Date.now(),
    });
    await refreshHistory();
  };

  const isListening = captureState === 'listening';
  const activeEmotion: CryClassLabel = prediction?.label ?? 'Calm / Ambient';

  const primaryCtaLabel = isListening
    ? quickScanSecondsLeft !== null
      ? `Scanning (${quickScanSecondsLeft}s) · Stop`
      : 'Stop Listening'
    : captureState === 'starting'
      ? 'Starting Mic…'
      : monitorMode === 'quick_scan'
        ? 'Start 6s Quick Scan'
        : 'Start Listening';

  return (
    <div className="min-h-screen bg-[#fff8f3] pb-28 text-slate-900 transition-colors duration-300 dark:bg-[#060b16] dark:text-slate-100 lg:pb-10">
      {/* Compact Frosted Header */}
      <header className="sticky top-0 z-30 border-b border-orange-100 bg-[#fff8f3]/85 backdrop-blur-xl dark:border-slate-800/70 dark:bg-[#060b16]/85">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-rose-400 to-orange-400 text-white shadow-lg shadow-rose-400/25 dark:from-sky-400 dark:to-indigo-600 dark:shadow-sky-500/20">
              <Baby className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold leading-tight tracking-tight text-slate-900 dark:text-white">
                BabyCry AI
              </h1>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    modelStatus === 'ready'
                      ? 'bg-emerald-500 dark:bg-emerald-400'
                      : modelStatus === 'error'
                        ? 'bg-rose-500'
                        : 'animate-pulse bg-amber-400'
                  }`}
                />
                <span>
                  {modelStatus === 'ready'
                    ? 'Ready · Offline'
                    : modelStatus === 'error'
                      ? 'Model Error'
                      : 'Loading…'}
                </span>
                {!isOnline && (
                  <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-300">
                    · <WifiOff className="h-3 w-3" /> Offline
                  </span>
                )}
                {wakeLockActive && (
                  <span className="inline-flex items-center gap-0.5 text-sky-600 dark:text-sky-300">
                    · <Lock className="h-3 w-3" /> Awake
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Day / Night Theme Toggle */}
            <button
              type="button"
              onClick={() => setIsDarkTheme((v) => !v)}
              aria-label="Toggle Day or Night theme"
              title={isDarkTheme ? 'Switch to Warm Day theme' : 'Switch to Nursery Night theme'}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-orange-200 bg-white text-slate-600 transition hover:bg-orange-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {isDarkTheme ? <Sun className="h-4 w-4 text-amber-300" /> : <Moon className="h-4 w-4 text-indigo-500" />}
            </button>

            <button
              type="button"
              onClick={() => setSustainedAlertEnabled((v) => !v)}
              title="Toggle gentle 10-second cry alert chime & vibration"
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-xs font-medium transition ${
                sustainedAlertEnabled
                  ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/50 dark:bg-amber-500/15 dark:text-amber-200'
                  : 'border-slate-200 bg-white text-slate-500 hover:text-slate-800 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {sustainedAlertEnabled ? (
                <Bell className="h-3.5 w-3.5" />
              ) : (
                <BellOff className="h-3.5 w-3.5" />
              )}
              <span className="hidden md:inline">
                {sustainedAlertEnabled ? 'Alert On' : 'Alert Off'}
              </span>
            </button>

            <button
              type="button"
              disabled={modelStatus !== 'ready' || captureState === 'starting'}
              onClick={() => void handleToggleMonitoring()}
              className={`hidden items-center gap-2 rounded-full px-4 py-1.5 text-xs font-semibold shadow-lg transition disabled:cursor-not-allowed disabled:opacity-50 sm:inline-flex ${
                isListening
                  ? 'bg-rose-500 text-white shadow-rose-500/25 hover:bg-rose-600'
                  : 'bg-gradient-to-r from-rose-500 to-orange-400 text-white shadow-rose-500/25 hover:opacity-95 dark:from-sky-400 dark:to-sky-400 dark:text-slate-950 dark:shadow-sky-400/25'
              }`}
            >
              {isListening ? (
                <>
                  <MicOff className="h-3.5 w-3.5" />
                  {primaryCtaLabel}
                </>
              ) : (
                <>
                  <Mic className="h-3.5 w-3.5" />
                  {primaryCtaLabel}
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-4 px-4 pt-4 sm:px-6 sm:pt-6">
        {/* Simple Mode Pill + Mobile Primary CTA */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="inline-flex self-start rounded-full border border-orange-200/80 bg-white/90 p-1 shadow-sm dark:border-slate-800 dark:bg-slate-900/80">
            <button
              type="button"
              disabled={isListening}
              onClick={() => setMonitorMode('continuous')}
              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition disabled:opacity-60 ${
                monitorMode === 'continuous'
                  ? 'bg-rose-500 text-white shadow-sm dark:bg-sky-400 dark:text-slate-950'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Mic className="h-3.5 w-3.5" />
              Continuous
            </button>
            <button
              type="button"
              disabled={isListening}
              onClick={() => setMonitorMode('quick_scan')}
              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition disabled:opacity-60 ${
                monitorMode === 'quick_scan'
                  ? 'bg-rose-500 text-white shadow-sm dark:bg-sky-400 dark:text-slate-950'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Timer className="h-3.5 w-3.5" />
              6s Quick Scan
            </button>
          </div>

          <button
            type="button"
            disabled={modelStatus !== 'ready' || captureState === 'starting'}
            onClick={() => void handleToggleMonitoring()}
            className={`flex w-full items-center justify-center gap-2.5 rounded-2xl px-5 py-3.5 text-sm font-bold shadow-lg transition disabled:cursor-not-allowed disabled:opacity-50 sm:hidden ${
              isListening
                ? 'bg-rose-500 text-white shadow-rose-500/25 active:scale-[0.99]'
                : 'bg-gradient-to-r from-rose-500 to-orange-400 text-white shadow-rose-400/30 active:scale-[0.99] dark:from-sky-400 dark:to-sky-400 dark:text-slate-950 dark:shadow-sky-400/25'
            }`}
          >
            {isListening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            {primaryCtaLabel}
          </button>
        </div>

        {/* Error Banners */}
        {(modelError || captureError) && (
          <div className="flex items-start gap-3 rounded-2xl border border-rose-300 bg-rose-50 p-3.5 text-sm text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500 dark:text-rose-400" />
            <div>
              <div className="text-xs font-semibold">Audio Notice</div>
              <p className="mt-0.5 text-xs opacity-90">{modelError || captureError}</p>
            </div>
          </div>
        )}

        {/* Responsive 2-Column Desktop / Tabbed Mobile Layout */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
          {/* Monitor Column */}
          <div
            className={
              mobileTab === 'monitor'
                ? 'space-y-4 lg:col-span-7'
                : 'hidden space-y-4 lg:col-span-7 lg:block'
            }
          >
            <EmotionDashboard
              prediction={prediction}
              activeCryDurationMs={activeCryDurationMs}
              isListening={isListening}
              quickScanSecondsLeft={quickScanSecondsLeft}
            />

            <AcousticVisualizer
              analyserNode={captureRef.current?.getAnalyserNode() ?? null}
              isListening={isListening}
              warmupProgress={warmupProgress}
              sensitivityDb={sensitivityDb}
              effectiveSensitivityDb={effectiveSensitivityDb}
              sootherGuardActive={sootherGuardActive}
              onSensitivityChange={setSensitivityDb}
              lastDbfs={prediction?.dbfs ?? null}
              sampleRate={sampleRate}
              isDarkTheme={isDarkTheme}
              onRunSampleTest={() => void handleRunSyntheticTest()}
              modelReady={modelStatus === 'ready'}
            />
          </div>

          {/* Soothe & History Column */}
          <div className="space-y-4 lg:col-span-5">
            <div className={mobileTab === 'soothe' ? 'block' : 'hidden lg:block'}>
              <CaregiverGuideAndSoother
                activeEmotion={activeEmotion}
                babyAgeGroup={babyAgeGroup}
                onAgeGroupChange={setBabyAgeGroup}
                activeSound={activeSound}
                volume={sootherVolume}
                sleepTimerMinutes={sleepTimerMinutes}
                sleepTimerSecondsLeft={sleepTimerSecondsLeft}
                onToggleSound={(s) => void handleToggleSound(s)}
                onVolumeChange={handleVolumeChange}
                onSleepTimerChange={handleSleepTimerChange}
              />
            </div>

            <div className={mobileTab === 'history' ? 'block' : 'hidden lg:block'}>
              <Suspense
                fallback={
                  <div className="rounded-3xl border border-orange-100 bg-white/90 p-5 text-xs text-slate-500 dark:border-slate-800/80 dark:bg-slate-900/65 dark:text-slate-400">
                    Loading cry log…
                  </div>
                }
              >
                <CryHistoryPanel
                  episodes={episodes}
                  careEvents={careEvents}
                  onClearHistory={handleClearHistory}
                  onUpdateEpisode={handleUpdateEpisode}
                  onLogCareEvent={handleLogCareEvent}
                />
              </Suspense>
            </div>
          </div>
        </div>
      </main>

      {/* Mobile Persistent Soother Mini-Bar */}
      {activeSound && mobileTab !== 'soothe' && (
        <div className="fixed bottom-[70px] left-4 right-4 z-30 lg:hidden">
          <div className="flex items-center justify-between rounded-2xl border border-rose-200 bg-white/95 px-4 py-2.5 shadow-2xl backdrop-blur-xl dark:border-indigo-500/40 dark:bg-slate-900/95">
            <button
              type="button"
              onClick={() => setMobileTab('soothe')}
              className="flex items-center gap-2.5 text-left"
            >
              <span className="h-2 w-2 animate-ping rounded-full bg-rose-400 dark:bg-indigo-400" />
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  Playing {SOUND_LABELS[activeSound]}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                  Tap to adjust volume or switch sound
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => void handleStopActiveSound()}
              className="inline-flex items-center gap-1 rounded-full bg-slate-900 px-3 py-1 text-xs font-semibold text-white dark:bg-white/15"
            >
              <Square className="h-3 w-3 fill-current" />
              Stop
            </button>
          </div>
        </div>
      )}

      {/* Mobile Native-Style Bottom Navigation */}
      <nav
        aria-label="Primary navigation"
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-orange-100 bg-[#fff8f3]/90 backdrop-blur-xl dark:border-slate-800/80 dark:bg-[#060b16]/90 lg:hidden"
      >
        <div className="mx-auto grid max-w-md grid-cols-3 px-2 py-1.5">
          <button
            type="button"
            onClick={() => setMobileTab('monitor')}
            className={`flex flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] font-medium transition ${
              mobileTab === 'monitor'
                ? 'text-rose-500 dark:text-sky-400'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Activity className="h-4 w-4" />
            <span>Monitor</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileTab('soothe')}
            className={`relative flex flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] font-medium transition ${
              mobileTab === 'soothe'
                ? 'text-indigo-600 dark:text-indigo-400'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Music2 className="h-4 w-4" />
            <span>Soothe</span>
            {activeSound && (
              <span className="absolute right-8 top-1.5 h-2 w-2 rounded-full bg-rose-400 dark:bg-indigo-400" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setMobileTab('history')}
            className={`relative flex flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] font-medium transition ${
              mobileTab === 'history'
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <History className="h-4 w-4" />
            <span>History</span>
            {episodes.length > 0 && (
              <span className="absolute right-6 top-1 rounded-full bg-orange-100 px-1.5 text-[9px] font-bold text-rose-700 dark:bg-slate-800 dark:text-slate-200">
                {episodes.length}
              </span>
            )}
          </button>
        </div>
      </nav>
    </div>
  );
}

export default App;
