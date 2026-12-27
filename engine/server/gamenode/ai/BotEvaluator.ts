import type { Game } from '../../game/core/Game';
import type { Player } from '../../game/core/Player';
import type { Card } from '../../game/core/card/Card';
import { AbilityRestriction, CardType, Duration, EffectName, KeywordName, PhaseName, RelativePlayer, ZoneName } from '../../game/core/Constants';
import { EnumHelpers } from '../../game/core/utils/EnumHelpers';
import { EpicActionAbility } from '../../game/abilities/EpicActionAbility';
import { DefeatCardSystem } from '../../game/gameSystems/DefeatCardSystem';
import { SelectCardSystem } from '../../game/gameSystems/SelectCardSystem';
import { BotCredits } from './BotCredits';
import { BotDiscard } from './BotDiscard';
import { BotCounters } from './BotCounters';
import { BotDiscounts } from './BotDiscounts';
import { BotUpgrades } from './BotUpgrades';
import { BotRemoval } from './BotRemoval';
import type { IRemovalProfile } from './BotRemoval';

/** How a player stands in a two-player race, and so how much each base counts for them (see BotEvaluator.raceStance). */
export interface IRaceStance {
    playerId: string;
    ownBaseWeight: number;
    theirBaseWeight: number;
}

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

        // the race (see raceStance): how much the HP left on each base, and the attacks still to come at it, count
        const stance = this.raceStance?.playerId === me.id ? this.raceStance : null;
        let score = 0;
        for (const player of game.getPlayers()) {
            if (player.eliminated) {
                continue;
            }
            const own = player === me;
            const baseWeight = stance ? (own ? stance.ownBaseWeight : stance.theirBaseWeight) : 1;
            const attackWeight = stance ? (own ? stance.theirBaseWeight : stance.ownBaseWeight) : 1;
            const side = this.sideValue(game, player, this.seesHand(viewer, player), baseWeight, attackWeight);
            score += own ? side : -side;
        }

        // the initiative for the next round, once it is settled
        const holder = this.nextRoundFirstPlayer(game);
        if (holder) {
            const worth = this.initiativeWorth(game);
            score += holder === me ? worth : -worth;
        }

        // A base that the first attack of next round defeats is lost: its owner gets no action before that attack. Scored
        // as the game, short of one decided now (a loss put off leaves the opponent the round to go wrong in; a win now is
        // one nothing can take away), with the rest of the position on top, so that such lines are still told apart.
        const opener = holder ?? this.firstToTakeInitiative(game);
        const fallen = opener ? this.firstAttackDefeats(opener) : null;
        if (fallen) {
            const rest = Math.max(-BotEvaluator.firstAttackMargin / 2, Math.min(BotEvaluator.firstAttackMargin / 2, score));
            return (fallen === me ? -BotEvaluator.win + BotEvaluator.firstAttackMargin : BotEvaluator.win - BotEvaluator.firstAttackMargin) + rest;
        }
        return score;
    }

    /** What going first next round is worth at least, and at most (which is what it was counted as on every board). */
    private static readonly leastInitiativeWorth = 0.5;
    private static readonly mostInitiativeWorth = 2;

    /** What going first is worth for each point of power of the unit it lets a player defeat before that unit attacks. */
    private static readonly initiativePerPowerDenied = 0.35;

    /**
     * What going first next round is worth in a two-player game. Going first is the first attack of the round: it
     * decides which of two units that can defeat each other gets to attack. So it is worth what that attack denies:
     * the power of the best unit each player could defeat with a first attack, before it attacks itself. On a board
     * where neither side can defeat anything in one attack it is worth little: a card played or an attack made now
     * is worth more than acting first on such a board, where it used to be given up for the initiative.
     */
    public initiativeWorth(game: Game): number {
        const players = game.getPlayers().filter((player) => !player.eliminated);
        if (players.length !== 2) {
            return BotEvaluator.mostInitiativeWorth;
        }
        const denied = this.firstStrikeStake(players[0], players[1]) + this.firstStrikeStake(players[1], players[0]);
        return Math.min(BotEvaluator.mostInitiativeWorth, BotEvaluator.leastInitiativeWorth + (BotEvaluator.initiativePerPowerDenied * denied / 2));
    }

    /**
     * The most power among `defender`'s units that a unit of `attacker`'s would defeat by attacking it first next
     * round, when every unit is ready again: the attack that unit then does not get to make. A Shield stops the attack
     * from defeating it, and a Sentinel keeps it off the units beside it (not off another Sentinel, and not from a
     * unit with Saboteur).
     */
    private firstStrikeStake(attacker: Player, defender: Player): number {
        const defenders = defender.getArenaUnits() as unknown as Card[];
        const guardedArenas = new Set(defenders.filter((unit) => this.hasKeyword(unit, KeywordName.Sentinel)).map((unit) => unit.zoneName));
        let stake = 0;
        for (const unit of attacker.getArenaUnits() as unknown as Card[]) {
            const power = this.powerOf(unit) + this.keywordTotal(unit, KeywordName.Raid);
            if (power <= 0 || this.doesNotReady(unit)) {
                continue;
            }
            for (const enemy of defenders) {
                if (enemy.zoneName !== unit.zoneName || this.shieldCount(enemy) > 0 || this.doesNotReady(enemy)) {
                    continue;
                }
                const guarded = guardedArenas.has(enemy.zoneName) && !this.hasKeyword(enemy, KeywordName.Sentinel) && !this.hasKeyword(unit, KeywordName.Saboteur);
                if (!guarded && power >= this.remainingHpOf(enemy)) {
                    stake = Math.max(stake, this.powerOf(enemy));
                }
            }
        }
        return stake;
    }

    /** How far short of a game decided now one decided by the first attack of next round is scored (see {@link evaluate}). */
    private static readonly firstAttackMargin = 1000;

    /** Whether `score` is that of a game lost outright, not of one that the first attack of next round decides. */
    public static isLostNow(score: number): boolean {
        return score <= -BotEvaluator.win + (BotEvaluator.firstAttackMargin / 4);
    }

    /** Whether `score` is that of a game won, now or by the first attack of next round. */
    public static isWon(score: number): boolean {
        return score >= BotEvaluator.win - (2 * BotEvaluator.firstAttackMargin);
    }

    /**
     * What `score` says of the position itself: without what a game taken as decided, now or by the first attack of
     * next round, puts on top of it (see {@link evaluate}).
     */
    public static positionPart(score: number): number {
        const decided = BotEvaluator.win - BotEvaluator.firstAttackMargin;
        if (Math.abs(score) < decided - BotEvaluator.firstAttackMargin) {
            return score;
        }
        return score - (Math.sign(score) * decided);
    }

    /**
     * While nobody has taken the initiative this action phase: who can take it first, the player whose action it is
     * (or, once they have passed, the other who is still acting). Null when nobody can. A player who can take it is
     * counted as having it, for the attack it would open next round with (see {@link firstAttackDefeats}).
     */
    private firstToTakeInitiative(game: Game): Player | null {
        if (game.currentPhase !== PhaseName.Action || game.isInitiativeClaimed) {
            return null;
        }
        const active = game.actionPhaseActivePlayer;
        if (active && this.isStillActing(game, active)) {
            return active;
        }
        return game.getPlayers().find((player) => this.isStillActing(game, player)) ?? null;
    }

    /**
     * Two players: the opponent of `holder`, who goes first next round, if one of `holder`'s units (all of them ready
     * again by then) can defeat that opponent's base with an attack of its own: the round opens with it, before the
     * opponent can do anything about it. A Sentinel of theirs in its arena stops it, unless it has Saboteur. Null when no
     * unit can.
     */
    private firstAttackDefeats(holder: Player): Player | null {
        const opponents = (holder.opponents as Player[]).filter((opponent) => !opponent.eliminated);
        if (opponents.length !== 1) {
            return null;
        }
        const opponent = opponents[0];
        const hp = this.hpOf(opponent);
        if (hp <= 0) {
            return null;
        }
        const guardedArenas = new Set((opponent.getArenaUnits() as unknown as Card[])
            .filter((unit) => this.hasKeyword(unit, KeywordName.Sentinel))
            .map((unit) => unit.zoneName));
        const defeats = (holder.getArenaUnits() as unknown as Card[]).some((unit) =>
            (!guardedArenas.has(unit.zoneName) || this.hasKeyword(unit, KeywordName.Saboteur)) &&
            this.powerOf(unit) + this.keywordTotal(unit, KeywordName.Raid) >= hp);
        return defeats ? opponent : null;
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

    /** How wide each standing of {@link sparedValue} is scored, above a game lost outright: five of them stay a loss to {@link isLostNow}. */
    private static readonly sparedBand = 48;

    /** How much less an attack still to be made, or a counter still to be taken, counts in {@link sparedValue} than damage already done. */
    private static readonly sparedPotentialDiscount = 0.15;

    /**
     * Twin Suns, for a player the look ahead finds beaten whatever they do: what a position is worth to them if the
     * other players then leave their base alone for the rest of the phase. They are not expected to: this only tells
     * positions that all lose to the others' best play apart, by what each leaves the player with when the others do
     * not find it. `position` is the position's ordinary score for them.
     *
     * From worst to best, the player
     * - is out of the game, or has lost it: a game lost outright;
     * - is still in while nobody is out, so the game goes on: by `position`;
     * - is in a game that ends with this phase (somebody is out) with two players ahead of them, or with one: the
     *   place they would come in;
     * - can still end the phase level with the best of the others: a win shared;
     * - can still end it ahead of them all: a win.
     * The last three count what the player can still do to the other bases this phase: the attacks their ready units
     * have yet to make, and the Blast counter while it is there to take; a little less than damage already done, so
     * that what can be done now is done now. Within a standing, by the HP they would end ahead or behind.
     *
     * Null in a game that a player going out does not end.
     */
    public sparedValue(game: Game, me: Player, position: number): number | null {
        if (!game.isCounterFormat) {
            return null;
        }
        if (game.isEnded) {
            return this.endedValue(game, me);
        }
        if (me.eliminated) {
            return -BotEvaluator.win;
        }
        const others = game.getPlayers().filter((player) => player !== me && !player.eliminated);
        if (others.length === 0) {
            return BotEvaluator.win;
        }

        const half = BotEvaluator.sparedBand / 2;
        const within = (standing: number, value: number) =>
            -BotEvaluator.win + (BotEvaluator.sparedBand * standing) + half + ((half * value) / (half + Math.abs(value)));
        if (!game.endsAtEndOfPhase) {
            return within(0, BotEvaluator.positionPart(position));
        }

        const stillActing = this.isStillActing(game, me);
        const blast = stillActing && !game.isBlastCounterClaimed ? 1 : 0;
        const attacks = stillActing ? this.readyDamageOf(me, others, false) : 0;
        const myHp = this.hpOf(me);
        // what each of the others would have left once the Blast counter is taken
        const otherHps = others.map((player) => Math.max(0, this.hpOf(player) - blast));
        const toCatchUp = otherHps.reduce((total, hp) => total + Math.max(0, hp - myHp), 0);
        const margin = toCatchUp > 0 ? attacks - toCatchUp : (myHp - Math.max(...otherHps)) + attacks;
        const value = margin - (BotEvaluator.sparedPotentialDiscount * (attacks + blast));
        if (margin >= 0) {
            return within(margin > 0 ? 4 : 3, value);
        }
        const ahead = otherHps.filter((hp) => hp > myHp).length;
        return within(ahead > 1 ? 1 : 2, value);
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

    /**
     * What one player has going for them in a two-player game: board, cards, resources, and the HP left on their base.
     * `baseWeight` is how much their base's HP counts, and `attackWeight` how much the attacks they still have to make
     * this round count (they are made at the other base); both 1 but in a race (see {@link raceStance}).
     */
    private sideValue(game: Game, player: Player, seesHand: boolean, baseWeight = 1, attackWeight = 1): number {
        let value = this.materialValue(game, player, seesHand);
        if (this.isStillActing(game, player)) {
            value += attackWeight * this.pendingAttackValue(player);
        }
        return value + (baseWeight * this.baseValue(player.base as unknown as Card));
    }

    /**
     * Two players: how the race stood when the AI player `playerId` began to look ahead, which then holds for every
     * position it judges in that look (a stance taken for the whole decision, not one that changes along the lines). A
     * player who will lose the race (their base falls first, at the rate each side's units deal damage) counts the HP left
     * on their own base, and the attacks to come at it, for more, and so prefers to stop damage over dealing it; a player
     * who will win it the other way round. Null: every base counts the same (set by the search, see {@link raceStanceOf}).
     */
    public raceStance: IRaceStance | null = null;

    /** How much a base's HP counts at most, either way, for a player a race behind or ahead (see {@link raceStance}). */
    private static readonly raceWeightShift = 0.3;

    /**
     * Where `me` stands in the race in a two-player game: the rounds each side needs to defeat the other's base, with all
     * their units attacking every round, compared. Null where the race does not decide the game (more than two players).
     */
    public raceStanceOf(game: Game, me: Player): IRaceStance | null {
        const opponents = (me.opponents as Player[]).filter((opponent) => !opponent.eliminated);
        if (game.isMultiplayer || opponents.length !== 1) {
            return null;
        }
        const opponent = opponents[0];
        const maxRounds = 10;
        const roundsToDefeat = (attacker: Player, defender: Player) => {
            const damage = this.readyDamageOf(attacker, [defender], false, true);
            return damage <= 0 ? maxRounds : Math.min(maxRounds, this.hpOf(defender) / damage);
        };
        // positive: the opponent needs more rounds than `me`
        const lead = Math.max(-1, Math.min(1, (roundsToDefeat(opponent, me) - roundsToDefeat(me, opponent)) / 2));
        return {
            playerId: me.id,
            ownBaseWeight: 1 - (BotEvaluator.raceWeightShift * lead),
            theirBaseWeight: 1 + (BotEvaluator.raceWeightShift * lead),
        };
    }

    /** What a player has apart from their base: units, cards, resources, tokens, leaders still to come. */
    private materialValue(game: Game, player: Player, seesHand: boolean): number {
        const stillActing = this.isStillActing(game, player);
        let value = 0;

        for (const unit of player.getArenaUnits() as unknown as Card[]) {
            value += this.unitWorth(unit);
        }
        value += this.lastingEffectValue(player);
        value += this.pendingDiscountValue(player, stillActing, seesHand);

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

        // (a resource an effect will defeat at the regroup phase is one they have for this round only)
        value += (resourceCount - this.resourcesToBeDefeated(player, resourceCount)) * 1.5;
        if (stillActing) {
            value += this.numberFrom(() => player.readyResourceCount, 0) * 0.2;
        }

        // a Credit token is worth more than a ready resource (it carries over), unless an opponent's card can take it
        value += this.numberFrom(() => BotCredits.worthOfCredits(player, seesHand), 0);
        if ((player as unknown as { hasTheForce?: boolean }).hasTheForce === true) {
            value += 0.8;
        }

        // a leader that has not been deployed yet is a unit still to come; ready, its action is still to come this phase
        const readyLeaderWorth = this.readyLeaderWorth(player, stillActing, seesHand);
        for (const leader of player.getAllDeckLeaders() as unknown as Card[]) {
            if (!this.isInPlay(leader)) {
                value += this.isExhausted(leader) ? 0.5 : 0.5 + readyLeaderWorth;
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
     * What it is worth to `player` that their leader is ready: its action is still to come. A leader whose action only
     * plays a card from hand for less is worth what that would still save them this phase, and less than the resources
     * themselves, so that the action is used where it is free; once the player has finished for the phase it is worth
     * no more than an exhausted one (both are ready in the next round).
     */
    private readyLeaderWorth(player: Player, stillActing: boolean, seesHand: boolean): number {
        const saving = seesHand ? BotDiscounts.leaderActionSaving(player) : null;
        if (saving == null) {
            return 0.5;
        }
        return stillActing ? Math.min(0.5, 0.1 * saving) : 0;
    }

    /**
     * About how much damage a player's ready units would do to enemy bases if they all attacked one. A Sentinel in
     * the way takes most of an attack instead: with `sharedSentinels` (Doubles) any enemy's Sentinel guards them all,
     * otherwise the attacker goes for an enemy who has none in that arena, if there is one. With `exhaustedToo`, what all
     * their units would do in a round, ready or not.
     */
    private readyDamageOf(player: Player, enemies: Player[], sharedSentinels: boolean, exhaustedToo = false): number {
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
            if (this.isExhausted(unit) && (!exhaustedToo || this.doesNotReady(unit))) {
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

    /**
     * How likely an opponent who can defeat a unit in an attack is to do so before it attacks when it is the most worth
     * of the units they can defeat: that is the attack they would make (see {@link threatenedFirst}).
     */
    private static readonly bestKillChance = 0.8;

    /**
     * Whether a unit an enemy attack would defeat is taken to be the one that is attacked when nothing better is within
     * reach (with {@link bestKillChance}), and whether a Sentinel is seen to stay open to attack beside another Sentinel.
     * On unless the bot is set up otherwise (`BOT_THREATENED_FIRST=false`, for experiments).
     */
    public threatenedFirst = true;

    /** The chance that `opponent` defeats `unit` with an attack of one of their ready units before it attacks (see {@link exposedAttackValue}). */
    private boardThreatTo(unit: Card, me: Player, opponent: Player): number {
        const killers = (opponent.getArenaUnits() as unknown as Card[]).filter((enemy) => this.defeatsInAttack(enemy, unit, me));
        if (killers.length === 0) {
            return 0;
        }
        if (!this.threatenedFirst) {
            return BotEvaluator.boardKillChance;
        }
        // an attacker goes for the best unit it can defeat: this one, unless a unit worth more is within reach too
        const worth = this.unitWorth(unit);
        const betterTarget = (me.team as Player[]).some((member) => (member.getArenaUnits() as unknown as Card[])
            .some((other) => other !== unit && this.unitWorth(other) > worth && killers.some((enemy) => this.defeatsInAttack(enemy, other, me))));
        return betterTarget ? BotEvaluator.boardKillChance : BotEvaluator.bestKillChance;
    }

    /** Whether an attack by `enemy` (ready, in the same arena) would defeat `unit` of `me`'s side. */
    private defeatsInAttack(enemy: Card, unit: Card, me: Player): boolean {
        if (this.shieldCount(unit) > 0 || enemy.zoneName !== unit.zoneName || this.isExhausted(enemy)) {
            return false;
        }
        // a Sentinel keeps attacks off the units beside it, but not off another Sentinel: the attacker picks among them
        const isSentinel = this.threatenedFirst && this.hasKeyword(unit, KeywordName.Sentinel);
        const guarded = !isSentinel && (me.team as Player[]).some((member) => (member.getArenaUnits() as unknown as Card[])
            .some((other) => other !== unit && other.zoneName === unit.zoneName && this.hasKeyword(other, KeywordName.Sentinel)));
        return (!guarded || this.hasKeyword(enemy, KeywordName.Saboteur)) && this.powerOf(enemy) >= this.remainingHpOf(unit);
    }

    /**
     * Whether an opponent who still has an action to come can defeat `unit` with an attack before it attacks (with
     * {@link threatenedFirst}; never without it).
     */
    public isThreatenedBeforeAttacking(game: Game, me: Player, unit: Card): boolean {
        if (!this.threatenedFirst || !this.isStillActing(game, me)) {
            return false;
        }
        return (me.opponents as Player[]).some((opponent) => this.isStillActing(game, opponent) && this.boardThreatTo(unit, me, opponent) > 0);
    }

    /**
     * What the HP left on a base is worth. The last few are worth much more than the first: 10 damage on a full base
     * is a setback, 10 damage on a base with 12 left is nearly the game.
     */
    private baseValue(base: Card): number {
        return this.baseHpValue(Math.max(0, this.remainingHpOf(base)));
    }

    /**
     * What `amount` more damage on `base` is worth to the player dealing it, once `after` other damage has been dealt
     * to it: the HP it takes, as a position counts them (the fewer are left, the more each counts).
     */
    public baseDamageWorth(base: Card, amount: number, after = 0): number {
        const remaining = Math.max(0, this.remainingHpOf(base) - after);
        return this.baseHpValue(remaining) - this.baseHpValue(Math.max(0, remaining - amount));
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

    /**
     * Whether a constant effect that changes the stats of every unit on a side is counted for the units that side is yet
     * to play as well (see {@link lastingEffectValue}). On unless the bot is set up otherwise (`BOT_LASTING_EFFECTS=false`,
     * for experiments).
     */
    public lastingEffects = true;

    /** How many more units a player is taken to play while an effect lasts, at most, and for each card in their hand. */
    private static readonly futureUnitsAtMost = 1.5;
    private static readonly futureUnitsPerCard = 0.5;

    /**
     * What `player`'s constant effects on a whole side's units (Each enemy non-leader unit gets -2/-2, Each friendly unit
     * gets +1/+1) are worth beyond the units they change now, which the board already shows: they will change the units
     * that side plays from now on too. About one or two more units, fewer for a player with few cards in hand; half that
     * for an effect on only some of the units (Each friendly Trooper unit). Only what helps `player` is counted.
     */
    public lastingEffectValue(player: Player): number {
        if (!this.lastingEffects) {
            return 0;
        }
        let value = 0;
        try {
            const effects = (player.game as Game).ongoingEffectEngine.effects as unknown as any[];
            for (const effect of effects) {
                if (effect.type !== EffectName.ModifyStats || effect.duration !== Duration.Persistent || effect.targetsSourceOnly !== false ||
                  typeof effect.matchTarget !== 'function' || effect.source?.controller !== player || !this.isInPlay(effect.source)) {
                    continue;
                }
                if (effect.targetCardTypeFilter != null && !EnumHelpers.cardTypeMatches(CardType.BasicUnit, effect.targetCardTypeFilter)) {
                    continue;
                }
                const onEnemies = effect.targetController === RelativePlayer.Opponent;
                if (!onEnemies && effect.targetController !== RelativePlayer.Self) {
                    continue;
                }
                const raw = effect.impl?.getValue?.(effect.source);
                const modifier = typeof raw?.getValue === 'function' ? raw.getValue() : raw;
                const change = (Number(modifier?.power) || 0) * 1.1 + (Number(modifier?.hp) || 0) * 0.9;
                const perUnit = onEnemies ? -change : change;
                if (!(perUnit > 0)) {
                    continue;
                }
                const share = effect.ongoingEffect?.matchTarget ? 0.5 : 1;
                const sides: Player[] = onEnemies ? (player.opponents as Player[]).filter((opponent) => !opponent.eliminated) : [player];
                for (const side of sides) {
                    const futureUnits = Math.min(BotEvaluator.futureUnitsAtMost, BotEvaluator.futureUnitsPerCard * side.handZone.cards.length);
                    value += perUnit * futureUnits * share;
                }
            }
        } catch {
            return value;
        }
        return value;
    }

    /**
     * What a discount waiting to be used this phase is worth to `player` (an attack of GNK Power Droid: the next unit
     * costs 1 less). With their hand in sight, what ready resources are: the look ahead plays out what it buys. For an
     * opponent whose hand is not seen, about a resource of board each while they have cards to spend it on and
     * actions to do it with: nothing else in the position shows that they are about to play a card ahead of their
     * resources.
     */
    private pendingDiscountValue(player: Player, stillActing: boolean, seesHand: boolean): number {
        if (!stillActing || player.handZone.cards.length === 0) {
            return 0;
        }
        return BotDiscounts.pendingDiscountCounted(player) * (seesHand ? 0.2 : 1);
    }

    /** Whether `player`'s base has an Epic Action they have not used yet. */
    public hasEpicActionLeft(player: Player): boolean {
        try {
            const base = player.base as unknown as { owner: Player; getActionAbilities: () => unknown[] };
            return base.getActionAbilities().some((ability) => ability instanceof EpicActionAbility && !ability.isSpent(base.owner));
        } catch {
            return false;
        }
    }

    /**
     * How many of `player`'s resources an effect that waits for the regroup phase will defeat then: the price of the
     * resources Sundari Palace's Epic Action lends them. At most the `resourceCount` they have.
     */
    private resourcesToBeDefeated(player: Player, resourceCount: number): number {
        let count = 0;
        try {
            const effects = (player.game as Game).ongoingEffectEngine.effects as unknown as any[];
            for (const effect of effects) {
                if (effect.type !== EffectName.DelayedEffect || effect.source?.controller !== player || effect.isEffectActive?.() === false) {
                    continue;
                }
                const choice = effect.impl?.getValue?.(undefined)?.immediateEffect;
                if (!(choice instanceof SelectCardSystem)) {
                    continue;
                }
                const properties = choice.generatePropertiesFromContext(effect.context) as unknown as
                    { zoneFilter?: unknown; controller?: unknown; immediateEffect?: unknown; numCardsFunc?: (context: unknown) => number };
                if (properties.zoneFilter === ZoneName.Resource && properties.controller === RelativePlayer.Self && properties.immediateEffect instanceof DefeatCardSystem) {
                    count += Math.max(0, Number(properties.numCardsFunc?.(effect.context) ?? 1) || 0);
                }
            }
        } catch {
            return 0;
        }
        return Math.min(count, resourceCount);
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
        // its attacks save its controller resources: worth more than its power and HP, and worth removing before it attacks
        worth += BotDiscounts.engineWorth(unit);

        // an upgrade made for an enemy (a Bounty, can't ready, no abilities, Condemn) costs the unit about what it
        // would do in a fight, which its power and HP alone do not show
        worth -= BotUpgrades.harmfulUpgradeCount(unit) * (1 + (this.powerOf(unit) * 0.6));
        // and so does its own rule that keeps it exhausted: it attacks no more (once, if it is ready now, which the
        // attacks still to make count), and its power only answers an attacker
        if (this.doesNotReady(unit)) {
            worth -= 1 + (this.powerOf(unit) * 0.6);
        }
        return Math.max(0.8, worth);
    }

    /**
     * Whether a unit stays exhausted at the regroup phase as things stand: the unit itself says, so a rule with a
     * condition (Rampart, Enjoy the Exit: unless its power is 4 or more) stops counting once the condition is met.
     */
    public doesNotReady(unit: Card): boolean {
        try {
            return unit.hasRestriction(AbilityRestriction.DoesNotReadyDuringRegroup) === true;
        } catch {
            return false;
        }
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
