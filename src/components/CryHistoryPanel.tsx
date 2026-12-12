import React, { useState } from 'react';
import {
  BarChart3,
  Calendar,
  Check,
  Download,
  FileSpreadsheet,
  Plus,
  Trash2,
} from 'lucide-react';
import { CRY_CLASSES, CRY_CLASS_META, type CryClassLabel } from '../ml/cryTypes';
import {
  buildEpisodesCsv,
  buildEpisodesJson,
  computeHourlyDistribution,
  computeTodaySummary,
  type CareEvent,
  type CareEventType,
  type CryEpisode,
} from '../storage/cryHistoryDb';

interface CryHistoryPanelProps {
  episodes: CryEpisode[];
  careEvents: CareEvent[];
  onClearHistory: () => Promise<void>;
  onUpdateEpisode: (episode: CryEpisode) => Promise<void>;
  onLogCareEvent: (type: CareEventType) => Promise<void>;
}

const CARE_CHIPS: { type: CareEventType; label: string }[] = [
  { type: 'fed', label: 'Fed' },
  { type: 'diaper', label: 'Diaper' },
  { type: 'burped', label: 'Burped' },
  { type: 'slept', label: 'Nap' },
];

function triggerDownload(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function formatShortDuration(ms: number): string {
  const sec = Math.max(1, Math.round(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s === 0 ? `${m}m` : `${m}m ${s}s`;
}

export const CryHistoryPanel: React.FC<CryHistoryPanelProps> = ({
  episodes,
  careEvents,
  onClearHistory,
  onUpdateEpisode,
  onLogCareEvent,
}) => {
  const [confirmClear, setConfirmClear] = useState(false);
  const summary = computeTodaySummary(episodes);
  const hourlyBuckets = computeHourlyDistribution(episodes);
  const maxHourCount = Math.max(1, ...hourlyBuckets.map((b) => b.count));

  const handleExportJson = () => {
    const stamp = new Date().toISOString().slice(0, 10);
    triggerDownload(
      `babycry-history-${stamp}.json`,
      buildEpisodesJson(episodes, careEvents),
      'application/json'
    );
  };

  const handleExportCsv = () => {
    const stamp = new Date().toISOString().slice(0, 10);
    triggerDownload(
      `babycry-history-${stamp}.csv`,
      buildEpisodesCsv(episodes),
      'text/csv;charset=utf-8'
    );
  };

  const handleClear = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      window.setTimeout(() => setConfirmClear(false), 3500);
      return;
    }
    setConfirmClear(false);
    await onClearHistory();
  };

  const handleConfirm = async (ep: CryEpisode) => {
    await onUpdateEpisode({
      ...ep,
      userFeedback: 'confirmed',
      correctedEmotion: undefined,
    });
  };

  const handleCorrect = async (ep: CryEpisode, newEmotion: CryClassLabel) => {
    if (newEmotion === ep.dominantEmotion) {
      await handleConfirm(ep);
      return;
    }
    await onUpdateEpisode({
      ...ep,
      userFeedback: 'corrected',
      correctedEmotion: newEmotion,
    });
  };

  const hasAnyHistory = episodes.length > 0 || careEvents.length > 0;

  return (
    <section className="rounded-3xl border border-slate-800/80 bg-slate-900/65 p-5 shadow-xl backdrop-blur">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-300">
            <Calendar className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-white">Cry &amp; Care History</h3>
            <p className="text-xs text-slate-400">
              Private on-device log · {summary.dateLabel}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!hasAnyHistory}
            onClick={handleExportJson}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-950/60 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            JSON
          </button>
          <button
            type="button"
            disabled={episodes.length === 0}
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-950/60 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            CSV
          </button>
          <button
            type="button"
            disabled={!hasAnyHistory}
            onClick={() => void handleClear()}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
              confirmClear
                ? 'border-rose-500 bg-rose-500/20 text-rose-200'
                : 'border-slate-700/80 bg-slate-950/60 text-slate-300 hover:border-rose-500/50 hover:text-rose-300'
            }`}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {confirmClear ? 'Confirm' : 'Clear'}
          </button>
        </div>
      </div>

      {/* Quick-Log Care Context Strip */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-800/80 bg-slate-950/55 px-3.5 py-2.5">
        <span className="text-[11px] font-medium text-slate-400">Quick-Log Care:</span>
        <div className="flex flex-wrap items-center gap-1.5">
          {CARE_CHIPS.map((chip) => (
            <button
              key={chip.type}
              type="button"
              onClick={() => void onLogCareEvent(chip.type)}
              className="inline-flex items-center gap-1 rounded-full border border-slate-700/80 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-sky-500/50 hover:text-sky-300"
            >
              <Plus className="h-3 w-3 text-sky-400" />
              {chip.label}
            </button>
          ))}
        </div>
      </div>

      {/* Compact 3-up Summary Strip */}
      <div className="mb-4 grid grid-cols-3 gap-2.5">
        <div className="rounded-2xl border border-slate-800/80 bg-slate-950/60 p-3">
          <div className="text-[11px] text-slate-400">Today&apos;s Episodes</div>
          <div className="mt-1 font-mono text-xl font-bold text-white">
            {summary.totalEpisodes}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-800/80 bg-slate-950/60 p-3">
          <div className="text-[11px] text-slate-400">Cry Duration</div>
          <div className="mt-1 font-mono text-xl font-bold text-white">
            {summary.totalDurationMs > 0
              ? formatShortDuration(summary.totalDurationMs)
              : '0s'}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-800/80 bg-slate-950/60 p-3">
          <div className="text-[11px] text-slate-400">Top Need</div>
          <div className="mt-1 truncate text-sm font-bold text-sky-300">
            {summary.mostFrequentEmotion
              ? CRY_CLASS_META[summary.mostFrequentEmotion].shortLabel
              : 'None'}
          </div>
        </div>
      </div>

      {/* 24-Hour Cry Activity Timeline */}
      <div className="mb-4 rounded-2xl border border-slate-800/80 bg-slate-950/60 p-3.5">
        <div className="mb-2 flex items-center justify-between text-xs text-slate-400">
          <span className="flex items-center gap-1.5 font-medium text-slate-300">
            <BarChart3 className="h-3.5 w-3.5 text-sky-400" />
            24-Hour Cry Pattern
          </span>
          <span className="font-mono text-[11px]">00:00 → 23:00</span>
        </div>
        <div className="flex h-12 items-end gap-1">
          {hourlyBuckets.map((b) => {
            const heightPct =
              b.count > 0 ? Math.max(20, (b.count / maxHourCount) * 100) : 10;
            return (
              <div
                key={b.hour}
                className="flex h-full flex-1 items-end"
                title={`${String(b.hour).padStart(2, '0')}:00 — ${b.count} episode(s), ${
                  b.durationMs > 0 ? formatShortDuration(b.durationMs) : '0s'
                }`}
              >
                <div
                  className={`w-full rounded-t transition-all ${
                    b.count > 0
                      ? 'bg-gradient-to-t from-sky-500/75 to-indigo-400'
                      : 'bg-slate-800/70'
                  }`}
                  style={{ height: `${heightPct}%` }}
                />
              </div>
            );
          })}
        </div>
        <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-500">
          <span>00</span>
          <span>06</span>
          <span>12</span>
          <span>18</span>
          <span>23</span>
        </div>
      </div>

      {/* Recent Care Events */}
      {careEvents.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-1.5">
          {careEvents.slice(0, 6).map((ev) => (
            <span
              key={ev.id}
              className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] text-emerald-200"
            >
              {ev.type.toUpperCase()} ·{' '}
              {new Date(ev.timestamp).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </span>
          ))}
        </div>
      )}

      {/* Episode Table / List with Caregiver Feedback */}
      {episodes.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-950/40 px-4 py-6 text-center text-xs text-slate-400">
          No cry episodes logged yet. Episodes record automatically when sound above the
          gate resolves back to Calm.
        </div>
      ) : (
        <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
          {episodes.map((ep) => {
            const shownEmotion = ep.correctedEmotion ?? ep.dominantEmotion;
            const meta = CRY_CLASS_META[shownEmotion];
            const timeStr = new Date(ep.startTime).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            });
            const dateStr = new Date(ep.startTime).toLocaleDateString([], {
              month: 'short',
              day: 'numeric',
            });
            return (
              <div
                key={ep.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-800/90 bg-slate-950/60 px-3.5 py-2.5 text-sm"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${meta.badgeClass}`}
                  >
                    {shownEmotion}
                  </span>
                  {ep.userFeedback === 'corrected' && (
                    <span className="text-[11px] text-slate-400">
                      (was {ep.dominantEmotion})
                    </span>
                  )}
                  <span className="font-mono text-[11px] text-slate-400">
                    {dateStr} · {timeStr}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] text-slate-300">
                    {formatShortDuration(ep.durationMs)} · {Math.round(ep.confidence * 100)}%
                  </span>

                  <button
                    type="button"
                    onClick={() => void handleConfirm(ep)}
                    title="Confirm detected emotion was accurate"
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] transition ${
                      ep.userFeedback === 'confirmed'
                        ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-300'
                        : 'border-slate-700 bg-slate-900 text-slate-400 hover:border-emerald-500/50 hover:text-emerald-300'
                    }`}
                  >
                    <Check className="h-3 w-3" />
                    {ep.userFeedback === 'confirmed' ? 'Verified' : 'Accurate'}
                  </button>

                  <select
                    aria-label="Correct cry emotion label"
                    value={shownEmotion}
                    onChange={(e) =>
                      void handleCorrect(ep, e.target.value as CryClassLabel)
                    }
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 focus:border-sky-500 focus:outline-none"
                  >
                    {CRY_CLASSES.filter((c) => c !== 'Calm / Ambient').map((cls) => (
                      <option key={cls} value={cls}>
                        {cls}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
