import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  FlaskConical,
  ShieldAlert,
  Sliders,
  Sparkles,
  Volume2,
} from 'lucide-react';
import { computeDbfs } from '../ml/cryClassifier';

interface AcousticVisualizerProps {
  analyserNode: AnalyserNode | null;
  isListening: boolean;
  warmupProgress: number;
  sensitivityDb: number;
  effectiveSensitivityDb: number;
  sootherGuardActive: boolean;
  onSensitivityChange: (db: number) => void;
  lastDbfs: number | null;
  sampleRate: number;
  isDarkTheme: boolean;
  onRunSampleTest?: () => void;
  modelReady: boolean;
}

export const AcousticVisualizer: React.FC<AcousticVisualizerProps> = ({
  analyserNode,
  isListening,
  warmupProgress,
  sensitivityDb,
  effectiveSensitivityDb,
  sootherGuardActive,
  onSensitivityChange,
  lastDbfs,
  sampleRate,
  isDarkTheme,
  onRunSampleTest,
  modelReady,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [expanded, setExpanded] = useState<boolean>(false);
  const [liveDbfs, setLiveDbfs] = useState<number>(-90);
  const [calibrating, setCalibrating] = useState<boolean>(false);
  const [calibrationSecsLeft, setCalibrationSecsLeft] = useState<number>(0);

  useEffect(() => {
    if (!isListening) {
      setCalibrating(false);
    }
  }, [isListening]);

  // Auto-expand when user starts listening so live waveform is visible immediately
  useEffect(() => {
    if (isListening) {
      setExpanded(true);
    }
  }, [isListening]);

  // 5-second room ambient noise floor auto-calibration
  useEffect(() => {
    if (!calibrating || !isListening || !analyserNode) return;

    const samples: number[] = [];
    const buf = new Float32Array(analyserNode.fftSize);
    const startTime = Date.now();
    const durationMs = 5000;

    setCalibrationSecsLeft(5);

    const interval = window.setInterval(() => {
      analyserNode.getFloatTimeDomainData(buf);
      samples.push(computeDbfs(buf));

      const elapsed = Date.now() - startTime;
      const remaining = Math.max(0, Math.ceil((durationMs - elapsed) / 1000));
      setCalibrationSecsLeft(remaining);

      if (elapsed >= durationMs) {
        window.clearInterval(interval);
        setCalibrating(false);
        if (samples.length > 0) {
          const sorted = [...samples].sort((a, b) => a - b);
          const p75 = sorted[Math.floor(sorted.length * 0.75)];
          const recommended = Math.round(Math.max(-70, Math.min(-20, p75 + 8)));
          onSensitivityChange(recommended);
        }
      }
    }, 100);

    return () => window.clearInterval(interval);
  }, [calibrating, isListening, analyserNode, onSensitivityChange]);

  useEffect(() => {
    if (!expanded) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let timeData: Float32Array<ArrayBuffer> | null = null;
    let freqData: Uint8Array<ArrayBuffer> | null = null;
    let frameCounter = 0;

    if (analyserNode) {
      timeData = new Float32Array(analyserNode.fftSize);
      freqData = new Uint8Array(analyserNode.frequencyBinCount);
    }

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.floor(rect.width * dpr));
      const h = Math.max(1, Math.floor(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    const draw = () => {
      const w = canvas.width;
      const h = canvas.height;

      ctx.fillStyle = isDarkTheme ? '#070d1b' : '#fffaf6';
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = isDarkTheme
        ? 'rgba(148, 163, 184, 0.06)'
        : 'rgba(249, 115, 22, 0.08)';
      ctx.lineWidth = 1;
      for (let g = 1; g < 4; g++) {
        const y = (h * g) / 4;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      if (isListening && analyserNode && timeData && freqData) {
        analyserNode.getFloatTimeDomainData(timeData);
        analyserNode.getByteFrequencyData(freqData);

        frameCounter++;
        if (frameCounter % 4 === 0) {
          setLiveDbfs(computeDbfs(timeData));
        }

        const barCount = 48;
        const usableBins = Math.floor(freqData.length * 0.52);
        const step = Math.max(1, Math.floor(usableBins / barCount));
        const barWidth = w / barCount;

        for (let i = 0; i < barCount; i++) {
          let sum = 0;
          for (let j = 0; j < step; j++) {
            sum += freqData[i * step + j] ?? 0;
          }
          const avg = sum / step / 255;
          const barHeight = Math.max(2, avg * (h * 0.6));
          const x = i * barWidth;
          const y = h - barHeight;

          const grad = ctx.createLinearGradient(0, h, 0, y);
          if (isDarkTheme) {
            grad.addColorStop(0, 'rgba(56, 189, 248, 0.16)');
            grad.addColorStop(1, 'rgba(129, 140, 248, 0.72)');
          } else {
            grad.addColorStop(0, 'rgba(251, 146, 60, 0.16)');
            grad.addColorStop(1, 'rgba(244, 63, 94, 0.58)');
          }
          ctx.fillStyle = grad;
          ctx.fillRect(x + 2, y, Math.max(2, barWidth - 4), barHeight);
        }

        ctx.beginPath();
        ctx.strokeStyle = isDarkTheme ? '#38bdf8' : '#f43f5e';
        ctx.lineWidth = Math.max(1.5, w / 360);
        const sliceWidth = w / timeData.length;
        let x = 0;
        const centerY = h * 0.44;
        const ampScale = h * 0.36;

        for (let i = 0; i < timeData.length; i += 2) {
          const v = timeData[i];
          const y = centerY + v * ampScale;
          if (i === 0) {
            ctx.moveTo(x, y);
          } else {
            ctx.lineTo(x, y);
          }
          x += sliceWidth * 2;
        }
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.strokeStyle = isDarkTheme
          ? 'rgba(56, 189, 248, 0.22)'
          : 'rgba(244, 63, 94, 0.22)';
        ctx.lineWidth = 1.5;
        ctx.moveTo(0, h * 0.5);
        ctx.lineTo(w, h * 0.5);
        ctx.stroke();
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [analyserNode, isListening, isDarkTheme, expanded]);

  const displayedDbfs = isListening ? liveDbfs : lastDbfs ?? -90;
  const meterPct = Math.max(0, Math.min(100, ((displayedDbfs + 80) / 80) * 100));
  const thresholdPct = Math.max(
    0,
    Math.min(100, ((effectiveSensitivityDb + 80) / 80) * 100)
  );
  const aboveGate = displayedDbfs >= effectiveSensitivityDb;

  return (
    <section className="rounded-3xl border border-orange-100 bg-white/90 p-4 shadow-lg shadow-orange-950/5 backdrop-blur dark:border-slate-800/80 dark:bg-slate-900/65 dark:shadow-xl">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full flex-wrap items-center justify-between gap-2 text-left"
      >
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-rose-50 text-rose-500 dark:bg-sky-500/15 dark:text-sky-400">
            <Activity className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Room Sound &amp; Sensitivity
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {isListening
                ? aboveGate
                  ? 'Sound active — analyzing cry pattern'
                  : 'Room is quiet'
                : 'Tap to calibrate sensitivity or test pipeline'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {sootherGuardActive && (
            <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-300">
              <ShieldAlert className="h-3 w-3" />
              Soother Guard (+8 dB)
            </span>
          )}
          {isListening && warmupProgress < 1 && (
            <span className="rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[11px] font-medium text-sky-700 dark:border-sky-500/40 dark:bg-sky-500/10 dark:text-sky-300">
              {Math.round(warmupProgress * 100)}%
            </span>
          )}
          <span
            className={`rounded-full border px-2.5 py-0.5 font-mono text-xs font-semibold ${
              aboveGate && isListening
                ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/50 dark:bg-amber-500/15 dark:text-amber-300'
                : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700/80 dark:bg-slate-950/70 dark:text-slate-300'
            }`}
          >
            {displayedDbfs.toFixed(0)} dB
          </span>
          <span className="ml-1 text-slate-400">
            {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </span>
        </div>
      </button>

      {expanded && (
        <div className="mt-3.5 space-y-3">
          {/* 60fps Canvas */}
          <div className="relative overflow-hidden rounded-2xl border border-orange-100 bg-[#fffaf6] dark:border-slate-800/80 dark:bg-slate-950">
            <canvas ref={canvasRef} className="block h-32 w-full sm:h-36" />
            {!isListening && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <span className="rounded-full border border-slate-200 bg-white/90 px-3 py-1 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900/85 dark:text-slate-400">
                  Start listening to see live room sound ({(sampleRate / 1000).toFixed(1)} kHz)
                </span>
              </div>
            )}
          </div>

          {/* RMS Gate + Sensitivity Controls */}
          <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-800/70 dark:bg-slate-950/50">
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                  <Volume2 className="h-3.5 w-3.5 text-rose-500 dark:text-sky-400" />
                  Room Noise Level
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  {isListening
                    ? aboveGate
                      ? 'Above trigger gate'
                      : 'Below trigger gate'
                    : 'Standby'}
                </span>
              </div>

              <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div
                  className={`h-full transition-all duration-75 ${
                    aboveGate
                      ? 'bg-gradient-to-r from-rose-400 to-amber-400 dark:from-sky-400 dark:to-amber-400'
                      : 'bg-emerald-500/75'
                  }`}
                  style={{ width: `${meterPct}%` }}
                />
                <div
                  className="absolute bottom-0 top-0 w-0.5 bg-rose-500 shadow-[0_0_6px_rgba(244,63,94,0.8)]"
                  style={{ left: `${thresholdPct}%` }}
                  title={`Effective threshold: ${effectiveSensitivityDb} dBFS`}
                />
              </div>
            </div>

            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                <label
                  htmlFor="vad-sensitivity"
                  className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  <Sliders className="h-3.5 w-3.5 text-rose-500 dark:text-rose-400" />
                  Sensitivity:{' '}
                  <span className="font-mono text-rose-600 dark:text-rose-300">
                    {sensitivityDb} dBFS
                    {sootherGuardActive ? ` (eff. ${effectiveSensitivityDb})` : ''}
                  </span>
                </label>

                <button
                  type="button"
                  disabled={!isListening || calibrating}
                  onClick={() => setCalibrating(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-[11px] font-medium text-sky-700 transition hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-sky-500/40 dark:bg-sky-500/10 dark:text-sky-300 dark:hover:bg-sky-500/20"
                  title="Measures 5 seconds of quiet room noise to set sensitivity automatically"
                >
                  <Sparkles className="h-3 w-3" />
                  {calibrating
                    ? `Calibrating (${calibrationSecsLeft}s)...`
                    : 'Auto-Calibrate (5s)'}
                </button>

                {onRunSampleTest && (
                  <button
                    type="button"
                    disabled={!modelReady}
                    onClick={onRunSampleTest}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    <FlaskConical className="h-3 w-3 text-indigo-500 dark:text-indigo-400" />
                    Test Sample Cry
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 sm:w-52">
                <span className="font-mono text-[10px] text-slate-400">-70</span>
                <input
                  id="vad-sensitivity"
                  type="range"
                  min={-70}
                  max={-20}
                  step={1}
                  value={sensitivityDb}
                  onChange={(e) => onSensitivityChange(Number(e.target.value))}
                  className="nursery-slider w-full cursor-pointer"
                />
                <span className="font-mono text-[10px] text-slate-400">-20</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
