import type { Player } from '../../game/core/Player';
import type { Card } from '../../game/core/card/Card';
import { BotDiscounts } from './BotDiscounts';
import { BotSandbox } from './BotSandbox';
import { BotUpgrades } from './BotUpgrades';

/** A card as an opening hand is rated: what it costs, and whether it is a unit. */
export interface IOpeningCard {
    cost: number;
    isUnit: boolean;
}

/** What a player's leader and deck make of the upgrades meant for their own units (see {@link DeckKnowledge.keepValue}). */
export interface IUpgradePlan {

    /** How many resources less an upgrade costs when their leader plays it from their hand, while it can. */
    leaderDiscount: number;

    /** The share of the units they have still to play (in hand and deck) that make more of an upgrade than it gives by itself. */
    payoffUnits: number;
}

/**
 * A leader's action that plays an upgrade from hand for less, in the words of its title: "Play an upgrade from your
 * hand on a friendly non-Vehicle unit. It costs 1 resource less." (Lama Su).
 */
const leaderPlaysUpgradeForLess = /\bplay an upgrade from your hand\b[^.]*\.\s*It costs (?:\{resource:)?(\d+)\}?(?: resources?)? less\b/i;

/**
 * What a player knows about their own deck: which cards are still in it (they built it, and have seen everything that
 * has left it), though not in what order. Used to weigh choices by the odds of what is still to be drawn.
 */
export class DeckKnowledge {
    /** How loosely {@link likelyHand} takes people to follow {@link keepValue}: the larger, the more alike every card's chance. */
    private static readonly choiceLeeway = 1.5;

    private readonly deck: Card[];
    private readonly hand: Card[];
    private readonly resourceCount: number;

    /** How many resources each of the player's leaders needs to deploy, of those that have not deployed yet. */
    private readonly leaderDeployCosts: number[];

    /** What the player's leader and deck make of upgrades. */
    private readonly upgradePlan: IUpgradePlan;

    /** How many resources less than printed the player's own leader and units make a card in their hand cost (see {@link BotDiscounts}). */
    private readonly discountOf: (card: Card) => number;

    public constructor(player: Player) {
        this.deck = (player.deckZone.cards as Card[]).slice();
        this.hand = (player.handZone.cards as Card[]).slice();
        this.resourceCount = DeckKnowledge.numberFrom(() => player.resources.length, 0);
        this.leaderDeployCosts = DeckKnowledge.deployCostsOf(player);
        this.upgradePlan = DeckKnowledge.upgradePlanOf(player, [...this.hand, ...this.deck]);
        this.discountOf = DeckKnowledge.discountsOf(player);
    }

    /** What `player`'s leader and units take off the cost of a card in their hand, worked out once for each card. */
    private static discountsOf(player: Player): (card: Card) => number {
        const known = new Map<Card, number>();
        return (card) => {
            if (!known.has(card)) {
                known.set(card, BotDiscounts.plannedDiscount(player, card));
            }
            return known.get(card);
        };
    }

    /**
     * What `player`'s leader and the cards they have still to play (`cards`: their hand and deck) make of upgrades: a
     * leader whose action plays one from hand for less (while it has that action: on its leader side), and the units
     * that pay off on the upgrades they carry.
     */
    private static upgradePlanOf(player: Player, cards: Card[]): IUpgradePlan {
        const plan: IUpgradePlan = { leaderDiscount: 0, payoffUnits: 0 };
        try {
            for (const leader of player.getAllDeckLeaders() as unknown as { deployed?: boolean; getActionAbilities: () => { getTitle?: () => string; title?: string }[] }[]) {
                if (leader.deployed === true) {
                    continue;
                }
                for (const ability of leader.getActionAbilities()) {
                    const discount = Number(leaderPlaysUpgradeForLess.exec(String(ability.getTitle?.() ?? ability.title ?? ''))?.[1] ?? 0);
                    plan.leaderDiscount = Math.max(plan.leaderDiscount, discount);
                }
            }
            const units = cards.filter((card) => card.isUnit());
            if (units.length > 0) {
                plan.payoffUnits = units.filter((unit) => BotUpgrades.paysOffOnUpgrades(unit)).length / units.length;
            }
        } catch {
            // a deck it cannot read is one it makes no plans for
        }
        return plan;
    }

    /**
     * The resources each leader of `player` still to be deployed needs for it. A leader deploys once a game: one that
     * is deployed, or was and has been defeated, needs none. Nor does a leader that never deploys.
     */
    private static deployCostsOf(player: Player): number[] {
        try {
            type Leader = Card & { isDeployableLeader?: () => boolean; deployed?: boolean; getSummary: (viewer: Player) => { epicDeployActionSpent?: boolean } };
            return (player.getAllDeckLeaders() as unknown as Leader[])
                .filter((leader) => leader.isDeployableLeader?.() === true && leader.deployed !== true && leader.getSummary(player).epicDeployActionSpent !== true)
                .map((leader) => DeckKnowledge.costOf(leader))
                .filter((cost) => cost > 0);
        } catch {
            return [];
        }
    }

    public static costOf(card: Card): number {
        return DeckKnowledge.numberFrom(() => (card as unknown as { cost: number }).cost, 0);
    }

    /**
     * The chance of drawing at least one of `successes` wanted cards in `draws` cards from a deck of `population`
     * (hypergeometric).
     */
    public static chanceOfAtLeastOne(population: number, successes: number, draws: number): number {
        if (successes <= 0 || draws <= 0 || population <= 0) {
            return 0;
        }
        if (successes >= population || draws >= population) {
            return 1;
        }

        let chanceOfNone = 1;
        for (let i = 0; i < draws; i++) {
            chanceOfNone *= Math.max(0, population - successes - i) / (population - i);
        }
        return 1 - chanceOfNone;
    }

    /** The chance that the next `draws` cards from the deck hold at least one card that `wanted` picks out. */
    public chanceToDraw(wanted: (card: Card) => boolean, draws: number): number {
        return DeckKnowledge.chanceOfAtLeastOne(this.deck.length, this.deck.filter(wanted).length, draws);
    }

    /**
     * How many rounds one more resource is taken to pay off in, when it only lets more of the hand be played in a round
     * (see {@link wantsAnotherResource}): what it adds to each is weighed against the card put down for it.
     */
    private static readonly extraResourceRounds = 2;

    /**
     * Whether one more resource is worth a card from hand. It is while a leader still to be deployed needs more
     * resources than are down (a leader is the strongest card of most decks, and deploying it costs no card and no
     * resource to pay). It is while the hand, or what the deck is likely to deal over
     * the next two rounds, holds cards that cost more than the resources already down, or while two cards in hand could
     * be played in one round with it. Past that, as long as it lets the rest of the hand play more in one round (a big
     * unit and an event, two units) and the card it costs is one the hand would miss little (a cheap card late in the
     * game, a spare copy).
     */
    public wantsAnotherResource(handAfterChoosing: Card[]): boolean {
        const resources = this.resourceCount;
        if (resources < 4) {
            return true;
        }

        // a leader waits for its resources; the last card in hand goes down only for the one that deploys it next round
        const short = this.leaderDeployCosts.filter((cost) => cost > resources).map((cost) => cost - resources);
        if (short.length > 0 && (handAfterChoosing.length > 1 || short.includes(1))) {
            return true;
        }
        if (handAfterChoosing.length <= 1) {
            return false;
        }

        const costs = handAfterChoosing.map((card) => DeckKnowledge.costOf(card)).sort((a, b) => a - b);
        if (costs.some((cost) => cost > resources)) {
            return true;
        }

        // two plays in one round that the resources do not cover yet
        if (costs.length >= 3 && costs[0] + costs[1] > resources && costs[0] + costs[1] <= resources + 1) {
            return true;
        }

        // cards the deck is likely to deal soon that will need it (two rounds of draws)
        if (this.chanceToDraw((card) => DeckKnowledge.costOf(card) > resources, 4) >= 0.5 && resources < 9) {
            return true;
        }

        // more of the hand in one round, for a card it would miss little
        const giveUp = handAfterChoosing.reduce((least, card) =>
            (this.keepValue(card, handAfterChoosing) < this.keepValue(least, handAfterChoosing) ? card : least));
        const rest = handAfterChoosing.filter((card) => card !== giveUp).map((card) => DeckKnowledge.costOf(card));
        const gain = DeckKnowledge.mostSpent(rest, resources + 1) - DeckKnowledge.mostSpent(rest, resources);
        return gain > 0 && this.keepValue(giveUp, handAfterChoosing) <= gain * DeckKnowledge.extraResourceRounds;
    }

    /** The most of `budget` that some of the cards costing `costs` would use up if they were played together. */
    public static mostSpent(costs: number[], budget: number): number {
        const reachable = new Array<boolean>(budget + 1).fill(false);
        reachable[0] = true;
        for (const cost of costs) {
            if (cost <= 0) {
                continue;
            }
            for (let total = budget; total >= cost; total--) {
                reachable[total] ||= reachable[total - cost];
            }
        }
        return reachable.lastIndexOf(true);
    }

    /**
     * How much the hand would miss `card` if it were put down as a resource: little for a card that cannot be played for
     * rounds yet, for a spare copy, or for a cheap card late in the game; a lot for the play of the coming round.
     *
     * An upgrade for the player's own units is rated by what their leader and deck make of it: one the leader plays
     * for less is in play that much sooner, and in a deck whose units pay off on their upgrades it is worth more than
     * it costs, by the share of the units still to come that do.
     *
     * A card that the player's own deck plays for less than it says (a leader whose action or unit side takes
     * resources off it, a unit in play whose attacks do) waits for what it will cost them, not for its printed cost:
     * the dearest cards of such a deck are the ones it is built to reach. And a unit whose attacks save resources is
     * worth more to the hand than its cost says.
     */
    public keepValue(card: Card, hand: Card[]): number {
        return DeckKnowledge.keepValueAt(card, hand, this.resourceCount, this.deck, this.upgradePlan, this.discountOf);
    }

    /**
     * {@link keepValue} for a player with `resourceCount` resources down and the cards `deck` still to draw from. Without
     * `upgradePlan` an upgrade is rated like any other card.
     */
    private static keepValueAt(
        card: Card, hand: Card[], resourceCount: number, deck: Card[], upgradePlan: IUpgradePlan | null = null, discountOf: ((card: Card) => number) | null = null
    ): number {
        const printedCost = DeckKnowledge.costOf(card);
        const plannedUpgrade = upgradePlan != null && BotUpgrades.isOwnUnitUpgrade(card) ? upgradePlan : null;
        // what it takes to get the card into play, which is what it waits for
        const cost = Math.max(0, printedCost - Math.max(plannedUpgrade?.leaderDiscount ?? 0, discountOf?.(card) ?? 0));
        const resourcesNextRound = resourceCount + 1;

        // a card is worth roughly what it costs, and less for every round it has to wait
        const roundsToWait = Math.max(0, cost - resourcesNextRound);
        let value = (1 + printedCost) * (1 + (plannedUpgrade?.payoffUnits ?? 0)) * Math.pow(0.55, roundsToWait);

        // a unit whose attacks save resources is where what the deck plays ahead of its resources starts
        if (discountOf != null) {
            value += BotDiscounts.engineWorth(card);
        }

        // the card that uses next round's resources exactly is the one to hold on to
        if (cost === resourcesNextRound || cost === resourcesNextRound - 1) {
            value += 2;
        }

        // late in the game a cheap card does little; early on it is what gets the board started
        if (resourcesNextRound >= 6 && cost <= 2) {
            value *= 0.6;
        }

        // a spare copy: of a unique card only one can be in play, and the deck holds more of the others
        const copiesInHand = hand.filter((other) => other.internalName === card.internalName).length;
        if (copiesInHand > 1) {
            value *= DeckKnowledge.isUnique(card) ? 0.5 : 0.85;
        }

        // a card the deck can easily deal again is less of a loss than the last of its kind
        const copiesInDeck = deck.filter((other) => other.internalName === card.internalName).length;
        value *= 1 - (0.1 * Math.min(2, copiesInDeck));

        return value;
    }

    /**
     * A hand an opponent is likely to hold, as someone who knows their deck list but not their hand would picture it.
     * `unseen` are the opponent's cards whose whereabouts cannot be told apart (in hand, face down among the
     * resources, or in the deck); `handSize` of them are in hand, and `resourcesChosen` were put down as resources
     * from the hand.
     *
     * Which cards left the deck is down to the shuffle: a random handful of `unseen`. Which of those went down as
     * resources was the opponent's choice, made a round at a time: from the 6 cards of the opening hand (2 resources)
     * and 2 more cards each round after (1 resource), they put down the card they would miss least with the resources
     * they had then ({@link keepValue}, with some leeway: people do not all choose alike). What is left is the hand,
     * which so leans to the cards that fit their curve, as the expensive ones and spare copies go down early. What
     * their own leader and units take off a card counts for them as it does for the AI player's own hand: the dear
     * cards of a deck built to play them for less are kept, not put down.
     */
    public static likelyHand(unseen: Card[], handSize: number, resourcesChosen: number, random: () => number): Card[] {
        const discountOf = unseen.length > 0 && unseen[0].owner != null ? DeckKnowledge.discountsOf(unseen[0].owner) : null;
        const shuffled = BotSandbox.shuffle(unseen, random);
        const drawn = shuffled.slice(0, handSize + resourcesChosen);
        const deck = shuffled.slice(drawn.length);

        const held = drawn.slice(0, 6);
        let nextDraw = held.length;
        for (let chosen = 0; chosen < resourcesChosen; chosen++) {
            if (chosen >= 2 || held.length === 0) {
                held.push(...drawn.slice(nextDraw, nextDraw + 2));
                nextDraw = Math.min(drawn.length, nextDraw + 2);
            }
            if (held.length === 0) {
                break;
            }
            // the card they would miss least is the likeliest to go, by how much less they would miss it
            const weights = held.map((card) => Math.exp(-DeckKnowledge.keepValueAt(card, held, chosen, deck, null, discountOf) / DeckKnowledge.choiceLeeway));
            let pick = random() * weights.reduce((total, weight) => total + weight, 0);
            let index = 0;
            while (index < held.length - 1 && pick >= weights[index]) {
                pick -= weights[index];
                index++;
            }
            held.splice(index, 1);
        }
        return [...held, ...drawn.slice(nextDraw)].slice(0, handSize);
    }

    /** A card as {@link openingScore} sees it: what it costs, and whether it is a unit. */
    public static openingCardOf(card: Card): IOpeningCard {
        let isUnit = false;
        try {
            isUnit = card.isUnit();
        } catch {
            isUnit = false;
        }
        return { cost: DeckKnowledge.costOf(card), isUnit };
    }

    /**
     * How well a starting hand plays out over the first rounds: for each of them, the most expensive card not yet used
     * that the resources of that round pay for (2 resources in the first round, one more each round after). A unit can
     * always be played; an event or upgrade counts only from the round after a unit was, since most of them attack
     * with, strengthen or protect a unit already in play and do little on an empty board.
     */
    public static openingScore(cards: IOpeningCard[]): number {
        // the most expensive first, and of two that cost the same, the unit
        const unused = cards.slice().sort((a, b) => b.cost - a.cost || Number(b.isUnit) - Number(a.isUnit));
        let score = 0;
        let unitInPlay = false;
        for (let resources = 2; resources <= 5; resources++) {
            const index = unused.findIndex((card) => card.cost <= resources && card.cost > 0 && (card.isUnit || unitInPlay));
            if (index >= 0) {
                score += unused[index].cost + 1;
                unitInPlay ||= unused[index].isUnit;
                unused.splice(index, 1);
            }
        }
        return score;
    }

    /**
     * Whether to take a mulligan: yes when the hand in front of the player opens worse than most of the hands the same
     * deck would deal instead (by {@link openingScore}, against `samples` random hands from hand and deck together).
     */
    public shouldMulligan(random: () => number, samples = 200): boolean {
        const handCards = this.hand.map((card) => DeckKnowledge.openingCardOf(card));
        const allCards = [...this.hand, ...this.deck].map((card) => DeckKnowledge.openingCardOf(card));
        if (handCards.length === 0 || allCards.length <= handCards.length) {
            return false;
        }

        const handScore = DeckKnowledge.openingScore(handCards);
        let worse = 0;
        for (let sample = 0; sample < samples; sample++) {
            const pool = allCards.slice();
            const drawn: IOpeningCard[] = [];
            while (drawn.length < handCards.length) {
                const index = Math.min(pool.length - 1, Math.floor(random() * pool.length));
                drawn.push(pool[index]);
                pool[index] = pool[pool.length - 1];
                pool.pop();
            }
            if (DeckKnowledge.openingScore(drawn) < handScore) {
                worse++;
            }
        }

        // keep anything that beats a third of the hands a mulligan could deal
        return worse / samples < 0.33;
    }

    private static isUnique(card: Card): boolean {
        try {
            return (card as unknown as { unique?: boolean }).unique === true;
        } catch {
            return false;
        }
    }

    private static numberFrom(read: () => unknown, fallback: number): number {
        try {
            const value = read();
            return typeof value === 'number' && !Number.isNaN(value) ? value : fallback;
        } catch {
            return fallback;
        }
    }
}
