import { allFormats } from '@/app/_components/LocalHome/localHomeTheme';
import { AiDifficulty, AiDifficultyLabels } from '@/app/_constants/constants';
import { csvField } from '@/app/_components/Simulator/simulatorExport';

// The games the player has finished, as the game server records them (data/history), and the tallies the page shows.

export enum GameResult {
    Win = 'win',
    Loss = 'loss',
    Draw = 'draw',
}

export interface IGameHistorySeat {
    name: string;
    leaders: string[];
    base: string;

    /** The AI level for an AI seat; absent for a person. */
    difficulty?: string;

    /** In Doubles, whether this seat was on the player's team. */
    ally: boolean;
}

export interface IGameHistoryEntry {
    gameId: string;
    finishedAt: string;
    format: string;
    players: number;
    doubles: boolean;
    result: GameResult;
    rounds: number;
    durationSeconds: number | null;
    deck: { name: string; leaders: string[]; base: string };
    others: IGameHistorySeat[];
}

export interface ITally {
    key: string;
    label: string;
    detail?: string;
    games: number;
    wins: number;
    losses: number;
    draws: number;

    /** Wins over games, draws counting as games not won; null with no games. */
    winRate: number | null;
}

/** A game's mode as the home screen names it: the format, or Doubles, or Twin Suns with its player count. */
export function modeName(entry: IGameHistoryEntry): string {
    if (entry.doubles) {
        return 'Doubles';
    }
    const format = allFormats.find((info) => info.format === entry.format)?.name ?? entry.format;
    return entry.players > 2 ? `${format} · ${entry.players} players` : format;
}

/** The AI level the player faced: the level of every opposing AI seat, "Mixed" when they differ, "People" when none was an AI. */
export function opponentLevel(entry: IGameHistoryEntry): string {
    const levels = new Set(entry.others.filter((seat) => !seat.ally).map((seat) => seat.difficulty ?? 'person'));
    if (levels.size === 0) {
        return 'None';
    }
    if (levels.size > 1) {
        return 'Mixed';
    }
    const level = [...levels][0];
    return level === 'person' ? 'People' : AiDifficultyLabels[level as AiDifficulty] ?? level;
}

/** A deck as the player knows it: its leaders and base, which stay the same while its name may not. */
export const deckKey = (entry: IGameHistoryEntry) => [...entry.deck.leaders, entry.deck.base].join(' | ');

function tallyBy(entries: IGameHistoryEntry[], keyOf: (entry: IGameHistoryEntry) => string, describe: (entry: IGameHistoryEntry) => Pick<ITally, 'label' | 'detail'>): ITally[] {
    const tallies = new Map<string, ITally>();
    for (const entry of entries) {
        const key = keyOf(entry);
        let tally = tallies.get(key);
        if (!tally) {
            // entries are newest first, so a deck is shown under the name it was last played with
            tally = { key, ...describe(entry), games: 0, wins: 0, losses: 0, draws: 0, winRate: null };
            tallies.set(key, tally);
        }
        tally.games++;
        if (entry.result === GameResult.Win) {
            tally.wins++;
        } else if (entry.result === GameResult.Loss) {
            tally.losses++;
        } else {
            tally.draws++;
        }
        tally.winRate = tally.wins / tally.games;
    }
    return [...tallies.values()].sort((a, b) => b.games - a.games || a.label.localeCompare(b.label));
}

export const tallyAll = (entries: IGameHistoryEntry[]): ITally =>
    tallyBy(entries, () => 'all', () => ({ label: 'All games' }))[0] ?? { key: 'all', label: 'All games', games: 0, wins: 0, losses: 0, draws: 0, winRate: null };

export const tallyByDeck = (entries: IGameHistoryEntry[]) =>
    tallyBy(entries, deckKey, (entry) => ({ label: entry.deck.name, detail: [...entry.deck.leaders, entry.deck.base].join(' · ') }));

export const tallyByMode = (entries: IGameHistoryEntry[]) =>
    tallyBy(entries, (entry) => `${modeName(entry)}|${opponentLevel(entry)}`, (entry) => ({ label: modeName(entry), detail: `vs ${opponentLevel(entry)} AI` }));

/** The player's run of results, newest first: "W3" for three wins in a row. */
export function currentStreak(entries: IGameHistoryEntry[]): string | null {
    if (entries.length === 0) {
        return null;
    }
    const first = entries[0].result;
    let length = 0;
    while (length < entries.length && entries[length].result === first) {
        length++;
    }
    return `${first === GameResult.Win ? 'W' : first === GameResult.Loss ? 'L' : 'D'}${length}`;
}

/** A length of time as minutes and seconds, "12m 05s"; under a minute as seconds. */
export function formatDuration(seconds: number | null): string {
    if (seconds == null) {
        return '';
    }
    const whole = Math.max(0, Math.round(seconds));
    if (whole < 60) {
        return `${whole}s`;
    }
    const hours = Math.floor(whole / 3600);
    const minutes = Math.floor((whole % 3600) / 60);
    const rest = String(whole % 60).padStart(2, '0');
    return hours > 0 ? `${hours}h ${String(minutes).padStart(2, '0')}m` : `${minutes}m ${rest}s`;
}

/** The games as CSV, one row each, newest first. */
export function historyToCsv(entries: IGameHistoryEntry[]): string {
    const lines = [['Finished', 'Mode', 'Opponents', 'Result', 'Deck', 'Leaders', 'Base', 'Opposing leaders', 'Allies', 'Rounds', 'Seconds']];
    for (const entry of entries) {
        const opposing = entry.others.filter((seat) => !seat.ally);
        const allies = entry.others.filter((seat) => seat.ally);
        lines.push([
            entry.finishedAt, modeName(entry), opponentLevel(entry), entry.result, entry.deck.name, entry.deck.leaders.join(' / '), entry.deck.base,
            opposing.map((seat) => `${seat.leaders.join(' / ')} (${seat.base})`).join('; '),
            allies.map((seat) => `${seat.leaders.join(' / ')} (${seat.base})`).join('; '),
            String(entry.rounds), entry.durationSeconds == null ? '' : String(entry.durationSeconds),
        ]);
    }
    return lines.map((cells) => cells.map(csvField).join(',')).join('\r\n') + '\r\n';
}
