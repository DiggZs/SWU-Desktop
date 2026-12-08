import { describe, expect, it } from 'vitest';
import { csvField, exportFileName, gauntletToCsv, reportToCsv } from '@/app/_components/Simulator/simulatorExport';
import { ISideReport, ISimulationReport, ISimulationRunSummary, SimulationRunStatus, SimulationSide } from '@/app/_components/Simulator/simulatorTypes';
import { AiDifficulty, SwuGameFormat } from '@/app/_constants/constants';

const count = (wins: number, games: number) => ({ wins, games, winRate: games === 0 ? null : wins / games });

const summary = (opponent = 'Veiled "Vel", Icons', winsA = 3, played = 4, index = 1): ISimulationRunSummary => ({
    id: `run-${index}`,
    gauntlet: { id: 'g', name: 'Krennic', index, size: 2 },
    status: SimulationRunStatus.Finished,
    createdAt: '2026-12-06T10:00:00.000Z',
    format: SwuGameFormat.Premier,
    decks: [
        { side: SimulationSide.A, name: 'Krennic', difficulty: AiDifficulty.Normal, leader: 'Director Krennic, I Lose Nothing But Time', base: 'Base' },
        { side: SimulationSide.B, name: opponent, difficulty: AiDifficulty.Hard, leader: 'Vel Sartha, One Path', base: 'Base' },
    ],
    gamesRequested: played,
    gamesPlayed: played,
    parallelGames: 2,
    wins: { [SimulationSide.A]: winsA, [SimulationSide.B]: played - winsA },
});

const side = (which: SimulationSide, wins: number): ISideReport => ({
    side: which,
    overall: count(wins, 4),
    goingFirst: count(wins > 1 ? 2 : wins, 2),
    goingSecond: count(wins > 1 ? wins - 2 : 0, 2),
    setupResources: [{ title: 'Craving Power', result: count(1, 2) }],
    roundOnePlays: [],
    cards: [{
        title: 'Aurra Sing, Patient and Deadly', gamesDrawn: 3, gamesPlayed: 2, gamesResourced: 1, gamesDrawnNotPlayed: 1,
        whenPlayed: count(2, 2), whenDrawnNotPlayed: count(0, 1), averageFirstPlayRound: 1.5,
    }],
    strongestOpenings: [],
    weakestOpenings: [],
    bestSwings: [],
    worstSwings: [],
    bestWin: null,
    worstLoss: null,
});

const report: ISimulationReport = {
    gamesPlayed: 4,
    gamesFinished: 4,
    draws: 0,
    unfinished: [],
    length: { averageRounds: 6.5, fewestRounds: 5, mostRounds: 8, roundsHistogram: { 5: 1, 6: 1, 7: 1, 8: 1 }, averageGameSeconds: 7.2, totalSeconds: 28.8, averageActions: 99 },
    sides: { [SimulationSide.A]: side(SimulationSide.A, 3), [SimulationSide.B]: side(SimulationSide.B, 1) },
};

describe('simulator export', () => {
    it('quotes a field only when a spreadsheet needs it to', () => {
        expect(csvField('Krennic')).toBe('Krennic');
        expect(csvField('Aurra Sing, Patient and Deadly')).toBe('"Aurra Sing, Patient and Deadly"');
        expect(csvField('Veiled "Vel"')).toBe('"Veiled ""Vel"""');
        expect(csvField(null)).toBe('');
        expect(csvField(1.23456)).toBe('1.235');
        expect(csvField(7)).toBe('7');
    });

    it('puts a run\'s win rates and each deck\'s card impact in their own sections', () => {
        const lines = reportToCsv(summary(), report).split('\r\n');

        expect(lines[0]).toBe('Simulation,"Krennic vs Veiled ""Vel"", Icons"');
        const winRates = lines.indexOf('Win rates');
        expect(lines[winRates + 2]).toBe('Krennic,"Director Krennic, I Lose Nothing But Time",Base,normal,4,3,75,2,2,100,2,1,50');
        expect(lines).toContain('Card impact: Krennic');
        expect(lines).toContain('"Aurra Sing, Patient and Deadly",3,2,1,1,1.5,100,2,0,0');
        expect(lines).toContain('"Card impact: Veiled ""Vel"", Icons"');
    });

    it('lists a gauntlet\'s matchups in the order they were played', () => {
        const lines = gauntletToCsv([summary('Second', 1, 4, 2), summary('First', 4, 4, 1)]).split('\r\n');
        expect(lines[0]).toBe('Gauntlet,Krennic');
        expect(lines[5]).toBe('First,"Vel Sartha, One Path",Base,hard,finished,4,4,0,100');
        expect(lines[6]).toBe('Second,"Vel Sartha, One Path",Base,hard,finished,4,1,3,25');
    });

    it('makes a safe file name from a title', () => {
        expect(exportFileName('Krennic vs Veiled "Vel" / Icons!', 'csv')).toBe('krennic-vs-veiled-vel-icons.csv');
        expect(exportFileName('***', 'csv')).toBe('simulation.csv');
    });
});
