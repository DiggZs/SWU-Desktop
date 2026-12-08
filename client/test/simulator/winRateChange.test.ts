import { describe, expect, it } from 'vitest';
import { winRateChange } from '@/app/_components/Simulator/SimulationCompareView';

const count = (wins: number, games: number) => ({ wins, games, winRate: games === 0 ? null : wins / games });

describe('winRateChange', () => {
    it('gives the change in percentage points with a 95% margin', () => {
        const change = winRateChange(count(50, 100), count(60, 100))!;

        expect(change.points).toBeCloseTo(10);

        // 1.96 * sqrt(0.25/100 + 0.24/100) * 100
        expect(change.margin).toBeCloseTo(13.72, 1);
    });

    it('needs more games for a smaller margin', () => {
        const few = winRateChange(count(5, 10), count(6, 10))!;
        const many = winRateChange(count(500, 1000), count(600, 1000))!;

        expect(few.margin).toBeGreaterThan(40);
        expect(many.margin).toBeLessThan(5);
        expect(Math.abs(many.points)).toBeGreaterThan(many.margin);
    });

    it('keeps a margin when a run won (or lost) every game', () => {
        const change = winRateChange(count(10, 10), count(0, 10))!;

        expect(change.points).toBeCloseTo(-100);
        expect(change.margin).toBeGreaterThan(0);
    });

    it('has no change when either run has no games', () => {
        expect(winRateChange(count(0, 0), count(3, 5))).toBeNull();
    });
});
