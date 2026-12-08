import { describe, expect, it } from 'vitest';
import {
    GameResult, IGameHistoryEntry, currentStreak, formatDuration, historyToCsv, modeName, opponentLevel, tallyAll, tallyByDeck, tallyByMode,
} from '@/app/_components/GameHistory/gameHistoryStats';

let nextId = 0;
const game = (result: GameResult, overrides: Partial<IGameHistoryEntry> = {}): IGameHistoryEntry => ({
    gameId: `game-${++nextId}`,
    finishedAt: '2026-12-06T10:00:00.000Z',
    format: 'premier',
    players: 2,
    doubles: false,
    result,
    rounds: 6,
    durationSeconds: 725,
    deck: { name: 'Krennic', leaders: ['Director Krennic, I Lose Nothing But Time'], base: 'Kestro City' },
    others: [{ name: 'AI', leaders: ['Luke Skywalker, Faithful Friend'], base: 'Echo Base', difficulty: 'hard', ally: false }],
    ...overrides,
});

describe('game history stats', () => {
    it('names a game by its mode and the AI level the player faced', () => {
        expect(modeName(game(GameResult.Win))).toBe('Premier');
        expect(modeName(game(GameResult.Win, { format: 'twinSuns', players: 4 }))).toBe('Twin Suns · 4 players');
        expect(modeName(game(GameResult.Win, { players: 4, doubles: true }))).toBe('Doubles');

        expect(opponentLevel(game(GameResult.Win))).toBe('Hard');
        const doubles = game(GameResult.Win, {
            doubles: true,
            others: [
                { name: 'Ally', leaders: ['A'], base: 'B', difficulty: 'normal', ally: true },
                { name: 'X', leaders: ['C'], base: 'D', difficulty: 'hard', ally: false },
                { name: 'Y', leaders: ['E'], base: 'F', difficulty: 'hard', ally: false },
            ],
        });
        expect(opponentLevel(doubles), 'an ally\'s level is not who the player faced').toBe('Hard');
        expect(opponentLevel(game(GameResult.Win, { others: [{ name: 'P', leaders: ['A'], base: 'B', ally: false }] }))).toBe('People');
        expect(opponentLevel(game(GameResult.Win, {
            others: [{ name: 'X', leaders: ['A'], base: 'B', difficulty: 'normal', ally: false }, { name: 'Y', leaders: ['C'], base: 'D', difficulty: 'hard', ally: false }],
        }))).toBe('Mixed');
    });

    it('tallies wins by deck, keeping a renamed deck together under its newest name', () => {
        const games = [
            game(GameResult.Win, { deck: { name: 'Krennic v2', leaders: ['Director Krennic, I Lose Nothing But Time'], base: 'Kestro City' } }),
            game(GameResult.Loss),
            game(GameResult.Draw),
            game(GameResult.Win, { deck: { name: 'Sabine', leaders: ['Sabine Wren, Galvanized Revolutionary'], base: 'Echo Base' } }),
        ];

        const [krennic, sabine] = tallyByDeck(games);
        expect(krennic).toEqual(expect.objectContaining({ label: 'Krennic v2', games: 3, wins: 1, losses: 1, draws: 1 }));
        expect(krennic.winRate).toBeCloseTo(1 / 3);
        expect(sabine).toEqual(expect.objectContaining({ label: 'Sabine', games: 1, wins: 1, winRate: 1 }));

        expect(tallyAll(games)).toEqual(expect.objectContaining({ games: 4, wins: 2, losses: 1, draws: 1, winRate: 0.5 }));
        expect(tallyAll([]).winRate).toBeNull();
    });

    it('tallies by mode and AI level', () => {
        const tallies = tallyByMode([
            game(GameResult.Win),
            game(GameResult.Loss),
            game(GameResult.Win, { others: [{ name: 'AI', leaders: ['A'], base: 'B', difficulty: 'normal', ally: false }] }),
        ]);
        expect(tallies.map((tally) => [tally.label, tally.detail, tally.games, tally.wins])).toEqual([
            ['Premier', 'vs Hard AI', 2, 1],
            ['Premier', 'vs Normal AI', 1, 1],
        ]);
    });

    it('reads the current streak and a game\'s length', () => {
        expect(currentStreak([game(GameResult.Win), game(GameResult.Win), game(GameResult.Loss)])).toBe('W2');
        expect(currentStreak([game(GameResult.Loss)])).toBe('L1');
        expect(currentStreak([])).toBeNull();

        expect(formatDuration(42)).toBe('42s');
        expect(formatDuration(725)).toBe('12m 05s');
        expect(formatDuration(3725)).toBe('1h 02m');
        expect(formatDuration(null)).toBe('');
    });

    it('writes the games as CSV', () => {
        const lines = historyToCsv([game(GameResult.Win)]).split('\r\n');
        expect(lines[0]).toBe('Finished,Mode,Opponents,Result,Deck,Leaders,Base,Opposing leaders,Allies,Rounds,Seconds');
        expect(lines[1]).toBe('2026-12-06T10:00:00.000Z,Premier,Hard,win,Krennic,"Director Krennic, I Lose Nothing But Time",Kestro City,"Luke Skywalker, Faithful Friend (Echo Base)",,6,725');
    });
});
