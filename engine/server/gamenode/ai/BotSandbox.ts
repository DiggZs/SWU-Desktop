import type { Game } from '../../game/core/Game';
import type { Player } from '../../game/core/Player';
import type { Card } from '../../game/core/card/Card';
import { EffectName, EventName, PhaseName, SnapshotType, ZoneName } from '../../game/core/Constants';
import { AbilityContext } from '../../game/core/ability/AbilityContext';
import type { IPlayPermission } from '../../game/core/ongoingEffect/effectImpl/PlayPermission';
import { CardPhaseLastingEffectSystem } from '../../game/gameSystems/CardPhaseLastingEffectSystem';
import OngoingEffectLibrary from '../../game/ongoingEffects/OngoingEffectLibrary';
import type { CardDataGetter } from '../../utils/cardData/CardDataGetter';
import type { BotCommand } from './BotBrain';
import { BotEntryAbilities } from './BotEntryAbilities';
import { BotLastingEffects } from './BotLastingEffects';
import type { BotMemory } from './BotMemory';

/** Where in the round a simulation starts: what a description of the board does not say. */
export interface ISimulationPosition {
    activePlayerId: string;
    roundNumber: number;
    isInitiativeClaimed: boolean;
    initiativePlayerId: string | null;
    passedPlayerIds: string[];
    prevPlayerPassed: boolean;
    consecutivePassCount: number;

    /** Twin Suns: who has taken the Plan and the Blast counter this round, if anybody. */
    planCounterPlayerId?: string | null;
    blastCounterPlayerId?: string | null;

    /** Twin Suns: the players who are out of the game, and whether the game ends with this phase because of it. */
    eliminatedPlayerIds?: string[];
    endsAtEndOfPhase?: boolean;

    /** Doubles: how often the team whose turn it is has handed its action from one teammate to the other. */
    teammateHandoffs?: number;

    /** Leaders that are in play as the Pilot of a vehicle: the nth unit of that name its player controls in the arena. */
    pilotLeaders?: { playerId: string; leader: string; arena: string; vehicle: string; nth: number }[];
}

/** The part of the development test tools (`GameStateBuilder`) that builds a game from a description of its board. */
export interface ISimulationGameBuilder {
    setUpSimulationGameAsync: (
        setup: Record<string, unknown>,
        cardDataGetter: CardDataGetter,
        router: unknown,
        playerInfos: { id: string; username: string }[],
        position: ISimulationPosition
    ) => Promise<Game>;
}

/** One card of a copy in a place the AI player cannot see: a guess at a real card, or a stand-in. */
interface IHiddenCard {
    name: string;
    unknown: boolean;
}

/** What a copy holds in the places of a player's that the AI player cannot see, and which of it is a stand-in. */
interface IHiddenCards {
    hand: string[];
    handUnknown: boolean[];
    resources: (string | { card: string; exhausted: boolean })[];
    resourcesUnknown: boolean[];
    deck: string[];
    deckUnknown: boolean[];
}

/** A card of a board description that may hold captured units: by name, or by name and owner's seat ('player3'). */
interface ICaptorState {
    card: string;
    capturedUnits?: (string | { card: string; owner?: string })[];
}

/** What an AI player needs to build sandboxes. */
export interface ISimulationTools {
    builder: ISimulationGameBuilder;
    cardDataGetter: CardDataGetter;
}

/** What is read and set of an ability's limit on how often it may be used. */
interface IUseLimit {
    isAtMax: (player: Player) => boolean;
    increment: (player: Player) => void;
    currentForPlayer?: (player: Player) => number;
}

/** No ability is used more often than this in a game, as far as the copy cares. */
const maxAbilityUsesCopied = 20;

/** The card that stands in the copy for every card the AI player cannot see and has no way of guessing. */
const unknownCardName = 'battlefield-marine';
const cloneCardName = 'clone';

/** A unit that was played in the copy, and whether any of its When Played abilities was used. */
interface IEntryRecord {
    cardUuid: string;
    playerId: string;

    /** What its When Played abilities are worth (see {@link BotEntryAbilities.entryWorth}). */
    worth: number;

    /** The board it was played onto (see {@link BotSandbox.situationOf}). */
    situation: string;
    worked: boolean;
}

/**
 * A private copy of a game for one AI player to try its moves on, with the real rules and card effects. It holds what
 * that player can see and nothing else. Its own deck is shuffled (it knows what is left in the deck, not the order).
 * An opponent's hand, deck and resources are not copied at all: the AI player does not know the opponent's deck
 * list, so every one of those cards is an unknown card (a stand-in that the opponent is never assumed to play).
 * That goes for every opponent of a Twin Suns or Doubles game alike.
 *
 * An AI player with a {@link BotMemory} fills some of those places in from what it has seen: a card it watched go
 * back to the opponent's hand is in the copy's hand too, and further copies of cards the opponent has already shown
 * are dealt at random among the places it cannot see.
 *
 * In Doubles the copy holds the teammate's hand and resources as they are: teammates may look at each other's hands
 * and resources (Game Mode Overview: Doubles, "Shared Information"). The teammate's deck is shuffled like its own.
 *
 * The copy stands at the start of the AI player's action. {@link mark} and {@link rewind} return it to the start of any
 * action it has reached since, which is what lets a search try one line of play after another.
 */
export class BotSandbox {
    public readonly game: Game;
    public readonly me: Player;

    /** Set when the game reported an error while handling the last command. */
    public errored = false;
    public lastError: Error | null = null;

    /** Why the last copy that could not be built could not, for the development trace. */
    public static lastFailure: string | null = null;

    /** The description the copy was built from, kept for the development trace. */
    public debugSetup: unknown = null;

    /** The name a card of the real game goes by in the copy, where that is not its own (a Clone). */
    private copyNames = new Map<string, string>();

    private readonly liveToSim = new Map<string, string>();
    private readonly simToLive = new Map<string, string>();
    private readonly unknownUuids = new Set<string>();

    /** The units with When Played abilities that have been played since the copy was made, in order. */
    private entries: IEntryRecord[] = [];
    private readonly entriesAtMark = new Map<number, IEntryRecord[]>();

    /**
     * What trying lines has taught about the cards in hand: which of them, played onto which board, got nothing from
     * their When Played abilities, and which did. Kept through every {@link rewind}: it is knowledge, not position.
     */
    private readonly wastedEntries = new Set<string>();
    private readonly workingEntries = new Set<string>();

    /** Off for an experiment that sets an AI player without this against one with it: nothing is counted or remembered. */
    public countsEntries = true;

    /**
     * Copies `live` for `bot`, who must be the player whose action it is. Null when the game cannot be copied (not in
     * its action phase, or the copy could not be built). `memory` is what the AI player has seen of the other
     * players' cards; without it the copy holds only what is on the table. `guessesFor` gives cards to put in an
     * opponent's hand, in places the AI player knows nothing about: a hand dealt from their deck list (see
     * BotBrain.handGuesses), which the copy's opponent may then play.
     */
    public static async createAsync(
        tools: ISimulationTools,
        live: Game,
        bot: Player,
        random: () => number,
        memory: BotMemory | null = null,
        guessesFor: ((player: Player) => string[]) | null = null
    ): Promise<BotSandbox | null> {
        const players = live.getPlayers();
        BotSandbox.lastFailure = null;
        if (players.length < 2 || players.length > 4 || live.currentPhase !== PhaseName.Action || live.isEnded || bot.eliminated) {
            return null;
        }

        let attempted: unknown = null;
        try {
            const setup: Record<string, unknown> = { phase: 'action', format: live.format, gameMode: live.gameMode };
            const hiddenByPlayerId = new Map<string, IHiddenCards>();
            const pilotLeaders: ISimulationPosition['pilotLeaders'] = [];
            const copyNames = new Map<string, string>();
            players.forEach((player, index) => {
                const key = `player${index + 1}`;
                let state = player.capturePlayerState(key) as Record<string, unknown>;
                if (player.eliminated) {
                    // out of the game with all their cards (CR 11.3.1): only the seat is left, with the builder's
                    // default cards to get it through the setup of the copy
                    state = { leader: BotSandbox.nameOf(state.leader), secondLeader: BotSandbox.nameOf(state.secondLeader), base: state.base };
                    setup[key] = state;
                    return;
                }
                BotSandbox.addUnitsMadeLeaders(live, player, state);
                pilotLeaders.push(...BotSandbox.takeOutPilotLeaders(player, state));
                BotSandbox.nameCapturedUnitOwners(live, player, state);
                BotSandbox.replaceClones(live, player, state, copyNames);

                if (player === bot || player.isTeammateOf(bot)) {
                    const deck = BotSandbox.shuffle(player.deckZone.cards.map((card) => card.internalName), random);
                    state.deck = deck;
                } else {
                    const hidden = BotSandbox.guessHiddenCards(player, random, memory, guessesFor?.(player) ?? []);
                    hiddenByPlayerId.set(player.id, hidden);
                    state.hand = hidden.hand;
                    state.deck = hidden.deck;
                    state.resources = hidden.resources;
                }

                // a zone the description leaves out is empty; the builder would give it its test defaults
                state.resources ??= [];
                state.hand ??= [];
                state.autoSingleTarget = player.autoSingleTarget === true;
                setup[key] = state;
            });

            const position: ISimulationPosition = {
                activePlayerId: bot.id,
                roundNumber: live.roundNumber,
                isInitiativeClaimed: live.isInitiativeClaimed === true,
                initiativePlayerId: live.initiativePlayer?.id ?? null,
                passedPlayerIds: players.filter((player) => player.passedActionPhase === true).map((player) => player.id),
                prevPlayerPassed: live.prevActionPhasePlayerPassed === true,
                consecutivePassCount: live.consecutivePassCount,
                eliminatedPlayerIds: players.filter((player) => player.eliminated === true).map((player) => player.id),
                endsAtEndOfPhase: live.endsAtEndOfPhase === true,
                teammateHandoffs: live.teammateHandoffs,
                pilotLeaders,
            };
            if (live.isCounterFormat) {
                position.planCounterPlayerId = live.isPlanCounterClaimed ? live.planCounterClaimedByPlayer?.id ?? null : null;
                position.blastCounterPlayerId = live.isBlastCounterClaimed ? live.blastCounterClaimedByPlayer?.id ?? null : null;
            }

            const sandboxHolder: { sandbox: BotSandbox | null } = { sandbox: null };
            const router = {
                id: 'simulation',
                gameWon: () => undefined,
                playerLeft: () => undefined,
                handleGameEnd: () => undefined,
                handleUndoGameEnd: () => undefined,
                handleSerializationFailure: () => undefined,
                handleError: (_game: Game, error: Error) => {
                    if (sandboxHolder.sandbox) {
                        sandboxHolder.sandbox.errored = true;
                        sandboxHolder.sandbox.lastError = error;
                    }
                },
            };

            attempted = { setup, position };
            const playerInfos = players.map((player, index) => ({ id: player.id, username: `sim seat ${index + 1}` }));
            const game = await tools.builder.setUpSimulationGameAsync(setup, tools.cardDataGetter, router, playerInfos, position);

            const sandbox = new BotSandbox(game, game.getPlayerById(bot.id));
            sandboxHolder.sandbox = sandbox;
            sandbox.debugSetup = { setup, position };
            sandbox.copyNames = copyNames;
            sandbox.mapCards(live, bot);
            sandbox.copyAbilityUses(live);
            const copiedHistory = sandbox.copyPhaseHistory(live);
            const copiedPermissions = sandbox.copyDiscardPlayPermissions(live);
            const copiedEffects = sandbox.copyLastingEffects(live);
            if (copiedHistory || copiedPermissions || copiedEffects) {
                // put what was copied in force, and let the action window offer what it now allows
                game.resolveGameState(true);
                game.continue();
            }
            for (const [playerId, hidden] of hiddenByPlayerId) {
                sandbox.markUnknownCards(game.getPlayerById(playerId), hidden);
            }

            // the copy was brought up to date after the snapshot of its first timepoint was taken: rewinding to that
            // timepoint (the search's starting mark) would otherwise undo it, such as which deploys were spent
            game.recaptureCurrentSnapshot();
            return sandbox;
        } catch (error) {
            if (process.env.BOT_SEARCH_DEBUG === 'true') {
                // eslint-disable-next-line no-console
                console.log(`sandbox could not be built: ${(error as Error)?.stack} SETUP ${JSON.stringify(attempted)}`);
            }
            BotSandbox.lastFailure = String((error as Error)?.message ?? error).split(String.fromCharCode(10))[0].slice(0, 300);
            return null;
        }
    }

    /**
     * What the copy puts in the places of `player`'s that the AI player cannot see. Only the number of cards in each
     * place, and which resources are exhausted, is read from the real game; a card's name is read only when `memory`
     * says the AI player has seen that card. The `guesses` take places in the hand that nothing is known about.
     */
    private static guessHiddenCards(player: Player, random: () => number, memory: BotMemory | null, guesses: string[] = []): IHiddenCards {
        const handCards = player.handZone.cards as Card[];
        const resourceCards = player.resourceZone.cards as Card[];
        const deckCards = player.deckZone.cards as Card[];

        // a card that was seen and went back to a hand is taken to be there still: whether it has since been put down
        // as a resource is not something the AI player can tell
        const seenOutOfSight = memory ? [...handCards, ...resourceCards].filter((card) => memory.hasSeen(card)) : [];
        const knownInHand = BotSandbox.shuffle(seenOutOfSight, random).slice(0, handCards.length)
            .map((card) => card.internalName);
        const knownInDeck = memory ? deckCards.filter((card) => memory.hasSeen(card)).map((card) => card.internalName) : [];

        knownInHand.push(...guesses.slice(0, handCards.length - knownInHand.length));
        const unknownHand = handCards.length - knownInHand.length;
        const unknownDeck = deckCards.length - knownInDeck.length;
        const places = unknownHand + resourceCards.length + unknownDeck;

        // further copies of the cards the player has shown are somewhere among the places that cannot be seen
        const likely = memory ? BotSandbox.shuffle(memory.likelyUnseenCopies(player), random).slice(0, places) : [];
        const dealt = BotSandbox.shuffle<IHiddenCard>([
            ...likely.map((name) => ({ name, unknown: false })),
            ...Array.from({ length: places - likely.length }, () => ({ name: unknownCardName, unknown: true })),
        ], random);

        const hand: IHiddenCard[] = [...knownInHand.map((name) => ({ name, unknown: false })), ...dealt.slice(0, unknownHand)];
        const resources = dealt.slice(unknownHand, unknownHand + resourceCards.length);
        const deck = BotSandbox.shuffle([...knownInDeck.map((name) => ({ name, unknown: false })), ...dealt.slice(unknownHand + resourceCards.length)], random);

        return {
            hand: hand.map((entry) => entry.name),
            handUnknown: hand.map((entry) => entry.unknown),
            resources: resources.map((entry, index) => ((resourceCards[index] as unknown as { exhausted?: boolean }).exhausted === true ? { card: entry.name, exhausted: true } : entry.name)),
            resourcesUnknown: resources.map((entry) => entry.unknown),
            deck: deck.map((entry) => entry.name),
            deckUnknown: deck.map((entry) => entry.unknown),
        };
    }

    private static nameOf(cardState: unknown): string | undefined {
        if (typeof cardState === 'string') {
            return cardState;
        }
        return (cardState as { card?: string } | null)?.card ?? undefined;
    }

    /**
     * The description of a player's arenas leaves out every leader unit, as the player's leaders are described apart.
     * A unit that an upgrade has made a leader unit (The Darksaber) is one of them, and is no leader of the player's:
     * without this it would be missing from the copy, upgrades and all. Puts each such unit of `player` into the
     * description where it stands in its arena. A vehicle with a leader for its Pilot is left to
     * {@link takeOutPilotLeaders}.
     */
    private static addUnitsMadeLeaders(live: Game, player: Player, state: Record<string, unknown>): void {
        const deckLeaders = new Set(player.getAllDeckLeaders() as unknown as Card[]);
        const isAttached = (card: Card) => card.isUpgrade() && (card as unknown as { isAttached: () => boolean }).isAttached();
        const isMadeLeader = (card: Card) => card.isLeaderUnit() &&
          !((card as unknown as { upgrades?: Card[] }).upgrades ?? []).some((upgrade) => deckLeaders.has(upgrade));

        for (const arena of ['groundArena', 'spaceArena'] as const) {
            const units = (live[arena].getCards({ controller: player }) as Card[]).filter((card) => !deckLeaders.has(card) && !isAttached(card));
            if (!units.some(isMadeLeader)) {
                continue;
            }

            // the description lists the other units in the order they stand in
            const described = ((state[arena] as unknown[] | undefined) ?? []).slice();
            const inOrder = described.length === units.filter((card) => !card.isLeaderUnit()).length;
            const all: unknown[] = [];
            for (const card of units) {
                if (isMadeLeader(card)) {
                    all.push((card as unknown as { captureCardState: () => unknown }).captureCardState());
                } else if (inOrder && !card.isLeaderUnit()) {
                    all.push(described.shift());
                }
            }
            state[arena] = [...all, ...described];
        }
    }

    /**
     * A leader that is in play as the Pilot of a vehicle is described as neither a leader nor an upgrade the builder can
     * place. Takes each such leader of `player` out of the description (leaving a leader that is not deployed) and
     * returns where it belongs, for the builder to attach it once the vehicle is on the table.
     */
    private static takeOutPilotLeaders(player: Player, state: Record<string, unknown>): NonNullable<ISimulationPosition['pilotLeaders']> {
        const pilots: NonNullable<ISimulationPosition['pilotLeaders']> = [];
        const leaders = player.getAllDeckLeaders() as unknown as Card[];
        leaders.forEach((leader, index) => {
            const key = index === 0 ? 'leader' : 'secondLeader';
            const vehicle = BotSandbox.vehicleOfPilotLeader(leader);
            if (!vehicle) {
                // a leader the description could not capture is at least there, by its name
                state[key] ??= leader.internalName;
                return;
            }

            state[key] = leader.internalName;
            if (vehicle.controller !== player) {
                return;
            }

            // a vehicle with a leader for its Pilot counts as a leader unit, which the description of a player's arenas
            // leaves out: it is added here, without the leader among its upgrades, as the last unit of its name
            type UnitState = string | { card: string; upgrades?: (string | { card: string })[] };
            const arena = vehicle.zoneName === 'spaceArena' ? 'spaceArena' : 'groundArena';
            const units = ((state[arena] as UnitState[] | undefined) ?? []).slice();
            const captured = (vehicle as unknown as { captureCardState: () => UnitState }).captureCardState();
            const vehicleState = typeof captured === 'string' ? { card: captured } : { ...captured };
            vehicleState.upgrades = (vehicleState.upgrades ?? []).filter((upgrade) => (typeof upgrade === 'string' ? upgrade : upgrade.card) !== leader.internalName);
            if (vehicleState.upgrades.length === 0) {
                delete vehicleState.upgrades;
            }

            const nth = units.filter((unit) => (typeof unit === 'string' ? unit : unit.card) === vehicle.internalName).length + 1;
            units.push(vehicleState);
            state[arena] = units;
            pilots.push({ playerId: player.id, leader: leader.internalName, arena, vehicle: vehicle.internalName, nth });
        });
        return pilots;
    }

    /** The vehicle that `leader` is attached to as its Pilot, if it is. */
    private static vehicleOfPilotLeader(leader: Card): Card | null {
        try {
            const pilot = leader as unknown as { deployed?: boolean; isUpgrade: () => boolean; parentCard?: Card };
            return pilot.deployed === true && pilot.isUpgrade() ? pilot.parentCard ?? null : null;
        } catch {
            return null;
        }
    }

    /**
     * A Clone in play is a copy of another unit, which a board description cannot say (a bare Clone is a 0/0 that
     * would not survive the setup). The copy of the game gets the unit it is a copy of in its place, found by its
     * name among the game's cards; a Clone of a card the game does not hold is left out. `copyNames` gets the name
     * each Clone goes by in the copy.
     */
    private static replaceClones(live: Game, player: Player, state: Record<string, unknown>, copyNames: Map<string, string>): void {
        for (const arena of ['groundArena', 'spaceArena'] as const) {
            const entries = state[arena] as (string | { card: string })[] | undefined;
            const clones = (live[arena].getCards({ controller: player }) as Card[]).filter((card) => card.internalName === cloneCardName);
            if (!entries || clones.length === 0) {
                continue;
            }

            let nth = 0;
            state[arena] = entries.flatMap((entry) => {
                if (BotSandbox.nameOf(entry) !== cloneCardName) {
                    return [entry];
                }
                const clone = clones[nth++];
                const original = clone && (live.allCards as Card[]).find((card) =>
                    card.internalName !== cloneCardName && BotSandbox.isNonLeaderUnit(card) && card.title === clone.title && card.subtitle === clone.subtitle);
                if (!original) {
                    return [];
                }
                copyNames.set(clone.uuid, original.internalName);
                return [typeof entry === 'string' ? original.internalName : { ...entry, card: original.internalName }];
            });
        }
    }

    /** Not a type guard on purpose: one would narrow the card away in the conditions it is used in. */
    private static isNonLeaderUnit(card: Card): boolean {
        return card.isUnit() && !card.isLeader();
    }

    /**
     * A board description lists a captured unit by its name only, which leaves its owner to be guessed: right with two
     * players, unless a player holds a unit of their own, and a guess among several opponents at a table of 3 or 4.
     * Names the owner of every captured unit `player` holds by their seat ('player3'), from the captor of the real game
     * that each entry of the description stands for.
     */
    private static nameCapturedUnitOwners(live: Game, player: Player, state: Record<string, unknown>): void {
        const seatOf = new Map(live.getPlayers().map((seatPlayer, index) => [seatPlayer, `player${index + 1}`]));
        const captorsLeft: { name: string; captured: Card[] }[] = [player.base as unknown as Card, ...(live.allArenas.getCards({ controller: player }) as Card[])]
            .map((card) => ({ name: card.internalName, captured: BotSandbox.capturedUnitsOf(card) }))
            .filter((captor) => captor.captured.length > 0);
        const namesOf = (cards: readonly (string | { card: string })[]) => cards.map((card) => (typeof card === 'string' ? card : card.card)).sort()
            .join('|');

        const entries = [state.base, state.leader, state.secondLeader, ...((state.groundArena as unknown[]) ?? []), ...((state.spaceArena as unknown[]) ?? [])];
        for (const entry of entries) {
            const captorState = entry as ICaptorState | null;
            if (!captorState || typeof captorState !== 'object' || !captorState.capturedUnits?.length) {
                continue;
            }
            const wanted = namesOf(captorState.capturedUnits);
            const index = captorsLeft.findIndex((captor) => captor.name === captorState.card && namesOf(captor.captured.map((card) => card.internalName)) === wanted);
            if (index < 0) {
                continue;
            }
            const [captor] = captorsLeft.splice(index, 1);
            captorState.capturedUnits = captor.captured.map((card) => ({ card: card.internalName, owner: seatOf.get(card.owner) }));
        }
    }

    private static capturedUnitsOf(card: Card): Card[] {
        try {
            return ((card as unknown as { capturedUnits?: Card[] }).capturedUnits ?? []).slice();
        } catch {
            return [];
        }
    }

    public static shuffle<T>(items: T[], random: () => number): T[] {
        const result = items.slice();
        for (let i = result.length - 1; i > 0; i--) {
            const j = Math.min(i, Math.floor(random() * (i + 1)));
            [result[i], result[j]] = [result[j], result[i]];
        }
        return result;
    }

    private constructor(game: Game, me: Player) {
        this.game = game;
        this.me = me;
        game.on(EventName.OnCardPlayed, (event: { card?: Card }) => this.noteCardPlayed(event?.card));
        game.on(EventName.OnCardAbilityInitiated, (event: { card?: Card; ability?: unknown }) => this.noteAbilityInitiated(event?.card, event?.ability));
    }

    /** A unit with When Played abilities came into play: whether any of them is used is seen next. */
    private noteCardPlayed(card: Card | undefined): void {
        try {
            const worth = card ? BotEntryAbilities.entryWorth(card) : 0;
            if (worth > 0) {
                const player = card.controller;
                this.entries = [...this.entries, { cardUuid: card.uuid, playerId: player.id, worth, situation: this.situationOf(player, card), worked: false }];
            }
        } catch {
            // a card the copy cannot read is not kept track of
        }
    }

    private noteAbilityInitiated(card: Card | undefined, ability: unknown): void {
        try {
            if (!card || !BotEntryAbilities.isEntryAbility(ability)) {
                return;
            }
            let index = this.entries.length - 1;
            while (index >= 0 && (this.entries[index].cardUuid !== card.uuid || this.entries[index].worked)) {
                index--;
            }
            if (index >= 0) {
                // a new record, not a changed one: the lists kept for earlier marks hold the old one
                this.entries = this.entries.map((record, i) => (i === index ? { ...record, worked: true } : record));
            }
        } catch {
            // not kept track of
        }
    }

    /**
     * The board a card in `player`'s hand would be played onto, as far as it decides whether a When Played ability has
     * anything to work on: how many other units `player` has, and how many their opponents have.
     */
    private situationOf(player: Player, card: Card): string {
        const own = (player.getArenaUnits() as unknown as Card[]).filter((unit) => unit !== card).length;
        const enemy = (player.opponents as Player[]).reduce((sum, opponent) => sum + opponent.getArenaUnits().length, 0);
        return own + ':' + enemy;
    }

    /**
     * What the plays made in the copy so far threw away, to `player`: a unit played with none of its When Played
     * abilities used has lost that part of what it is worth, which the board does not show. Counted against `player`
     * for their own cards and for them for an opponent's. Read at the end of an action, when every ability a play set
     * off has been dealt with; what it finds is remembered for {@link wastesEntry}.
     */
    public entryBalance(player: Player): number {
        if (!this.countsEntries) {
            return 0;
        }
        let balance = 0;
        for (const record of this.entries) {
            const key = record.cardUuid + '|' + record.situation;
            if (record.worked) {
                this.workingEntries.add(key);
                continue;
            }
            this.wastedEntries.add(key);
            balance += record.playerId === player.id ? -record.worth : record.worth;
        }
        return balance;
    }

    /**
     * Whether a line tried earlier has shown that `card`, played from hand onto a board like the one it would be played
     * onto now, gets nothing from its When Played abilities (and no line has shown that it can).
     */
    public wastesEntry(card: Card): boolean {
        try {
            if (!this.countsEntries || card.zoneName !== ZoneName.Hand) {
                return false;
            }
            const key = card.uuid + '|' + this.situationOf(card.controller, card);
            return this.wastedEntries.has(key) && !this.workingEntries.has(key);
        } catch {
            return false;
        }
    }

    /**
     * Brings over how often each ability with a limit has been used: a leader's deploy, a base's epic action, an
     * ability that works once a round. A board description says nothing of that, and the copy would offer a leader
     * that has been deployed and defeated its deploy again.
     */
    private copyAbilityUses(live: Game): void {
        const liveCards = new Map((live.allCards as Card[]).map((card) => [card.uuid, card]));
        const simCards = new Map((this.game.allCards as Card[]).map((card) => [card.uuid, card]));
        const players = live.getPlayers().map((livePlayer) => ({ livePlayer, simPlayer: this.game.getPlayerById(livePlayer.id) }));
        const done = new Set<IUseLimit>();

        for (const [liveUuid, simUuid] of this.liveToSim) {
            const liveLimits = BotSandbox.limitsOf(liveCards.get(liveUuid));
            const simLimits = BotSandbox.limitsOf(simCards.get(simUuid));
            if (liveLimits.length !== simLimits.length) {
                continue;
            }
            liveLimits.forEach((liveLimit, index) => {
                const simLimit = simLimits[index];
                if (!liveLimit || !simLimit || done.has(simLimit)) {
                    return;
                }
                done.add(simLimit);
                try {
                    for (const { livePlayer, simPlayer } of players) {
                        if (!simPlayer) {
                            continue;
                        }
                        if (typeof liveLimit.currentForPlayer === 'function' && typeof simLimit.currentForPlayer === 'function') {
                            const used = Math.min(liveLimit.currentForPlayer(livePlayer), maxAbilityUsesCopied);
                            for (let uses = simLimit.currentForPlayer(simPlayer); uses < used; uses++) {
                                simLimit.increment(simPlayer);
                            }
                        } else if (liveLimit.isAtMax(livePlayer)) {
                            for (let uses = 0; uses < maxAbilityUsesCopied && !simLimit.isAtMax(simPlayer); uses++) {
                                simLimit.increment(simPlayer);
                            }
                        }
                    }
                } catch {
                    // a limit that cannot be read or set stays as the copy has it
                }
            });
        }
    }

    /**
     * Brings over the permissions to play a card from a discard pile for the rest of the phase (Kylo's TIE Silencer,
     * discarded from hand). A board description says nothing of lasting effects, and the copy would not offer the card.
     * A permission that adds an effect of its own when the card enters play is left out: that effect belongs to the
     * real game.
     */
    private copyDiscardPlayPermissions(live: Game): boolean {
        let copied = false;
        for (const livePlayer of live.getPlayers()) {
            for (const liveCard of livePlayer.discardZone.cards as Card[]) {
                const simUuid = this.liveToSim.get(liveCard.uuid);
                const simCard = simUuid != null ? (this.game.allCards as Card[]).find((card) => card.uuid === simUuid) : undefined;
                if (!simCard) {
                    continue;
                }
                try {
                    const permissions = liveCard.getOngoingEffectValues<IPlayPermission>(EffectName.GainPlayPermission)
                        .filter((permission) => permission.zone === ZoneName.Discard && permission.enterPlayEffect == null);
                    for (const permission of permissions) {
                        for (const livePermitted of permission.permittedPlayers) {
                            const simPlayer = this.game.getPlayerById(livePermitted.id);
                            if (!simPlayer) {
                                continue;
                            }
                            const context = new AbilityContext({ game: this.game, source: simCard, player: simPlayer });
                            const system = new CardPhaseLastingEffectSystem({
                                target: simCard,
                                effect: OngoingEffectLibrary.canPlayFromDiscard({ player: simPlayer, adjustCost: permission.adjustCost }),
                            });
                            for (const effect of system.getApplicableEffects(simCard, context)) {
                                this.game.ongoingEffectEngine.add(effect);
                                copied = true;
                            }
                        }
                    }
                } catch {
                    // a permission that cannot be read or made stays out of the copy
                }
            }
        }
        return copied;
    }

    /**
     * Brings over what abilities have set up for the rest of the phase or the round: a keyword gained "for this phase", a
     * change of stats, a discount on the next card, something set to happen later (see {@link BotLastingEffects}).
     */
    private copyLastingEffects(live: Game): boolean {
        const simCards = new Map((this.game.allCards as Card[]).map((card) => [card.uuid, card]));
        const copied = BotLastingEffects.copy(live, this.game, (card) => simCards.get(this.liveToSim.get(card.uuid) ?? ''));
        if (process.env.BOT_SEARCH_DEBUG === 'true' && BotLastingEffects.lastLeftOut.length > 0) {
            // eslint-disable-next-line no-console
            console.log(`sandbox is without these lasting effects: ${BotLastingEffects.lastLeftOut.join('; ')}`);
        }
        return copied;
    }

    /**
     * Brings over what the game has kept track of this phase (the state watchers: cards discarded, played, attacked with,
     * damage dealt, ...) and how many times each card has entered play, which those records and some cards compare
     * against. A board description says nothing of either, and a card whose ability depends on them (Kylo's TIE
     * Silencer, Ruthlessly Efficient: discarded from hand this phase) would do nothing in the copy.
     * Each record names cards and players by their ids in the real game; it is copied with the copy's ids. A record
     * about a card the copy does not hold (one the AI player cannot see) is left out.
     */
    private copyPhaseHistory(live: Game): boolean {
        const simUuidOf = new Map(this.liveToSim);
        for (const livePlayer of live.getPlayers()) {
            const simPlayer = this.game.getPlayerById(livePlayer.id);
            if (simPlayer) {
                simUuidOf.set(livePlayer.uuid, simPlayer.uuid);
            }
        }

        // how many times each card has entered play (a record of "discarded during its Nth time out of play" says which)
        const simCards = new Map((this.game.allCards as Card[]).map((card) => [card.uuid, card]));
        for (const liveCard of live.allCards as Card[]) {
            const simCard = simCards.get(this.liveToSim.get(liveCard.uuid) ?? '');
            try {
                const playIdOf = (card: Card) => card as unknown as { _mostRecentInPlayId?: number };
                const liveValue = playIdOf(liveCard)._mostRecentInPlayId;
                if (simCard && typeof liveValue === 'number' && typeof playIdOf(simCard)._mostRecentInPlayId === 'number') {
                    playIdOf(simCard)._mostRecentInPlayId = liveValue;
                }
            } catch {
                // a card without the counter
            }
        }

        const watchersOf = (game: Game) => (game.stateWatcherRegistrar as unknown as { watchers: Map<string, { getStateUnsafe: () => { entries: unknown[] } }> }).watchers;
        let copied = false;
        try {
            const simWatchers = watchersOf(this.game);
            for (const [name, liveWatcher] of watchersOf(live)) {
                const simWatcher = simWatchers.get(name);
                const liveEntries = liveWatcher.getStateUnsafe().entries;
                if (!simWatcher || !Array.isArray(liveEntries) || liveEntries.length === 0) {
                    continue;
                }
                const entries: unknown[] = [];
                for (const entry of liveEntries) {
                    const mapped = BotSandbox.withCopyIds(entry, simUuidOf);
                    if (mapped !== undefined) {
                        entries.push(mapped);
                    }
                }
                simWatcher.getStateUnsafe().entries = entries;
                copied = true;
            }
        } catch {
            // the copy keeps what it has
        }
        return copied;
    }

    /**
     * `value` (a state watcher's record) with every game object id of the real game replaced by the copy's. Undefined
     * when it names a game object the copy has no counterpart for.
     */
    private static withCopyIds(value: unknown, simUuidOf: Map<string, string>): unknown {
        if (typeof value === 'string') {
            if (simUuidOf.has(value)) {
                return simUuidOf.get(value);
            }
            // an id of a game object (Name_123) that the copy does not hold
            return (/^[A-Za-z]\w*_\d+$/).test(value) ? undefined : value;
        }
        if (Array.isArray(value)) {
            const items: unknown[] = [];
            for (const item of value) {
                const mapped = BotSandbox.withCopyIds(item, simUuidOf);
                if (mapped === undefined) {
                    return undefined;
                }
                items.push(mapped);
            }
            return items;
        }
        if (value instanceof Set) {
            const mapped = BotSandbox.withCopyIds([...value], simUuidOf);
            return mapped === undefined ? undefined : new Set(mapped as unknown[]);
        }
        if (value instanceof Map) {
            const mapped = BotSandbox.withCopyIds([...value.entries()], simUuidOf);
            return mapped === undefined ? undefined : new Map(mapped as [unknown, unknown][]);
        }
        if (value != null && typeof value === 'object') {
            const result: Record<string, unknown> = {};
            for (const [key, item] of Object.entries(value)) {
                const mapped = BotSandbox.withCopyIds(item, simUuidOf);
                if (mapped === undefined && item !== undefined) {
                    return undefined;
                }
                result[key] = mapped;
            }
            return result;
        }
        return value;
    }

    /** The limits on a card's abilities, in the order the card lists the abilities (null for one without a limit). */
    private static limitsOf(card: Card | undefined): (IUseLimit | null)[] {
        if (!card) {
            return [];
        }
        try {
            const abilities = [
                ...card.getActionAbilities(),
                ...((card as unknown as { getTriggeredAbilities?: () => unknown[] }).getTriggeredAbilities?.() ?? []),
            ] as unknown as { limit?: IUseLimit | null }[];
            return abilities.map((ability) => ability.limit ?? null);
        } catch {
            return [];
        }
    }

    /** The card of the real game that `simCard` stands for, by uuid; undefined for one the simulation made or guessed. */
    public liveUuidOf(simUuid: string): string | undefined {
        return this.simToLive.get(simUuid);
    }

    public simUuidOf(liveUuid: string): string | undefined {
        return this.liveToSim.get(liveUuid);
    }

    /** Whether the copy's card `simUuid` only stands in for a card the AI player knows nothing about. */
    public isUnknown(simUuid: string): boolean {
        return this.unknownUuids.has(simUuid);
    }

    /**
     * Notes which of the copy's cards of `simPlayer` are stand-ins: in each zone, as many of the cards with the stand-in's
     * name as the zone was given stand-ins (which of several cards of one name they are makes no difference).
     */
    private markUnknownCards(simPlayer: Player, hidden: IHiddenCards): void {
        const zones: [readonly Card[], boolean[]][] = [
            [simPlayer.handZone.cards as Card[], hidden.handUnknown],
            [simPlayer.resourceZone.cards as Card[], hidden.resourcesUnknown],
            [simPlayer.deckZone.cards as Card[], hidden.deckUnknown],
        ];
        for (const [cards, unknown] of zones) {
            const standIns = cards.filter((card) => card.internalName === unknownCardName).slice(0, unknown.filter(Boolean).length);
            for (const card of standIns) {
                this.unknownUuids.add(card.uuid);
            }
        }
    }

    /** Remembers the start of the current action, for {@link rewind}. */
    public mark(): number {
        const mark = this.game.takeManualSnapshot(this.me);
        this.entriesAtMark.set(mark, this.entries);
        return mark;
    }

    /** Returns the game to the start of the action that `mark` was taken at. */
    public rewind(mark: number): boolean {
        this.errored = false;
        try {
            if (!this.game.rollbackForSimulation({ type: SnapshotType.Manual, playerId: this.me.id, snapshotId: mark })) {
                if (process.env.BOT_SEARCH_DEBUG === 'true') {
                    // eslint-disable-next-line no-console
                    console.log('sandbox rewind refused');
                }
                return false;
            }

            // chat is not part of a snapshot, and nobody reads a simulation's
            this.game.gameChat.messages.length = 0;
            this.entries = this.entriesAtMark.get(mark) ?? [];
            const newMark = this.game.takeManualSnapshot(this.me);
            if (process.env.BOT_SEARCH_DEBUG === 'true' && (newMark !== mark || this.errored)) {
                // eslint-disable-next-line no-console
                console.log(`sandbox rewind went wrong: mark ${mark} -> ${newMark}, error ${this.lastError?.stack}
SETUP ${JSON.stringify(this.debugSetup)}`);
            }
            return newMark === mark && !this.errored;
        } catch (error) {
            if (process.env.BOT_SEARCH_DEBUG === 'true') {
                // eslint-disable-next-line no-console
                console.log(`sandbox rewind failed: ${(error as Error).stack}`);
            }
            return false;
        }
    }

    /** Has `playerId` send `command`, as a client would. False when the game failed on it. */
    public apply(playerId: string, command: BotCommand): boolean {
        this.errored = false;
        const [name, ...args] = command;
        try {
            (this.game as unknown as Record<string, (...commandArgs: unknown[]) => unknown>)[name](playerId, ...args);
            this.game.continue();
        } catch {
            this.errored = true;
        }
        return !this.errored;
    }

    /**
     * Pairs the cards both games have in the same place: everything in play, every discard pile, and the resources and
     * hand of the AI player and of its Doubles teammate. The copy lists each zone in the order of the original, so equal names pair off in order.
     */
    private mapCards(live: Game, bot: Player): void {
        for (const livePlayer of live.getPlayers()) {
            const simPlayer = this.game.getPlayerById(livePlayer.id);

            this.pair([livePlayer.base as unknown as Card], [simPlayer.base as unknown as Card]);
            this.pair(livePlayer.getAllDeckLeaders() as unknown as Card[], simPlayer.getAllDeckLeaders() as unknown as Card[]);
            this.pair(livePlayer.discardZone.cards as Card[], simPlayer.discardZone.cards as Card[]);
            if (livePlayer === bot || livePlayer.isTeammateOf(bot)) {
                this.pair(livePlayer.resourceZone.cards as Card[], simPlayer.resourceZone.cards as Card[]);
                this.pair(livePlayer.handZone.cards as Card[], simPlayer.handZone.cards as Card[]);
            }

            for (const arena of ['groundArena', 'spaceArena'] as const) {
                const liveCards = (live[arena].getCards({ controller: livePlayer }) as Card[]).filter((card) => !this.isAttached(card));
                const simCards = (this.game[arena].getCards({ controller: simPlayer }) as Card[]).filter((card) => !this.isAttached(card));
                this.pair(liveCards, simCards);
            }
            this.pairUpgrades(livePlayer.base as unknown as Card);
        }
    }

    private pair(liveCards: readonly Card[], simCards: readonly Card[]): void {
        const unpaired = simCards.slice();
        for (const liveCard of liveCards) {
            const name = this.copyNames.get(liveCard.uuid) ?? liveCard.internalName;
            const index = unpaired.findIndex((simCard) => simCard.internalName === name);
            if (index < 0) {
                continue;
            }
            const [simCard] = unpaired.splice(index, 1);
            this.liveToSim.set(liveCard.uuid, simCard.uuid);
            this.simToLive.set(simCard.uuid, liveCard.uuid);
            this.pairUpgrades(liveCard);
        }
    }

    private pairUpgrades(liveCard: Card): void {
        const simUuid = this.liveToSim.get(liveCard.uuid);
        const simCard = simUuid ? this.game.allCards.find((card) => card.uuid === simUuid) : null;
        const liveUpgrades = this.upgradesOf(liveCard);
        if (simCard && liveUpgrades.length > 0) {
            this.pair(liveUpgrades, this.upgradesOf(simCard));
        }
    }

    private upgradesOf(card: Card): Card[] {
        try {
            return ((card as unknown as { upgrades?: Card[] }).upgrades ?? []).slice();
        } catch {
            return [];
        }
    }

    private isAttached(card: Card): boolean {
        try {
            return card.isUpgrade() && (card as unknown as { isAttached: () => boolean }).isAttached();
        } catch {
            return false;
        }
    }
}
