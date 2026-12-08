import type Socket from '../../socket';
import type { User } from '../../utils/user/User';
import { AnonymousUser } from '../../utils/user/User';
import type { BotDifficulty } from './BotBrain';

/** The account of an AI-controlled seat: an anonymous user that never connects from a client. */
export class BotUser extends AnonymousUser {
    public readonly difficulty: BotDifficulty;

    public constructor(id: string, username: string, difficulty: BotDifficulty) {
        super(id, username, false);
        this.difficulty = difficulty;
    }
}

/**
 * Stands in for the socket of an AI-controlled seat, so the lobby can treat that seat like any other player. Nothing
 * is sent anywhere: a game state "sent" to it calls `onGameState`, which is how the bot learns it may have to act.
 */
export class BotSocket {
    public readonly socket: { connected: boolean; id: string; data: Record<string, unknown> };
    public user: User;

    private readonly onGameState: () => void;

    public constructor(user: User, onGameState: () => void) {
        this.user = user;
        this.socket = { connected: true, id: `bot-socket-${user.getId()}`, data: { user } };
        this.onGameState = onGameState;
    }

    public get id(): string {
        return this.socket.id;
    }

    public registerEvent(): void {
        // a bot sends no socket events
    }

    public eventContainsListener(): boolean {
        return false;
    }

    public removeEventsListeners(): void {
        // nothing is registered
    }

    public send(message: string): void {
        if (message === 'gamestate') {
            this.onGameState();
        }
    }

    public disconnect(): void {
        // a bot never disconnects
    }

    public on(): this {
        return this;
    }

    public emit(): boolean {
        return false;
    }

    /** This object typed as the socket wrapper the lobby holds for each player. */
    public asSocket(): Socket {
        return this as unknown as Socket;
    }
}
