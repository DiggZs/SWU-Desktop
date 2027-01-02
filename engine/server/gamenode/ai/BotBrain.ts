import type { Game } from '../../game/core/Game';
import type { Player } from '../../game/core/Player';
import type { Card } from '../../game/core/card/Card';
import { KeywordName, PhaseName, ZoneName } from '../../game/core/Constants';
import { DisplayCardSelectionState, PromptType, StatefulPromptType } from '../../game/core/gameSteps/PromptInterfaces';
import { PlotRevealPromptTitle } from '../../game/abilities/keyword/PlotReveal';
import type { IButton } from '../../game/core/gameSteps/PromptInterfaces';
import { GameCommand } from '../SocketCommands';
import { BotSandbox } from './BotSandbox';
import type { ISimulationTools } from './BotSandbox';
import { BotCounters, CounterButton } from './BotCounters';
import { BotCredits } from './BotCredits';
import { BotDiscard } from './BotDiscard';
import { BotEvaluator } from './BotEvaluator';
import { BotUpgrades } from './BotUpgrades';
import { BotMemory } from './BotMemory';
import { BotSearch } from './BotSearch';
import { PlanStepKind } from './BotSearch';
import type { IBotSearchSettings, IPlanStep, IRootLine, ISearchResult } from './BotSearch';
import type { IAiReviewLine, IAiReviewSearch } from '../history/AiReviewLog';
import { DeckKnowledge } from './DeckKnowledge';
import { BotRemoval } from './BotRemoval';
import type { IRemovalProfile } from './BotRemoval';
import { BotEntryAbilities } from './BotEntryAbilities';

/**
 * How strong an AI player is. The two play by the same rules of thumb and know the same things about their own deck;
 * what sets them apart is how far ahead they look at the start of each action, and what they make of the cards they
 * cannot see: Normal goes only by what is on the table, Hard also by the cards the other player has shown so far.
 */
export enum BotDifficulty {
    Normal = 'normal',
    Hard = 'hard',
}

/** The difficulty a client asked for by name, or null when it is not one. The names of the earlier levels still work. */
export function parseBotDifficulty(value: unknown): BotDifficulty | null {
    switch (typeof value === 'string' ? value.toLowerCase() : value) {
        case 'hard':
            return BotDifficulty.Hard;
        case 'normal':
        case 'medium':
        case 'easy':
            return BotDifficulty.Normal;
        default:
            return null;
    }
}

/** A command exactly as a client would send it on the `game` socket event: the command name, then its arguments. */
export type BotCommand = [GameCommand, ...unknown[]];

enum Polarity {
    Harmful = 'harmful',
    Beneficial = 'beneficial',
    Unknown = 'unknown',
}

interface IActionCandidate {
    card: Card;
    title: string;
    score: number;
    key: string;

    /** For an attack, the target the score was worked out for. */
    attackTarget?: Card;

    /** Whether it plays a unit that changes nothing on the table as it arrives (see {@link BotEntryAbilities.arrivesQuietly}). */
    playsQuietly?: boolean;

    /** Whether it plays a unit from hand. */
    playsUnit?: boolean;
}

/** What an AI teammate would do with its team's action, for telling the human who holds it. */
export interface ITeamActionSuggestion {

    /** In the bot's words, e.g. "attack AI 1's base with Wampa". */
    text: string;

    /** Whether it is worth pressing the point (a win, a kill, a big play), not merely something it could do. */
    urgent: boolean;
}

interface IAttackEstimate {
    target: Card;
    score: number;
}

const harmfulWords = /(damage|defeat|exhaust|capture|return .* to (its|their) owner|bounce|discard|lose|loses|can't|cannot|take control|-\d|gets? -|destroy|remove)/i;
const beneficialWords = /(heal|shield|experience|ready|\+\d|gets? \+|gain|give|rescue|attack with|restore|protect|sentinel|advantage)/i;

/**
 * A penalty to a unit's stats that an effect hands out: "give a unit -4/-0" (with a hyphen, or the dash card texts
 * use). Not "this unit gets -1/-0", which is no choice of whom.
 */
const statPenaltyGiven = /\bgive\b(?! this unit)[^.]*?[-\u2013\u2212]\d+\/[-\u2013\u2212]\d+/i;

/** "Heal 2 damage from a unit" names damage, and deals none. */
const healedDamage = /\bheal\b[^.]*?\bdamage\b/gi;

/** How a bot is set up, beyond its difficulty. */
export interface IBotBrainOptions {

    /** Whether it looks ahead before it acts (it does by default). */
    search?: boolean;


    /**
     * For experiments: false has it look ahead without counting what a unit played with its When Played abilities
     * unused has thrown away (see `BotSandbox.entryBalance`). It counts that by default, unless `BOT_ENTRY_VALUE` is false.
     */
    entryValue?: boolean;

    /**
     * Whether a Hard bot checks its best lines against the hands its opponents likely hold, pictured from their deck
     * lists (see `BotBrain.handGuesses`). On unless `BOT_HAND_GUESSES` is false; false is for experiments.
     */
    handGuesses?: boolean;

    /**
     * Whether a unit that an enemy attack is about to defeat attacks first (see `BotEvaluator.threatenedFirst`). On
     * unless `BOT_THREATENED_FIRST` is false; false is for experiments.
     */
    threatenedFirst?: boolean;

    /**
     * Whether its look-ahead weighs each base by how the race stands (see `BotEvaluator.raceStance`). On unless
     * `BOT_RACE_CLOCK` is false; false is for experiments.
     */
    raceClock?: boolean;

    /**
     * Whether it counts a constant effect on a whole side's units for the units still to come (see
     * `BotEvaluator.lastingEffects`). On unless `BOT_LASTING_EFFECTS` is false; false is for experiments.
     */
    lastingEffects?: boolean;
}

/** A look ahead: the copy of the game it was made on, what it found, and the line the bot takes from it. */
interface ISearchRun {
    sandbox: BotSandbox;
    result: ISearchResult;
    steps: IPlanStep[];

    /** What hands were dealt to the opponents for the second look, for the record (see BotBrain.handGuesses). */
    guessNote?: string;
}

/** Guessed cards in opponents' hands, by player id, and how likely it is that they hold something like them. */
/** One answer of the line of play a search settled on, as it is to be given in the real game. */
interface IPlannedAnswer {
    step: IPlanStep;

    /** The step's card in the real game, for a step that clicks one. */
    liveCardUuid?: string;
}

/** How many times the bot may act on one prompt before it stops trying anything clever with it. */
const maxAttemptsPerPrompt = 14;

/**
 * An AI player. It reads the prompt the engine has given its {@link Player} the way a client would, and answers with
 * the command a client would send.
 *
 * At the start of its own action it looks ahead ({@link chooseCommandAsync}): it tries its lines of play on a private
 * copy of the game ({@link BotSandbox}, {@link BotSearch}) and then plays the best one out, answer by answer: two
 * actions ahead on Normal, up to five on Hard. Everything else (and every prompt where the real game turns out
 * differently from the copy) is answered by the heuristics in this class, which need nothing but the prompt in front
 * of them.
 *
 * It never reads another player's hand, deck or resources. A Hard bot remembers which of their cards it has seen
 * ({@link BotMemory}); apart from that it keeps nothing about the game between calls, so undo and rollback need no
 * handling here.
 */
export class BotBrain {
    private readonly difficulty: BotDifficulty;
    private readonly random: () => number;

    private attemptsByPrompt = new Map<string, number>();
    private selectionSizeByPrompt = new Map<string, number>();
    private triedByPrompt = new Map<string, Set<string>>();
    private intendedActionTitle: string | null = null;

    /** The action last started from an action window, and how far the game had got then. */
    private lastAction: { key: string; progress: string } | null = null;

    /** Actions that turned out to change nothing (cancelled, or with no effect) in the round `fruitlessRound`. */
    private fruitlessActions = new Set<string>();
    private fruitlessRound = -1;

    /** How many of the bot's commands in a row the game has failed on with an error. */
    private errorStreak = 0;

    /** Whether this bot looks ahead at the start of its actions. */
    private readonly searches: boolean;

    /** The rest of the line of play the last search settled on. */
    private plan: { answers: IPlannedAnswer[]; next: number } | null = null;

    /** How far the game had got when the bot last searched: a search that changed nothing is not repeated. */
    private lastSearchProgress: string | null = null;

    /**
     * Doubles: what the bot last told its human teammate it would do with the team's action (see
     * {@link suggestTeamAction}), and the board it said so on. A teammate who then leaves it the action gets that.
     */
    private promisedAction: { progress: string; candidate: IActionCandidate } | null = null;

    /** The attack the bot is making because it said it would: the attacker, and the defender it named. */
    private promisedAttack: { attacker: Card; target: Card } | null = null;

    /** Answers prompts inside a search, for every player: this bot's heuristics, with none of its memory. */
    private searchAdvisor: BotBrain | null = null;

    /** Whether a Hard bot guesses at its opponents' hands (see {@link handGuesses}). */
    private readonly guessesHands: boolean;

    /** Weighs the Twin Suns counters (see {@link BotCounters}). */
    private readonly counters = new BotCounters(new BotEvaluator());

    /** Whether its look-ahead weighs each base by how the race stands (see {@link IBotBrainOptions.raceClock}). */
    private readonly weighsRace: boolean;

    /** Judges positions for its rules of thumb. */
    private readonly evaluator = new BotEvaluator();

    /** What a Hard bot has seen of the other players' cards. */
    private readonly memory: BotMemory | null;

    /** What the last search found, for the development trace. */
    public lastSearchSummary: string | null = null;

    /** What the last search found, for the game's AI review (see AiReviewLog): the best first actions it weighed. */
    public lastReview: IAiReviewSearch | null = null;

    /** Cards this bot is never to act with: in a copy of the game, the stand-ins for cards nobody has seen. */
    public ignoresCard: ((card: Card) => boolean) | null = null;

    /** The bot that plays lines out to the end of the round inside a search, by rule of thumb, for every player. */
    private playoutBrain: BotBrain | null = null;


    /** Whether its look-ahead counts When Played abilities that a play left unused (see {@link IBotBrainOptions.entryValue}). */
    private readonly countsEntries: boolean;

    /**
     * Doubles: the line an AI player found for its AI teammate when it left its team's action to them, by game and by
     * the teammate's id. The teammate plays it instead of looking for a line of its own, which would take as long
     * again and, with other guesses at the cards nobody can see, might not come to the same action.
     */
    /**
     * With hand guesses: the share of the time for the usual look ahead, how many of its best first actions are looked
     * at again with hands dealt to the opponents, and how much that second look counts.
     */
    private static readonly plainLookShare = 0.75;
    private static readonly recheckedFirstActions = 3;
    private static readonly dealtHandsWeight = 0.5;

    private static readonly handedOverPlans = new WeakMap<Game, Map<string, { progress: string; answers: IPlannedAnswer[] }>>();

    public constructor(difficulty: BotDifficulty, random: () => number = Math.random, options: IBotBrainOptions = {}) {
        this.difficulty = difficulty;
        this.random = random;
        this.searches = options.search ?? process.env.BOT_SEARCH !== 'false';
        this.countsEntries = options.entryValue ?? process.env.BOT_ENTRY_VALUE !== 'false';
        this.guessesHands = options.handGuesses ?? process.env.BOT_HAND_GUESSES !== 'false';
        this.evaluator.threatenedFirst = options.threatenedFirst ?? process.env.BOT_THREATENED_FIRST !== 'false';
        this.weighsRace = options.raceClock ?? process.env.BOT_RACE_CLOCK !== 'false';
        this.evaluator.lastingEffects = options.lastingEffects ?? process.env.BOT_LASTING_EFFECTS !== 'false';
        this.memory = difficulty === BotDifficulty.Hard ? new BotMemory() : null;
    }

    /** Shows the bot the table as it is now. Called whenever the game has moved on, whoever's move it was. */
    public observe(game: Game, player: Player): void {
        try {
            this.memory?.observe(game, player);
        } catch {
            // a table it cannot read is one it learns nothing from
        }
    }

    /**
     * How hard this bot looks ahead. `BOT_SEARCH_MS` and `BOT_SEARCH_DEPTH` override it, for experiments, and
     * `BOT_SEARCH_STEPS` gives it a budget of answers played instead of a time, for tests (see `budgetSteps`).
     */
    private searchSettings(game: Game, player: Player): IBotSearchSettings {
        // the same breadth for both: what Hard adds is depth, and the time that takes. A table of three or four players
        // takes about twice as long to play a line out on, so Normal gets the time its two actions need there.
        // Hard also plays its lines out to the end of the round before it judges them, where that has proved the better
        // use of its time (measured against Normal on real decks): with two players and in Twin Suns, but not in
        // Doubles, where the same time spent on looking deeper wins more games. `BOT_PLAYOUT` overrides it either way.
        const playsRoundOut = process.env.BOT_PLAYOUT === 'true' || (process.env.BOT_PLAYOUT !== 'false' && !game.isDoubles);
        const settings: IBotSearchSettings = this.difficulty === BotDifficulty.Hard
            ? { maxDepth: 5, beamWidths: [5, 3, 2, 2], budgetMs: 4000, playsRoundOut }
            : { maxDepth: 2, beamWidths: [5], budgetMs: game.getPlayers().length > 2 ? 2000 : 600 };

        const budgetMs = Number(process.env.BOT_SEARCH_MS);
        if (Number.isFinite(budgetMs) && budgetMs > 0) {
            settings.budgetMs = budgetMs;
        }
        const budgetSteps = Number(process.env.BOT_SEARCH_STEPS);
        if (Number.isInteger(budgetSteps) && budgetSteps > 0) {
            settings.budgetSteps = budgetSteps;
        }
        const maxDepth = Number(process.env.BOT_SEARCH_DEPTH);
        if (Number.isInteger(maxDepth) && maxDepth > 0) {
            settings.maxDepth = maxDepth;
        }

        // Hard knows the opponents' deck lists, and so what removal they may hold; Normal reads only the board
        if (this.difficulty === BotDifficulty.Hard) {
            settings.removalThreats = this.removalThreats(player);
        }
        settings.threatenedFirst = this.evaluator.threatenedFirst;
        settings.raceClock = this.weighsRace;
        settings.lastingEffects = this.evaluator.lastingEffects;

        if (game.isDoubles) {
            // Shared turns: an AI teammate is offered the action once, when its action looks better than any of this
            // bot's own. A human teammate who left the action to the bot gets it back only when the bot has nothing
            // worth doing (see leavesActionToTeammate), and the bot does not end the round for both of them.
            // Nor does it end the round on an AI teammate who still has something worth an action: taking the
            // initiative or passing costs the team everything that teammate could still have done this round. So
            // while there is another way to go on (the teammate can be given the action, or the bot has something
            // worth doing itself), ending the round is not among the lines it compares.
            const teammate = player.teammate;
            const canHandOver = game.canHandActionToTeammate(player);
            settings.rootHandoff = canHandOver && teammate?.isBot === true && game.teammateHandoffs === 0;
            if (teammate != null && (!teammate.isBot || game.teammateHandoffs > 0)) {
                // The action was left to this bot (by a person, or by an AI teammate this team turn): ending the round
                // is for the one who gave it. With nothing worth doing the bot gives the action back (see
                // leavesActionToTeammate), and only when it cannot does it end the round itself.
                settings.rootMayEndRound = !canHandOver;
            } else if (teammate != null) {
                // anything at all the teammate could usefully do counts here, down to a small attack
                const teammateHasPlay = (this.bestTeamAction(game, teammate)?.score ?? 0) > 0;
                settings.rootMayEndRound = !(teammateHasPlay && (settings.rootHandoff || this.hasActionWorthTaking(game, player)));
            }
        }
        return settings;
    }

    /**
     * Doubles: whether the bot, holding its team's action with a human teammate who can take it back, should give it
     * back: it has nothing worth an action, and ending the round is the human's call.
     */
    private leavesActionToTeammate(game: Game, player: Player): boolean {
        if (!game.isDoubles || player.teammate == null || !game.canHandActionToTeammate(player)) {
            return false;
        }
        // an AI teammate gets the action back only if it was the one who gave it
        if (player.teammate.isBot && game.teammateHandoffs === 0) {
            return false;
        }

        return !this.hasActionWorthTaking(game, player);
    }

    /** Whether `player`, at the start of their action, has anything the rules of thumb think worth doing. */
    private hasActionWorthTaking(game: Game, player: Player): boolean {
        try {
            for (const card of player.promptState.selectableCards as Card[]) {
                if (this.candidatesForCard(game, player, card).some((candidate) => candidate.score > 0 && !this.fruitlessActions.has(candidate.key))) {
                    return true;
                }
            }
        } catch {
            return true;
        }
        return false;
    }

    /**
     * The next command for `player`, or null when there is nothing for them to do. With `tools`, a bot that looks ahead
     * does so at the start of its action; without them (or when the game cannot be copied) this is {@link chooseCommand}.
     */
    public async chooseCommandAsync(game: Game, player: Player, tools: ISimulationTools | null): Promise<BotCommand | null> {
        this.observe(game, player);
        if (!this.searches || !tools || this.errorStreak > 0 || !BotBrain.needsToAct(game, player)) {
            this.plan = null;
            return this.chooseCommand(game, player);
        }

        const state = player.promptState;
        if (state.promptType === PromptType.ActionWindow) {
            // a new action: whatever was left of the last line no longer applies
            this.plan = null;
            if (this.leavesActionToTeammate(game, player)) {
                return this.chooseCommand(game, player);
            }

            const progress = this.progressOf(game);
            const promised = this.takePromisedAction(game, player, progress);
            if (promised) {
                // its human teammate left it the action after being told what it would do with it: it does that,
                // rather than look ahead and perhaps settle on something else
                this.lastSearchSummary = 'what it told its teammate it would do';
                this.triedFor(state.promptUuid).add(promised.key);
                this.intendedActionTitle = promised.title;
                this.lastAction = { key: promised.key, progress };
                this.promisedAttack = promised.attackTarget ? { attacker: promised.card, target: promised.attackTarget } : null;
                return [GameCommand.CardClicked, promised.card.uuid];
            }
            this.promisedAttack = null;

            const handedOver = BotBrain.handedOverPlans.get(game)?.get(player.id);
            if (handedOver) {
                BotBrain.handedOverPlans.get(game).delete(player.id);
            }
            if (handedOver?.progress === progress && handedOver.answers.length > 0) {
                this.lastSearchProgress = progress;
                this.lastSearchSummary = 'the line its teammate found';
                this.plan = { answers: handedOver.answers, next: 0 };
            } else if (progress !== this.lastSearchProgress) {
                this.lastSearchProgress = progress;
                const promptUuid = state.promptUuid;
                const plan = await this.searchAsync(game, player, tools);

                // the copy takes a moment to build: make sure the game is still asking the same thing
                if (BotBrain.needsToAct(game, player) && player.promptState.promptUuid === promptUuid) {
                    this.plan = plan;
                }
            }
        }

        return this.nextPlannedCommand(game, player) ?? this.chooseCommand(game, player);
    }

    /** Looks ahead from the start of `player`'s action. Null when the game cannot be copied or no line was found. */
    private async searchAsync(game: Game, player: Player, tools: ISimulationTools): Promise<{ answers: IPlannedAnswer[]; next: number } | null> {
        this.lastSearchSummary = null;
        this.lastReview = null;
        try {
            const settings = this.searchSettings(game, player);
            const guesses = this.difficulty === BotDifficulty.Hard && this.guessesHands ? this.handGuesses(player) : null;
            const found = guesses
                ? await this.searchWithGuessesAsync(game, player, tools, settings, guesses)
                : await this.runSearchAsync(game, player, tools, settings, null);
            if (!found) {
                return null;
            }
            const { sandbox, result, steps } = found;
            this.lastReview = { summary: null, lines: this.reviewLines(game, player, found) };

            // only this bot's own answers are its to give, and only as far as the real game has the cards they name
            const answersOf = (playerId: string) => {
                const answers: IPlannedAnswer[] = [];
                for (const step of steps.filter((candidate) => candidate.playerId === playerId)) {
                    const liveCardUuid = step.cardUuid != null ? sandbox.liveUuidOf(step.cardUuid) : undefined;
                    if (step.cardUuid != null && liveCardUuid == null) {
                        break;
                    }
                    answers.push({ step, liveCardUuid });
                }
                return answers;
            };
            const answers = answersOf(player.id);

            // Doubles: the best line is the teammate's. An AI teammate is given it along with the action.
            const teammate = player.teammate;
            if (teammate?.isBot === true && steps[0]?.playerId === player.id && steps[0].buttonArg === 'teammateActs') {
                let plans = BotBrain.handedOverPlans.get(game);
                if (!plans) {
                    plans = new Map();
                    BotBrain.handedOverPlans.set(game, plans);
                }
                plans.set(teammate.id, { progress: this.progressOf(game), answers: answersOf(teammate.id) });
            }

            if (process.env.BOT_SEARCH_DEBUG === 'true' && (result.linesTried <= 1 || answers.length === 0)) {
                console.log(`THIN SEARCH (${result.linesTried} lines, ${answers.length} answers) SETUP ${JSON.stringify(sandbox.debugSetup)}`);
            }
            this.lastSearchSummary = `${result.linesTried} lines, ${result.stepsPlayed} steps, depth ${result.depthReached}, ${result.elapsedMs} ms, score ${result.score.toFixed(1)}`;
            if (result.playouts > 0) {
                this.lastSearchSummary += `, ${result.playouts} played out in ${result.playoutMs} ms`;
            }
            if (found.guessNote) {
                this.lastSearchSummary += `, ${found.guessNote}`;
            }
            this.lastReview.summary = this.lastSearchSummary;
            if (process.env.BOT_TRACE === 'true') {
                this.lastSearchSummary += `, picks ${result.picks.join(' | ')}`;
            }
            if (result.slowestStepMs >= 1000) {
                this.lastSearchSummary += `, SLOW STEP ${result.slowestStepMs} ms: ${result.slowestStep}`;
                if (process.env.BOT_SEARCH_DEBUG === 'true' || result.slowestStepMs >= 5000) {
                    console.log(`SLOW STEP ${result.slowestStepMs} ms: ${result.slowestStep} SETUP ${JSON.stringify(sandbox.debugSetup)}`);
                }
            }
            return answers.length > 0 ? { answers, next: 0 } : null;
        } catch {
            return null;
        }
    }

    /**
     * Hard: the likely hand of each opponent who holds cards it knows nothing about, from their deck list: of the cards
     * whose whereabouts it cannot see (in their hand, deck or face-down resources, less any it has seen go there), as
     * the opponent would have kept and resourced them (see {@link DeckKnowledge.likelyHand}). Only how many cards are
     * in each of those places is read from the real game. By opponent id; null when there is no hand to picture.
     */
    private handGuesses(player: Player): Map<string, string[]> | null {
        const dealt = new Map<string, string[]>();
        for (const opponent of player.opponents as Player[]) {
            const hand = opponent.handZone.cards as Card[];
            const resources = opponent.resourceZone.cards as Card[];
            const seen = (card: Card) => this.memory?.hasSeen(card) === true;
            // a card seen to go into the hand or the resources is taken to be in the hand (see BotSandbox.guessHiddenCards)
            const seenAway = [...hand, ...resources].filter(seen).length;
            const handSize = hand.length - Math.min(hand.length, seenAway);
            if (opponent.eliminated || handSize === 0) {
                continue;
            }
            const resourcesChosen = Math.max(0, (hand.length + resources.length) - seenAway - handSize);
            const likely = DeckKnowledge.likelyHand(this.unseenCardsOf(opponent), handSize, resourcesChosen, this.random);
            if (likely.length > 0) {
                dealt.set(opponent.id, likely.map((card) => card.internalName));
            }
        }
        return dealt.size > 0 ? dealt : null;
    }

    /**
     * The cards of `opponent`'s deck list whose whereabouts the bot cannot see: in their hand, deck or face-down
     * resources, less any it has seen go there. Read only as a list of cards, as anyone who knows the deck list could.
     */
    private unseenCardsOf(opponent: Player): Card[] {
        const seen = (card: Card) => this.memory?.hasSeen(card) === true;
        return [...opponent.handZone.cards, ...opponent.resourceZone.cards, ...opponent.deckZone.cards]
            .filter((card) => !seen(card as Card)) as Card[];
    }

    /**
     * Hard: the removal each opponent may be holding, from their deck list (see {@link BotRemoval}), for weighing the
     * risk of leaving an attack until later (see {@link BotEvaluator.exposedAttackValue}). By opponent id.
     */
    private removalThreats(player: Player): Map<string, IRemovalProfile> {
        const threats = new Map<string, IRemovalProfile>();
        for (const opponent of player.opponents as Player[]) {
            if (!opponent.eliminated) {
                threats.set(opponent.id, BotRemoval.profileOf(this.unseenCardsOf(opponent)));
            }
        }
        return threats;
    }

    /**
     * Hard, with {@link handGuesses}: looks ahead as usual on most of the time, with the opponents' unseen cards taken to
     * be ones they will not play, and then, on the rest, looks again at only the few first actions that came out best,
     * with hands dealt to the opponents from their deck lists, which they play as they see fit. Of those first actions,
     * it takes the one that does best across the two looks.
     */
    private async searchWithGuessesAsync(game: Game, player: Player, tools: ISimulationTools, settings: IBotSearchSettings, guesses: Map<string, string[]>): Promise<ISearchRun | null> {
        // the budget's share for each look: of the time, and of the answers played when that is the budget
        const plainShareOf = (budget: number) => Math.max(1, Math.round(budget * BotBrain.plainLookShare));
        const plainBudget = plainShareOf(settings.budgetMs);
        const plainSteps = settings.budgetSteps == null ? undefined : plainShareOf(settings.budgetSteps);
        const plain = await this.runSearchAsync(game, player, tools, { ...settings, budgetMs: plainBudget, budgetSteps: plainSteps }, null);
        if (!plain) {
            return null;
        }

        const keyOf = (run: ISearchRun, steps: IPlanStep[]) => this.lineKey(run, steps, player);
        const bestKey = keyOf(plain, plain.steps);
        // only lines either look has looked into are weighed: one scored only by where its first action leaves the
        // board may be one the opponent wins from. When the plain look loses with every one of them, what it pictured in
        // the opponents' hidden cards (further copies of cards they have shown) may be what decided it: then every line
        // is looked at again with the dealt hands, as the one that only puts the loss off may not be the best of them
        const lookedInto = plain.result.rootLines.filter((line) => line.lookedInto).sort((a, b) => b.score - a.score);
        const allLost = lookedInto.length > 0 && lookedInto[0].score <= -BotEvaluator.win / 2;
        const candidates = allLost ? lookedInto : lookedInto.slice(0, BotBrain.recheckedFirstActions);
        if (candidates.length < 2 || !candidates.some((line) => keyOf(plain, line.steps) === bestKey)) {
            return plain;
        }

        // the second look starts only from the cards those first actions start with (and may still end the round)
        const firstCards = new Set(candidates
            .map((line) => line.steps.find((step) => step.playerId === player.id)?.cardUuid)
            .filter((uuid) => uuid != null)
            .map((uuid) => plain.sandbox.liveUuidOf(uuid))
            .filter((uuid) => uuid != null));
        const guessedBudget = { budgetMs: Math.max(1, settings.budgetMs - plainBudget), budgetSteps: plainSteps == null ? undefined : Math.max(1, settings.budgetSteps - plainSteps) };
        const guessed = await this.runSearchAsync(game, player, tools, { ...settings, ...guessedBudget },
            (opponent) => guesses.get(opponent.id) ?? [], firstCards);
        if (!guessed) {
            return plain;
        }
        const guessedScores = new Map<string, number>();
        for (const line of guessed.result.rootLines.filter((candidate) => candidate.lookedInto)) {
            guessedScores.set(keyOf(guessed, line.steps), line.score);
        }
        // the plain pick is only set aside for a line that both looks have scored
        if (!guessedScores.has(bestKey)) {
            return plain;
        }

        // (a pass gives way to an action that does as well: see BotSearch.actRatherThanPass)
        let best: { steps: IPlanStep[]; value: number } | null = null;
        for (const line of candidates) {
            const withGuesses = guessedScores.get(keyOf(plain, line.steps));
            if (withGuesses == null) {
                continue;
            }
            const value = ((1 - BotBrain.dealtHandsWeight) * line.score) + (BotBrain.dealtHandsWeight * withGuesses);
            const actsInstead = best != null && BotSearch.isPass(best.steps) && !BotSearch.isPass(line.steps) && BotSearch.sameScore(value, best.value);
            const passesInstead = best != null && !BotSearch.isPass(best.steps) && BotSearch.isPass(line.steps) && BotSearch.sameScore(value, best.value);
            if (!best || actsInstead || (value > best.value && !passesInstead)) {
                best = { steps: line.steps, value };
            }
        }
        if (!best) {
            return plain;
        }
        const changed = keyOf(plain, best.steps) !== bestKey;
        return {
            ...plain,
            steps: best.steps,
            guessNote: `dealt ${Array.from(guesses.values()).map((hand) => hand.join('+'))
                .join(' / ')}${changed ? ', changed its pick' : ''}`,
        };
    }

    /** A first action: the bot's own answers in it, named by what they are in the real game. */
    private lineKey(run: ISearchRun, steps: IPlanStep[], player: Player): string {
        return steps
            .filter((step) => step.playerId === player.id)
            .map((step) => `${step.kind}:${step.cardUuid != null ? run.sandbox.liveUuidOf(step.cardUuid) ?? '?' : ''}:${step.buttonArg ?? ''}`)
            .join('>');
    }

    /** The best first actions a look ahead weighed, in words, for the game's AI review. */
    private reviewLines(game: Game, player: Player, run: ISearchRun): IAiReviewLine[] {
        const chosen = this.lineKey(run, run.steps, player);
        const titleOf = (card: Card) => (card.subtitle ? `${card.title}, ${card.subtitle}` : card.title);
        const describe = (steps: IPlanStep[]) => steps
            .filter((step) => step.playerId === player.id)
            .slice(0, 2)
            .map((step, index) => {
                if (step.kind !== PlanStepKind.Card) {
                    return `[${step.buttonText ?? step.buttonArg ?? step.kind}]`;
                }
                const uuid = step.cardUuid != null ? run.sandbox.liveUuidOf(step.cardUuid) : undefined;
                const card = uuid != null ? game.allCards.find((candidate) => candidate.uuid === uuid) as Card | undefined : undefined;
                if (!card) {
                    return 'a card not in play yet';
                }
                const owner = card.controller === player ? '' : `${card.controller?.name}'s `;
                const played = index === 0 && card.zoneName === ZoneName.Hand ? 'play ' : '';
                return `${played}${owner}${titleOf(card)}`;
            })
            .join(' -> ');
        // a score of the first look is not one to hold against the scores of the deeper look the others got
        const noteOf = (line: IRootLine) => (line.firstLookOnly ? ' (scored by the first look only, not looked into further)' : '');
        // the lines looked into first: a score of a line that was not is only what its first action leaves on the board
        return [...run.result.rootLines]
            .sort((a, b) => Number(b.lookedInto) - Number(a.lookedInto) || b.score - a.score)
            .slice(0, 3)
            .map((line) => ({ text: `${describe(line.steps)}${noteOf(line)}`, score: line.score, chosen: this.lineKey(run, line.steps, player) === chosen }));
    }

    /**
     * One look ahead, on a copy of the game with `guessesFor` in the opponents' hands (see {@link BotSandbox.createAsync}).
     * `firstCards` (by their uuids in the real game), when given, are the only cards the bot's first action may start with.
     */
    private async runSearchAsync(
        game: Game,
        player: Player,
        tools: ISimulationTools,
        baseSettings: IBotSearchSettings,
        guessesFor: ((opponent: Player) => string[]) | null,
        firstCards: Set<string> | null = null
    ): Promise<ISearchRun | null> {
        const sandbox = await BotSandbox.createAsync(tools, game, player, this.random, this.memory, guessesFor);
        if (!sandbox) {
            this.lastSearchSummary = `no copy of the game${BotSandbox.lastFailure ? `: ${BotSandbox.lastFailure}` : ''}`;
            return null;
        }
        this.searchAdvisor ??= new BotBrain(BotDifficulty.Hard, this.random, { search: false, threatenedFirst: this.evaluator.threatenedFirst });
        const advisor = this.searchAdvisor;
        // by the rules of thumb of Normal: those of Hard give up a small action to take the initiative, which would
        // cut short the very rounds that are being played out
        this.playoutBrain ??= new BotBrain(BotDifficulty.Normal, this.random, { search: false, threatenedFirst: this.evaluator.threatenedFirst });
        const playoutBrain = this.playoutBrain;
        // nor is a card that the lines tried so far have shown to get nothing from its When Played abilities on
        // a board like this one: a player who would not throw that away is not played out as throwing it away
        sandbox.countsEntries = this.countsEntries;
        const learnsFromLines = !game.isMultiplayer;
        playoutBrain.ignoresCard = (card) => sandbox.isUnknown(card.uuid) || (learnsFromLines && sandbox.wastesEntry(card));
        const playout = {
            begin: () => playoutBrain.forgetPrompts(),
            choose: (simGame: Game, simPlayer: Player) => playoutBrain.chooseCommand(simGame, simPlayer),
        };
        // what the real game offers the bot now is what its first action can start with
        const settings: IBotSearchSettings = { ...baseSettings };
        // (firstCards come from an earlier look, which was held to these already)
        const offered = (firstCards ? Array.from(firstCards) : (player.promptState.selectableCards as Card[]).map((card) => card.uuid))
            .map((uuid) => sandbox.simUuidOf(uuid))
            .filter((uuid) => uuid != null);
        if (offered.length > 0 || firstCards != null) {
            settings.rootCardUuids = new Set(offered);
        }
        const charged: IBotSearchSettings = { ...settings, paysWithNeededCard: (simGame, simPlayer) => advisor.paysWithNeededCard(simGame, simPlayer) };
        const search = new BotSearch(sandbox, charged, (simGame, simPlayer) => advisor.adviseAfresh(simGame, simPlayer), BotBrain.needsToAct, playout);
        const result = search.run();
        playoutBrain.ignoresCard = null;
        if (!result) {
            this.lastSearchSummary = 'no line found';
            return null;
        }
        return { sandbox, result, steps: result.steps };
    }

    /** The next answer of the planned line, if the prompt in front of `player` takes it. */
    private nextPlannedCommand(game: Game, player: Player): BotCommand | null {
        const answer = this.plan?.answers[this.plan.next];
        if (!answer) {
            this.plan = null;
            return null;
        }

        const command = BotSearch.commandFor(answer.step, game, player, (liveGame, livePlayer) => this.adviseForPrompt(liveGame, livePlayer), answer.liveCardUuid);
        if (!command) {
            // the real game has gone another way than the copy did
            this.plan = null;
            return null;
        }
        this.plan.next++;
        return command;
    }

    /** Drops what the bot keeps from one prompt to the next, before it is put in front of another game or position. */
    public forgetPrompts(): void {
        this.attemptsByPrompt.clear();
        this.selectionSizeByPrompt.clear();
        this.triedByPrompt.clear();
        this.intendedActionTitle = null;
        this.lastAction = null;
        this.fruitlessActions.clear();
        this.fruitlessRound = -1;
        this.errorStreak = 0;
    }

    /** What the heuristics would answer to the prompt in front of `player`: any prompt but an action window. */
    public adviseForPrompt(game: Game, player: Player): BotCommand | null {
        try {
            return this.chooseForPrompt(game, player) ?? this.lastResort(game, player, 1);
        } catch {
            return this.lastResort(game, player, 1);
        }
    }

    /**
     * {@link adviseForPrompt} for a look ahead. In a real game the bot remembers what it answered a prompt with, so as
     * to try something else when the answer is refused. A look ahead asks about one prompt several times (whether there
     * is an answer, then for the answer, and again each time it plays the line over), and must be told the same every
     * time: the answer the bot will give when the real game gets there.
     */
    public adviseAfresh(game: Game, player: Player): BotCommand | null {
        this.forgetPrompts();
        return this.adviseForPrompt(game, player);
    }

    /**
     * Told by the lobby after each command whether the game threw an error while handling it. After an error the bot
     * works through the prompt's other options instead of sending the same command again.
     */
    public noteCommandResult(failed: boolean): void {
        this.errorStreak = failed ? this.errorStreak + 1 : 0;
        if (failed) {
            this.plan = null;
        }
    }

    /** Whether the game is waiting on `player` for a choice. */
    public static needsToAct(game: Game, player: Player): boolean {
        if (!player || player.eliminated || game.isEnded || game.finishedAt != null) {
            return false;
        }

        const prompt = game.getCurrentOpenPrompt();
        if (!prompt) {
            return false;
        }

        try {
            if (!prompt.activeCondition(player)) {
                return false;
            }
        } catch {
            return false;
        }

        const state = player.promptState;
        return state.buttons.some((button: IButton) => !button.disabled) ||
          state.selectableCards.length > 0 ||
          state.displayCards.length > 0 ||
          state.selectNumber != null ||
          state.dropdownListOptions.length > 0 ||
          state.distributeAmongTargets != null;
    }

    /** The next command for `player`, or null when there is nothing for them to do. */
    public chooseCommand(game: Game, player: Player): BotCommand | null {
        if (!BotBrain.needsToAct(game, player)) {
            return null;
        }

        const state = player.promptState;
        const promptUuid = state.promptUuid;

        // a prompt that takes many clicks (choose 16 cards) is making headway as long as its selection keeps changing
        const selectionSize = (state.selectedCards ?? []).length;
        const madeHeadway = this.selectionSizeByPrompt.has(promptUuid) && this.selectionSizeByPrompt.get(promptUuid) !== selectionSize;
        this.selectionSizeByPrompt.set(promptUuid, selectionSize);

        const attempts = madeHeadway ? 1 : (this.attemptsByPrompt.get(promptUuid) ?? 0) + 1;
        this.attemptsByPrompt.set(promptUuid, attempts);
        this.forgetOldPrompts(promptUuid);

        // nothing the prompt offers is being accepted: stop rather than hammer the game with refused commands
        if (attempts > maxAttemptsPerPrompt * 4 || this.errorStreak > maxAttemptsPerPrompt * 4) {
            return null;
        }
        if (this.errorStreak > 0) {
            return this.lastResort(game, player, this.errorStreak + 1);
        }

        try {
            if (attempts > maxAttemptsPerPrompt) {
                return this.lastResort(game, player, attempts - maxAttemptsPerPrompt);
            }
            return this.chooseForPrompt(game, player) ?? this.lastResort(game, player, 1);
        } catch {
            return this.lastResort(game, player, attempts);
        }
    }

    private forgetOldPrompts(currentPromptUuid: string) {
        if (this.attemptsByPrompt.size > 40) {
            for (const key of Array.from(this.attemptsByPrompt.keys())) {
                if (key !== currentPromptUuid) {
                    this.attemptsByPrompt.delete(key);
                    this.triedByPrompt.delete(key);
                    this.selectionSizeByPrompt.delete(key);
                }
            }
        }
    }

    private chooseForPrompt(game: Game, player: Player): BotCommand | null {
        const state = player.promptState;
        const prompt = game.getCurrentOpenPrompt();
        const promptName = prompt?.constructor?.name ?? '';

        if (state.promptType === PromptType.ActionWindow) {
            return this.chooseAction(game, player);
        }

        if (promptName === 'MulliganPrompt') {
            return this.chooseMulligan(player);
        }

        if (state.promptType === PromptType.Resource) {
            return this.chooseResources(game, player);
        }

        if (state.distributeAmongTargets != null) {
            return this.chooseDistribution(game, player);
        }

        if (state.promptType === PromptType.ActionSelection) {
            return this.chooseActionSelection(player);
        }

        if (state.displayCards.length > 0) {
            return this.chooseDisplayCards(game, player);
        }

        if (state.selectNumber != null) {
            if (BotCredits.isCreditAmountPrompt(state.promptTitle)) {
                return this.menuButton(player, String(BotCredits.amountToPay(player, state.selectNumber.min, state.selectNumber.max)));
            }
            return this.menuButton(player, String(state.selectNumber.max));
        }

        if (BotCredits.isPayWithCreditsMenu(state.menuTitle)) {
            const payWithout = (state.buttons as IButton[]).find((button) => !button.disabled && button.text === BotCredits.payWithoutCreditsButton);
            if (payWithout && !BotCredits.wantsToPayWithCredits(player)) {
                return this.clickButton(player, payWithout);
            }
        }

        if (state.dropdownListOptions.length > 0) {
            return this.menuButton(player, state.dropdownListOptions[0]);
        }

        if (state.selectableCards.length > 0) {
            return this.chooseCards(game, player);
        }

        const singleTarget = this.chooseSingleOptionalTarget(game, player) ?? this.chooseOptionalTrigger(game, player);
        if (singleTarget) {
            return singleTarget;
        }

        return this.chooseButton(player);
    }

    /**
     * "You may trigger this ability" for an ability whose target is already chosen (the only unit it could go on):
     * passed when it would go only on cards it is not meant for, as when Doctor Hemlock's On Attack would give his
     * own side the Weakness token. Null (decide as usual) when the ability has no card target.
     */
    private chooseOptionalTrigger(game: Game, player: Player): BotCommand | null {
        if (player.promptState.promptType !== PromptType.OptionalTrigger) {
            return null;
        }
        const context = BotBrain.contextOf(game.getCurrentOpenPrompt() as any);
        const targets: Card[] = [];
        try {
            for (const chosen of Object.values(context?.targets ?? {})) {
                for (const card of (Array.isArray(chosen) ? chosen : [chosen])) {
                    if (card?.uuid && card.controller) {
                        targets.push(card as Card);
                    }
                }
            }
        } catch {
            return null;
        }
        const pass = (player.promptState.buttons as IButton[]).find((button) => button.arg === 'pass' && !button.disabled);
        if (targets.length === 0 || !pass) {
            return null;
        }
        const polarity = this.polarityOf(game, player);
        const wanted = targets.some((card) => this.bestTarget(player, [card], polarity, true) != null);
        return wanted ? null : this.clickButton(player, pass);
    }

    /**
     * A "may" ability with one card it could go on asks "Trigger the effect on target X, or Pass": weighed like any
     * other target, so it passes rather than give its own unit a Weakness token, or an enemy unit a Shield.
     */
    private chooseSingleOptionalTarget(game: Game, player: Player): BotCommand | null {
        const target = (game.getCurrentOpenPrompt() as any)?.properties?.optionalTarget as Card | undefined;
        if (!target) {
            return null;
        }
        const buttons = (player.promptState.buttons as IButton[]).filter((button) => !button.disabled);
        const pass = buttons.find((button) => button.text === 'Pass');
        const trigger = buttons.find((button) => button !== pass);
        if (!pass || !trigger) {
            return null;
        }
        const wanted = this.bestTarget(player, [target], this.polarityOf(game, player), true);
        return this.clickButton(player, wanted ? trigger : pass);
    }

    // ----------------------------------------------------------------------------------------------- setup

    private chooseMulligan(player: Player): BotCommand | null {
        const buttons: IButton[] = player.promptState.buttons;
        const keep = buttons.find((button) => button.text === 'Keep' && !button.disabled);
        const mulligan = buttons.find((button) => button.text === 'Mulligan' && !button.disabled);
        if (!keep || !mulligan) {
            return this.clickButton(player, keep ?? mulligan ?? null);
        }

        // it knows its own deck list: the hand is compared with what that deck would deal instead
        return this.clickButton(player, new DeckKnowledge(player).shouldMulligan(this.random) ? mulligan : keep);
    }

    private chooseResources(game: Game, player: Player): BotCommand | null {
        const state = player.promptState;
        const prompt = game.getCurrentOpenPrompt() as unknown as { nCardsToResource?: number };
        const needed = prompt?.nCardsToResource ?? 1;
        const selected = (state.selectedCards ?? []) as Card[];
        const done: IButton | undefined = state.buttons.find((button: IButton) => !button.disabled);
        const hand = (player.handZone.cards as Card[]).filter((card) => !selected.includes(card));

        if (selected.length >= needed || hand.length === 0) {
            return this.clickButton(player, done ?? null);
        }

        // it goes by what is left in its own deck: whether another resource will be needed, and which card in hand it
        // will miss least
        const optional = selected.length === 0 && done != null;
        const knowledge = new DeckKnowledge(player);
        if (optional && !knowledge.wantsAnotherResource(hand)) {
            return this.clickButton(player, done);
        }
        return [GameCommand.CardClicked, this.minBy(hand, (card) => knowledge.keepValue(card, hand)).uuid];
    }

    // ----------------------------------------------------------------------------------------------- action window

    private chooseAction(game: Game, player: Player): BotCommand | null {
        const state = player.promptState;
        const tried = this.triedFor(state.promptUuid);
        this.intendedActionTitle = null;

        // an action that brought the bot straight back here with nothing having happened is not tried again this round;
        // every new action window has a new prompt id, so `tried` alone would let the bot repeat it for ever
        if (this.fruitlessRound !== game.roundNumber) {
            this.fruitlessRound = game.roundNumber;
            this.fruitlessActions.clear();
        }
        const progress = this.progressOf(game);
        if (this.lastAction?.progress === progress) {
            this.fruitlessActions.add(this.lastAction.key);
        }
        this.lastAction = null;

        const candidates: IActionCandidate[] = [];
        for (const card of state.selectableCards as Card[]) {
            if (this.ignoresCard?.(card)) {
                continue;
            }
            for (const candidate of this.candidatesForCard(game, player, card)) {
                if (!tried.has(candidate.key) && !this.fruitlessActions.has(candidate.key)) {
                    candidates.push(candidate);
                }
            }
        }

        const worthwhile = candidates.filter((candidate) => candidate.score > 0);
        if (worthwhile.length > 0) {
            worthwhile.sort((a, b) => b.score - a.score);

            // a unit that changes nothing as it arrives waits for the attacks worth making: an attack put off is one the
            // opponents can take away first, by defeating or bouncing the unit, and the new unit would come in exhausted
            // anyway. A Sentinel, an Ambush, an upgrade or an event may still go first, as they can make the attack better.
            // Any unit waits too while one of the bot's units is about to be defeated by an enemy attack before it attacks.
            const top = worthwhile[0];
            const attack = top.playsQuietly
                ? worthwhile.find((candidate) => candidate.attackTarget != null)
                : (top.playsUnit ? worthwhile.find((candidate) => candidate.attackTarget != null && this.evaluator.isThreatenedBeforeAttacking(game, player, candidate.card)) : undefined);
            const choice = attack ?? top;

            // a hard bot takes the initiative rather than spend its turn on something marginal
            if (this.difficulty === BotDifficulty.Hard && choice.score < 2.5 && !game.isInitiativeClaimed && !game.isCounterFormat && this.mayStopEarly(game, player)) {
                return this.passOrClaim(game, player);
            }

            // Twin Suns: the initiative is taken before someone else takes it, when the turn order it gives is worth
            // clearly more than the action (at either level, so that the players a search plays out race for it too)
            if (game.isCounterFormat && this.counters.claimsInitiativeNow(game, player, this.availableCounters(player), choice.score)) {
                return this.clickButton(player, this.enabledButton(player, CounterButton.Initiative));
            }

            tried.add(choice.key);
            this.intendedActionTitle = choice.title;
            this.lastAction = { key: choice.key, progress };
            return [GameCommand.CardClicked, choice.card.uuid];
        }

        return this.passOrClaim(game, player);
    }

    /**
     * A summary of the board that changes whenever an action has really done something: cards moved, resources or
     * cards exhausted, damage dealt, tokens or upgrades gained. An action that was cancelled part-way leaves it as it was
     * (the chat does not: an ability can announce itself before its cost is paid).
     */
    private progressOf(game: Game): string {
        const parts: (string | number)[] = [game.roundNumber];
        for (const player of game.getPlayers()) {
            try {
                const anyPlayer = player as any;
                parts.push(
                    player.hand.length, player.drawDeck.length, player.discard.length, player.resources.length,
                    player.readyResourceCount, anyPlayer.creditTokenCount ?? 0, anyPlayer.hasTheForce ? 1 : 0,
                    player.base?.damage ?? 0, player.passedActionPhase ? 1 : 0, player.eliminated ? 1 : 0
                );
                for (const leader of player.getAllDeckLeaders() as any[]) {
                    parts.push(`${leader.zoneName}${leader.exhausted ? 'x' : ''}`);
                }
                for (const unit of player.getArenaUnits() as any[]) {
                    parts.push(`${unit.uuid}:${unit.damage ?? 0}:${unit.exhausted ? 'x' : ''}:${unit.upgrades?.length ?? 0}:${unit.getPower?.() ?? ''}:${unit.getHp?.() ?? ''}`);
                }
            } catch {
                parts.push('?');
            }
        }
        return parts.join('|');
    }

    private candidatesForCard(game: Game, player: Player, card: Card): IActionCandidate[] {
        const results: IActionCandidate[] = [];
        let actions: any[] = [];
        try {
            actions = (card.getActions() as any[]).filter((action) => action.meetsRequirements(action.createContext(player)) === '');
        } catch {
            return results;
        }

        for (const action of actions) {
            let title = '';
            try {
                title = action.getTitle(action.createContext(player)) ?? '';
            } catch {
                title = action.title ?? '';
            }

            let score: number;
            let attackTarget: Card | undefined;
            let playsQuietly = false;
            let playsUnit = false;
            if (action.isAttackAction()) {
                const estimate = this.estimateAttack(game, player, card);
                score = estimate?.score ?? -1;
                attackTarget = estimate?.target;
            } else if (action.isPlayCardAbility()) {
                score = this.playScore(game, player, card);
                playsQuietly = BotEntryAbilities.arrivesQuietly(card);
                playsUnit = card.isUnit();
            } else if ((/^deploy/i).test(title)) {
                score = 14;
            } else {
                score = this.abilityScore(game, player, card, action, title);
            }

            results.push({ card, title, score, key: `${card.uuid}:${title}`, attackTarget, playsQuietly, playsUnit });
        }

        return results;
    }

    private playScore(game: Game, player: Player, card: Card): number {
        const cost = this.costOf(card);
        const friendlyUnits = player.getArenaUnits().length;
        const enemyUnits = player.getEnemyArenaUnits().length;

        if (card.isUnit()) {
            return 6 + (cost * 1.5) + (this.unitValue(card) * 0.3);
        }

        if (card.isUpgrade()) {
            // an upgrade made for an enemy unit (Condemn, a Bounty) needs one to go on; any other needs one of ours
            if (BotUpgrades.isHarmfulUpgrade(card)) {
                return enemyUnits > 0 ? 3 + cost : -1;
            }
            return friendlyUnits > 0 ? 4 + cost : -1;
        }

        // an event: most of them need something on the board to act on
        if (friendlyUnits + enemyUnits === 0) {
            return this.difficulty === BotDifficulty.Hard ? -1 : 1;
        }

        // one that only helps a unit is wasted (or worse) with none of ours in play, one that only hurts with no enemy
        const text = BotRemoval.eventTextOf(card);
        const harmful = harmfulWords.test(text);
        const beneficial = beneficialWords.test(text);
        const mentionsBaseOrPlayer = (/base|player|opponent|draw|resource|create|token unit/i).test(text);
        if (!mentionsBaseOrPlayer) {
            if (beneficial && !harmful && friendlyUnits === 0) {
                return -1;
            }
            if (harmful && !beneficial && enemyUnits === 0) {
                return -1;
            }
        }
        return 3 + cost;
    }

    private abilityScore(game: Game, player: Player, card: Card, action: any, title: string): number {
        let hasEffect = true;
        try {
            hasEffect = action.hasAnyLegalEffects(action.createContext(player));
        } catch {
            hasEffect = true;
        }
        if (!hasEffect) {
            return -1;
        }

        // an ability that only hurts needs an enemy to point it at
        if (harmfulWords.test(title) && !beneficialWords.test(title) && player.getEnemyArenaUnits().length === 0 && !(/base/i).test(title)) {
            return -1;
        }

        // one that costs a card from our hand is only worth it for a card the hand can spare
        if (BotDiscard.costsACardFromHand(action, player) && this.spareHandCard(game, player) == null) {
            return -1;
        }
        return 3;
    }

    /**
     * Whether the prompt in front of `player` has them pay an ability's cost with a card of their own hand, and the
     * hand cannot spare one (see {@link spareHandCard}).
     */
    public paysWithNeededCard(game: Game, player: Player): boolean {
        try {
            const selectable = player.promptState.selectableCards as Card[];
            if (selectable.length === 0 || selectable.some((card) => card.controller !== player || card.zoneName !== ZoneName.Hand)) {
                return false;
            }
            const ability = BotBrain.contextOf(game.getCurrentOpenPrompt())?.ability;
            return ability != null && BotDiscard.costsACardFromHand(ability, player) && this.spareHandCard(game, player) == null;
        } catch {
            return false;
        }
    }

    /** About what the card a player keeps of the two they draw each round costs to play. */
    private static readonly drawnCardSpend = 2;

    /**
     * How many of `player`'s resources would stay unused over the next two rounds for want of cards to spend them on:
     * what they will have in each, less the most the cards of their hand can use of it (each played in one of the two
     * rounds or in neither; `without` left out), and less what the cards they draw are likely to use.
     */
    private unusedSoon(player: Player, without: Card | null = null): number {
        const resources = Math.min(60, this.numberFrom(() => player.resources.length, 0));
        const first = resources + 1;
        const second = resources + 2;
        const drawn = this.numberFrom(() => player.drawDeck.length, 10) > 0 ? BotBrain.drawnCardSpend : 0;

        // every pair of totals the cards can come to, the first round's total times 64 plus the second's
        let totals = new Set<number>([0]);
        for (const card of player.handZone.cards as Card[]) {
            const cost = Math.round(this.costOf(card));
            if (card === without || cost <= 0 || cost > second) {
                continue;
            }
            const withCard = new Set(totals);
            for (const total of totals) {
                const inFirst = Math.floor(total / 64);
                const inSecond = total % 64;
                if (inFirst + cost <= first) {
                    withCard.add(((inFirst + cost) * 64) + inSecond);
                }
                if (inSecond + cost <= second) {
                    withCard.add((inFirst * 64) + inSecond + cost);
                }
            }
            totals = withCard;
        }
        let least = Number.POSITIVE_INFINITY;
        for (const total of totals) {
            least = Math.min(least, Math.max(0, first - Math.floor(total / 64) - drawn) + Math.max(0, second - (total % 64) - drawn));
        }
        return least;
    }

    /**
     * A card of `player`'s hand that costs them little to discard now: one that can still be played from the discard
     * pile, or else the one worth least of those whose loss leaves no more of the next two rounds' resources unused (a card
     * that could be played from the discard pile another time is kept for that). Null when the hand needs each card it
     * holds: a card given up from such a hand costs its controller those resources too.
     */
    private spareHandCard(game: Game, player: Player): Card | null {
        const hand = player.handZone.cards as Card[];
        const notLost = hand.find((card) => BotDiscard.isPlayableOnceDiscarded(game, player, card));
        if (notLost) {
            return notLost;
        }
        const unused = this.unusedSoon(player);
        const spare = hand.filter((card) => !BotDiscard.playsFromDiscard(card) && this.unusedSoon(player, card) <= unused);
        return spare.length > 0 ? this.minBy(spare, (card) => this.cardValue(card)) : null;
    }

    /**
     * Doubles: the action the bot told its human teammate it would take, when that teammate has now left it the action
     * on the same board and the game still offers it. Null otherwise. What was said is forgotten either way.
     */
    private takePromisedAction(game: Game, player: Player, progress: string): IActionCandidate | null {
        const promise = this.promisedAction;
        this.promisedAction = null;
        try {
            const teammate = player.teammate;
            if (!promise || promise.progress !== progress || !game.isDoubles || teammate == null || teammate.isBot || game.teammateHandoffs === 0) {
                return null;
            }
            const candidate = promise.candidate;
            if (!(player.promptState.selectableCards as Card[]).includes(candidate.card)) {
                return null;
            }
            // the same action is still there to take (and, for an attack, the defender it named is still in play)
            const stillOffered = this.candidatesForCard(game, player, candidate.card).some((other) => other.key === candidate.key);
            const target = candidate.attackTarget;
            const targetStands = target == null || target.isBase() || target.zoneName === ZoneName.GroundArena || target.zoneName === ZoneName.SpaceArena;
            return stillOffered && targetStands ? candidate : null;
        } catch {
            return null;
        }
    }

    /**
     * Doubles: what this bot would do with its team's action if its teammate, who holds it, left the action to the bot.
     * Null when it has nothing worth interrupting them for. The bot keeps to it: see {@link takePromisedAction}.
     */
    public suggestTeamAction(game: Game, player: Player): ITeamActionSuggestion | null {
        const best = this.bestTeamAction(game, player);
        if (!best || best.score < 3) {
            this.promisedAction = null;
            return null;
        }
        // what it says is what it does, if it is left the action on this board
        this.promisedAction = { progress: this.progressOf(game), candidate: best };

        const nameOf = (card: Card) => (card.isBase() ? `${card.controller.name}'s base` : card.title);
        let text: string;
        if (best.attackTarget) {
            text = `attack ${nameOf(best.attackTarget)} with ${best.card.title}`;
        } else if ((/^deploy/i).test(best.title)) {
            text = `deploy ${best.card.title}`;
        } else if (best.card.zoneName === ZoneName.Hand) {
            text = `play ${best.card.title}`;
        } else {
            text = `use ${best.card.title}`;
        }
        return { text, urgent: best.score >= 14 };
    }

    /** Doubles: the best thing the rules of thumb find for `player` to do, whoever holds the team's action. */
    private bestTeamAction(game: Game, player: Player): IActionCandidate | null {
        if (!game.isDoubles || player.passedActionPhase || player.eliminated) {
            return null;
        }

        let best: IActionCandidate | null = null;
        try {
            const cards = new Set<Card>([
                ...(player.hand as Card[]),
                ...(player.getArenaUnits() as Card[]),
                ...(player.getAllDeckLeaders() as unknown as Card[]),
                player.base as unknown as Card,
            ]);
            for (const card of cards) {
                for (const candidate of this.candidatesForCard(game, player, card)) {
                    if (!best || candidate.score > best.score) {
                        best = candidate;
                    }
                }
            }
        } catch {
            return null;
        }
        return best;
    }

    /**
     * Whether the bot may give up an action it could still take. In Doubles that would end the round for its teammate
     * as well, so there it only does so while it can leave the action to an AI teammate instead.
     */
    private mayStopEarly(game: Game, player: Player): boolean {
        if (!game.isDoubles) {
            return true;
        }
        return player.teammate?.isBot === true && game.teammateHandoffs === 0 && game.canHandActionToTeammate(player);
    }

    private passOrClaim(game: Game, player: Player): BotCommand | null {
        const buttons: IButton[] = player.promptState.buttons;
        const enabled = (arg: string) => buttons.find((button) => button.arg === arg && !button.disabled);

        const blast = enabled('claimBlast');
        const plan = enabled('claimPlan');
        const initiative = enabled('claimInitiative');
        const pass = enabled('pass');

        // Doubles: taking the initiative or passing ends the round for the whole team, so with nothing worth doing the
        // action goes to the teammate first. A human teammate always gets it back to make that call themself; an AI
        // teammate gets it once, and whoever is left holding it ends the team's round.
        const teammateActs = enabled('teammateActs');
        if (teammateActs && player.teammate != null) {
            return this.clickButton(player, teammateActs);
        }

        if (blast || plan) {
            // Twin Suns counters: the one that gains the most, counting what the others cost in an opponent's hands
            const counter = this.counters.bestCounter(game, player, this.availableCounters(player));
            const button = counter ? this.enabledButton(player, counter) : undefined;
            if (button) {
                return this.clickButton(player, button);
            }
        }

        return this.clickButton(player, initiative ?? pass ?? null);
    }

    /** The Twin Suns counters `player` can take from the action window in front of them. */
    private availableCounters(player: Player): CounterButton[] {
        return Object.values(CounterButton).filter((counter) => this.enabledButton(player, counter) != null);
    }

    private enabledButton(player: Player, arg: string): IButton | undefined {
        return (player.promptState.buttons as IButton[]).find((button) => button.arg === arg && !button.disabled);
    }

    private chooseActionSelection(player: Player): BotCommand | null {
        const buttons: IButton[] = player.promptState.buttons;
        const choices = buttons.filter((button) => button.arg !== 'cancel' && !button.disabled);
        const intended = choices.find((button) => this.intendedActionTitle != null && button.text.endsWith(this.intendedActionTitle));
        const withEffect = choices.find((button) => (button as any).hasLegalEffects !== false);
        return this.clickButton(player, intended ?? withEffect ?? choices[0] ?? buttons[0] ?? null);
    }

    // ----------------------------------------------------------------------------------------------- combat

    private estimateAttack(game: Game, player: Player, attacker: Card): IAttackEstimate | null {
        const targets: Card[] = [];
        const unitsInArenaOf = (opponent: Player) => (opponent.getArenaUnits() as Card[]).filter((unit) => unit.zoneName === attacker.zoneName);
        const ignoresSentinel = this.hasKeyword(attacker, KeywordName.Saboteur);

        for (const opponent of player.opponents) {
            if (opponent.eliminated) {
                continue;
            }

            // in Doubles a Sentinel protects its controller's teammate as well
            const sentinels = (opponent.team as Player[])
                .flatMap((defender) => unitsInArenaOf(defender))
                .filter((unit) => this.hasKeyword(unit, KeywordName.Sentinel));
            if (sentinels.length > 0 && !ignoresSentinel) {
                targets.push(...sentinels.filter((sentinel) => sentinel.controller === opponent));
            } else {
                targets.push(...unitsInArenaOf(opponent), opponent.base as unknown as Card);
            }
        }

        return this.bestAttackTarget(game, player, attacker, targets);
    }

    private bestAttackTarget(game: Game, player: Player, attacker: Card, targets: Card[]): IAttackEstimate | null {
        // Doubles: a base with no HP left stays on the table, and hitting it again does nothing
        if (game.isDoubles) {
            targets = targets.filter((target) => !target.isBase() || this.remainingHpOf(target) > 0);
        }
        if (targets.length === 0) {
            return null;
        }

        let best: IAttackEstimate | null = null;
        for (const target of targets) {
            const score = this.attackScore(game, player, attacker, target);
            if (!best || score > best.score) {
                best = { target, score };
            }
        }
        return best;
    }

    private attackScore(game: Game, player: Player, attacker: Card, target: Card): number {
        const power = this.powerOf(attacker);

        if (target.isBase()) {
            const remaining = this.remainingHpOf(target);
            if (game.isDoubles) {
                return this.doublesBaseAttackScore(target, power, remaining);
            }
            if (power >= remaining) {
                // winning the game outright, or in Twin Suns ending it while ahead
                return this.wouldWinIfEliminated(game, player, target.controller) ? 1000 : 6 + power;
            }
            // in a multiplayer game lean on whoever is ahead, since the healthiest base wins
            const leaderBonus = game.isMultiplayer && this.isHealthiestOpponent(player, target.controller) ? 0.75 : 0;
            return Math.max(0.5, power + leaderBonus);
        }

        const targetShielded = this.hasShield(target);
        const attackerShielded = this.hasShield(attacker);
        const kills = !targetShielded && power >= this.remainingHpOf(target);
        const dies = !attackerShielded && this.powerOf(target) >= this.remainingHpOf(attacker);

        let score = kills ? this.unitValue(target) : (targetShielded ? 1.5 : power * 0.5);
        if (dies) {
            score -= this.unitValue(attacker) * (this.difficulty === BotDifficulty.Hard ? 1 : 0.8);
        } else {
            score -= attackerShielded ? 0.5 : this.powerOf(target) * 0.25;
        }

        // a unit that could hit back hard is worth removing before it does
        if (kills && (target as any).exhausted !== true) {
            score += this.powerOf(target) * 0.5;
        }
        return score;
    }

    /**
     * Doubles: a base with no HP left stays in the game and its team only loses when both are down, so damage counts
     * only as far as the base can still take it and the game is won on the second base.
     */
    private doublesBaseAttackScore(base: Card, power: number, remaining: number): number {
        if (remaining <= 0) {
            return -1;
        }
        if (power < remaining) {
            return Math.max(0.5, power);
        }
        const otherBasesStanding = (base.controller.team as Player[])
            .some((defender) => defender !== base.controller && this.remainingHpOf(defender.base as unknown as Card) > 0);
        return otherBasesStanding ? 3 + remaining : 1000;
    }

    private wouldWinIfEliminated(game: Game, player: Player, victim: Player): boolean {
        if (!game.isMultiplayer) {
            return true;
        }
        const survivors = (game.getPlayers() as Player[]).filter((other) => !other.eliminated && other !== victim);
        const ownHp = this.remainingHpOf(player.base as unknown as Card);
        return survivors.every((other) => other === player || this.remainingHpOf(other.base as unknown as Card) <= ownHp);
    }

    private isHealthiestOpponent(player: Player, candidate: Player): boolean {
        const opponents = player.opponents.filter((opponent) => !opponent.eliminated);
        const candidateHp = this.remainingHpOf(candidate.base as unknown as Card);
        return opponents.every((opponent) => this.remainingHpOf(opponent.base as unknown as Card) <= candidateHp);
    }

    // ----------------------------------------------------------------------------------------------- targets

    private chooseCards(game: Game, player: Player): BotCommand | null {
        const state = player.promptState;
        const tried = this.triedFor(state.promptUuid);
        const selected = (state.selectedCards ?? []) as Card[];
        const buttons: IButton[] = state.buttons;
        const doneButton = buttons.find((button) => button.arg === 'done' && !button.disabled);
        // a "may" ability (On Attack: you may give a Weakness token to a unit) can be passed instead
        const passButton = buttons.find((button) => button.arg === 'passAbility' && !button.disabled);
        const selectable = (state.selectableCards as Card[]).filter((card) => !selected.includes(card) && !tried.has(card.uuid));

        // an attack: the attacker is known, so weigh each defender
        const attacker = this.attackerBeingAimed(game, player);
        if (attacker && this.promisedAttack?.attacker === attacker && selectable.includes(this.promisedAttack.target)) {
            // the defender it told its teammate it would attack
            const target = this.promisedAttack.target;
            this.promisedAttack = null;
            tried.add(target.uuid);
            return [GameCommand.CardClicked, target.uuid];
        }
        if (attacker && selectable.length > 0) {
            const best = this.bestAttackTarget(game, player, attacker, selectable);
            if (best) {
                tried.add(best.target.uuid);
                return [GameCommand.CardClicked, best.target.uuid];
            }
        }

        // a card of our hand to discard: one that can be played from the discard pile once it is there (Kylo's TIE
        // Silencer) is not lost by it
        if ((/discard/i).test(this.promptText(game, player))) {
            const notLost = selectable.find((card) => card.controller === player && BotDiscard.isPlayableOnceDiscarded(game, player, card));
            if (notLost) {
                tried.add(notLost.uuid);
                return [GameCommand.CardClicked, notLost.uuid];
            }
            // then the one the rest of the hand needs least to use up the resources still ready this round
            const spare = this.leastNeededThisRound(game, player, selectable);
            if (spare) {
                tried.add(spare.uuid);
                return [GameCommand.CardClicked, spare.uuid];
            }
            // then one whose loss leaves no more of the next two rounds' resources unused
            const spareNext = selectable.every((card) => card.controller === player && card.zoneName === ZoneName.Hand)
                ? this.spareHandCard(game, player) : null;
            if (spareNext && selectable.includes(spareNext)) {
                tried.add(spareNext.uuid);
                return [GameCommand.CardClicked, spareNext.uuid];
            }
            // then one that the resources still ready cannot pay for, before one that can still be played this round
            const stuck = this.stuckInHand(player, selectable);
            if (stuck) {
                tried.add(stuck.uuid);
                return [GameCommand.CardClicked, stuck.uuid];
            }
        }

        const polarity = this.polarityOf(game, player);
        // an Experience token goes to a unit of ours that its own rule keeps exhausted, if there is one: the power is
        // what lets Rampart (Enjoy the Exit) ready, which is worth more than +1/+1 on any other unit
        const held = polarity === Polarity.Beneficial && (/\bexperience\b/i).test(this.promptText(game, player))
            ? selectable.filter((card) => player.isFriendlyTo(card.controller) && this.isInPlay(card) && this.evaluator.doesNotReady(card))
            : [];
        const choice = this.bestTarget(player, held.length > 0 ? held : selectable, polarity, selected.length > 0 || doneButton != null || passButton != null);

        if (choice) {
            tried.add(choice.uuid);
            return [GameCommand.CardClicked, choice.uuid];
        }

        if (doneButton) {
            return this.clickButton(player, doneButton);
        }
        if (passButton) {
            return this.clickButton(player, passButton);
        }

        // nothing we want and no way to decline: take the least bad card, then any button
        if (selectable.length > 0) {
            const fallback = this.bestTarget(player, selectable, polarity, false) ?? selectable[0];
            tried.add(fallback.uuid);
            return [GameCommand.CardClicked, fallback.uuid];
        }
        return this.chooseButton(player);
    }

    /** The unit whose attack `player` is choosing a defender for, or null when the prompt is about something else. */
    private attackerBeingAimed(game: Game, player: Player): Card | null {
        const marked = player.promptState.attackTargetingHighlightAttacker as Card | null;
        if (marked) {
            return marked;
        }

        // the prompt state only names the attacker for some attacks; the ability being resolved always knows
        try {
            const context = (game.getCurrentOpenPrompt() as any)?.context;
            if (context?.ability?.isAttackAction?.() === true && context.source?.isUnit?.()) {
                return context.source as Card;
            }
        } catch {
            // not an attack as far as we can tell
        }
        return null;
    }

    /**
     * The card to pick from `cards` for an effect of the given polarity. When `mayDecline` is set, returns null rather
     * than pick a card the effect would be wasted or turned against us on.
     */
    /**
     * Of the cards of its own hand that it is to give one up from, during a round it can still play cards in: the one
     * whose loss leaves the rest of the hand using up the most of its resources still ready (Chancellor Palpatine, 3,
     * rather than one of two 2-cost cards with 4 resources ready: the two together use all 4, either of them beside
     * Palpatine only 3). Of several that come to the same, the one worth least. Null when every card comes to the same,
     * and when the choice is not among cards of its hand.
     */
    private leastNeededThisRound(game: Game, player: Player, cards: Card[]): Card | null {
        if (cards.length < 2 || cards.some((card) => card.controller !== player || card.zoneName !== ZoneName.Hand)) {
            return null;
        }
        if (game.currentPhase !== PhaseName.Action || player.passedActionPhase === true) {
            return null;
        }
        const ready = Number(player.readyResourceCount) || 0;
        const hand = player.handZone.cards as Card[];
        const spentWithout = new Map(cards.map((card) => [card, DeckKnowledge.mostSpent(hand.filter((other) => other !== card).map((other) => this.costOf(other)), ready)]));
        const most = Math.max(...spentWithout.values());
        const spare = cards.filter((card) => spentWithout.get(card) === most);
        return spare.length < cards.length ? this.minBy(spare, (card) => this.cardValue(card)) : null;
    }

    /**
     * Of the cards of its own hand that it is to give one up from: the cheapest that costs more than its resources
     * still ready, when the others can still be played this round. Null when every card is of its hand's one kind.
     */
    private stuckInHand(player: Player, cards: Card[]): Card | null {
        if (cards.length < 2 || cards.some((card) => card.controller !== player || card.zoneName !== ZoneName.Hand)) {
            return null;
        }
        const ready = Number(player.readyResourceCount) || 0;
        const stuck = cards.filter((card) => this.costOf(card) > ready);
        return stuck.length > 0 && stuck.length < cards.length ? this.minBy(stuck, (card) => this.cardValue(card)) : null;
    }

    private bestTarget(player: Player, cards: Card[], polarity: Polarity, mayDecline: boolean): Card | null {
        if (cards.length === 0) {
            return null;
        }

        // a teammate's cards are helped and spared like our own
        const isOurs = (card: Card) => player.isFriendlyTo(card.controller);
        const ours = cards.filter(isOurs);
        const theirs = cards.filter((card) => !isOurs(card));
        const value = (card: Card) => this.cardValue(card);

        switch (polarity) {
            case Polarity.Harmful:
                if (theirs.length > 0) {
                    return this.maxBy(theirs, value);
                }
                return mayDecline ? null : this.minBy(ours, value);
            case Polarity.Beneficial:
                if (ours.length > 0) {
                    return this.maxBy(ours, value);
                }
                return mayDecline ? null : this.minBy(theirs, value);
            default:
                // most effects that can point at either side are removal
                if (theirs.length > 0 && ours.length > 0) {
                    return this.maxBy(theirs, value);
                }
                if (theirs.length > 0) {
                    return this.maxBy(theirs, value);
                }
                // only our own cards and no hint: cards in hand are usually being given up, units usually being helped
                return ours.every((card) => !this.isInPlay(card)) ? this.minBy(ours, value) : this.maxBy(ours, value);
        }
    }

    /** The ability a prompt belongs to: its own, or (the "You may trigger this ability" prompt) the one it asks about. */
    private static contextOf(prompt: any): any {
        return prompt?.context ?? prompt?.properties?.context;
    }

    /**
     * What the prompt in front of `player` says it is for: its title and the effect it chooses for, and (unless
     * `ownWordsOnly`) the title of the ability it belongs to.
     */
    private promptText(game: Game, player: Player, ownWordsOnly = false): string {
        const prompt = game.getCurrentOpenPrompt() as any;
        const words: string[] = [player.promptState.menuTitle ?? ''];
        try {
            const effectName = prompt?.properties?.immediateEffect?.name;
            if (effectName) {
                words.push(String(effectName));
            }
            const context = BotBrain.contextOf(prompt);
            const abilityTitle = ownWordsOnly ? null : context?.ability?.getTitle?.(context) ?? context?.ability?.title;
            if (abilityTitle) {
                words.push(String(abilityTitle));
            }
        } catch {
            // the prompt title alone will have to do
        }
        return words.join(' ');
    }

    private polarityOf(game: Game, player: Player): Polarity {
        const prompt = game.getCurrentOpenPrompt() as any;

        // choosing the unit an upgrade made for enemies goes on (Condemn, a Bounty), while it is being played: never
        // one of ours
        try {
            const source = BotBrain.contextOf(prompt)?.source as Card | undefined;
            if (source && BotUpgrades.isHarmfulUpgrade(source) && !this.isInPlay(source)) {
                return Polarity.Harmful;
            }
        } catch {
            // read the prompt's words instead
        }
        const text = this.promptText(game, player);

        // "give a Weakness token" (-1/-1) reads as help by its verb, but it is meant for an enemy unit
        if ((/\bweakness\b/i).test(text) && !(/\bexperience\b|\bshield\b/i).test(text)) {
            return Polarity.Harmful;
        }

        // what the prompt itself says comes first: an ability with two targets (Mislead: a Shield token for one unit,
        // -3/-0 for another) says in each prompt which of the two it is choosing
        const ofPrompt = BotBrain.polarityOfWords(this.promptText(game, player, true));
        if (ofPrompt !== Polarity.Unknown) {
            return ofPrompt;
        }
        const ofAbility = BotBrain.polarityOfWords(text);
        if (ofAbility !== Polarity.Unknown) {
            return ofAbility;
        }

        // an upgrade being attached; not an effect that asks for "an upgraded unit"
        if ((/attach|\bupgrades?\b/i).test(text)) {
            return Polarity.Beneficial;
        }
        return Polarity.Unknown;
    }

    /** Whether `text` describes something done to an enemy's card, to one of our own, or does not say. */
    private static polarityOfWords(text: string): Polarity {
        // "give a unit -4/-0" reads as help by its verb too
        if (statPenaltyGiven.test(text)) {
            return Polarity.Harmful;
        }

        const harmful = harmfulWords.test(text.replace(healedDamage, 'heal'));
        const beneficial = beneficialWords.test(text);
        if (harmful && !beneficial) {
            return Polarity.Harmful;
        }
        if (beneficial && !harmful) {
            return Polarity.Beneficial;
        }
        return Polarity.Unknown;
    }

    // ----------------------------------------------------------------------------------------------- other prompts

    private chooseDistribution(game: Game, player: Player): BotCommand | null {
        const state = player.promptState;
        const data = state.distributeAmongTargets;
        const targets = state.selectableCards as Card[];
        const distribution = new Map<Card, number>();
        let remaining = data.amount;
        const maxTargets = data.maxTargets ?? Number.MAX_SAFE_INTEGER;
        const isOurs = (card: Card) => player.isFriendlyTo(card.controller);
        const give = (card: Card, amount: number) => {
            if (amount <= 0 || (!distribution.has(card) && distribution.size >= maxTargets)) {
                return;
            }
            const granted = Math.min(amount, remaining);
            distribution.set(card, (distribution.get(card) ?? 0) + granted);
            remaining -= granted;
        };

        switch (data.type) {
            case StatefulPromptType.DistributeDamage: {
                const enemyUnits = targets.filter((card) => !isOurs(card) && card.isUnit()).sort((a, b) => this.unitValue(b) - this.unitValue(a));
                for (const unit of enemyUnits) {
                    const lethal = this.remainingHpOf(unit) + (this.hasShield(unit) ? 1 : 0);
                    if (lethal <= remaining) {
                        give(unit, lethal);
                    }
                }
                for (const card of targets.filter((target) => !isOurs(target))) {
                    give(card, card.isBase() ? remaining : Math.min(remaining, this.remainingHpOf(card)));
                }
                if (remaining > 0 && !data.canDistributeLess) {
                    const dumps = [...targets].sort((a, b) => Number(isOurs(a)) - Number(isOurs(b)) || this.cardValue(a) - this.cardValue(b));
                    for (const card of dumps) {
                        give(card, remaining);
                    }
                }
                break;
            }
            case StatefulPromptType.DistributeIndirectDamage: {
                const base = targets.find((card) => card.isBase());
                if (targets.length > 0 && !targets.some(isOurs)) {
                    // an opponent's, which a card lets us assign (Devastator): their base when that defeats it; otherwise
                    // each unit it can defeat (no Shield stops indirect damage) that is worth more than what the base
                    // is then spared (the last of the damage, which counts most), the unit that gives most for each
                    // damage first, and the rest on the base
                    if (base && this.remainingHpOf(base) <= remaining) {
                        give(base, remaining);
                        break;
                    }
                    const worthPerDamage = (unit: Card) => this.evaluator.unitWorth(unit) / Math.max(1, this.remainingHpOf(unit));
                    const enemyUnits = targets.filter((card) => card.isUnit()).sort((a, b) => worthPerDamage(b) - worthPerDamage(a));
                    for (const unit of enemyUnits) {
                        const lethal = Math.max(1, this.remainingHpOf(unit));
                        if (lethal <= remaining && (!base || this.evaluator.unitWorth(unit) > this.evaluator.baseDamageWorth(base, lethal, remaining - lethal))) {
                            give(unit, lethal);
                        }
                    }
                    if (base) {
                        give(base, remaining);
                    }
                    for (const unit of enemyUnits) {
                        give(unit, remaining);
                    }
                    break;
                }

                // ours to assign among our own cards: the base soaks it while it safely can, then the cheapest units
                const units = targets.filter((card) => card.isUnit()).sort((a, b) => this.unitValue(a) - this.unitValue(b));
                if (base && this.remainingHpOf(base) > remaining + 6) {
                    give(base, remaining);
                }
                for (const unit of units) {
                    give(unit, Math.min(remaining, this.remainingHpOf(unit)));
                }
                if (base) {
                    give(base, remaining);
                }
                break;
            }
            case StatefulPromptType.DistributeHealing: {
                const damaged = targets.filter((card) => isOurs(card) && this.damageOf(card) > 0)
                    .sort((a, b) => Number(b.isBase()) - Number(a.isBase()) || this.cardValue(b) - this.cardValue(a));
                for (const card of damaged) {
                    give(card, Math.min(remaining, this.damageOf(card)));
                }
                if (remaining > 0 && !data.canDistributeLess) {
                    for (const card of [...targets].sort((a, b) => Number(isOurs(b)) - Number(isOurs(a)))) {
                        give(card, remaining);
                    }
                }
                break;
            }
            default: {
                const ours = targets.filter(isOurs).sort((a, b) => this.cardValue(b) - this.cardValue(a));
                const order = ours.length > 0 ? ours : targets;
                let index = 0;
                while (remaining > 0 && order.length > 0 && index < 200) {
                    const before = remaining;
                    give(order[index % Math.min(order.length, maxTargets)], 1);
                    index++;
                    if (before === remaining && index > order.length) {
                        break;
                    }
                }
            }
        }

        if (distribution.size === 0 && !data.canChooseNoTargets && targets.length > 0) {
            distribution.set(targets[0], data.amount);
        }

        const valueDistribution = Array.from(distribution.entries()).map(([card, amount]) => ({ uuid: card.uuid, amount }));
        return [GameCommand.StatefulPromptResults, { type: data.type, valueDistribution }, state.promptUuid];
    }

    /**
     * As its leader deploys: which of the Plot cards among its resources to reveal, one click at a time. Only a card
     * that is revealed can then be played, so it reveals the ones its resources still ready pay for, the dearest first,
     * and no other: a card it cannot pay for would be shown to the opponent for nothing.
     */
    private choosePlotReveal(game: Game, player: Player): BotCommand {
        const state = player.promptState;
        const cardByUuid = this.displayedCards(game);
        const costOf = (uuid: string) => {
            const card = cardByUuid.get(uuid);
            return card ? this.costOf(card) : Number.POSITIVE_INFINITY;
        };

        let ready = Number(player.readyResourceCount) || 0;
        const wanted = new Set<string>();
        for (const shown of [...state.displayCards].sort((a, b) => costOf(b.cardUuid) - costOf(a.cardUuid))) {
            if (costOf(shown.cardUuid) <= ready) {
                wanted.add(shown.cardUuid);
                ready -= costOf(shown.cardUuid);
            }
        }

        const next = state.displayCards.find((shown) => wanted.has(shown.cardUuid) && shown.selectionState === DisplayCardSelectionState.Selectable);
        if (next) {
            return this.menuButton(player, next.cardUuid);
        }
        const anyChosen = state.displayCards.some((shown) => shown.selectionState === DisplayCardSelectionState.Selected);
        return this.menuButton(player, anyChosen ? 'done' : 'selectNone');
    }

    /** The cards the prompt now open shows for choosing among, by uuid. */
    private displayedCards(game: Game): Map<string, Card> {
        const cardByUuid = new Map<string, Card>();
        const promptCards = (game.getCurrentOpenPrompt() as any)?.displayCards ?? [];
        for (const entry of promptCards) {
            const card: Card = entry?.card ?? entry;
            if (card?.uuid) {
                cardByUuid.set(card.uuid, card);
            }
        }
        return cardByUuid;
    }

    private chooseDisplayCards(game: Game, player: Player): BotCommand | null {
        const state = player.promptState;
        if (state.menuTitle === PlotRevealPromptTitle) {
            return this.choosePlotReveal(game, player);
        }
        const tried = this.triedFor(state.promptUuid);
        const selectable = state.displayCards.filter((card) => card.selectionState === DisplayCardSelectionState.Selectable && !tried.has(card.cardUuid));

        if (state.perCardButtons.length > 0 && state.displayCards.length > 0) {
            const button = state.perCardButtons.find((perCardButton: IButton) => !perCardButton.disabled) ?? state.perCardButtons[0];
            return [GameCommand.PerCardMenuButton, button.arg, state.displayCards[0].cardUuid, state.promptUuid];
        }

        if (selectable.length > 0) {
            const cardByUuid = this.displayedCards(game);

            // of cards that cost about the same, the one that takes a unit off the table (an event, an upgrade's When
            // Played) before a unit: it costs the other player a card as well as its own price
            const valueOf = (uuid: string) => {
                const card = cardByUuid.get(uuid);
                return card ? this.cardValue(card) + (this.takesOffUnit(card) ? 1.5 : 0) : 0;
            };
            const choice = this.maxBy(selectable, (card) => valueOf(card.cardUuid));
            tried.add(choice.cardUuid);
            return this.menuButton(player, choice.cardUuid);
        }

        return this.chooseButton(player);
    }

    private chooseButton(player: Player): BotCommand | null {
        const state = player.promptState;
        const buttons: IButton[] = state.buttons.filter((button: IButton) => !button.disabled);
        if (buttons.length === 0) {
            return null;
        }

        const byArg = (arg: string) => buttons.find((button) => button.arg === arg);
        const preferred =
            // an optional ability is nearly always worth using
            byArg('trigger') ??
            // resolve everything of a grouped trigger at once
            byArg('all') ??
            buttons.find((button) => (button as any).hasLegalEffects === true) ??
            buttons.find((button) => !(/^(cancel|pass|no|waiting)$/i).test(button.arg) && !(/^(cancel|pass|no)\b/i).test(button.text)) ??
            buttons.find((button) => button.arg !== 'cancel') ??
            buttons[0];

        return this.clickButton(player, preferred);
    }

    /** When the considered choice keeps being refused: work through everything the prompt offers, one item per attempt. */
    private lastResort(game: Game, player: Player, attempt: number): BotCommand | null {
        const state = player.promptState;
        const options: BotCommand[] = [];

        for (const button of state.buttons as IButton[]) {
            if (!button.disabled && button.command !== GameCommand.StatefulPromptResults) {
                options.push(this.clickButton(player, button));
            }
        }
        for (const card of state.selectableCards as Card[]) {
            options.push([GameCommand.CardClicked, card.uuid]);
        }
        for (const card of state.displayCards) {
            options.push([GameCommand.MenuButton, card.cardUuid, state.promptUuid]);
        }

        if (options.length === 0) {
            return null;
        }
        return options[(attempt - 1) % options.length];
    }

    // ----------------------------------------------------------------------------------------------- helpers

    private clickButton(player: Player, button: IButton | null): BotCommand | null {
        if (!button) {
            return null;
        }
        const command = (button.command as GameCommand) || GameCommand.MenuButton;
        return [command, button.arg, (button as any).uuid ?? player.promptState.promptUuid];
    }

    private menuButton(player: Player, arg: string): BotCommand {
        return [GameCommand.MenuButton, arg, player.promptState.promptUuid];
    }

    private triedFor(promptUuid: string): Set<string> {
        let tried = this.triedByPrompt.get(promptUuid);
        if (!tried) {
            tried = new Set<string>();
            this.triedByPrompt.set(promptUuid, tried);
        }
        return tried;
    }

    /** Whether a card that is not in play says it damages or defeats an enemy unit when it is played: an event, or an upgrade's When Played. */
    private takesOffUnit(card: Card): boolean {
        try {
            if (this.isInPlay(card) || card.isUnit()) {
                return false;
            }
            if (BotRemoval.removalOf(card) != null) {
                return true;
            }
            const abilities = ((card as any).getTriggeredAbilities?.() ?? []) as { getTitle?: () => string; title?: string }[];
            return abilities.some((ability) =>
                (/\b(?:deal (?:\d+ )?damage to|defeat) an? (?:enemy |non-leader )*unit\b/i).test(String(ability.getTitle?.() ?? ability.title ?? '')));
        } catch {
            return false;
        }
    }

    private cardValue(card: Card): number {
        if (card.isBase()) {
            return 3;
        }
        if (card.isUnit() && this.isInPlay(card)) {
            return this.unitValue(card);
        }
        return this.costOf(card) + (card.isUnit() ? 0.5 : 0);
    }

    private unitValue(card: Card): number {
        let value = (this.powerOf(card) * 1.2) + this.remainingHpOf(card) + (this.costOf(card) * 0.3);
        if (card.isLeaderUnit?.()) {
            value += 4;
        }
        if (this.hasKeyword(card, KeywordName.Sentinel)) {
            value += 1;
        }
        if (this.hasShield(card)) {
            value += 1.5;
        }
        try {
            value += ((card as any).upgrades?.length ?? 0) * 0.75;
            value -= BotUpgrades.harmfulUpgradeCount(card) * (1.75 + (this.powerOf(card) * 0.6));
        } catch {
            // not a card that carries upgrades
        }
        return value;
    }

    private isInPlay(card: Card): boolean {
        try {
            return (card as any).isInPlay?.() === true;
        } catch {
            return false;
        }
    }

    private costOf(card: Card): number {
        return this.numberFrom(() => (card as any).cost, 0);
    }

    private powerOf(card: Card): number {
        return this.numberFrom(() => (card as any).getPower(), 0);
    }

    private remainingHpOf(card: Card): number {
        return this.numberFrom(() => (card as any).remainingHp, this.numberFrom(() => (card as any).getHp(), 1));
    }

    private damageOf(card: Card): number {
        return this.numberFrom(() => (card as any).damage, 0);
    }


    private hasShield(card: Card): boolean {
        try {
            return (card as any).hasShield?.() === true;
        } catch {
            return false;
        }
    }

    private hasKeyword(card: Card, keyword: KeywordName): boolean {
        try {
            return card.hasSomeKeyword(keyword);
        } catch {
            return false;
        }
    }

    private numberFrom(read: () => unknown, fallback: number): number {
        try {
            const value = read();
            return typeof value === 'number' && !Number.isNaN(value) ? value : fallback;
        } catch {
            return fallback;
        }
    }


    private maxBy<T>(items: T[], value: (item: T) => number): T {
        return items.reduce((best, item) => (value(item) > value(best) ? item : best), items[0]);
    }

    private minBy<T>(items: T[], value: (item: T) => number): T {
        return items.reduce((best, item) => (value(item) < value(best) ? item : best), items[0]);
    }
}
