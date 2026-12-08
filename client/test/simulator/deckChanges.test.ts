import { describe, expect, it } from 'vitest';
import {
    cardImageRefOf, changeText, consistencyComparisons, deckChangesOf, deckSize, editedCards, mostCopies, newDeckEdit, originalRunOf, withCardAdded, withCopies,
} from '@/app/_components/Simulator/deckChanges';
import { winRateChange } from '@/app/_components/Simulator/SimulationCompareView';
import { reportToCsv } from '@/app/_components/Simulator/simulatorExport';
import {
    IConsistencyReport, IConsistencyTotals, ISideReport, ISimulationDeckCard, ISimulationReport, ISimulationRunSummary, SimulationRunStatus, SimulationSide,
} from '@/app/_components/Simulator/simulatorTypes';
import { AiDifficulty, SwuGameFormat } from '@/app/_constants/constants';

const card = (id: string, title: string, count: number, cost = 2): ISimulationDeckCard => ({ id, title, count, cost, type: 'unit', aspects: [] });

const deck = () => [card('SOR_095', 'Battlefield Marine', 3), card('SOR_128', 'Death Star Stormtrooper', 3, 1), card('SOR_172', 'Vanquish', 2, 5)];

const count = (wins: number, games: number) => ({ wins, games, winRate: games === 0 ? null : wins / games });

const run = (id: string, extra: Partial<ISimulationRunSummary> = {}): ISimulationRunSummary => ({
    id,
    status: SimulationRunStatus.Finished,
    createdAt: '2026-12-07T10:00:00.000Z',
    format: SwuGameFormat.Premier,
    decks: [
        { side: SimulationSide.A, name: 'Mine', difficulty: AiDifficulty.Normal, leader: 'Leader', base: 'Base' },
        { side: SimulationSide.B, name: 'Theirs', difficulty: AiDifficulty.Hard, leader: 'Leader', base: 'Base' },
    ],
    gamesRequested: 10,
    gamesPlayed: 10,
    parallelGames: 2,
    wins: { [SimulationSide.A]: 6, [SimulationSide.B]: 4 },
    ...extra,
});

describe('changing a deck card by card', () => {
    it('starts with no changes and the deck as it was', () => {
        const edit = newDeckEdit(deck());

        expect(deckChangesOf(edit)).toEqual([]);
        expect(deckSize(editedCards(edit))).toBe(8);
    });

    it('lists fewer copies first, then more copies, and keeps a card at 0 in the list', () => {
        let edit = newDeckEdit(deck());
        edit = withCopies(edit, 'SOR_172', 0);
        edit = withCopies(edit, 'SOR_095', 2);
        edit = withCardAdded(edit, card('SHD_033', 'Wrecker, BOOM!', 0, 6));
        edit = withCardAdded(edit, card('SHD_033', 'Wrecker, BOOM!', 0, 6));

        expect(deckChangesOf(edit)).toEqual([
            { title: 'Vanquish', before: 2, after: 0 },
            { title: 'Battlefield Marine', before: 3, after: 2 },
            { title: 'Wrecker, BOOM!', before: 0, after: 2 },
        ]);
        expect(deckChangesOf(edit).map(changeText)).toEqual(['−2 Vanquish', '−1 Battlefield Marine', '+2 Wrecker, BOOM!']);
        expect(editedCards(edit).map((entry) => [entry.id, entry.count])).toEqual([['SOR_095', 2], ['SOR_128', 3], ['SOR_172', 0], ['SHD_033', 2]]);
        expect(deckSize(editedCards(edit))).toBe(7);
    });

    it('counts another printing of a card the deck holds as that card', () => {
        const edit = withCardAdded(newDeckEdit(deck()), card('JTL_900', 'Battlefield Marine', 0));

        expect(editedCards(edit)).toHaveLength(3);
        expect(deckChangesOf(edit)).toEqual([{ title: 'Battlefield Marine', before: 3, after: 4 }]);
    });

    it('keeps copies between none and the most the page allows', () => {
        let edit = withCopies(newDeckEdit(deck()), 'SOR_095', -3);
        expect(editedCards(edit)[0].count).toBe(0);

        edit = withCopies(edit, 'SOR_095', 99);
        expect(editedCards(edit)[0].count).toBe(mostCopies);
    });

    it('is no change once a card is put back as it was', () => {
        const edit = withCopies(withCopies(newDeckEdit(deck()), 'SOR_095', 1), 'SOR_095', 3);

        expect(deckChangesOf(edit)).toEqual([]);
    });

    it('finds a card picture from its set code', () => {
        expect(cardImageRefOf(card('SOR_095', 'Battlefield Marine', 3))).toEqual({ setId: { set: 'SOR', number: 95 }, types: ['unit'] });
        expect(cardImageRefOf(card('not a code', 'Unknown', 1))).toBeNull();
    });
});

describe('originalRunOf', () => {
    it('finds the run a changed copy was made from', () => {
        const original = run('one');
        const changed = run('two', { variantOf: { runId: 'one', side: SimulationSide.A, changes: [] } });

        expect(originalRunOf(changed, [changed, original])).toBe(original);
        expect(originalRunOf(original, [changed, original])).toBeNull();
        expect(originalRunOf(changed, [changed])).toBeNull();
    });

    it('pairs a changed gauntlet matchup with the same opponent of the original gauntlet', () => {
        const first = run('g1-1', { gauntlet: { id: 'g1', name: 'Mine', index: 1, size: 2 } });
        const second = run('g1-2', { gauntlet: { id: 'g1', name: 'Mine', index: 2, size: 2 } });
        const changed = run('g2-2', {
            gauntlet: { id: 'g2', name: 'Mine (changed)', index: 2, size: 2 },
            variantOf: { gauntletId: 'g1', side: SimulationSide.A, changes: [] },
        });

        expect(originalRunOf(changed, [changed, first, second])).toBe(second);
    });
});

const totals = (rounds: number, dead: number, spent: number): IConsistencyTotals => ({
    rounds, nothingPlayableShare: dead, noCardPlayedShare: dead, leftUnspentShare: 1 - spent, spentShare: spent, averageUnspent: 1,
});

const consistency = (dead: number, spent: number, deadGames: number): IConsistencyReport => ({
    rounds: [{
        round: 1, games: 20, averageResources: 2, nothingPlayable: count(1, 4), noCardPlayed: count(2, 5), leftUnspent: count(3, 6), averageUnspent: 0.5, unspentShare: 0.25,
    }],
    early: totals(80, dead, spent),
    all: totals(140, dead, spent),
    gamesWithEarlyDeadRound: count(1, deadGames),
});

describe('consistencyComparisons', () => {
    it('is empty when a run did not record its rounds', () => {
        expect(consistencyComparisons(null, consistency(0.2, 0.8, 5), 20, 20)).toEqual([]);
        expect(consistencyComparisons(consistency(0.2, 0.8, 5), undefined, 20, 20)).toEqual([]);
    });

    it('gives each figure as a share of its rounds or games, marked with which way is better', () => {
        const rows = consistencyComparisons(consistency(0.25, 0.7, 10), consistency(0.05, 0.9, 2), 20, 20);

        expect(rows.map((row) => row.lowerIsBetter)).toEqual([true, true, true, false, false]);
        expect(rows[0].before).toEqual({ games: 80, wins: 20, winRate: 0.25 });
        expect(rows[0].after.winRate).toBe(0.05);
        expect(rows[1].before.winRate).toBe(0.5);
        expect(rows[1].after.winRate).toBe(0.1);
        expect(rows[4].before.games).toBe(140);

        // 20 points fewer dead rounds over 80 rounds each is more than chance
        const change = winRateChange(rows[0].before, rows[0].after)!;
        expect(change.points).toBeCloseTo(-20);
        expect(Math.abs(change.points)).toBeGreaterThan(change.margin);
    });
});

describe('the report as CSV', () => {
    const side = (which: SimulationSide, withRounds: boolean): ISideReport => ({
        side: which,
        overall: count(10, 20),
        goingFirst: count(5, 10),
        goingSecond: count(5, 10),
        setupResources: [],
        roundOnePlays: [],
        cards: [],
        strongestOpenings: [],
        weakestOpenings: [],
        bestSwings: [],
        worstSwings: [],
        bestWin: null,
        worstLoss: null,
        consistency: withRounds ? consistency(0.25, 0.7, 10) : null,
    });
    const report: ISimulationReport = {
        gamesPlayed: 20,
        gamesFinished: 20,
        draws: 0,
        unfinished: [],
        length: { averageRounds: 7, fewestRounds: 5, mostRounds: 9, roundsHistogram: { 7: 20 }, averageGameSeconds: 5, totalSeconds: 100, averageActions: 80 },
        sides: { [SimulationSide.A]: side(SimulationSide.A, true), [SimulationSide.B]: side(SimulationSide.B, false) },
    };

    it('has the consistency figures of a deck that recorded them, and the card changes of a changed copy', () => {
        const changed = run('two', { variantOf: { runId: 'one', side: SimulationSide.A, changes: [{ title: 'Vanquish', before: 2, after: 0 }, { title: 'Wrecker, BOOM!', before: 0, after: 2 }] } });
        const lines = reportToCsv(changed, report).split('\r\n');

        expect(lines).toContain('Card changes in Mine,"−2 Vanquish; +2 Wrecker, BOOM!"');
        expect(lines).toContain('Consistency: Mine');
        expect(lines).toContain('1,20,2,4,20,25,5,25,6,30,0.5,25');
        expect(lines).toContain('Rounds 1 to 4,80,25,25,30,70,1');
        expect(lines).toContain('Games with a dead round in rounds 1 to 4,10,won,1');
        expect(lines).not.toContain('Consistency: Theirs');
    });
});
