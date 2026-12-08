import { PhaseName } from './Constants';
import type { Game } from './Game';
import type { Player } from './Player';

/**
 * One player's action in the action phase, as the stretch of the game log it wrote: messages `start` up to (not
 * including) `end`, which are indices into the game's whole message list, as clients number them.
 */
export interface IActionSummary {
    playerId: string;
    round: number;
    start: number;
    end: number;
}

/** What clients are sent: each player's most recent finished action, and whose action is under way. */
export interface IActionLogState {
    actions: IActionSummary[];
    currentPlayerId?: string;
}

/**
 * Keeps, for each player, where in the game log their most recent action is, so that a client can show what each player
 * (an AI above all) did on their last turn, and the lobby can tell whether the previous action was an AI's. An action
 * runs from the start of its action window until the next one is about to start, so the triggers and reactions it set
 * off count as part of it.
 *
 * It lives outside the game's snapshots: a rollback forgets every finished action rather than show undone ones.
 */
export class ActionLog {
    private current: { playerId: string; round: number; start: number } | null = null;
    private readonly lastByPlayer = new Map<string, IActionSummary>();
    private latestFinished: IActionSummary | null = null;

    public constructor(private readonly game: Game) {}

    /** Starts recording `player`'s action from the next message on (finishing any action still open). */
    public begin(player: Player): void {
        this.finish();
        this.current = { playerId: player.id, round: this.game.roundNumber, start: this.game.messages.length };
    }

    /** Ends the action under way, if there is one. */
    public finish(): void {
        if (!this.current) {
            return;
        }
        const summary: IActionSummary = { ...this.current, end: this.game.messages.length };
        this.current = null;
        this.lastByPlayer.set(summary.playerId, summary);
        this.latestFinished = summary;
    }

    /** The id of the player whose action is under way, and where it started; null between actions. */
    public get currentAction(): { playerId: string; round: number; start: number } | null {
        return this.current;
    }

    /** The action that finished last, whoever took it. */
    public get latest(): IActionSummary | null {
        return this.latestFinished;
    }

    /** After a rollback: the undone actions are forgotten, and an action window being played again starts afresh. */
    public resetForRollback(): void {
        this.lastByPlayer.clear();
        this.latestFinished = null;
        this.current = null;
        const active = this.game.actionPhaseActivePlayer;
        if (this.game.currentPhase === PhaseName.Action && active) {
            this.current = { playerId: active.id, round: this.game.roundNumber, start: this.game.messages.length };
        }
    }

    public getState(): IActionLogState | undefined {
        if (this.lastByPlayer.size === 0 && !this.current) {
            return undefined;
        }
        return {
            actions: [...this.lastByPlayer.values()].sort((a, b) => a.start - b.start),
            currentPlayerId: this.current?.playerId,
        };
    }
}
