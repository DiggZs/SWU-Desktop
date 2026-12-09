import fs from 'fs';
import path from 'path';
import { logger } from '../../logger';
import type { Game } from '../../game/core/Game';
import type { Player } from '../../game/core/Player';
import type { Card } from '../../game/core/card/Card';
import { GameChat } from '../../game/core/chat/GameChat';
import { GameCommand } from '../SocketCommands';
import { PromptType } from '../../game/core/gameSteps/PromptInterfaces';

/** How many games' reviews are kept; the oldest go first. */
export const maxAiReviews = 30;

/** One first action an AI player weighed, as its look ahead scored it (see BotBrain.lastReview). */
export interface IAiReviewLine {
    text: string;
    score: number;
    chosen: boolean;
}

/** What an AI player's look ahead found for the action it is about to take: the best first actions and a summary. */
export interface IAiReviewSearch {
    summary: string | null;
    lines: IAiReviewLine[];
}

export function getAiReviewDir(): string {
    return process.env.AI_REVIEW_DIR ?? path.resolve(__dirname, '../../../../../data/ai-review');
}

/**
 * A record of each game with an AI player, kept to look back on how it played (`data/ai-review/<date>-<game id>.txt`):
 * the game log, and between its lines every answer each AI player gave. For each action it took, also what it could
 * see as it chose (its hand, its resources, the damage on each base) and, when it looked ahead, the best first
 * actions it weighed with their scores. It holds nothing the AI player did not see, except that the game log at the
 * end may name cards it never saw.
 */
export class AiReviewLog {
    /** Per game: its file, and how many of its log messages are in it already. */
    private readonly games = new Map<string, { file: string; messagesWritten: number }>();

    public constructor(private readonly dir = getAiReviewDir()) {}

    /**
     * Writes down the answer `bot` is about to give, after the game log written since its last one. `search` is what
     * its look ahead found, when it looked ahead for this answer.
     */
    public recordCommand(game: Game, bot: Player, difficulty: string | undefined, command: string, args: unknown[], search: IAiReviewSearch | null): void {
        try {
            const record = this.recordOf(game);
            const lines = this.newLogLines(game, record);
            const prompt = bot.promptState;
            const answer = this.describeAnswer(game, bot, command, args);
            if (prompt?.promptType === PromptType.ActionWindow) {
                const level = difficulty && !bot.name.toLowerCase().includes(difficulty.toLowerCase()) ? ` (${difficulty})` : '';
                lines.push('', `  >> ${bot.name}${level}, round ${game.roundNumber}: ${answer}`);
                lines.push(`     sees: ${this.describeView(game, bot)}`);
                for (const line of search?.lines ?? []) {
                    lines.push(`     ${line.chosen ? 'chose' : ' also'} ${line.score.toFixed(1).padStart(7)}  ${line.text}`);
                }
                if (search?.summary) {
                    lines.push(`     look ahead: ${search.summary}`);
                }
                lines.push('');
            } else {
                const title = prompt?.menuTitle || prompt?.promptTitle || prompt?.promptType || 'a prompt';
                lines.push(`  >> ${bot.name}: '${title}' -> ${answer}`);
            }
            fs.appendFileSync(record.file, lines.join('\n') + '\n');
        } catch (error) {
            logger.warn(`AiReviewLog: could not record an AI answer: ${error.message}`);
        }
    }

    /** Writes the rest of the game log and the result, once the game is over. */
    public finish(game: Game): void {
        try {
            const record = this.games.get(String(game.id));
            if (!record) {
                return;
            }
            const lines = this.newLogLines(game, record);
            lines.push('', `Result: ${game.winnerNames.length > 0 ? `won by ${game.winnerNames.join(' and ')}` : 'no winner'} in round ${game.roundNumber}`);
            fs.appendFileSync(record.file, lines.join('\n') + '\n');
            this.games.delete(String(game.id));
        } catch (error) {
            logger.warn(`AiReviewLog: could not finish a review: ${error.message}`);
        }
    }

    private recordOf(game: Game): { file: string; messagesWritten: number } {
        const gameId = String(game.id);
        let record = this.games.get(gameId);
        if (record) {
            return record;
        }
        fs.mkdirSync(this.dir, { recursive: true });
        const started = (game.startedAt ?? new Date()).toISOString().replace(/[:.]/g, '-');
        record = { file: path.join(this.dir, `${started}-${gameId}.txt`), messagesWritten: 0 };
        this.games.set(gameId, record);

        const header = game.getPlayers().map((player) => {
            const leaders = player.getAllDeckLeaders().map((leader) => this.titleOf(leader as unknown as Card))
                .join(' + ');
            return `  ${player.name}: ${leaders} / ${this.titleOf(player.base as unknown as Card)}`;
        });
        fs.writeFileSync(record.file, [`Game ${gameId}, started ${(game.startedAt ?? new Date()).toISOString()}`, ...header, ''].join('\n') + '\n');
        this.prune();
        return record;
    }

    /** The game log messages not yet written, as lines. */
    private newLogLines(game: Game, record: { messagesWritten: number }): string[] {
        const messages = game.gameChat.messages;
        const lines: string[] = [];
        for (const entry of messages.slice(record.messagesWritten)) {
            if (!GameChat.isPlayerChatMessage(entry)) {
                lines.push(this.flatten(entry.message).replace(/\s+/g, ' ')
                    .trim());
            }
        }
        record.messagesWritten = messages.length;
        return lines.filter((line) => line.length > 0);
    }

    /** A formatted log message as plain text: the names of the cards and players it mentions. */
    private flatten(part: unknown): string {
        if (part == null) {
            return '';
        }
        if (typeof part === 'string' || typeof part === 'number' || typeof part === 'boolean') {
            return String(part);
        }
        if (Array.isArray(part)) {
            return part.map((item) => this.flatten(item)).join('');
        }
        const object = part as Record<string, unknown>;
        if (object.alert) {
            const alert = object.alert as { type: string; message: unknown };
            return `[${alert.type}] ${this.flatten(alert.message)}`;
        }
        const named = object.name ?? object.title ?? object.label ?? object.text;
        if (typeof named === 'string') {
            return named;
        }
        return object.message ? this.flatten(object.message) : '';
    }

    /** What an AI player can see as it picks an action: its hand, its resources, and the damage on each base. */
    private describeView(game: Game, bot: Player): string {
        const hand = (bot.handZone.cards as Card[]).map((card) => `${this.titleOf(card)} (${this.numberOr(() => (card as unknown as { cost: number }).cost, '?')})`);
        const bases = game.getPlayers().map((player) => {
            const base = player.base as unknown as { damage?: number; getHp?: () => number };
            return `${player === bot ? 'own' : player.name} ${this.numberOr(() => base.damage, '?')}/${this.numberOr(() => base.getHp(), '?')}`;
        });
        const resources = `${bot.readyResourceCount} of ${bot.resources.length} resources ready`;
        return `hand ${hand.length > 0 ? hand.join(', ') : 'empty'}; ${resources}; base damage ${bases.join(', ')}`;
    }

    /** An answer in words: the card clicked (and where it is), or the button pressed. */
    private describeAnswer(game: Game, bot: Player, command: string, args: unknown[]): string {
        const cardText = (uuid: unknown) => {
            const card = game.allCards.find((candidate) => candidate.uuid === uuid) as Card | undefined;
            if (!card) {
                return String(uuid);
            }
            const owner = card.controller === bot ? '' : `${card.controller?.name}'s `;
            return `${owner}${this.titleOf(card)} (${card.zoneName})`;
        };
        if (command === GameCommand.CardClicked) {
            return `click ${cardText(args[0])}`;
        }
        if (command === GameCommand.MenuButton) {
            const button = (bot.promptState?.buttons ?? []).find((candidate) => candidate.arg === args[0]);
            // the second argument is a card for a button on a card, otherwise the id of the prompt
            const forCard = game.allCards.some((card) => card.uuid === args[1]) ? ` on ${cardText(args[1])}` : '';
            return `button '${button?.text ?? String(args[0])}'${forCard}`;
        }
        return `${command} ${args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' ')}`.trim();
    }

    private titleOf(card: Card | undefined): string {
        if (!card) {
            return '?';
        }
        return card.subtitle ? `${card.title}, ${card.subtitle}` : card.title;
    }

    private numberOr(read: () => unknown, fallback: string): string {
        try {
            const value = read();
            return typeof value === 'number' && !Number.isNaN(value) ? String(value) : fallback;
        } catch {
            return fallback;
        }
    }

    /** Keeps the newest {@link maxAiReviews} reviews. */
    private prune(): void {
        const files = fs.readdirSync(this.dir).filter((name) => name.endsWith('.txt'))
            .sort();
        for (const name of files.slice(0, Math.max(0, files.length - maxAiReviews))) {
            fs.rmSync(path.join(this.dir, name), { force: true });
        }
    }
}

let sharedLog: AiReviewLog | null = null;

/** The review log, or null where games are not recorded: in tests and AI self-play, unless `AI_REVIEW=true`. */
export function getAiReviewLog(): AiReviewLog | null {
    const offByDefault = process.env.NODE_ENV === 'test' || process.env.BOT_AUTOPLAY_HUMANS === 'true';
    if (process.env.AI_REVIEW === 'false' || (offByDefault && process.env.AI_REVIEW !== 'true')) {
        return null;
    }
    sharedLog ??= new AiReviewLog();
    return sharedLog;
}
