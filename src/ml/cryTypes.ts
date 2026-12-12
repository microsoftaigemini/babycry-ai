export const CRY_CLASSES = [
  'Hungry',
  'Sleepy / Tired',
  'Discomfort / Diaper',
  'Belly Pain / Gas',
  'Needs Burping',
  'Calm / Ambient',
] as const;

export type CryClassLabel = (typeof CRY_CLASSES)[number];

export interface CryClassMeta {
  label: CryClassLabel;
  shortLabel: string;
  description: string;
  accentHex: string;
  barClass: string;
  badgeClass: string;
  cardBorderClass: string;
  cardGlowClass: string;
  caregiverChecklist: string[];
  recommendedSound: 'pink' | 'brown' | 'heartbeat' | null;
}

export const CRY_CLASS_META: Record<CryClassLabel, CryClassMeta> = {
  Hungry: {
    label: 'Hungry',
    shortLabel: 'Hungry',
    description: 'Rhythmic, repetitive cry often paired with rooting or sucking cues.',
    accentHex: '#f59e0b',
    barClass: 'bg-amber-400',
    badgeClass:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/40',
    cardBorderClass: 'border-amber-200 dark:border-amber-500/50',
    cardGlowClass:
      'from-amber-50/90 via-white to-white dark:from-amber-500/15 dark:via-slate-900/90 dark:to-slate-950',
    caregiverChecklist: [
      'Check time since last feeding (newborns feed every 2–3 hours).',
      'Look for rooting reflex, lip smacking, or hands moving to mouth.',
      'Offer breast or warmed bottle in a calm, upright-supported cradle.',
      'Pause midway through feeding for a gentle burp.',
    ],
    recommendedSound: 'heartbeat',
  },
  'Sleepy / Tired': {
    label: 'Sleepy / Tired',
    shortLabel: 'Sleepy',
    description: 'Nasal, breathy whimpering or yawning bursts indicating overstimulation.',
    accentHex: '#6366f1',
    barClass: 'bg-indigo-400',
    badgeClass:
      'bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/40',
    cardBorderClass: 'border-indigo-200 dark:border-indigo-500/50',
    cardGlowClass:
      'from-indigo-50/90 via-white to-white dark:from-indigo-500/15 dark:via-slate-900/90 dark:to-slate-950',
    caregiverChecklist: [
      'Dim room lights and reduce visual/auditory stimulation.',
      'Swaddle snugly (if not yet rolling) to calm the Moro reflex.',
      'Start continuous Pink Noise or 65 BPM Heartbeat from the Soother.',
      'Use slow, rhythmic swaying and lay baby down drowsy.',
    ],
    recommendedSound: 'pink',
  },
  'Discomfort / Diaper': {
    label: 'Discomfort / Diaper',
    shortLabel: 'Discomfort',
    description: 'Fussy, intermittent whining caused by wetness, temperature, or clothing.',
    accentHex: '#0ea5e9',
    barClass: 'bg-sky-400',
    badgeClass:
      'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/40',
    cardBorderClass: 'border-sky-200 dark:border-sky-500/50',
    cardGlowClass:
      'from-sky-50/90 via-white to-white dark:from-sky-500/15 dark:via-slate-900/90 dark:to-slate-950',
    caregiverChecklist: [
      'Inspect diaper for wetness, stool, or tight elastic marks.',
      'Check back of neck/chest to verify baby is neither too hot nor cold.',
      'Check fingers, toes, and waistband for hair tourniquets or scratchy tags.',
      'Reposition baby onto a fresh, dry surface.',
    ],
    recommendedSound: 'pink',
  },
  'Belly Pain / Gas': {
    label: 'Belly Pain / Gas',
    shortLabel: 'Belly Pain',
    description: 'High-pitched, tense, urgent cry often with knees pulled toward the tummy.',
    accentHex: '#f43f5e',
    barClass: 'bg-rose-400',
    badgeClass:
      'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/40',
    cardBorderClass: 'border-rose-200 dark:border-rose-500/50',
    cardGlowClass:
      'from-rose-50/90 via-white to-white dark:from-rose-500/15 dark:via-slate-900/90 dark:to-slate-950',
    caregiverChecklist: [
      'Gently cycle baby’s legs in a slow "bicycle" motion while on their back.',
      'Massage the belly clockwise around the navel using light fingertip pressure.',
      'Hold baby tummy-down across your forearm ("colic hold") with gentle swaying.',
      'Use warm Brown Noise to help soothe acute distress; consult a pediatrician if persistent or paired with fever.',
    ],
    recommendedSound: 'brown',
  },
  'Needs Burping': {
    label: 'Needs Burping',
    shortLabel: 'Burping',
    description: 'Short, strained, choppy cry shortly after feeding due to trapped air.',
    accentHex: '#a855f7',
    barClass: 'bg-purple-400',
    badgeClass:
      'bg-purple-50 text-purple-800 border-purple-200 dark:bg-purple-500/15 dark:text-purple-300 dark:border-purple-500/40',
    cardBorderClass: 'border-purple-200 dark:border-purple-500/50',
    cardGlowClass:
      'from-purple-50/90 via-white to-white dark:from-purple-500/15 dark:via-slate-900/90 dark:to-slate-950',
    caregiverChecklist: [
      'Hold baby upright against your chest with chin resting safely on your shoulder.',
      'Gently pat or rub upward along the mid-to-upper back for 2–3 minutes.',
      'Alternatively, sit baby on your lap supporting their chest and jaw while leaning slightly forward.',
      'Keep baby upright 10–15 minutes post-feed if reflux is common.',
    ],
    recommendedSound: 'heartbeat',
  },
  'Calm / Ambient': {
    label: 'Calm / Ambient',
    shortLabel: 'Calm',
    description: 'Room sounds calm and peaceful.',
    accentHex: '#10b981',
    barClass: 'bg-emerald-400',
    badgeClass:
      'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/40',
    cardBorderClass: 'border-emerald-200/80 dark:border-emerald-500/35',
    cardGlowClass:
      'from-emerald-50/70 via-white to-white dark:from-emerald-500/10 dark:via-slate-900/90 dark:to-slate-950',
    caregiverChecklist: [
      'Room environment is calm — monitoring continues passively.',
      'If soft whimpering isn’t picked up, lower the threshold in Room Sound settings.',
      'Keep device plugged in for long overnight sessions.',
    ],
    recommendedSound: null,
  },
};

export type BabyAgeGroup = '0-3m' | '3-6m' | '6-12m';

export const BABY_AGE_LABELS: Record<BabyAgeGroup, string> = {
  '0-3m': '0–3 mo',
  '3-6m': '3–6 mo',
  '6-12m': '6–12+ mo',
};

const AGE_SPECIFIC_TIPS: Record<BabyAgeGroup, Partial<Record<CryClassLabel, string>>> = {
  '0-3m': {
    Hungry: 'Newborn (0–3m) cue: cluster feeding is common; feed on demand every 2–3 hours.',
    'Sleepy / Tired': 'Newborn (0–3m) cue: wake windows are 45–60 minutes; snug safe swaddling helps calm Moro reflex.',
  },
  '3-6m': {
    Hungry: '3–6m cue: watch for distraction during feeds; try feeding in a dim, quiet corner.',
    'Sleepy / Tired': '3–6m safety: stop swaddling once rolling begins; switch to a sleeveless sleep sack.',
    'Discomfort / Diaper': '3–6m cue: check gums for early teething redness or drool rash.',
  },
  '6-12m': {
    Hungry: '6–12m+ cue: check if solid meal + milk/formula timing has shifted or baby needs sips of water (6m+).',
    'Sleepy / Tired': '6–12m+ cue: separation anxiety or overtiredness around nap transitions; offer consistent lovey/routine after 12m.',
    'Discomfort / Diaper': '6–12m+ cue: inspect gums for erupting molars/incisors and check clothing/footwear pinch.',
  },
};

export function getAgeAdaptedChecklist(
  label: CryClassLabel,
  ageGroup: BabyAgeGroup
): string[] {
  const base = CRY_CLASS_META[label].caregiverChecklist;
  const tip = AGE_SPECIFIC_TIPS[ageGroup]?.[label];
  return tip ? [tip, ...base] : base;
}

export interface CryPredictionResult {
  label: CryClassLabel;
  classIndex: number;
  confidence: number;
  isLowConfidence: boolean;
  probabilities: Record<CryClassLabel, number>;
  rawProbabilities: Record<CryClassLabel, number>;
  dbfs: number;
  isGatedAmbient: boolean;
  inferenceTimeMs: number;
  timestamp: number;
}
