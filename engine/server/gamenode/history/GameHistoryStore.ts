import fs from 'fs';
import path from 'path';
import { logger } from '../../logger';

export enum GameHistoryResult {
    Win = 'win',
    Loss = 'loss',
    Draw = 'draw',
}

/** One other seat of a game, as the player saw it. */
export interface IGameHistorySeat {
    name: string;
    leaders: string[];
    base: string;

    /** The AI level for an AI seat; absent for a person. */
    difficulty?: string;

    /** In Doubles, whether this seat was on the player's team. */
    ally: boolean;
}

/** A finished game, from one player's side. */
export interface IGameHistoryEntry {
    gameId: string;
    finishedAt: string;
    format: string;

    /** 2 for a 1v1 game, 3 or 4 for Twin Suns, 4 for Doubles. */
    players: number;
    doubles: boolean;
    result: GameHistoryResult;
    rounds: number;
    durationSeconds: number | null;
    deck: { name: string; leaders: string[]; base: string };
    others: IGameHistorySeat[];
}

/** The most games kept per player; the oldest go first. */
export const maxHistoryEntries = 2000;

export function getGameHistoryDir(): string {
    return process.env.GAME_HISTORY_DIR ?? path.resolve(__dirname, '../../../../../data/history');
}

/**
 * The games each player has finished, kept in a file per player (`data/history/<player id>.json`), newest first. A
 * game undone past its end and finished again replaces its earlier record; one undone and not finished again is removed.
 */
export class GameHistoryStore {
    public constructor(private readonly dir = getGameHistoryDir()) {}

    public list(userId: string): IGameHistoryEntry[] {
        try {
            const entries = JSON.parse(fs.readFileSync(this.file(userId), 'utf8')) as IGameHistoryEntry[];
            return Array.isArray(entries) ? entries : [];
        } catch {
            return [];
        }
    }

    public record(userId: string, entry: IGameHistoryEntry): void {
        const entries = [entry, ...this.list(userId).filter((existing) => existing.gameId !== entry.gameId)].slice(0, maxHistoryEntries);
        this.write(userId, entries);
    }

    /** Takes back a game's record (it was undone past its end). False when there was none. */
    public remove(userId: string, gameId: string): boolean {
        const entries = this.list(userId);
        const kept = entries.filter((entry) => entry.gameId !== gameId);
        if (kept.length === entries.length) {
            return false;
        }
        this.write(userId, kept);
        return true;
    }

    public clear(userId: string): void {
        fs.rmSync(this.file(userId), { force: true });
    }

    private file(userId: string): string {
        // ids are uuids or account ids; anything else is made safe for a file name
        return path.join(this.dir, `${String(userId).replace(/[^A-Za-z0-9_-]/g, '_')}.json`);
    }

    private write(userId: string, entries: IGameHistoryEntry[]): void {
        try {
            fs.mkdirSync(this.dir, { recursive: true });
            fs.writeFileSync(this.file(userId), JSON.stringify(entries));
        } catch (error) {
            logger.error('Game history: could not save', { error: { message: error.message } });
        }
    }
}

let sharedStore: GameHistoryStore | null = null;

/**
 * The store the lobbies record finished games in, or null when game history is off: in the test suites (so that their
 * games write nothing) and on an engine whose AI plays the people's seats too (`BOT_AUTOPLAY_HUMANS`, the soak and
 * benchmark engines), unless `GAME_HISTORY=true`; and wherever `GAME_HISTORY=false`.
 */
export function getGameHistoryStore(): GameHistoryStore | null {
    const offByDefault = process.env.NODE_ENV === 'test' || process.env.BOT_AUTOPLAY_HUMANS === 'true';
    if (process.env.GAME_HISTORY === 'false' || (offByDefault && process.env.GAME_HISTORY !== 'true')) {
        return null;
    }
    sharedStore ??= new GameHistoryStore();
    return sharedStore;
}
