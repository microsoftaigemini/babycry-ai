import React, { useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Clock,
  Info,
  ShieldCheck,
} from 'lucide-react';
import {
  CRY_CLASSES,
  CRY_CLASS_META,
  type CryClassLabel,
  type CryPredictionResult,
} from '../ml/cryTypes';

interface EmotionDashboardProps {
  prediction: CryPredictionResult | null;
  activeCryDurationMs: number;
  isListening: boolean;
  quickScanSecondsLeft: number | null;
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const EmotionDashboard: React.FC<EmotionDashboardProps> = ({
  prediction,
  activeCryDurationMs,
  isListening,
  quickScanSecondsLeft,
}) => {
  const [showProbabilities, setShowProbabilities] = useState(false);
  const activeLabel: CryClassLabel = prediction?.label ?? 'Calm / Ambient';
  const meta = CRY_CLASS_META[activeLabel];
  const confidencePct = prediction ? Math.round(prediction.confidence * 100) : 100;
  const isCrying = activeLabel !== 'Calm / Ambient';
  const isLowConfidence = Boolean(prediction?.isLowConfidence);

  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - confidencePct / 100);

  const statusText = quickScanSecondsLeft !== null
    ? `Quick Scan · ${quickScanSecondsLeft}s left`
    : prediction
      ? prediction.isGatedAmbient
        ? 'Quiet Room'
        : 'Live Analysis'
      : isListening
        ? 'Listening…'
        : 'Ready';

  return (
    <section
      className={`relative overflow-hidden rounded-3xl border bg-gradient-to-b p-5 shadow-xl transition-colors duration-500 ${meta.cardBorderClass} ${meta.cardGlowClass}`}
    >
      {/* Subtle ambient top glow */}
      <div
        className="pointer-events-none absolute -top-24 left-1/2 h-48 w-72 -translate-x-1/2 rounded-full opacity-15 blur-3xl transition-colors duration-500 dark:opacity-20"
        style={{ backgroundColor: meta.accentHex }}
      />

      {/* Compact Top Meta Row */}
      <div className="relative mb-4 flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide ${meta.badgeClass}`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isListening ? 'animate-ping' : ''
              }`}
              style={{ backgroundColor: meta.accentHex }}
            />
            {statusText}
          </span>

          {isLowConfidence && (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-500/45 dark:bg-amber-500/15 dark:text-amber-200">
              <AlertCircle className="h-3 w-3" />
              Not sure yet
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 rounded-full border border-slate-200/90 bg-white/80 px-3 py-1 dark:border-slate-800/90 dark:bg-slate-950/75">
          <Clock
            className={`h-3.5 w-3.5 ${
              isCrying ? 'animate-pulse text-amber-500 dark:text-amber-400' : 'text-slate-400'
            }`}
          />
          <span className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-100">
            {formatDuration(activeCryDurationMs)}
          </span>
        </div>
      </div>

      {/* Hero State + Circular Confidence Ring */}
      <div className="relative flex items-center justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-semibold uppercase tracking-widest text-slate-500 dark:text-slate-400">
            {isCrying ? 'Possible Need' : 'Current Status'}
          </div>
          <h2 className="mt-1 text-2xl font-extrabold leading-tight tracking-tight text-slate-900 dark:text-white sm:text-3xl">
            {activeLabel}
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300/95">
            {isLowConfidence
              ? 'Mixed sounds detected — listen a few more seconds for a clearer reading.'
              : meta.description}
          </p>
        </div>

        {/* Confidence Ring */}
        <div className="relative flex h-20 w-20 shrink-0 items-center justify-center">
          {isListening && (
            <div
              className="animate-pulse-ring absolute inset-0 rounded-full border opacity-35"
              style={{ borderColor: meta.accentHex }}
            />
          )}
          <svg className="h-20 w-20 -rotate-90" viewBox="0 0 84 84">
            <circle
              cx="42"
              cy="42"
              r={radius}
              fill="none"
              className="stroke-slate-200/80 dark:stroke-slate-800/85"
              strokeWidth="6"
            />
            <circle
              cx="42"
              cy="42"
              r={radius}
              fill="none"
              stroke={meta.accentHex}
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={strokeDashoffset}
              className="transition-all duration-500 ease-out"
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="font-mono text-lg font-extrabold leading-none text-slate-900 dark:text-white">
              {confidencePct}%
            </span>
            <span className="mt-0.5 text-[9px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
              match
            </span>
          </div>
        </div>
      </div>

      {/* Collapsible 6-State Breakdown */}
      <div className="relative mt-4 rounded-2xl border border-slate-200/80 bg-white/75 p-3.5 dark:border-slate-800/75 dark:bg-slate-950/55">
        <button
          type="button"
          onClick={() => setShowProbabilities((prev) => !prev)}
          className="flex w-full items-center justify-between text-left text-xs"
        >
          <span className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" />
            All 6 Cry Signals
            {prediction && !prediction.isGatedAmbient && (
              <span className="font-mono text-[11px] font-normal text-slate-500 dark:text-slate-400">
                · {prediction.inferenceTimeMs.toFixed(0)} ms
              </span>
            )}
          </span>
          <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
            {showProbabilities ? (
              <>
                Hide <ChevronUp className="h-3.5 w-3.5" />
              </>
            ) : (
              <>
                Details <ChevronDown className="h-3.5 w-3.5" />
              </>
            )}
          </span>
        </button>

        {showProbabilities && (
          <div className="mt-3 space-y-2">
            {CRY_CLASSES.map((cls) => {
              const clsMeta = CRY_CLASS_META[cls];
              const prob = prediction
                ? prediction.probabilities[cls] ?? 0
                : cls === 'Calm / Ambient'
                  ? 1
                  : 0;
              const pct = Math.round(prob * 100);
              const isWinner = cls === activeLabel;

              return (
                <div key={cls} className="grid grid-cols-[135px_1fr_36px] items-center gap-2.5 text-xs">
                  <span
                    className={`truncate ${
                      isWinner
                        ? 'font-semibold text-slate-900 dark:text-white'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {cls}
                  </span>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800/90">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${clsMeta.barClass} ${
                        isWinner ? 'opacity-100' : 'opacity-45'
                      }`}
                      style={{ width: `${Math.max(3, pct)}%` }}
                    />
                  </div>
                  <span
                    className={`text-right font-mono text-[11px] ${
                      isWinner
                        ? 'font-bold text-slate-900 dark:text-white'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {pct}%
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Concise Non-Medical Disclaimer */}
      <div className="relative mt-3 flex items-start gap-1.5 text-[11px] text-slate-500 dark:text-slate-400/90">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500" />
        <span>
          Helpful caregiver guide only — not medical advice. Contact a pediatrician for
          fever, breathing difficulty, or persistent inconsolable crying.
        </span>
      </div>
    </section>
  );
};
