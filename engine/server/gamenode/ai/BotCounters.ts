import type { Game } from '../../game/core/Game';
import type { Player } from '../../game/core/Player';
import type { Card } from '../../game/core/card/Card';
import { KeywordName } from '../../game/core/Constants';
import { BotEvaluator } from './BotEvaluator';

/** The action window buttons that take a Twin Suns counter. */
export enum CounterButton {
    Initiative = 'claimInitiative',
    Blast = 'claimBlast',
    Plan = 'claimPlan',
}

/**
 * What the Twin Suns counters are worth to a player, and which one to take.
 *
 * The initiative decides the next round's turn order: its holder acts first, then the others clockwise. Acting before
 * a player matters as far as one of you can strike first: defeat a unit of the other's before it attacks. So the
 * initiative is worth, to each player, what the turn order it gives wins or loses them against each opponent, as the
 * boards stand (every unit ready again next round). A board with nothing to strike first with is worth a little anyway.
 *
 * Taking a counter ends the player's round, and the counters they leave go to the players still acting. So a counter is
 * compared with the others by what it gains the player and by what the counters they leave cost them in someone else's
 * hands: an opponent's Blast hits their base, an opponent's initiative may put them last.
 *
 * It reads only what the player can see: the boards, the bases, their own hand and deck (not the order of the deck).
 */
export class BotCounters {
    /** What acting before an opponent is worth with nothing to strike first with: getting to play first. */
    private static readonly orderBaseline = 1.5;

    /** The part of a first strike that is counted: the opponent may have a card in hand that changes it. */
    private static readonly firstStrikeWeight = 0.7;

    /** What an attack is worth that the attacker does not survive, as a part of one it does. */
    private static readonly tradeWeight = 0.6;

    /** What an opponent's Plan counter costs the player, at most (spread over the opponents, as in BotEvaluator). */
    private static readonly opponentPlanWorth = 1.4;

    /** At least how much more the initiative must be worth than the best action, for a player to take it at once. */
    private static readonly claimNowMargin = 1.5;
    private static readonly claimNowMinimum = 3.5;

    private readonly reader: BotEvaluator;

    public constructor(reader: BotEvaluator) {
        this.reader = reader;
    }

    // ---------------------------------------------------------------------------------------------------- turn order

    /** What the next round's turn order is worth to `player` when `holder` has the initiative. */
    public turnOrderValue(game: Game, player: Player, holder: Player): number {
        const order = game.getPlayersInSeatOrderFrom(holder).filter((candidate) => !candidate.eliminated);
        const position = order.indexOf(player);
        if (position < 0) {
            return 0;
        }

        let value = 0;
        for (let other = 0; other < order.length; other++) {
            if (other !== position) {
                const stake = this.orderStake(player, order[other]);
                value += position < other ? stake / 2 : -stake / 2;
            }
        }
        return value;
    }

    /** How much changes between two players when one of them acts before the other instead of after. */
    private orderStake(one: Player, other: Player): number {
        return BotCounters.orderBaseline + (BotCounters.firstStrikeWeight * (this.firstStrike(one, other) + this.firstStrike(other, one)));
    }

    /**
     * What `striker`, acting before `victim`, takes away from them: the attack of the best unit of theirs that one of
     * `striker`'s units can defeat in one attack, before it attacks itself. Every unit counts as ready (as it will be
     * next round), and a Sentinel has to be attacked first.
     */
    private firstStrike(striker: Player, victim: Player): number {
        const victimUnits = victim.getArenaUnits() as unknown as Card[];
        let best = 0;
        for (const attacker of striker.getArenaUnits() as unknown as Card[]) {
            const power = this.reader.powerOf(attacker);
            if (power <= 0) {
                continue;
            }
            const inArena = victimUnits.filter((unit) => unit.zoneName === attacker.zoneName);
            const sentinels = inArena.filter((unit) => this.reader.hasKeyword(unit, KeywordName.Sentinel));
            const targets = sentinels.length > 0 && !this.reader.hasKeyword(attacker, KeywordName.Saboteur) ? sentinels : inArena;

            for (const target of targets) {
                if (this.reader.shieldCount(target) > 0 || power < this.reader.remainingHpOf(target)) {
                    continue;
                }
                const survives = this.reader.shieldCount(attacker) > 0 || this.reader.powerOf(target) < this.reader.remainingHpOf(attacker);
                best = Math.max(best, this.reader.powerOf(target) * (survives ? 1 : BotCounters.tradeWeight));
            }
        }
        return best;
    }

    // ---------------------------------------------------------------------------------------------------- the choice

    /**
     * What taking each of the `available` counters now comes to for `player`, against the others: what it gains them,
     * plus what the counters they leave are expected to cost them in the hands of the players still acting.
     */
    public counterTotals(game: Game, player: Player, available: CounterButton[]): Map<CounterButton, number> {
        const takers = this.playersStillActing(game, player);

        // the players still acting take the counters left, one each, as far as there are enough of them
        const share = available.length > 1 ? Math.min(1, takers.length / (available.length - 1)) : 0;

        const totals = new Map<CounterButton, number>();
        for (const counter of available) {
            let total = this.gainOf(game, player, counter);
            for (const left of available) {
                if (left !== counter) {
                    total += this.leftValue(game, player, left, takers, share);
                }
            }
            totals.set(counter, total);
        }
        return totals;
    }

    /** The counter for `player` to take now, of the `available` ones; null when there is none. */
    public bestCounter(game: Game, player: Player, available: CounterButton[]): CounterButton | null {
        let best: CounterButton | null = null;
        let bestTotal = -Infinity;
        for (const [counter, total] of this.counterTotals(game, player, available)) {
            if (total > bestTotal) {
                best = counter;
                bestTotal = total;
            }
        }
        return best;
    }

    /**
     * Whether `player` should take the initiative now, giving up the rest of their round, rather than make an action
     * worth `bestActionScore`: it is the counter they would take anyway, someone else could take it before their next
     * action, and what it changes is clearly worth more than the action.
     */
    public claimsInitiativeNow(game: Game, player: Player, available: CounterButton[], bestActionScore: number): boolean {
        if (!available.includes(CounterButton.Initiative) || this.bestCounter(game, player, available) !== CounterButton.Initiative) {
            return false;
        }
        const takers = this.playersStillActing(game, player);
        if (takers.length === 0) {
            return false;
        }
        const swing = this.gainOf(game, player, CounterButton.Initiative) - this.leftValue(game, player, CounterButton.Initiative, takers, 1);
        return swing >= BotCounters.claimNowMinimum && swing >= bestActionScore + BotCounters.claimNowMargin;
    }

    private playersStillActing(game: Game, player: Player): Player[] {
        return game.getPlayers().filter((other) => other !== player && !other.eliminated && other.passedActionPhase !== true);
    }

    /** What taking `counter` gives `player`. */
    private gainOf(game: Game, player: Player, counter: CounterButton): number {
        switch (counter) {
            case CounterButton.Initiative:
                return this.turnOrderValue(game, player, player);
            case CounterButton.Blast:
                return this.blastGain(game, player);
            case CounterButton.Plan:
                return BotEvaluator.planBonus(player) + this.planHandGain(player);
            default:
                return 0;
        }
    }

    /**
     * What `counter`, left to the players still acting (`takers`), is expected to be worth to `player`: with `share`
     * the chance that one of them takes it. An initiative nobody takes stays with whoever has it.
     */
    private leftValue(game: Game, player: Player, counter: CounterButton, takers: Player[], share: number): number {
        switch (counter) {
            case CounterButton.Initiative: {
                const current = game.initiativePlayer;
                const stays = current ? this.turnOrderValue(game, player, current) : 0;
                if (takers.length === 0) {
                    return stays;
                }
                const taken = takers.reduce((total, taker) => total + this.turnOrderValue(game, player, taker), 0) / takers.length;
                return (share * taken) + ((1 - share) * stays);
            }
            case CounterButton.Blast:
                return -share * this.blastHarm(game, player);
            case CounterButton.Plan: {
                const opponents = game.getPlayers().filter((other) => other !== player && !other.eliminated).length;
                return opponents > 0 ? -share * BotCounters.opponentPlanWorth / Math.sqrt(opponents) : 0;
            }
            default:
                return 0;
        }
    }

    /**
     * The Blast counter: 1 damage to each opponent's base, worth what a point of lead is (see BotEvaluator). If it
     * defeats a base the game ends with this phase, which is a win only for whoever then has the most HP.
     */
    private blastGain(game: Game, player: Player): number {
        const opponents = game.getPlayers().filter((other) => other !== player && !other.eliminated);
        if (opponents.length === 0) {
            return 0;
        }
        const myHp = this.hpOf(player);
        const theirHps = opponents.map((opponent) => this.hpOf(opponent));
        if (theirHps.some((hp) => hp <= 1)) {
            const highestAfter = Math.max(...theirHps.map((hp) => hp - 1));
            if (myHp > highestAfter) {
                return 50;
            }
            return myHp === highestAfter ? 5 : -50;
        }
        return BotEvaluator.urgencyAt(Math.min(myHp, ...theirHps));
    }

    /** What an opponent's Blast costs `player`: 1 damage, on their base but not on the one who blasts. */
    private blastHarm(game: Game, player: Player): number {
        const myHp = this.hpOf(player);
        if (myHp <= 1) {
            return 60;
        }
        const lowest = Math.min(myHp, ...game.getPlayers().filter((other) => !other.eliminated)
            .map((other) => this.hpOf(other)));
        return (0.5 * BotEvaluator.urgencyAt(lowest)) + (0.5 * (1 + (8 / (myHp + 2))));
    }

    /**
     * How much better the Plan counter is expected to leave `player`'s hand: a card drawn, and the worst card of the
     * hand put on the bottom of the deck. Judged by what is left in the deck, not by its order.
     */
    private planHandGain(player: Player): number {
        const hand = player.handZone.cards as Card[];
        const deck = (player.drawDeck as unknown as Card[]).slice(0, 40);
        if (hand.length === 0 || deck.length === 0) {
            return 0;
        }
        const resources = player.resources.length;
        const worst = Math.min(...hand.map((card) => this.reader.handCardWorth(card, resources)));
        const gains = deck.map((card) => Math.max(0, this.reader.handCardWorth(card, resources) - worst));
        return gains.reduce((total, gain) => total + gain, 0) / gains.length;
    }

    private hpOf(player: Player): number {
        return Math.max(0, this.reader.remainingHpOf(player.base as unknown as Card));
    }
}
