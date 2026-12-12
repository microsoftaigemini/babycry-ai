import React, { useEffect, useState } from 'react';
import {
  Check,
  HeartPulse,
  Music2,
  Square,
  Timer,
  Volume2,
  Waves,
} from 'lucide-react';
import type { SoothingSoundType } from '../audio/soothingSynth';
import {
  BABY_AGE_LABELS,
  CRY_CLASS_META,
  getAgeAdaptedChecklist,
  type BabyAgeGroup,
  type CryClassLabel,
} from '../ml/cryTypes';

interface CaregiverGuideAndSootherProps {
  activeEmotion: CryClassLabel;
  babyAgeGroup: BabyAgeGroup;
  onAgeGroupChange: (age: BabyAgeGroup) => void;
  activeSound: SoothingSoundType | null;
  volume: number;
  sleepTimerMinutes: number | null;
  sleepTimerSecondsLeft: number | null;
  onToggleSound: (sound: SoothingSoundType) => void;
  onVolumeChange: (vol: number) => void;
  onSleepTimerChange: (minutes: number | null) => void;
}

const SOUND_CARDS: {
  id: SoothingSoundType;
  title: string;
  subtitle: string;
  icon: React.FC<{ className?: string }>;
  activeClass: string;
  pulseClass: string;
}[] = [
  {
    id: 'pink',
    title: 'Pink Noise',
    subtitle: 'Soft rain-like 1/f filter · 2 kHz LPF',
    icon: Waves,
    activeClass: 'border-sky-400/70 bg-sky-500/15 text-sky-100',
    pulseClass: 'bg-sky-400',
  },
  {
    id: 'brown',
    title: 'Brown Noise',
    subtitle: 'Deep womb rumble · 650 Hz LPF',
    icon: Music2,
    activeClass: 'border-amber-400/70 bg-amber-500/15 text-amber-100',
    pulseClass: 'bg-amber-400',
  },
  {
    id: 'heartbeat',
    title: '65 BPM Heartbeat',
    subtitle: 'Gentle lub-dub pulse · 125 Hz LPF',
    icon: HeartPulse,
    activeClass: 'border-rose-400/70 bg-rose-500/15 text-rose-100',
    pulseClass: 'bg-rose-400',
  },
];

const TIMER_OPTIONS: { label: string; value: number | null }[] = [
  { label: '∞', value: null },
  { label: '15m', value: 15 },
  { label: '30m', value: 30 },
  { label: '60m', value: 60 },
];

const AGE_OPTIONS: BabyAgeGroup[] = ['0-3m', '3-6m', '6-12m'];

function formatCountdown(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const CaregiverGuideAndSoother: React.FC<CaregiverGuideAndSootherProps> = ({
  activeEmotion,
  babyAgeGroup,
  onAgeGroupChange,
  activeSound,
  volume,
  sleepTimerMinutes,
  sleepTimerSecondsLeft,
  onToggleSound,
  onVolumeChange,
  onSleepTimerChange,
}) => {
  const meta = CRY_CLASS_META[activeEmotion];
  const checklist = getAgeAdaptedChecklist(activeEmotion, babyAgeGroup);
  const [checkedSteps, setCheckedSteps] = useState<Record<number, boolean>>({});

  useEffect(() => {
    setCheckedSteps({});
  }, [activeEmotion, babyAgeGroup]);

  const toggleStep = (idx: number) => {
    setCheckedSteps((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  return (
    <div className="space-y-4">
      {/* Interactive Age-Adaptive Caregiver Checklist */}
      <section className="rounded-3xl border border-slate-800/80 bg-slate-900/65 p-5 shadow-xl backdrop-blur">
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-white">
              Caregiver Action Guide
            </h3>
            <p className="text-xs text-slate-400">
              Steps for{' '}
              <span className="font-medium text-slate-200">{activeEmotion}</span>
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            <div className="flex items-center rounded-full border border-slate-800 bg-slate-950/70 p-0.5">
              {AGE_OPTIONS.map((age) => (
                <button
                  key={age}
                  type="button"
                  onClick={() => onAgeGroupChange(age)}
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold transition ${
                    babyAgeGroup === age
                      ? 'bg-sky-400/20 text-sky-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {BABY_AGE_LABELS[age]}
                </button>
              ))}
            </div>
            <span
              className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${meta.badgeClass}`}
            >
              {meta.shortLabel}
            </span>
          </div>
        </div>

        <ul className="space-y-2">
          {checklist.map((item, idx) => {
            const done = Boolean(checkedSteps[idx]);
            return (
              <li key={idx}>
                <button
                  type="button"
                  onClick={() => toggleStep(idx)}
                  className={`flex w-full items-start gap-3 rounded-2xl border p-3.5 text-left text-sm transition ${
                    done
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-slate-400 line-through'
                      : 'border-slate-800/80 bg-slate-950/60 text-slate-200 hover:border-slate-700'
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition ${
                      done
                        ? 'border-emerald-400 bg-emerald-500 text-slate-950'
                        : 'border-slate-600 bg-slate-900 text-transparent'
                    }`}
                  >
                    <Check className="h-3 w-3 stroke-[3]" />
                  </span>
                  <span className="leading-snug">{item}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {/* Soothing Soundstage */}
      <section className="rounded-3xl border border-slate-800/80 bg-slate-900/65 p-5 shadow-xl backdrop-blur">
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-white">
              Soothing Soundstage
            </h3>
            <p className="text-xs text-slate-400">
              Offline Web Audio synthesizer · Zero external files
            </p>
          </div>

          {meta.recommendedSound && activeSound !== meta.recommendedSound && (
            <button
              type="button"
              onClick={() => onToggleSound(meta.recommendedSound!)}
              className="rounded-full border border-indigo-400/40 bg-indigo-500/15 px-3 py-1 text-xs font-semibold text-indigo-200 transition hover:bg-indigo-500/25"
            >
              Play Recommended
            </button>
          )}
        </div>

        <div className="space-y-2.5">
          {SOUND_CARDS.map((card) => {
            const Icon = card.icon;
            const isPlaying = activeSound === card.id;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => onToggleSound(card.id)}
                className={`flex w-full items-center justify-between rounded-2xl border p-3.5 text-left transition ${
                  isPlaying
                    ? card.activeClass
                    : 'border-slate-800/80 bg-slate-950/60 text-slate-200 hover:border-slate-700 hover:bg-slate-900'
                }`}
              >
                <div className="flex items-center gap-3.5">
                  <div
                    className={`relative flex h-10 w-10 items-center justify-center rounded-xl ${
                      isPlaying ? 'bg-white/15' : 'bg-slate-800/90 text-slate-400'
                    }`}
                  >
                    {isPlaying && (
                      <span
                        className={`absolute -right-0.5 -top-0.5 h-2.5 w-2.5 animate-ping rounded-full ${card.pulseClass}`}
                      />
                    )}
                    <Icon className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold">{card.title}</div>
                    <div className="text-xs text-slate-400">{card.subtitle}</div>
                  </div>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold ${
                    isPlaying
                      ? 'bg-white/20 text-white'
                      : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {isPlaying ? (
                    <>
                      <Square className="h-3 w-3 fill-current" /> Stop
                    </>
                  ) : (
                    'Play'
                  )}
                </span>
              </button>
            );
          })}
        </div>

        {/* Soother Master Volume + Auto-Fade Timer */}
        <div className="mt-4 space-y-2.5 rounded-2xl border border-slate-800/80 bg-slate-950/60 px-4 py-3">
          <div className="flex items-center gap-3">
            <Volume2 className="h-4 w-4 shrink-0 text-sky-400" />
            <span className="text-xs font-medium text-slate-300">Volume</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={volume}
              onChange={(e) => onVolumeChange(Number(e.target.value))}
              aria-label="Soother volume"
              className="nursery-slider w-full cursor-pointer"
            />
            <span className="w-10 text-right font-mono text-xs text-slate-300">
              {Math.round(volume * 100)}%
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-slate-800/80 pt-2.5">
            <span className="flex items-center gap-1.5 text-xs text-slate-400">
              <Timer className="h-3.5 w-3.5 text-indigo-400" />
              Auto-Fade Sleep Timer
              {activeSound && sleepTimerSecondsLeft !== null && (
                <span className="font-mono text-[11px] font-semibold text-indigo-300">
                  ({formatCountdown(sleepTimerSecondsLeft)})
                </span>
              )}
            </span>
            <div className="flex items-center gap-1">
              {TIMER_OPTIONS.map((opt) => {
                const selected = sleepTimerMinutes === opt.value;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => onSleepTimerChange(opt.value)}
                    className={`rounded-lg px-2 py-0.5 font-mono text-[11px] font-semibold transition ${
                      selected
                        ? 'bg-indigo-500/25 text-indigo-200 ring-1 ring-indigo-400/50'
                        : 'bg-slate-900 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
