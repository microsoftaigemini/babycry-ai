import { describe, expect, it } from 'vitest';
import {
  buildEpisodesCsv,
  buildEpisodesJson,
  computeHourlyDistribution,
  computeTodaySummary,
  type CryEpisode,
} from './cryHistoryDb';

describe('cryHistoryDb analytics and exports', () => {
  const baseDay = new Date(2026, 11, 12, 10, 0, 0).getTime();
  const sampleEpisodes: CryEpisode[] = [
    {
      id: 'ep-1',
      startTime: baseDay,
      endTime: baseDay + 12_000,
      durationMs: 12_000,
      dominantEmotion: 'Hungry',
      confidence: 0.84,
      peakDbfs: -24.5,
      sampleCount: 8,
      userFeedback: 'confirmed',
    },
    {
      id: 'ep-2',
      startTime: baseDay + 3_600_000,
      endTime: baseDay + 3_620_000,
      durationMs: 20_000,
      dominantEmotion: 'Sleepy / Tired',
      confidence: 0.72,
      peakDbfs: -28.0,
      sampleCount: 12,
      userFeedback: 'corrected',
      correctedEmotion: 'Hungry',
    },
  ];

  it('computes today summary respecting caregiver emotion corrections', () => {
    const summary = computeTodaySummary(sampleEpisodes, baseDay + 4_000_000);
    expect(summary.totalEpisodes).toBe(2);
    expect(summary.totalDurationMs).toBe(32_000);
    expect(summary.countsByEmotion.Hungry).toBe(2);
    expect(summary.mostFrequentEmotion).toBe('Hungry');
  });

  it('buckets episodes into a 24-hour timeline', () => {
    const buckets = computeHourlyDistribution(sampleEpisodes, baseDay + 4_000_000);
    expect(buckets).toHaveLength(24);
    expect(buckets[10].count).toBe(1);
    expect(buckets[11].count).toBe(1);
    expect(buckets[11].durationMs).toBe(20_000);
  });

  it('exports valid CSV and JSON including feedback columns and care events', () => {
    const csv = buildEpisodesCsv(sampleEpisodes);
    const lines = csv.split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('user_feedback,corrected_emotion');
    expect(lines[2]).toContain('corrected,"Hungry"');

    const json = JSON.parse(
      buildEpisodesJson(sampleEpisodes, [
        { id: 'care-1', type: 'fed', timestamp: baseDay - 60_000 },
      ])
    );
    expect(json.totalEpisodes).toBe(2);
    expect(json.totalCareEvents).toBe(1);
    expect(json.careEvents[0].type).toBe('fed');
    expect(json.episodes[1].correctedEmotion).toBe('Hungry');
  });
});
