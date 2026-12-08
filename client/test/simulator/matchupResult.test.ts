import { describe, expect, it } from 'vitest';
import { matchupResult } from '@/app/_components/Simulator/GauntletView';
import { ISimulationRunSummary, SimulationRunStatus, SimulationSide } from '@/app/_components/Simulator/simulatorTypes';
import { AiDifficulty, SwuGameFormat } from '@/app/_constants/constants';

const run = (winsA: number, played: number): ISimulationRunSummary => ({
    id: 'run',
    status: SimulationRunStatus.Finished,
    createdAt: '2026-12-06T00:00:00.000Z',
    format: SwuGameFormat.Premier,
    decks: [
        { side: SimulationSide.A, name: 'Tested', difficulty: AiDifficulty.Normal, leader: 'L', base: 'B' },
        { side: SimulationSide.B, name: 'Opponent', difficulty: AiDifficulty.Normal, leader: 'L', base: 'B' },
    ],
    gamesRequested: played,
    gamesPlayed: played,
    parallelGames: 2,
    wins: { [SimulationSide.A]: winsA, [SimulationSide.B]: played - winsA },
});

describe('matchupResult', () => {
    it('gives the tested deck\'s win rate with a 95% margin', () => {
        const result = matchupResult(run(12, 20));
        expect(result.rate).toBeCloseTo(0.6);

        // 1.96 * sqrt(0.6 * 0.4 / 20)
        expect(result.margin).toBeCloseTo(0.2147, 3);
    });

    it('keeps a margin for a matchup won every time', () => {
        const result = matchupResult(run(10, 10));
        expect(result.rate).toBe(1);
        expect(result.margin).toBeGreaterThan(0);
    });

    it('has no rate before a game is played', () => {
        expect(matchupResult(run(0, 0))).toEqual({ wins: 0, games: 0, rate: null, margin: null });
    });
});
