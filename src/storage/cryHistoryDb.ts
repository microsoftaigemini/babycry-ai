import { CRY_CLASSES, type CryClassLabel } from '../ml/cryTypes';

const DB_NAME = 'babycry_ai_db';
const DB_VERSION = 2;
const STORE_NAME = 'episodes';
const CARE_STORE_NAME = 'care_events';

export type CareEventType = 'fed' | 'diaper' | 'burped' | 'slept';

export interface CareEvent {
  id: string;
  type: CareEventType;
  timestamp: number;
}

export interface CryEpisode {
  id: string;
  startTime: number;
  endTime: number;
  durationMs: number;
  dominantEmotion: CryClassLabel;
  confidence: number;
  peakDbfs: number;
  sampleCount: number;
  userFeedback?: 'confirmed' | 'corrected';
  correctedEmotion?: CryClassLabel;
}

export interface DailySummary {
  dateLabel: string;
  totalEpisodes: number;
  totalDurationMs: number;
  countsByEmotion: Record<CryClassLabel, number>;
  mostFrequentEmotion: CryClassLabel | null;
}

export interface HourlyBucket {
  hour: number;
  count: number;
  durationMs: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('by_startTime', 'startTime', { unique: false });
      }
      if (!db.objectStoreNames.contains(CARE_STORE_NAME)) {
        const careStore = db.createObjectStore(CARE_STORE_NAME, { keyPath: 'id' });
        careStore.createIndex('by_timestamp', 'timestamp', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
  });
}

export async function saveCryEpisode(episode: CryEpisode): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(episode);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to save cry episode'));
    };
  });
}

export async function updateCryEpisode(episode: CryEpisode): Promise<void> {
  return saveCryEpisode(episode);
}

export async function getAllCryEpisodes(): Promise<CryEpisode[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const index = tx.objectStore(STORE_NAME).index('by_startTime');
    const req = index.getAll();
    req.onsuccess = () => {
      const rows = (req.result as CryEpisode[]).sort((a, b) => b.startTime - a.startTime);
      db.close();
      resolve(rows);
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error('Failed to load cry episodes'));
    };
  });
}

export async function saveCareEvent(event: CareEvent): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CARE_STORE_NAME, 'readwrite');
    tx.objectStore(CARE_STORE_NAME).put(event);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to save care event'));
    };
  });
}

export async function getAllCareEvents(): Promise<CareEvent[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CARE_STORE_NAME, 'readonly');
    const index = tx.objectStore(CARE_STORE_NAME).index('by_timestamp');
    const req = index.getAll();
    req.onsuccess = () => {
      const rows = (req.result as CareEvent[]).sort((a, b) => b.timestamp - a.timestamp);
      db.close();
      resolve(rows);
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error('Failed to load care events'));
    };
  });
}

export async function clearCryHistory(): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_NAME, CARE_STORE_NAME], 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    tx.objectStore(CARE_STORE_NAME).clear();
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to clear cry history'));
    };
  });
}

export function computeTodaySummary(episodes: CryEpisode[], nowMs: number = Date.now()): DailySummary {
  const now = new Date(nowMs);
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const todayEpisodes = episodes.filter((ep) => ep.startTime >= startOfDay);

  const countsByEmotion = {} as Record<CryClassLabel, number>;
  for (const cls of CRY_CLASSES) {
    countsByEmotion[cls] = 0;
  }

  let totalDurationMs = 0;
  for (const ep of todayEpisodes) {
    totalDurationMs += ep.durationMs;
    const effectiveEmotion = ep.correctedEmotion ?? ep.dominantEmotion;
    countsByEmotion[effectiveEmotion] = (countsByEmotion[effectiveEmotion] ?? 0) + 1;
  }

  let mostFrequentEmotion: CryClassLabel | null = null;
  let maxCount = 0;
  for (const cls of CRY_CLASSES) {
    if (cls === 'Calm / Ambient') continue;
    if (countsByEmotion[cls] > maxCount) {
      maxCount = countsByEmotion[cls];
      mostFrequentEmotion = cls;
    }
  }

  return {
    dateLabel: now.toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }),
    totalEpisodes: todayEpisodes.length,
    totalDurationMs,
    countsByEmotion,
    mostFrequentEmotion,
  };
}

export function computeHourlyDistribution(
  episodes: CryEpisode[],
  nowMs: number = Date.now()
): HourlyBucket[] {
  const now = new Date(nowMs);
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const buckets: HourlyBucket[] = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    count: 0,
    durationMs: 0,
  }));

  for (const ep of episodes) {
    if (ep.startTime < startOfDay) continue;
    const hour = new Date(ep.startTime).getHours();
    buckets[hour].count += 1;
    buckets[hour].durationMs += ep.durationMs;
  }

  return buckets;
}

export function buildEpisodesJson(episodes: CryEpisode[], careEvents: CareEvent[] = []): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      totalEpisodes: episodes.length,
      totalCareEvents: careEvents.length,
      episodes,
      careEvents,
    },
    null,
    2
  );
}

export function buildEpisodesCsv(episodes: CryEpisode[]): string {
  const header = [
    'id',
    'start_iso',
    'end_iso',
    'duration_seconds',
    'dominant_emotion',
    'confidence_pct',
    'peak_dbfs',
    'window_evaluations',
    'user_feedback',
    'corrected_emotion',
  ].join(',');

  const rows = episodes.map((ep) => {
    const startIso = new Date(ep.startTime).toISOString();
    const endIso = new Date(ep.endTime).toISOString();
    const durationSec = (ep.durationMs / 1000).toFixed(1);
    const confPct = (ep.confidence * 100).toFixed(1);
    const peakDb = ep.peakDbfs.toFixed(1);
    const emotionEscaped = `"${ep.dominantEmotion.replace(/"/g, '""')}"`;
    const feedback = ep.userFeedback ?? '';
    const corrected = ep.correctedEmotion
      ? `"${ep.correctedEmotion.replace(/"/g, '""')}"`
      : '';
    return [
      ep.id,
      startIso,
      endIso,
      durationSec,
      emotionEscaped,
      confPct,
      peakDb,
      ep.sampleCount,
      feedback,
      corrected,
    ].join(',');
  });

  return [header, ...rows].join('\n');
}
