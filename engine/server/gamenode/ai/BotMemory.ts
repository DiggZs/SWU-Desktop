import type { Game } from '../../game/core/Game';
import type { Player } from '../../game/core/Player';
import type { Card } from '../../game/core/card/Card';
import { EventName, ZoneName } from '../../game/core/Constants';
import { formatRules } from '../../utils/deck/SwuSetData';

/** The zones whose cards every player can see. */
const publicZones = new Set<string>([ZoneName.GroundArena, ZoneName.SpaceArena, ZoneName.Discard, ZoneName.Capture]);

/**
 * How many copies of one card a deck holds where the format's own rules set no limit. The formats that set one say
 * so themselves: three, but one in Twin Suns and 1v1 Twin Suns, where every card of a deck is different.
 */
const copyLimit = 3;

/**
 * What one AI player has seen of the other players' cards during a game: every card that has been in play or in a
 * discard pile, and every card that was revealed to it. It never reads a hand, a deck or a resource row; it is told
 * what is on the table ({@link observe}) and listens for cards being revealed.
 *
 * From that it answers two questions about a card it cannot see now: whether it knows that very card (one that was
 * returned to a hand after being played, say), and which cards a player has probably got more copies of.
 */
export class BotMemory {
    private game: Game | null = null;
    private meId: string | null = null;
    private readonly seen = new Set<string>();

    private readonly onRevealed = (event: { cards?: Card[] }) => this.note(event?.cards);
    private readonly onLookedAt = (event: { cards?: Card[]; context?: { player?: Player } }) => {
        if (event?.context?.player?.id === this.meId) {
            this.note(event.cards);
        }
    };

    /** Takes in what is on the table of `game` now. Call it whenever the game has moved on. */
    public observe(game: Game, me: Player): void {
        if (this.game !== game || this.meId !== me.id) {
            this.forget();
            this.game = game;
            this.meId = me.id;
            game.on(EventName.OnCardRevealed, this.onRevealed);
            game.on(EventName.OnLookAtCard, this.onLookedAt);
        }

        for (const card of game.allCards as Card[]) {
            try {
                if (publicZones.has(card.zoneName) && card.owner !== me && BotMemory.isDeckCard(card)) {
                    this.seen.add(card.uuid);
                }
            } catch {
                // a card that cannot say where it is tells us nothing
            }
        }
    }

    /** Drops everything, at the end of a game. */
    public forget(): void {
        this.game?.off(EventName.OnCardRevealed, this.onRevealed);
        this.game?.off(EventName.OnLookAtCard, this.onLookedAt);
        this.game = null;
        this.meId = null;
        this.seen.clear();
    }

    /** Whether this very card has been seen, wherever it is now. */
    public hasSeen(card: Card): boolean {
        return this.seen.has(card.uuid);
    }

    /**
     * The cards `player` probably still has unseen copies of, by name: for every card of theirs that has been seen,
     * the copies a deck could hold beyond the ones seen. None in Twin Suns or 1v1 Twin Suns, where a deck holds one
     * copy of a card.
     */
    public likelyUnseenCopies(player: Player): string[] {
        const limit = (this.game ? formatRules.get(this.game.format)?.maxCardCopies : undefined) ?? copyLimit;
        const seenCopies = new Map<string, number>();
        for (const card of (this.game?.allCards ?? []) as Card[]) {
            if (this.seen.has(card.uuid) && card.owner === player) {
                seenCopies.set(card.internalName, (seenCopies.get(card.internalName) ?? 0) + 1);
            }
        }

        const names: string[] = [];
        for (const [name, count] of seenCopies) {
            for (let copy = count; copy < limit; copy++) {
                names.push(name);
            }
        }
        return names;
    }

    private note(cards: Card[] | undefined): void {
        const me = this.meId != null ? this.game?.getPlayerById(this.meId) : null;
        for (const card of cards ?? []) {
            try {
                if (card.owner !== me && BotMemory.isDeckCard(card)) {
                    this.seen.add(card.uuid);
                }
            } catch {
                // not a card we can remember
            }
        }
    }

    /** A card that comes from a deck: not a leader, a base or a token. */
    private static isDeckCard(card: Card): boolean {
        return !card.isLeader() && !card.isBase() && !card.isToken();
    }
}
