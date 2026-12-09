import type { Game } from '../../game/core/Game';
import type { Player } from '../../game/core/Player';
import type { Card } from '../../game/core/card/Card';
import { KeywordName, PhaseName } from '../../game/core/Constants';
import { BotCredits } from './BotCredits';
import { BotDiscard } from './BotDiscard';
import { BotCounters } from './BotCounters';
import { BotUpgrades } from './BotUpgrades';
import { BotRemoval } from './BotRemoval';
import type { IRemovalProfile } from './BotRemoval';

/**
 * Scores a position for one player: how much better off they are than their opponents, in rough "points" where one
 * point is about one damage on a base. It reads only what the player looking at the position can see: their own hand
 * (and in Doubles their teammate's), but only the size of an opponent's.
 *
 * What "better off" means depends on how the game is won:
 * - Two players: defeat the other base.
 * - Doubles: defeat both bases of the other team. A base with no HP left stays in the game, so what a team has left is
 *   the HP of its two bases together, and everything else is counted by team as well.
 * - Twin Suns: as soon as one player is eliminated the game ends with the phase, and whoever then has the most HP
 *   left on their base wins. So what counts is a player's lead in HP over the others, more and more as any base
 *   gets close to falling, and not being the one that falls.
 */
export class BotEvaluator {
    /** The score of a won game; a lost one scores the negative. */
    public static readonly win = 100000;

    /** What a Twin Suns win shared with another player (a tie in HP) is worth, as a part of a win. */
    private static readonly sharedWin = 0.4;

    private readonly counters = new BotCounters(this);

    /**
     * The score of the position for `me`. `viewer` is the player through whose eyes the table is read (whose hand is
     * known): `me` itself, or the AI player working out what the position is worth to somebody else.
     */
    public evaluate(game: Game, me: Player, viewer: Player = me): number {
        if (game.isEnded) {
            return this.endedValue(game, me);
        }
        if (me.eliminated) {
            return -BotEvaluator.win;
        }
        if (game.isDoubles) {
            return this.doublesValue(game, me, viewer);
        }
        if (game.isMultiplayer) {
            return this.freeForAllValue(game, me, viewer);
        }

        let score = 0;
        for (const player of game.getPlayers()) {
            if (player.eliminated) {
                continue;
            }
            const side = this.sideValue(game, player, this.seesHand(viewer, player));
            score += player === me ? side : -side;
        }

        // the initiative for the next round, once it is settled
        const holder = this.nextRoundFirstPlayer(game);
        if (holder) {
            score += holder === me ? 2 : -2;
        }
        return score;
    }

    /**
     * Who goes first next round, once that is settled: during the action phase, whoever has taken the initiative (if
     * anybody has); once the phase is over, whoever has it then. The end of the action phase puts the initiative counter
     * back on its "available" side (and the Twin Suns counters in the centre), so whether it was taken no longer says
     * anything there: the player who has it is the one who goes first.
     */
    private nextRoundFirstPlayer(game: Game): Player | null {
        if (game.currentPhase === PhaseName.Action) {
            return game.isInitiativeClaimed ? game.initiativePlayer : null;
        }
        return game.initiativePlayer ?? null;
    }

    /**
     * The score of the position for every player, in seat order, as `viewer` can judge them: the same numbers as
     * {@link evaluate} gives one by one, without counting everybody's cards once for each of them.
     */
    public evaluateAll(game: Game, viewer: Player): number[] {
        const players = game.getPlayers();
        if (game.isEnded || game.isDoubles || !game.isMultiplayer) {
            return players.map((player) => this.evaluate(game, player, viewer));
        }

        const material = new Map<Player, number>();
        for (const player of players) {
            if (!player.eliminated) {
                material.set(player, this.materialValue(game, player, this.seesHand(viewer, player)) + this.counterValue(game, player));
            }
        }
        return players.map((player) => (player.eliminated ? -BotEvaluator.win : this.freeForAllValue(game, player, viewer, material)));
    }

    /** A finished game: won, lost, drawn, or (Twin Suns) won together with another player. */
    private endedValue(game: Game, me: Player): number {
        const winners = game.winnerNames;
        const players = game.getPlayers();
        if (winners.length === 0 || winners.length >= players.length) {
            return 0;
        }
        if (!winners.includes(me.name)) {
            return -BotEvaluator.win;
        }
        return winners.length === 1 || game.isDoubles ? BotEvaluator.win : BotEvaluator.win * BotEvaluator.sharedWin;
    }

    private seesHand(viewer: Player, player: Player): boolean {
        return player === viewer || player.isTeammateOf(viewer);
    }

    // ------------------------------------------------------------------------------------------------------ Doubles

    /** Doubles: one team's board, cards and bases against the other's. */
    private doublesValue(game: Game, me: Player, viewer: Player): number {
        const mine = me.team;
        const theirs = game.getPlayers().filter((player) => !mine.includes(player));

        let score = this.teamValue(game, mine, theirs, viewer) - this.teamValue(game, theirs, mine, viewer);
        const holder = this.nextRoundFirstPlayer(game);
        if (holder) {
            score += mine.includes(holder) ? 2 : -2;
        }
        return score;
    }

    private teamValue(game: Game, team: Player[], enemies: Player[], viewer: Player): number {
        let value = 0;
        let readyDamage = 0;
        for (const player of team) {
            value += this.materialValue(game, player, this.seesHand(viewer, player));
            if (this.isStillActing(game, player)) {
                // the other team's Sentinels guard both of its players
                readyDamage += this.readyDamageOf(player, enemies, true);
            }
        }

        // a team is beaten when both bases are down, and damage past the last HP of one base is lost: what it has
        // left is the two together
        value += this.baseHpValue(this.teamHpOf(team));
        if (readyDamage > 0) {
            const remaining = this.teamHpOf(enemies);
            value += 0.85 * (this.baseHpValue(remaining) - this.baseHpValue(Math.max(0, remaining - readyDamage)));
        }
        return value;
    }

    private teamHpOf(team: Player[]): number {
        return team.reduce((total, player) => total + this.hpOf(player), 0);
    }

    // ---------------------------------------------------------------------------------------------------- Twin Suns

    /**
     * Three or four players, each for themself. In Twin Suns the first elimination ends the game with the phase and the
     * most HP left wins, so the score is the player's HP lead, weighted by how near the end is, on top of what they have
     * on the table compared with the others.
     */
    private freeForAllValue(game: Game, me: Player, viewer: Player, knownMaterial: Map<Player, number> | null = null): number {
        const materialOf = (player: Player) => knownMaterial?.get(player) ??
          (this.materialValue(game, player, this.seesHand(viewer, player)) + this.counterValue(game, player));

        const others = game.getPlayers().filter((player) => player !== me && !player.eliminated);
        if (others.length === 0) {
            return BotEvaluator.win;
        }

        const myHp = this.hpOf(me);
        const otherHps = others.map((player) => this.hpOf(player));
        const highestOther = Math.max(...otherHps);
        const lowest = Math.min(myHp, ...otherHps);

        // how soon a base may fall: every HP of lead counts for more as that comes closer
        const urgency = game.isCounterFormat ? BotEvaluator.urgencyAt(lowest) : 1;

        const myDamage = this.isStillActing(game, me) ? this.readyDamageOf(me, others, false) : 0;
        const theirDamage = Math.max(0, ...others.map((player) => (this.isStillActing(game, player) ? this.readyDamageOf(player, [me], false) : 0)));

        if (game.isCounterFormat && game.endsAtEndOfPhase) {
            // somebody is out: the game is decided by the bases as they stand when this phase ends, and by the attacks
            // that can still be made before then
            const projected = (myHp - highestOther) + (0.6 * myDamage) - (0.6 * theirDamage);
            return (Math.max(-1, Math.min(1, projected / 4)) * BotEvaluator.win * 0.5) + (projected * 200);
        }

        // the leader is the one to catch, but HP taken off anybody else counts for something too
        const meanOther = otherHps.reduce((total, hp) => total + hp, 0) / otherHps.length;
        const lead = myHp - ((0.7 * highestOther) + (0.3 * meanOther));

        // a unit lost in a fight between two players is a gain for the players who stayed out of it
        const othersWeight = 1 / Math.sqrt(others.length);
        let score = materialOf(me);
        for (const player of others) {
            score -= othersWeight * materialOf(player);
        }

        score += urgency * lead;
        score += 0.5 * this.baseHpValue(myHp);
        score += 0.6 * urgency * (myDamage - (othersWeight * theirDamage));

        // Twin Suns: where the player stands in the next round's turn order, once that is settled
        const holder = this.nextRoundFirstPlayer(game);
        if (game.isCounterFormat && holder) {
            score += this.counters.turnOrderValue(game, me, holder);
        }
        return score;
    }

    /** How soon a Twin Suns base may fall, with `lowestHp` left on the lowest: every HP of lead counts for more as that comes closer. */
    public static urgencyAt(lowestHp: number): number {
        return 1 + (20 / (lowestHp + 3));
    }

    /**
     * What the counter a player has taken this round is worth to them (the Blast counter's damage is on the bases
     * already). In Twin Suns the initiative is not counted here but by the turn order it gives (see freeForAllValue).
     */
    private counterValue(game: Game, player: Player): number {
        let value = 0;
        if (!game.isCounterFormat && this.nextRoundFirstPlayer(game) === player) {
            value += 2;
        }
        if (game.isCounterFormat && game.isPlanCounterClaimed && game.planCounterClaimedByPlayer === player) {
            value += BotEvaluator.planBonus(player);
        }
        return value;
    }

    /** The Plan counter, apart from the better hand it leaves: a card drawn and the worst card of the hand put back. */
    public static planBonus(player: Player): number {
        const handSize = player.handZone.cards.length;
        if (handSize === 0) {
            // the card drawn is the one that goes back
            return 0;
        }
        return handSize <= 3 ? 2.2 : 1.4;
    }

    // ---------------------------------------------------------------------------------------------------- one player

    private isStillActing(game: Game, player: Player): boolean {
        return game.currentPhase === PhaseName.Action && player.passedActionPhase !== true && !player.eliminated;
    }

    private hpOf(player: Player): number {
        return Math.max(0, this.remainingHpOf(player.base as unknown as Card));
    }

    /** What one player has going for them in a two-player game: board, cards, resources, and the HP left on their base. */
    private sideValue(game: Game, player: Player, seesHand: boolean): number {
        let value = this.materialValue(game, player, seesHand);
        if (this.isStillActing(game, player)) {
            value += this.pendingAttackValue(player);
        }
        return value + this.baseValue(player.base as unknown as Card);
    }

    /** What a player has apart from their base: units, cards, resources, tokens, leaders still to come. */
    private materialValue(game: Game, player: Player, seesHand: boolean): number {
        const stillActing = this.isStillActing(game, player);
        let value = 0;

        for (const unit of player.getArenaUnits() as unknown as Card[]) {
            value += this.unitWorth(unit);
        }

        const resourceCount = this.numberFrom(() => player.resources.length, 0);
        if (seesHand) {
            for (const card of player.handZone.cards as Card[]) {
                value += this.handCardWorth(card, resourceCount);
            }
        } else {
            value += player.handZone.cards.length * 1.6;
        }

        // a card that can still be played from the discard pile this phase (Kylo's TIE Silencer) is as good as one in hand
        if (stillActing) {
            for (const card of BotDiscard.playableNow(game, player)) {
                value += this.handCardWorth(card, resourceCount);
            }
        }

        value += resourceCount * 1.5;
        if (stillActing) {
            value += this.numberFrom(() => player.readyResourceCount, 0) * 0.2;
        }

        // a Credit token is worth more than a ready resource (it carries over), unless an opponent's card can take it
        value += this.numberFrom(() => BotCredits.worthOfCredits(player, seesHand), 0);
        if ((player as unknown as { hasTheForce?: boolean }).hasTheForce === true) {
            value += 0.8;
        }

        // a leader that has not been deployed yet is a unit still to come
        for (const leader of player.getAllDeckLeaders() as unknown as Card[]) {
            if (!this.isInPlay(leader)) {
                value += this.isExhausted(leader) ? 0.5 : 1;
            }
        }

        // running out of cards costs damage every time a card cannot be drawn
        const deckSize = this.numberFrom(() => player.drawDeck.length, 10);
        if (deckSize < 3) {
            value -= (3 - deckSize) * 3;
        }
        return value;
    }

    /**
     * About how much damage a player's ready units would do to enemy bases if they all attacked one. A Sentinel in
     * the way takes most of an attack instead: with `sharedSentinels` (Doubles) any enemy's Sentinel guards them all,
     * otherwise the attacker goes for an enemy who has none in that arena, if there is one.
     */
    private readyDamageOf(player: Player, enemies: Player[], sharedSentinels: boolean): number {
        const targets = enemies.filter((enemy) => !enemy.eliminated);
        if (targets.length === 0) {
            return 0;
        }

        const sentinelArenasOf = (enemy: Player) => new Set((enemy.getArenaUnits() as unknown as Card[])
            .filter((unit) => this.hasKeyword(unit, KeywordName.Sentinel))
            .map((unit) => unit.zoneName));
        const sentinelArenas = targets.map(sentinelArenasOf);

        let damage = 0;
        for (const unit of player.getArenaUnits() as unknown as Card[]) {
            if (this.isExhausted(unit)) {
                continue;
            }
            const guarded = sharedSentinels
                ? sentinelArenas.some((arenas) => arenas.has(unit.zoneName))
                : sentinelArenas.every((arenas) => arenas.has(unit.zoneName));
            const blocked = guarded && !this.hasKeyword(unit, KeywordName.Saboteur);
            damage += this.powerOf(unit) * (blocked ? 0.4 : 1);
        }
        return damage;
    }

    /**
     * What the attacks a player has still to make this round are worth: about what their ready units would do to the
     * enemy base. Counting it keeps a position from looking better just because the search stopped before those
     * attacks were made, and makes ending the round with units still ready cost what it should.
     */
    private pendingAttackValue(player: Player): number {
        const enemies = (player.opponents as Player[]).filter((opponent) => !opponent.eliminated);
        if (enemies.length === 0) {
            return 0;
        }

        const damage = this.readyDamageOf(player, enemies, true);
        if (damage <= 0) {
            return 0;
        }

        const target = enemies.reduce((weakest, enemy) => (this.remainingHpOf(enemy.base as unknown as Card) < this.remainingHpOf(weakest.base as unknown as Card) ? enemy : weakest));
        const remaining = Math.max(0, this.remainingHpOf(target.base as unknown as Card));
        return 0.85 * (this.baseHpValue(remaining) - this.baseHpValue(Math.max(0, remaining - damage)));
    }

    /**
     * What `me` stands to lose by leaving its attacks until later, in the position at the end of its action: each of its
     * ready units may be taken off the table by an opponent who still has an action to come, before it gets to attack.
     * Nothing, once every opponent has ended their round: then the attacks are certain, and the order they are made in
     * is free. The risk to a unit comes from:
     * - the board: an enemy ready unit in its arena that would defeat it in an attack (a Shield stops that, and so does
     *   a friendly Sentinel in the way);
     * - with `removal` (Hard, which knows the deck lists): the chance that the opponent's hand holds removal that would
     *   take it off and that they have the resources ready to play (see {@link BotRemoval.chanceOfRemoval}).
     * What is at stake is the damage the unit's attack would do to the enemy base: the unit itself may be lost either
     * way, but an attack made now is damage done.
     */
    public exposedAttackValue(game: Game, me: Player, removal: ReadonlyMap<string, IRemovalProfile> | null): number {
        if (!this.isStillActing(game, me)) {
            return 0;
        }
        const threats = (me.opponents as Player[]).filter((opponent) => this.isStillActing(game, opponent));
        if (threats.length === 0) {
            return 0;
        }
        const enemies = (me.opponents as Player[]).filter((opponent) => !opponent.eliminated);
        const remaining = Math.max(0, Math.min(...enemies.map((enemy) => this.remainingHpOf(enemy.base as unknown as Card))));

        let exposed = 0;
        for (const unit of me.getArenaUnits() as unknown as Card[]) {
            const power = this.powerOf(unit);
            if (this.isExhausted(unit) || power <= 0) {
                continue;
            }
            let survives = 1;
            for (const opponent of threats) {
                survives *= 1 - this.boardThreatTo(unit, me, opponent);
                const profile = removal?.get(opponent.id);
                if (profile) {
                    const chance = BotRemoval.chanceOfRemoval(
                        profile, this.remainingHpOf(unit), this.isLeaderUnit(unit), this.shieldCount(unit) > 0,
                        this.numberFrom(() => opponent.readyResourceCount, 0), this.numberFrom(() => opponent.handZone.cards.length, 0)
                    );
                    survives *= 1 - (BotEvaluator.removalUseChance * chance);
                }
            }
            exposed += (1 - survives) * (this.baseHpValue(remaining) - this.baseHpValue(Math.max(0, remaining - power)));
        }
        return exposed;
    }

    /** How likely an opponent who can defeat a unit in an attack is to do so before it attacks: they have other targets too. */
    private static readonly boardKillChance = 0.5;

    /** How likely an opponent holding removal that fits a unit is to spend it on that unit before it attacks. */
    private static readonly removalUseChance = 0.7;

    /** The chance that `opponent` defeats `unit` with an attack of one of their ready units before it attacks (see {@link exposedAttackValue}). */
    private boardThreatTo(unit: Card, me: Player, opponent: Player): number {
        if (this.shieldCount(unit) > 0) {
            return 0;
        }
        const arena = unit.zoneName;
        const guarded = (me.team as Player[]).some((member) => (member.getArenaUnits() as unknown as Card[])
            .some((other) => other !== unit && other.zoneName === arena && this.hasKeyword(other, KeywordName.Sentinel)));
        const hpLeft = this.remainingHpOf(unit);
        const canDefeat = (opponent.getArenaUnits() as unknown as Card[]).some((enemy) => enemy.zoneName === arena &&
          !this.isExhausted(enemy) &&
          (!guarded || this.hasKeyword(enemy, KeywordName.Saboteur)) &&
          this.powerOf(enemy) >= hpLeft);
        return canDefeat ? BotEvaluator.boardKillChance : 0;
    }

    /**
     * What the HP left on a base is worth. The last few are worth much more than the first: 10 damage on a full base
     * is a setback, 10 damage on a base with 12 left is nearly the game.
     */
    private baseValue(base: Card): number {
        return this.baseHpValue(Math.max(0, this.remainingHpOf(base)));
    }

    private baseHpValue(remaining: number): number {
        let value = 0;
        for (let hp = 1; hp <= remaining; hp++) {
            value += 1 + (8 / (hp + 2));
        }

        // a fraction of an HP, from an attack that may not get through
        const whole = Math.floor(remaining);
        return value + ((remaining - whole) * (1 + (8 / (whole + 3))));
    }

    /** What a unit in play is worth to its controller. */
    public unitWorth(unit: Card): number {
        let worth = (this.powerOf(unit) * 1.1) + (this.remainingHpOf(unit) * 0.9) + (this.costOf(unit) * 0.25);
        if (this.isLeaderUnit(unit)) {
            worth += 3;
        }
        if (this.hasKeyword(unit, KeywordName.Sentinel)) {
            worth += 1;
        }
        if (this.hasKeyword(unit, KeywordName.Overwhelm)) {
            worth += 0.4;
        }
        if (this.hasKeyword(unit, KeywordName.Saboteur)) {
            worth += 0.4;
        }
        worth += this.keywordTotal(unit, KeywordName.Raid) * 0.5;
        worth += this.keywordTotal(unit, KeywordName.Restore) * 0.7;
        worth += this.shieldCount(unit) * 1.5;

        // an upgrade made for an enemy (a Bounty, can't ready, no abilities, Condemn) costs the unit about what it
        // would do in a fight, which its power and HP alone do not show
        worth -= BotUpgrades.harmfulUpgradeCount(unit) * (1 + (this.powerOf(unit) * 0.6));
        return Math.max(0.8, worth);
    }

    /** What a card in hand is worth: more when it can be played soon. */
    public handCardWorth(card: Card, resourceCount: number): number {
        const cost = this.costOf(card);
        if (cost <= resourceCount + 1) {
            return 1 + Math.min(3, cost * 0.3);
        }
        return 0.9 + Math.min(1, cost * 0.1);
    }

    public shieldCount(unit: Card): number {
        try {
            const upgrades = (unit as unknown as { upgrades?: { isShield?: () => boolean }[] }).upgrades ?? [];
            return upgrades.filter((upgrade) => upgrade.isShield?.() === true).length;
        } catch {
            return 0;
        }
    }

    private keywordTotal(card: Card, keyword: KeywordName.Raid | KeywordName.Restore): number {
        return this.numberFrom(() => (card as unknown as { getNumericKeywordTotal: (name: KeywordName) => number | null }).getNumericKeywordTotal(keyword) ?? 0, 0);
    }

    public hasKeyword(card: Card, keyword: KeywordName): boolean {
        try {
            return card.hasSomeKeyword(keyword);
        } catch {
            return false;
        }
    }

    private isLeaderUnit(card: Card): boolean {
        try {
            return card.isLeaderUnit() === true;
        } catch {
            return false;
        }
    }

    private isInPlay(card: Card): boolean {
        try {
            return (card as unknown as { isInPlay?: () => boolean }).isInPlay?.() === true;
        } catch {
            return false;
        }
    }

    private isExhausted(card: Card): boolean {
        try {
            return (card as unknown as { exhausted?: boolean }).exhausted === true;
        } catch {
            return false;
        }
    }

    private costOf(card: Card): number {
        return this.numberFrom(() => (card as unknown as { cost: number }).cost, 0);
    }

    public powerOf(card: Card): number {
        return this.numberFrom(() => (card as unknown as { getPower: () => number }).getPower(), 0);
    }

    public remainingHpOf(card: Card): number {
        return this.numberFrom(
            () => (card as unknown as { remainingHp: number }).remainingHp,
            this.numberFrom(() => (card as unknown as { getHp: () => number }).getHp(), 1)
        );
    }

    private numberFrom(read: () => unknown, fallback: number): number {
        try {
            const value = read();
            return typeof value === 'number' && !Number.isNaN(value) ? value : fallback;
        } catch {
            return fallback;
        }
    }
}
