import { describe, expect, it } from 'vitest';
import { forecastGroup, forecastRuns, gauntletTaken, plannedSeconds, secondsTaken, secondsUntilFreePlace } from '@/app/_components/Simulator/simulationForecast';
import { ISimulationRunSummary, SimulationRunStatus, SimulationSide } from '@/app/_components/Simulator/simulatorTypes';
import { AiDifficulty, SwuGameFormat } from '@/app/_constants/constants';

const start = Date.parse('2026-12-07T10:00:00.000Z');
const at = (seconds: number) => new Date(start + seconds * 1000).toISOString();

const run = (overrides: Partial<ISimulationRunSummary>): ISimulationRunSummary => ({
    id: 'run',
    status: SimulationRunStatus.Running,
    createdAt: at(0),
    startedAt: at(0),
    format: SwuGameFormat.Premier,
    decks: [
        { side: SimulationSide.A, name: 'A', difficulty: AiDifficulty.Normal, leader: 'L', base: 'B' },
        { side: SimulationSide.B, name: 'B', difficulty: AiDifficulty.Normal, leader: 'L', base: 'B' },
    ],
    gamesRequested: 20,
    gamesPlayed: 0,
    parallelGames: 2,
    wins: { [SimulationSide.A]: 0, [SimulationSide.B]: 0 },
    ...overrides,
});

describe('simulation forecast', () => {
    it('uses the usual game length before any game has finished', () => {
        // Normal vs Normal: 7 s a game, 20 games 2 at once = 10 rounds of 7 s
        expect(plannedSeconds(20, 2, [AiDifficulty.Normal, AiDifficulty.Normal])).toBe(70);
        const forecast = forecastRuns([run({})], 1, start + 3_000).get('run')!;
        expect(forecast.measured).toBe(false);
        expect(forecast.secondsLeft).toBeCloseTo(67);
    });

    it('stretches the usual length when the first games are taking longer than it', () => {
        // 30 s gone and still no game done: each round of 2 games takes at least 30 s
        const forecast = forecastRuns([run({})], 1, start + 30_000).get('run')!;
        expect(forecast.secondsLeft).toBeCloseTo(10 * 30 - 30);
    });

    it('works from the pace of the games played once some have finished', () => {
        // 10 of 20 played in 100 s, 2 more half done: 11 games' worth in 100 s, 9 to go
        const forecast = forecastRuns([run({ gamesPlayed: 10 })], 1, start + 100_000).get('run')!;
        expect(forecast.measured).toBe(true);
        expect(forecast.secondsLeft).toBeCloseTo(100 * (20 / 11 - 1));
    });

    it('counts a queued run from when the runs ahead of it finish', () => {
        const running = run({ id: 'first', gamesPlayed: 10 });
        const queued = run({ id: 'second', status: SimulationRunStatus.Queued, startedAt: undefined, queuePosition: 1 });
        const forecasts = forecastRuns([queued, running], 1, start + 100_000);
        const first = forecasts.get('first')!.secondsLeft;
        expect(forecasts.get('second')!.secondsToStart).toBeCloseTo(first);
        expect(forecasts.get('second')!.secondsLeft).toBeCloseTo(first + 70);

        // a new run would wait for both
        expect(secondsUntilFreePlace(forecasts, 1)).toBeCloseTo(first + 70);
        expect(secondsUntilFreePlace(new Map(), 1)).toBe(0);
    });

    it('gives a gauntlet until its last matchup is expected to end', () => {
        const runs = [run({ id: 'a', gamesPlayed: 10 }), run({ id: 'b', status: SimulationRunStatus.Queued, startedAt: undefined, queuePosition: 1 })];
        const forecasts = forecastRuns(runs, 1, start + 100_000);
        expect(forecastGroup(runs, forecasts)!.secondsLeft).toBe(forecasts.get('b')!.secondsLeft);
    });

    it('gives the time a stopped run, or gauntlet, took from its first game', () => {
        const done = run({ status: SimulationRunStatus.Finished, createdAt: at(-60), startedAt: at(0), finishedAt: at(300), gamesPlayed: 20 });
        expect(secondsTaken(done)).toBe(300);
        expect(secondsTaken(run({}))).toBeNull();
        expect(gauntletTaken([done, { ...done, id: 'b', startedAt: at(300), finishedAt: at(500) }])).toBe(500);
    });
});

describe('a run held to a share of a processor core', () => {
    it('is expected to take that much longer', () => {
        expect(plannedSeconds(20, 2, [AiDifficulty.Normal, AiDifficulty.Normal], 0.5)).toBe(140);
        expect(plannedSeconds(20, 2, [AiDifficulty.Normal, AiDifficulty.Normal], 0.25)).toBe(280);
        expect(plannedSeconds(20, 2, [AiDifficulty.Normal, AiDifficulty.Normal], 1)).toBe(70);
    });
});
