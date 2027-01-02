import type { Game } from '../../game/core/Game';
import type { Player } from '../../game/core/Player';
import type { Card } from '../../game/core/card/Card';
import { PhaseName, ZoneName } from '../../game/core/Constants';
import { DisplayCardSelectionState, PromptType } from '../../game/core/gameSteps/PromptInterfaces';
import type { IButton } from '../../game/core/gameSteps/PromptInterfaces';
import { GameCommand } from '../SocketCommands';
import type { BotCommand } from './BotBrain';
import { BotEvaluator } from './BotEvaluator';
import type { BotSandbox } from './BotSandbox';
import type { IRemovalProfile } from './BotRemoval';

/** How hard a search looks. */
export interface IBotSearchSettings {

    /**
     * How many actions ahead it looks at most: 1 is the AI player's own action, 2 adds the opponent's answer, 3 its own
     * next action, and so on. It looks one action deeper at a time, for as long as there is time.
     */
    maxDepth: number;

    /** How many of the lines found at each depth are looked into further; the rest are left out. */
    beamWidths: number[];

    /** When to stop looking and go with the deepest look that was finished. */
    budgetMs: number;

    /**
     * Instead of `budgetMs`: how many answers the look may play in its copy of the game before it stops. The clock is
     * then not read at all, so the look finds the same on a slow machine as on a fast one, only later. The tests give
     * it this (`BOT_SEARCH_STEPS`): a time that is plenty on a desktop runs out on a shared test machine.
     */
    budgetSteps?: number;

    /**
     * Doubles: whether the AI player's own first action may be left to its teammate (when the rules still allow it),
     * so that the search weighs the teammate's actions against its own. On by default.
     */
    rootHandoff?: boolean;

    /**
     * Whether the AI player's own first action may be to end its round (pass, or take a counter). Off for a Doubles
     * player who would rather give the action back to a human teammate than end the round for both. On by default.
     */
    rootMayEndRound?: boolean;

    /**
     * The cards of the copy that the AI player's own first action may start with: those the real game offers it. The
     * copy does not hold everything about the game, and may offer a card the real game would not take. Any, when left out.
     */
    rootCardUuids?: Set<string>;

    /**
     * Whether a line is judged by where the round ends rather than by where the look stops: from the last action looked
     * at, every player plays the rest of the round by rule of thumb ({@link IPlayoutPolicy}) and the position is scored
     * then. Needs a policy to play by.
     */
    playsRoundOut?: boolean;

    /**
     * The removal each opponent may be holding, by opponent id, from what the AI player knows of their deck list. Each
     * first action is charged for the attacks it leaves to be made later, at the risk this and the board put them at
     * (see {@link BotEvaluator.exposedAttackValue}). Without it, only the board's risk is counted.
     */
    removalThreats?: ReadonlyMap<string, IRemovalProfile>;

    /**
     * Whether the prompt in front of the AI player has it pay an ability's cost with a card its hand cannot spare
     * (Kylo Ren, Supreme Leader's action with every card in hand needed for the coming rounds). A first action that
     * does is charged {@link neededCardCharge}: a position values the card about as much as the token it was given up
     * for, and does not show the plays its controller is then short of.
     */
    paysWithNeededCard?: (game: Game, player: Player) => boolean;

    /** See {@link BotEvaluator.threatenedFirst}; on unless set to false. */
    threatenedFirst?: boolean;

    /** Whether positions are judged by how the race stands (see {@link BotEvaluator.raceStance}); on unless set to false. */
    raceClock?: boolean;

    /** See {@link BotEvaluator.lastingEffects}; on unless set to false. */
    lastingEffects?: boolean;
}

/** Plays a line on by rule of thumb, to the end of the round. */
export interface IPlayoutPolicy {

    /** Called before each line is played on: nothing remembered of the last one applies. */
    begin: () => void;

    /** The next command of `player`, whom the game is waiting on. Null when there is none to give. */
    choose: (game: Game, player: Player) => BotCommand | null;
}

export enum PlanStepKind {
    Card = 'card',
    Button = 'button',
    Advice = 'advice',
}

/**
 * One answer to one prompt, kept in a form that can be given again after the game has been rewound (when prompts have
 * new ids) and in the real game (where the cards have other ids): a card to click, a button by its text, or "whatever
 * the heuristics say" for prompts the search does not branch on.
 */
export interface IPlanStep {
    playerId: string;
    kind: PlanStepKind;
    promptType: string;
    promptTitle: string;
    cardUuid?: string;
    buttonArg?: string;
    buttonText?: string;

    /** What this answer costs the AI player beyond what the position after it shows (see {@link IBotSearchSettings.paysWithNeededCard}). */
    charge?: number;
}

export interface ISearchResult {

    /** The best line's answers, in order, for every player who is asked something while it plays out. */
    steps: IPlanStep[];
    score: number;
    linesTried: number;

    /** The answers played in the copy of the game on the way: what `budgetSteps` counts. */
    stepsPlayed: number;
    depthReached: number;
    elapsedMs: number;

    /** The longest the copy of the game took over one answer, and which answer that was. */
    slowestStepMs: number;
    slowestStep: string;

    /** How many lines were played out to the end of the round, and how long that took in all. */
    playouts: number;
    playoutMs: number;


    /** The first action each finished look settled on, shallowest first. */
    picks: string[];

    /**
     * Every first action of the AI player's that the deepest finished look scored, with what it came to for the AI
     * player there: the line it starts and its score. The best one is {@link steps}.
     */
    rootLines: IRootLine[];
}

export interface IRootLine {
    steps: IPlanStep[];
    score: number;

    /**
     * Whether the score is what the look found the line to come to (looked into further, played out, or the end of the
     * round or game), rather than only what the position right after its first action looks like. Scores of the two
     * kinds cannot be weighed against each other: a line that was not looked into may be one the opponent wins from.
     */
    lookedInto: boolean;

    /**
     * Whether the score is still that of the first look (the round played out by rule of thumb from the first action),
     * while the look went on deeper from other first actions: it was not among the few that looked best then.
     */
    firstLookOnly: boolean;
}

enum LeafKind {
    GameOver = 'gameOver',
    RoundOver = 'roundOver',
    NextAction = 'nextAction',
}

interface ILeaf {
    id: number;
    steps: IPlanStep[];
    kind: LeafKind;
    nextActorId: string | null;

    /** What the position at the end of the line is worth, by seat (see {@link BotSearch.scoresOf}). */
    staticScores: number[];

    /** What the round comes to when it is played out from the end of the line, by seat, once that has been done. */
    playedOutScores?: number[];

    /**
     * For a first action of the AI player's: what it stands to lose by the attacks it leaves to be made later, which a
     * position further on, where they have been made, does not show (see {@link BotEvaluator.exposedAttackValue}).
     * Taken off its score for the AI player, wherever the line ends up being judged. 0 for any other line.
     */
    exposure: number;

    /**
     * For a first action of the AI player's in a free-for-all: what the position it leaves is worth to the AI player if
     * the others then leave its base alone (see {@link BotEvaluator.sparedValue}). Null where that does not apply.
     */
    spared: number | null;
}

interface INodeResult {
    scores: number[];
    steps: IPlanStep[] | null;
}

/** The buttons of an action window that end the player's round, in the order they are tried. */
const endOfRoundButtons = ['claimInitiative', 'claimBlast', 'claimPlan', 'pass'];
const handoffButton = 'teammateActs';

/** Gives the answer the heuristics would give to a prompt that is not an action window. */
export type PromptAdvisor = (game: Game, player: Player) => BotCommand | null;

/** Tells whether the game is waiting on a player. */
export type NeedsToAct = (game: Game, player: Player) => boolean;

const maxStepsPerLine = 14;
const maxLinesPerNode = [40, 24, 14, 10, 8];
const maxCardOptions = 8;

/**
 * A menu with more buttons than this is tried with the first few only. A prompt for a number (how many Credit tokens to
 * pay with, say) is given the one answer the rules of thumb pick, which for Credit tokens is {@link BotCredits}'.
 */
const maxButtonOptions = 4;

/** How many lines a position may start for each line it is allowed to keep: most are over quickly, called off or refused. */
const attemptsPerLine = 4;

/** At the first position a line is needed whatever the time: this many attempts are made for one before giving up. */
const minRootAttempts = 30;
const defaultBeamWidth = 2;

/** How many of the AI player's own first actions are played out to the end of the round, at least. */
const rootPlayoutWidth = 8;

/** What a first action is charged for paying an ability's cost with a card its controller's hand cannot spare. */
const neededCardCharge = 2;

/**
 * In a lost position of two players or two teams, each kind of first action that still loses is scored within a band of
 * its own this wide, above a game lost outright (see {@link BotSearch.lastStand}; Twin Suns: {@link BotSearch.leastBadIfSpared}). Three of them stay below what {@link BotEvaluator.isLostNow} takes
 * for a loss, so such a score still reads as one.
 */
const lastStandBand = 80;

/** What a round that ends won counts for within such a band: more than any position that is not decided. */
const lastStandWin = 1000;

/** How a first action of a lost position stands once the opponent has replied to it (see {@link BotSearch.lastStand}), worst first. */
enum LastStandKind {

    /** A reply wins, and the game is lost by the end of the round even when the opponent does not find it. */
    LostEitherWay = 0,

    /** A reply wins, but the round is got through when the opponent does not find it. */
    HoldsIfMissed = 1,

    /** No reply wins at once, but the game is lost by the end of the round as it is played out. */
    LostLater = 2,
}

/** A line that is played out stops after this many answers, wherever the round then stands. */
const maxPlayoutCommands = 160;

/**
 * Looks ahead from the start of an AI player's action, on a {@link BotSandbox}: every action it could take, with every
 * way of choosing its targets, then the opponent's best answers to the most promising of them, then its own next action
 * after those, and so on down to the depth of its settings. Each line is played out with the real rules, and the
 * position it leads to is scored by a {@link BotEvaluator}; the opponent is assumed to pick the answer that is worst
 * for the AI player, from what the sandbox holds for them (cards the AI player knows nothing about are never played).
 *
 * With more than two players the actions follow the turn order of the game, and who is assumed to want what follows
 * the way it is won:
 * - Doubles: a team takes one action a turn, by either of its players. The search weighs the actions of both (the one
 *   holding the action can leave it to the other, which costs no action). The AI player's teammate picks what is best
 *   for their team, the two opponents what is worst for it.
 * - Twin Suns: every opponent picks what is best for themself, by the same scoring the AI player uses, as far as the
 *   AI player can see their position. They are not assumed to gang up on the AI player.
 *
 * It looks one action ahead first, then two, and so on: when time runs out part-way through a deeper look, the answer
 * of the last finished one stands.
 *
 * With {@link IBotSearchSettings.playsRoundOut} the lines at the edge of a look are not scored where they stop: the
 * rest of the round is played out from there by rule of thumb, for every player, and the score is that of the round's
 * end. A position in the middle of a round is hard to judge (who still has which attacks to make, what passing now
 * gives away), the end of one is not, and every line is then judged at the same point.
 */
export class BotSearch {
    private readonly sandbox: BotSandbox;
    private readonly settings: IBotSearchSettings;
    private readonly advisor: PromptAdvisor;
    private readonly needsToAct: NeedsToAct;
    private readonly playout: IPlayoutPolicy | null;

    private readonly evaluator = new BotEvaluator();

    /** Three or four players, each for themself (Twin Suns): everybody maximizes their own score. */
    private readonly freeForAll: boolean;
    private readonly meIndex: number;

    /** Where the budget ends, on the measure {@link spent} reads: a time, or a number of answers played. */
    private deadline = 0;
    private linesTried = 0;
    private stepsPlayed = 0;
    private slowestStepMs = 0;
    private slowestStep = '';
    private playouts = 0;
    private playoutMs = 0;
    private nextLeafId = 0;

    /** How many actions ahead the look in progress goes, and what became of it. */
    private depthLimit = 1;
    private depthSeen = 0;
    private ranOutOfTime = false;
    private couldGoDeeper = false;

    /** The lines found from each position looked at so far, by the way to it from the start, best first. */
    private readonly linesByPath = new Map<string, ILeaf[]>();

    /** What the look in progress has found each first action (a line from the start, by its id) to come to. */
    private readonly lookRootScores = new Map<number, number[]>();

    public constructor(sandbox: BotSandbox, settings: IBotSearchSettings, advisor: PromptAdvisor, needsToAct: NeedsToAct, playout: IPlayoutPolicy | null = null) {
        this.sandbox = sandbox;
        this.settings = settings;
        this.advisor = advisor;
        this.needsToAct = needsToAct;
        this.playout = settings.playsRoundOut === true ? playout : null;
        this.evaluator.threatenedFirst = settings.threatenedFirst ?? true;
        this.evaluator.lastingEffects = settings.lastingEffects ?? true;
        // the race as it stands now holds for every position of this look (see BotEvaluator.raceStance)
        this.evaluator.raceStance = settings.raceClock === false ? null : this.evaluator.raceStanceOf(sandbox.game, sandbox.me);
        this.freeForAll = sandbox.game.isMultiplayer && !sandbox.game.isDoubles;
        this.meIndex = sandbox.game.getPlayers().indexOf(sandbox.me);
    }

    /** The best line found for the sandbox's player from where the sandbox stands, or null when none could be played. */
    public run(): ISearchResult | null {
        const startedAt = Date.now();
        this.stepsPlayed = 0;
        this.deadline = this.settings.budgetSteps ?? startedAt + this.settings.budgetMs;
        this.linesTried = 0;
        this.linesByPath.clear();

        const rootMark = this.sandbox.mark();
        let best: INodeResult | null = null;
        let depthReached = 0;
        let rootLines: IRootLine[] = [];
        const picks: string[] = [];

        // Most lines are played once, scored and rewound: their positions are never gone back to, so the copy is spared
        // keeping a snapshot of the game at each of their actions. Only a line that is looked into further is replayed
        // with snapshots, since its end is marked (see replayToLookFurther).
        this.sandbox.game.setSnapshotCapture(false);
        try {
            ({ best, depthReached, rootLines } = this.deepen(rootMark, picks));
            if (best && BotEvaluator.isLostNow(best.scores[this.meIndex])) {
                if (this.freeForAll) {
                    best = this.leastBadIfSpared(rootLines) ?? best;
                } else if (depthReached > 1) {
                    best = this.lastStand(rootMark, rootLines) ?? best;
                }
            }
            if (best) {
                best = this.actRatherThanPass(best, rootLines);
            }
        } finally {
            this.sandbox.game.setSnapshotCapture(true);
        }

        if (!best) {
            return null;
        }
        return {
            steps: best.steps,
            score: best.scores[this.meIndex],
            linesTried: this.linesTried,
            stepsPlayed: this.stepsPlayed,
            depthReached,
            elapsedMs: Date.now() - startedAt,
            slowestStepMs: this.slowestStepMs,
            slowestStep: this.slowestStep,
            playouts: this.playouts,
            playoutMs: this.playoutMs,
            picks,
            rootLines,
        };
    }

    /** Looks one action deeper at a time from `rootMark`, for as long as there is time; the best line of the deepest whole look. */
    private deepen(rootMark: number, picks: string[]): { best: INodeResult | null; depthReached: number; rootLines: IRootLine[] } {
        let best: INodeResult | null = null;
        let depthReached = 0;
        let rootLines: IRootLine[] = [];
        for (let depthLimit = 1; depthLimit <= this.settings.maxDepth; depthLimit++) {
            const lookStartedAt = this.spent();
            this.depthLimit = depthLimit;
            this.depthSeen = 0;
            this.ranOutOfTime = false;
            this.couldGoDeeper = false;
            if (depthLimit > 1 && !this.sandbox.rewind(rootMark)) {
                break;
            }

            this.lookRootScores.clear();
            const result = this.searchNode(rootMark, this.sandbox.me.id, 0, '');

            // a look that was cut short has compared lines looked into with lines that were not: the last whole one stands
            if (this.ranOutOfTime && best) {
                break;
            }
            if (result.steps && result.steps.length > 0) {
                best = result;
                depthReached = this.depthSeen;
                picks.push(this.nameOfAction(result.steps));
                rootLines = this.rootLinesOfLook();
            }

            // Lost to the opponent's reply, whatever the first action: a deeper look goes on from the same first actions
            // and finds the same, so what time is left goes to telling them apart (see lastStand)
            if (best && depthLimit > 1 && BotEvaluator.isLostNow(best.scores[this.meIndex])) {
                break;
            }

            // no line goes on any further, or there is no time for another look (it takes at least as long as the last)
            const now = this.spent();
            if (!this.couldGoDeeper || this.ranOutOfTime || this.deadline - now < now - lookStartedAt) {
                break;
            }
        }
        return { best, depthReached, rootLines };
    }

    /** Every first action the look just finished has a score for, with the best it found that action to come to. */
    private rootLinesOfLook(): IRootLine[] {
        return (this.linesByPath.get('') ?? []).map((leaf) => {
            const scores = this.lookRootScores.get(leaf.id) ?? leaf.playedOutScores ?? leaf.staticScores;
            const lookedInto = this.lookRootScores.has(leaf.id) || leaf.playedOutScores != null || leaf.kind !== LeafKind.NextAction;
            const firstLookOnly = this.depthLimit > 1 && leaf.kind === LeafKind.NextAction && leaf.playedOutScores != null && !this.lookRootScores.has(leaf.id);
            return { steps: leaf.steps, score: scores[this.meIndex], lookedInto, firstLookOnly };
        });
    }

    /**
     * A pass that comes to the same as an action is not the same: the look took the opponent to go on acting, after
     * which the action is still there to take, but an opponent who passes as well ends the round with it not taken.
     * So when the best line is a pass, an action the look found as good (see {@link BotSearch.sameScore}) is taken
     * instead: the best of them.
     */
    private actRatherThanPass(best: INodeResult, rootLines: IRootLine[]): INodeResult {
        if (!best.steps || !BotSearch.isPass(best.steps)) {
            return best;
        }
        const bestScore = best.scores[this.meIndex];
        const action = rootLines
            .filter((line) => line.lookedInto && !line.firstLookOnly && !BotSearch.isPass(line.steps) && BotSearch.sameScore(line.score, bestScore))
            .sort((a, b) => b.score - a.score)[0];
        if (!action) {
            return best;
        }
        const scores = [...best.scores];
        scores[this.meIndex] = action.score;
        return { scores, steps: action.steps };
    }

    /** Whether a line is a plain pass (after leaving the action to a teammate, if it does): the round goes on without the action. */
    public static isPass(steps: IPlanStep[]): boolean {
        return steps.find((step) => step.buttonArg !== handoffButton)?.buttonArg === 'pass';
    }

    /** Whether two scores of first actions are the same for the purpose of choosing between them: as far as the AI review shows them. */
    public static sameScore(a: number, b: number): boolean {
        return Math.abs(a - b) < 0.05;
    }

    /**
     * A look that found the game lost to the opponent's reply, whatever the AI player does, has scored every first
     * action it looked into alike, and would take the one with least left to lose: ending its round. But a game is only
     * lost once the opponent has found the reply that wins it, and they may not: they miss it, or do not hold the card
     * (the copy of the game pictures what the AI player cannot see of theirs). And the look went on only from the few
     * first actions that looked best: one of the others may not lose.
     *
     * So every first action is weighed here by what it leaves the AI player with if the opponent does not win on the
     * spot: their replies that win are set aside, and of the rest they are taken to make the one that is best for
     * them, judged like any reply at the edge of a look (the round played out from it by rule of thumb, where lines
     * are played out, and the position it leaves otherwise). The replies the look did not find are worked out now,
     * for as long as there is time; a first action there was no time for is not weighed.
     *
     * From best to worst, a first action then is one that
     * - no reply wins against, and that holds to the end of the round: scored as the look scores any line;
     * - no reply wins against at once, but that is lost by the end of the round as played out (the AI player gets
     *   another action first, and looks again before it);
     * - a reply wins against, but that gets through the round if the opponent does not find it: by where the round
     *   then ends (a win of its own first);
     * - a reply wins against, and that is lost by the end of the round all the same: by the position right after the
     *   opponent's best other reply, as is the second kind.
     * Ending the round is a first action like any other in this: neither kept for last nor preferred.
     *
     * Gives the scores to `rootLines` and returns the best line, if any is left.
     */
    private lastStand(rootMark: number, rootLines: IRootLine[]): INodeResult | null {
        const leaves = this.linesByPath.get('') ?? [];
        if (leaves.length !== rootLines.length) {
            return null;
        }
        const me = this.sandbox.me;
        const repliesKnown = (leaf: ILeaf) => this.linesByPath.has(`/${leaf.id}`);
        const positionOf = (leaf: ILeaf) => leaf.staticScores[this.meIndex] + leaf.exposure;

        // There may not be time for every one. Those the look went on from come first (their replies are known), then
        // the others by the position each leaves, but every card's best way of acting before any card's second: the
        // ways of choosing one card's targets are many, and mostly come to the same.
        const byPosition = leaves.map((_leaf, index) => index).sort((a, b) => positionOf(leaves[b]) - positionOf(leaves[a]));
        const waysSeen = new Map<string, number>();
        const wayOf = new Map<number, number>();
        for (const index of byPosition) {
            const first = leaves[index].steps.find((step) => step.buttonArg !== handoffButton);
            const action = `${first?.playerId}:${first?.cardUuid ?? first?.buttonArg}`;
            wayOf.set(index, waysSeen.get(action) ?? 0);
            waysSeen.set(action, wayOf.get(index) + 1);
        }
        const order = [...byPosition].sort((a, b) => (Number(repliesKnown(leaves[b])) - Number(repliesKnown(leaves[a]))) || (wayOf.get(a) - wayOf.get(b)));
        for (const index of order) {
            const leaf = leaves[index];
            const line = rootLines[index];
            const answeredByOpponent = leaf.kind === LeafKind.NextAction && leaf.nextActorId != null &&
              leaf.nextActorId !== me.id && leaf.nextActorId !== me.teammate?.id;
            if (!answeredByOpponent) {
                continue;
            }

            const score = this.lastStandScore(rootMark, leaf);
            line.lookedInto = score != null;
            if (score != null) {
                line.score = score;
                line.firstLookOnly = false;
            }
            if (process.env.BOT_SEARCH_DEBUG === 'true') {
                // eslint-disable-next-line no-console
                console.log(`last stand ${score?.toFixed(1) ?? 'no time'}: ${this.nameOfAction(leaf.steps)}`);
            }
        }

        let best: number | null = null;
        rootLines.forEach((line, index) => {
            if (line.lookedInto && (best == null || line.score > rootLines[best].score)) {
                best = index;
            }
        });
        if (best == null) {
            return null;
        }
        const scores = this.sandbox.game.getPlayers().map(() => 0);
        scores[this.meIndex] = rootLines[best].score;
        return { scores, steps: rootLines[best].steps };
    }

    /**
     * Twin Suns: a look that found the game lost whatever the AI player does has scored the first actions it looked into
     * alike, and its pick among them says nothing. But the game is only lost once the other players have done what
     * beats it, and each of them has two more players to think about. So every first action is weighed here by what it
     * leaves the AI player with if the others then leave its base alone (see {@link BotEvaluator.sparedValue}): a win
     * first, then a win shared, then the place it would come in, then staying in a game that goes on. What the
     * position right after the action shows is enough for that, so this takes no time: a look that used all it had
     * still gets it, and so do the first actions it did not look into.
     *
     * Gives the scores to `rootLines` and returns the best line, if any is left.
     */
    private leastBadIfSpared(rootLines: IRootLine[]): INodeResult | null {
        const leaves = this.linesByPath.get('') ?? [];
        if (leaves.length !== rootLines.length) {
            return null;
        }
        let best: number | null = null;
        leaves.forEach((leaf, index) => {
            if (leaf.spared == null) {
                return;
            }
            const line = rootLines[index];
            line.score = leaf.spared;
            line.lookedInto = true;
            line.firstLookOnly = false;
            if (best == null || line.score > rootLines[best].score) {
                best = index;
            }
            if (process.env.BOT_SEARCH_DEBUG === 'true') {
                // eslint-disable-next-line no-console
                console.log(`if spared ${leaf.spared.toFixed(1)}: ${this.nameOfAction(leaf.steps)}`);
            }
        });
        if (best == null) {
            return null;
        }
        const scores = this.sandbox.game.getPlayers().map(() => 0);
        scores[this.meIndex] = rootLines[best].score;
        return { scores, steps: rootLines[best].steps };
    }

    /**
     * What `leaf`, a first action of the AI player's that an opponent replies to, comes to in a lost position (see
     * {@link lastStand}). Null when there was no time to find out.
     */
    private lastStandScore(rootMark: number, leaf: ILeaf): number | null {
        if (this.timeIsUp() || !this.sandbox.rewind(rootMark) || !this.replayToLookFurther(leaf.steps)) {
            return null;
        }
        const mark = this.sandbox.mark();
        this.ranOutOfTime = false;
        const replies = this.linesAt(mark, leaf.nextActorId, 1, `/${leaf.id}`);
        if (this.ranOutOfTime) {
            return null;
        }

        const others = replies.filter((reply) => !(reply.kind === LeafKind.GameOver && BotEvaluator.isLostNow(reply.staticScores[this.meIndex])));
        if (others.length === 0) {
            // nothing but replies that win: as good as lost outright
            return -BotEvaluator.win;
        }
        const winIsThere = others.length < replies.length;

        // their best other reply: where lines are played out, by where the round ends (of two that end alike, the one
        // that looked better for them to start with: the order they are in)
        others.sort((a, b) => this.valueFor(b.staticScores, leaf.nextActorId) - this.valueFor(a.staticScores, leaf.nextActorId));
        if (this.playout) {
            this.playOutEdge(mark, others, leaf.nextActorId, 1);
            if (this.ranOutOfTime) {
                return null;
            }
        }
        const reply = others[0];
        const roundEnd = (reply.playedOutScores ?? reply.staticScores)[this.meIndex];
        const lostLater = BotEvaluator.isLostNow(roundEnd);
        if (!winIsThere && !lostLater) {
            return roundEnd - leaf.exposure;
        }

        const kind = !winIsThere ? LastStandKind.LostLater : (lostLater ? LastStandKind.LostEitherWay : LastStandKind.HoldsIfMissed);
        // a round that ends decided says no more than that: such lines are told apart by the position right after the
        // reply (two attacks that each leave a win for the next action: the one that leaves the opponent's base lower)
        const wonLater = BotEvaluator.isWon(roundEnd);
        const position = Math.max(-lastStandBand, Math.min(lastStandBand, BotEvaluator.positionPart(reply.staticScores[this.meIndex])));
        const value = lostLater ? position : (wonLater ? lastStandWin + position : roundEnd);
        // within its band, by that value: squeezed into the band's width, whatever its size
        const half = lastStandBand / 2;
        return -BotEvaluator.win + (lastStandBand * kind) + half + ((half * value) / (half + Math.abs(value)));
    }

    /** What a line's action is, in a few words: the card it starts with (after leaving the action to a teammate, if it does). */
    private nameOfAction(steps: IPlanStep[]): string {
        const nameOf = (step: IPlanStep) => (step.kind === PlanStepKind.Card
            ? this.sandbox.game.allCards.find((card) => card.uuid === step.cardUuid)?.internalName ?? 'card'
            : step.kind === PlanStepKind.Button ? `[${step.buttonArg}]` : 'advice');
        const first = steps.slice(0, steps[0]?.buttonArg === handoffButton ? 3 : 2);
        return first.map(nameOf).join('>');
    }

    /**
     * What the position the sandbox stands at is worth, by seat. In a free-for-all that is every player's own score, as
     * far as the AI player can judge it; otherwise only the AI player's own score is filled in (its side's gain is the
     * other side's loss).
     *
     * In a two-player game the way to the position counts as well, for what the board does not show: a unit that was
     * played with none of its When Played abilities used is on the table like any other, but that part of the card is
     * gone for good (see {@link BotSandbox.entryBalance}).
     */
    private scoresOf(game: Game): number[] {
        const me = this.sandbox.me;
        if (!this.freeForAll) {
            const scores = game.getPlayers().map(() => 0);
            scores[this.meIndex] = this.evaluator.evaluate(game, me);
            if (!game.isMultiplayer && !game.isEnded) {
                scores[this.meIndex] += this.sandbox.entryBalance(me);
            }
            return scores;
        }
        return this.evaluator.evaluateAll(game, me);
    }

    /** What a position with `scores` is worth to the player `actorId`, who picks the line that makes this largest. */
    private valueFor(scores: number[], actorId: string): number {
        const me = this.sandbox.me;
        if (actorId === me.id) {
            return scores[this.meIndex];
        }
        if (this.freeForAll) {
            const index = this.sandbox.game.getPlayers().findIndex((player) => player.id === actorId);
            return index >= 0 ? scores[index] : -scores[this.meIndex];
        }
        return me.teammate?.id === actorId ? scores[this.meIndex] : -scores[this.meIndex];
    }

    /** Doubles: the teammate that `actor`, at the start of their action, may leave it to; null when they may not. */
    private handoffPartnerOf(game: Game, actor: Player, depth: number): Player | null {
        if (!game.isDoubles || game.teammateHandoffs > 0 || !game.canHandActionToTeammate(actor)) {
            return null;
        }
        if (depth === 0 && this.settings.rootHandoff === false) {
            return null;
        }
        return actor.teammate;
    }

    /** How much of the budget is used up: the answers played in the copy of the game, or else the time now. */
    private spent(): number {
        return this.settings.budgetSteps != null ? this.stepsPlayed : Date.now();
    }

    private timeIsUp(): boolean {
        return this.spent() >= this.deadline;
    }

    /**
     * The value of the position at `mark` with `actorId` to act, and the line that gets it. The sandbox must stand at
     * `mark` when this is called. `path` names the position by the way to it from the start.
     */
    private searchNode(mark: number, actorId: string, depth: number, path: string): INodeResult {
        this.depthSeen = Math.max(this.depthSeen, depth + 1);

        // an earlier, shallower look has usually been here already
        const isNew = !this.linesByPath.has(path);
        const leaves = this.linesAt(mark, actorId, depth, path);
        if (leaves.length === 0) {
            const scores = this.sandbox.rewind(mark) ? this.scoresOf(this.sandbox.game) : this.sandbox.game.getPlayers().map(() => 0);
            return { scores, steps: null };
        }
        if (isNew && process.env.BOT_SEARCH_DEBUG === 'true') {
            const nameOf = (uuid: string) => this.sandbox.game.allCards.find((card) => card.uuid === uuid)?.internalName ?? uuid;
            for (const leaf of leaves) {
                // eslint-disable-next-line no-console
                console.log(`${'  '.repeat(depth)}d${depth} ${leaf.kind} ${leaf.staticScores.map((score) => score.toFixed(1)).join('/')}: ${leaf.steps.map((step) => `${step.playerId === this.sandbox.me.id ? '' : 'opp:'}${step.kind === PlanStepKind.Card ? nameOf(step.cardUuid) : step.kind === PlanStepKind.Button ? `[${step.buttonText}]` : '<advice>'}`).join(' > ')}`);
            }
        }

        const beam = leaves.slice(0, this.settings.beamWidths[depth] ?? defaultBeamWidth);
        const goesOn = (leaf: ILeaf) => leaf.kind === LeafKind.NextAction && leaf.nextActorId != null;
        if (depth + 1 >= this.depthLimit) {
            this.couldGoDeeper ||= beam.some(goesOn);
            return this.playout ? this.playOutEdge(mark, leaves, actorId, depth) : { scores: leaves[0].staticScores, steps: leaves[0].steps };
        }

        let best: INodeResult | null = null;
        for (const leaf of beam) {
            let scores = leaf.staticScores;
            if (goesOn(leaf)) {
                if (this.timeIsUp()) {
                    this.ranOutOfTime = true;
                }
                if (this.ranOutOfTime) {
                    break;
                }
                if (!this.sandbox.rewind(mark) || !this.replayToLookFurther(leaf.steps)) {
                    continue;
                }
                scores = this.lessExposure(leaf, this.searchNode(this.sandbox.mark(), leaf.nextActorId, depth + 1, `${path}/${leaf.id}`).scores);
            } else if (leaf.playedOutScores) {
                scores = leaf.playedOutScores;
            }
            if (depth === 0) {
                this.lookRootScores.set(leaf.id, scores);
            }
            if (!best || this.valueFor(scores, actorId) > this.valueFor(best.scores, actorId)) {
                best = { scores, steps: leaf.steps };
            }
        }
        return best ?? { scores: leaves[0].staticScores, steps: leaves[0].steps };
    }

    /**
     * The lines from the position at `mark`, where `actorId` is to act, best for them first by the position each leaves:
     * as an earlier look found them, or worked out now (and kept, unless time ran out on the way). The sandbox must stand
     * at `mark` when this is called. `path` names the position by the way to it from the start.
     */
    private linesAt(mark: number, actorId: string, depth: number, path: string): ILeaf[] {
        const found = this.linesByPath.get(path);
        if (found) {
            return found;
        }
        const game = this.sandbox.game;
        const actor = game.getPlayerById(actorId);
        const partner = actor ? this.handoffPartnerOf(game, actor, depth) : null;

        const leaves = this.expand(mark, actorId, depth, null);
        if (partner && !this.ranOutOfTime && this.sandbox.rewind(mark)) {
            // the same action, taken by the teammate instead
            leaves.push(...this.expand(mark, actorId, depth, partner.id));
        }

        // either member of a team picks for the team, so the lines of both are ranked as the actor's own
        leaves.sort((a, b) => this.valueFor(b.staticScores, actorId) - this.valueFor(a.staticScores, actorId));
        if (!this.ranOutOfTime) {
            this.linesByPath.set(path, leaves);
        }
        return leaves;
    }

    /**
     * What a line comes to further on, less what its first action left exposed (see {@link ILeaf.exposure}), which
     * the position further on no longer shows. Its own scores already have it taken off.
     */
    private lessExposure(leaf: ILeaf, scores: number[]): number[] {
        if (leaf.exposure === 0 || scores === leaf.staticScores) {
            return scores;
        }
        const charged = [...scores];
        charged[this.meIndex] -= leaf.exposure;
        return charged;
    }

    /**
     * The edge of a look, when lines are played out: the most promising of the lines from the position at `mark` are
     * each played to the end of the round, and the one that comes out best for `actorId` is the position's value. The
     * lines are left in that order (played out ones first), so that a deeper look goes on from the ones that held up.
     */
    private playOutEdge(mark: number, leaves: ILeaf[], actorId: string, depth: number): INodeResult {
        const width = Math.max(this.settings.beamWidths[depth] ?? defaultBeamWidth, depth === 0 ? rootPlayoutWidth : 0);
        for (const leaf of leaves.slice(0, width)) {
            if (leaf.playedOutScores) {
                continue;
            }
            if (leaf.kind === LeafKind.GameOver || leaf.kind === LeafKind.RoundOver) {
                // the game, or the part of it that is played out, ends with this line
                leaf.playedOutScores = leaf.staticScores;
                continue;
            }
            if (this.timeIsUp()) {
                this.ranOutOfTime = true;
            }
            const scores = this.ranOutOfTime ? null : this.playOut(mark, leaf);
            if (!scores) {
                break;
            }
            leaf.playedOutScores = this.lessExposure(leaf, scores);
        }

        const valueOf = (leaf: ILeaf) => this.valueFor(leaf.playedOutScores ?? leaf.staticScores, actorId);
        leaves.sort((a, b) => ((a.playedOutScores ? 0 : 1) - (b.playedOutScores ? 0 : 1)) || (valueOf(b) - valueOf(a)));
        return { scores: leaves[0].playedOutScores ?? leaves[0].staticScores, steps: leaves[0].steps };
    }

    /**
     * Plays the round out from the end of `leaf`, a line from the position at `mark`, with every player choosing by
     * rule of thumb, and scores where that ends. Null when time ran out on the way.
     */
    private playOut(mark: number, leaf: ILeaf): number[] | null {
        if (!this.sandbox.rewind(mark) || !this.replay(leaf.steps)) {
            return leaf.staticScores;
        }

        const startedAt = Date.now();
        const game = this.sandbox.game;
        this.playout.begin();
        for (let commands = 0; commands < maxPlayoutCommands; commands++) {
            if (game.isEnded) {
                break;
            }
            if (game.currentPhase !== PhaseName.Action) {
                break;
            }
            const waitingOn = this.playerToAnswer(game);
            if (!waitingOn) {
                break;
            }
            if (commands % 8 === 7 && this.timeIsUp()) {
                this.ranOutOfTime = true;
                this.playoutMs += Date.now() - startedAt;
                return null;
            }

            const command = this.playout.choose(game, waitingOn);
            if (!command) {
                break;
            }
            this.stepsPlayed++;
            if (!this.sandbox.apply(waitingOn.id, command)) {
                // the copy of the game failed on it: what it holds now is not a position to score
                this.playoutMs += Date.now() - startedAt;
                return leaf.staticScores;
            }
        }
        this.playouts++;
        this.playoutMs += Date.now() - startedAt;
        return this.scoresOf(game);
    }

    /**
     * Every way `actorId` can spend the action that starts at `mark`: each card they can act with, each way of choosing
     * among what its prompts offer, plus passing and taking a counter. Each is played to the end of the action and
     * scored there. The sandbox must stand at `mark` when this is called.
     *
     * With `partnerId` (Doubles) the lines are those of the actor's teammate instead: each starts with the actor
     * leaving the action to them, which is not an action itself.
     */
    private expand(mark: number, holderId: string, depth: number, partnerId: string | null): ILeaf[] {
        const game = this.sandbox.game;
        const startSignature = this.signatureOf(game);
        const startEpicActions = this.epicActionsLeft(game);
        const maxLines = maxLinesPerNode[Math.min(depth, maxLinesPerNode.length - 1)];
        const leaves: ILeaf[] = [];
        const actorId = partnerId ?? holderId;

        // the steps every line starts with before the action proper
        const lead: IPlanStep[] = [];
        if (partnerId != null) {
            const handoff = this.handoffStep(game.getPlayerById(holderId));
            if (!handoff) {
                return leaves;
            }
            lead.push(handoff);
        }
        const pending: IPlanStep[][] = [lead];
        let atMark = lead.length === 0;

        let attempts = 0;
        while (pending.length > 0 && leaves.length < maxLines && attempts < maxLines * attemptsPerLine) {
            // out of time. Only the first position goes on a little without a line, since without one there is no plan
            if (this.timeIsUp() && (leaves.length > 0 || depth > 0 || attempts >= minRootAttempts)) {
                this.ranOutOfTime = true;
                break;
            }
            attempts++;

            // The line that parts from the first one earliest comes next (of several, the most promising), so that every
            // action gets a line before any action gets its second: an action with many ways of paying or many targets
            // would otherwise use up all the lines this position is allowed.
            let next = pending.length - 1;
            for (let i = pending.length - 2; i >= 0; i--) {
                if (pending[i].length < pending[next].length) {
                    next = i;
                }
            }
            const steps = pending.splice(next, 1)[0].slice();
            if (!atMark && (!this.sandbox.rewind(mark) || !this.replay(steps))) {
                atMark = false;
                continue;
            }
            atMark = false;

            // play the line on from here, taking the first choice at each prompt and queueing the others
            for (;;) {
                const waitingOn = this.playerToAnswer(game);
                const atActionWindow = waitingOn != null && waitingOn.promptState.promptType === PromptType.ActionWindow;
                const lineIsOver = game.isEnded || game.currentPhase !== PhaseName.Action || atActionWindow;

                if (steps.length > lead.length && lineIsOver) {
                    // an action that was called off part-way has done nothing: not a line worth keeping. Nor is a base's
                    // Epic Action used with nothing to show for it (no card chosen): it is gone for the rest of the game
                    const boardUnchanged = this.signatureOf(game) === startSignature;
                    const calledOff = atActionWindow && waitingOn.id === actorId && boardUnchanged;
                    const epicActionWasted = boardUnchanged && this.epicActionsLeft(game) < startEpicActions;
                    if (!calledOff && !epicActionWasted) {
                        this.linesTried++;
                        const charged = steps.reduce((sum, step) => sum + (step.charge ?? 0), 0);
                        const exposure = depth === 0 && !game.isEnded ? charged + this.evaluator.exposedAttackValue(game, this.sandbox.me, this.settings.removalThreats ?? null) : 0;
                        const staticScores = this.scoresOf(game);
                        staticScores[this.meIndex] -= exposure;
                        const spared = depth === 0 && this.freeForAll ? this.evaluator.sparedValue(game, this.sandbox.me, staticScores[this.meIndex]) : null;
                        leaves.push({
                            id: this.nextLeafId++,
                            steps,
                            kind: game.isEnded ? LeafKind.GameOver : (atActionWindow ? LeafKind.NextAction : LeafKind.RoundOver),
                            nextActorId: atActionWindow ? waitingOn.id : null,
                            staticScores,
                            exposure,
                            spared,
                        });
                    }
                    break;
                }
                if (waitingOn == null || steps.length >= maxStepsPerLine) {
                    break;
                }

                const isActionStart = steps.length === lead.length;
                if (isActionStart && waitingOn.id !== actorId) {
                    break;
                }
                const options = this.optionsFor(game, waitingOn, waitingOn.id === actorId, isActionStart, depth);
                if (options.length === 0) {
                    break;
                }
                if (depth === 0 && waitingOn === this.sandbox.me && this.settings.paysWithNeededCard?.(game, waitingOn) === true) {
                    for (const option of options) {
                        option.charge = neededCardCharge;
                    }
                }
                for (let i = options.length - 1; i >= 1; i--) {
                    pending.push([...steps, options[i]]);
                }

                const before = this.promptFingerprint(waitingOn);
                steps.push(options[0]);
                if (!this.applyStep(options[0])) {
                    break;
                }

                // the answer was refused: the prompt is as it was
                const stillWaitingOn = this.playerToAnswer(game);
                if (stillWaitingOn === waitingOn && this.promptFingerprint(waitingOn) === before) {
                    break;
                }
            }
        }
        return leaves;
    }

    /** What the prompt in front of `player` offers, most promising first. */
    private optionsFor(game: Game, player: Player, isActor: boolean, isActionStart: boolean, depth: number): IPlanStep[] {
        const state = player.promptState;
        const base = { playerId: player.id, promptType: String(state.promptType ?? ''), promptTitle: String(state.promptTitle ?? '') };
        const advice: IPlanStep = { ...base, kind: PlanStepKind.Advice };
        // an ability that would do nothing is offered with a warning: never worth an action
        const buttons = (state.buttons as IButton[]).filter((button) => !button.disabled && button.text !== 'Use it anyway' && !button.text.startsWith('(No effect)'));
        const buttonStep = (button: IButton): IPlanStep => ({ ...base, kind: PlanStepKind.Button, buttonArg: String(button.arg), buttonText: button.text });
        const cardStep = (card: Card): IPlanStep => ({ ...base, kind: PlanStepKind.Card, cardUuid: card.uuid });

        if (isActionStart) {
            // a card the AI player knows nothing about is not one it can expect to be played
            const offered = depth === 0 && player === this.sandbox.me ? this.settings.rootCardUuids : undefined;
            const options = (state.selectableCards as Card[])
                .filter((card) => !this.sandbox.isUnknown(card.uuid) && (offered == null || offered.has(card.uuid)))
                .map(cardStep);
            if (depth > 0 || this.settings.rootMayEndRound !== false) {
                for (const arg of endOfRoundButtons) {
                    const button = buttons.find((candidate) => candidate.arg === arg);
                    if (button) {
                        options.push(buttonStep(button));
                    }
                }
            }
            return options;
        }

        // another player's choice in the middle of the action, and prompts with too many answers to try each: one answer
        const isSimpleChoice = state.distributeAmongTargets == null && state.displayCards.length === 0 && state.selectNumber == null &&
          state.dropdownListOptions.length === 0 && state.promptType !== PromptType.Resource && (state.selectedCards ?? []).length === 0;
        // so is the card to give up from their own hand: a position tells the cards of a hand apart by their cost only,
        // and the rule of thumb knows which of them the resources still ready can pay for
        const selectable = state.selectableCards as Card[];
        const isDiscardFromHand = (/discard/i).test(String(state.menuTitle ?? '')) &&
          selectable.length > 1 && selectable.every((card) => card.controller === player && card.zoneName === ZoneName.Hand);
        if (!isActor || !isSimpleChoice || isDiscardFromHand) {
            return this.advisor(game, player) ? [advice] : [];
        }

        const options: IPlanStep[] = [];
        const advised = this.advisor(game, player);
        const advisedCardUuid = advised?.[0] === GameCommand.CardClicked ? String(advised[1]) : null;
        const advisedButtonArg = advised && advised[0] !== GameCommand.CardClicked ? String(advised[1]) : null;

        const cards = (state.selectableCards as Card[]).slice(0, maxCardOptions);
        const advisedCard = cards.find((card) => card.uuid === advisedCardUuid);
        if (advisedCard) {
            options.push(cardStep(advisedCard));
        }
        const advisedButton = buttons.find((button) => String(button.arg) === advisedButtonArg);
        if (advisedButton && advisedButton.arg !== 'cancel' && advisedButton.text !== 'Cancel') {
            options.push(buttonStep(advisedButton));
        }
        if (options.length === 0 && advised) {
            options.push(advice);
        }
        for (const card of cards) {
            if (card !== advisedCard) {
                options.push(cardStep(card));
            }
        }
        const otherButtons = buttons.filter((button) => button !== advisedButton && button.arg !== 'cancel' && button.text !== 'Cancel');
        for (const button of otherButtons.slice(0, maxButtonOptions)) {
            options.push(buttonStep(button));
        }
        return options;
    }

    /** Doubles: the step by which `holder`, at the start of their action, leaves it to their teammate. */
    private handoffStep(holder: Player | undefined): IPlanStep | null {
        const state = holder?.promptState;
        if (!state || state.promptType !== PromptType.ActionWindow) {
            return null;
        }
        const button = (state.buttons as IButton[]).find((candidate) => candidate.arg === handoffButton && !candidate.disabled);
        if (!button) {
            return null;
        }
        return {
            playerId: holder.id,
            promptType: String(state.promptType ?? ''),
            promptTitle: String(state.promptTitle ?? ''),
            kind: PlanStepKind.Button,
            buttonArg: String(button.arg),
            buttonText: button.text,
        };
    }

    /** Plays `steps` from where the sandbox stands. False when one of them can no longer be given. */
    private replay(steps: IPlanStep[]): boolean {
        for (const step of steps) {
            if (!this.applyStep(step)) {
                return false;
            }
        }
        return true;
    }

    /**
     * {@link replay}, for a line whose end is looked into further: the end of the line is marked, so the snapshot the
     * copy takes there must hold the game (see {@link run}).
     */
    private replayToLookFurther(steps: IPlanStep[]): boolean {
        const game = this.sandbox.game;
        game.setSnapshotCapture(true);
        try {
            return this.replay(steps);
        } finally {
            game.setSnapshotCapture(false);
        }
    }

    private applyStep(step: IPlanStep): boolean {
        const game = this.sandbox.game;
        const player = game.getPlayerById(step.playerId);
        if (!player || !this.needsToAct(game, player)) {
            return false;
        }

        const startedAt = Date.now();
        const command = BotSearch.commandFor(step, game, player, this.advisor, step.cardUuid);
        this.stepsPlayed++;
        const applied = command != null && this.sandbox.apply(player.id, command);
        const took = Date.now() - startedAt;
        if (took > this.slowestStepMs) {
            const card = step.cardUuid != null ? game.allCards.find((candidate) => candidate.uuid === step.cardUuid) : null;
            this.slowestStepMs = took;
            this.slowestStep = `${card?.internalName ?? step.buttonText ?? (command ? command.join(' ') : 'advice')} at '${step.promptTitle}'`;
        }
        return applied;
    }

    /**
     * The command that gives `step` as an answer to the prompt now in front of `player`, or null when that prompt does
     * not take it. `cardUuid` is the step's card in this game (the real game knows it by another id).
     */
    public static commandFor(step: IPlanStep, game: Game, player: Player, advisor: PromptAdvisor, cardUuid: string | undefined): BotCommand | null {
        const state = player.promptState;
        if (String(state.promptType ?? '') !== step.promptType) {
            return null;
        }

        switch (step.kind) {
            case PlanStepKind.Card:
                return cardUuid != null && (state.selectableCards as Card[]).some((card) => card.uuid === cardUuid)
                    ? [GameCommand.CardClicked, cardUuid]
                    : null;
            case PlanStepKind.Button: {
                const buttons = (state.buttons as IButton[]).filter((button) => !button.disabled && button.text === step.buttonText);
                const button = buttons.find((candidate) => String(candidate.arg) === step.buttonArg) ?? buttons[0];
                if (!button) {
                    return null;
                }
                const command = (button.command as GameCommand) || GameCommand.MenuButton;
                return [command, button.arg, (button as unknown as { uuid?: string }).uuid ?? state.promptUuid];
            }
            default:
                return advisor(game, player);
        }
    }

    /** The player the game is waiting on, if any. */
    private playerToAnswer(game: Game): Player | null {
        return game.getPlayers().find((player) => this.needsToAct(game, player)) ?? null;
    }

    private promptFingerprint(player: Player): string {
        const state = player.promptState;
        // (cards shown to choose among, as in the Plot reveal, are chosen one answer at a time: each changes the prompt)
        const chosenOfShown = (state.displayCards ?? []).filter((shown) => shown.selectionState === DisplayCardSelectionState.Selected).length;
        return `${state.promptUuid}|${(state.selectedCards ?? []).length}|${state.selectableCards.length}|${state.buttons.length}|${chosenOfShown}`;
    }

    /** How many players still have their base's Epic Action to use. */
    private epicActionsLeft(game: Game): number {
        return game.getPlayers().filter((player) => this.evaluator.hasEpicActionLeft(player)).length;
    }

    /** A summary of the board that changes whenever an action has really done something. */
    private signatureOf(game: Game): string {
        const parts: (string | number)[] = [game.roundNumber, game.isInitiativeClaimed ? 1 : 0];
        for (const player of game.getPlayers()) {
            try {
                parts.push(
                    player.hand.length, player.drawDeck.length, player.discard.length, player.resources.length,
                    player.readyResourceCount, player.base?.damage ?? 0, player.passedActionPhase ? 1 : 0
                );
                for (const leader of player.getAllDeckLeaders() as unknown as { zoneName: string; exhausted?: boolean }[]) {
                    parts.push(`${leader.zoneName}${leader.exhausted ? 'x' : ''}`);
                }
                for (const unit of player.getArenaUnits() as unknown as { uuid: string; damage?: number; exhausted?: boolean; upgrades?: unknown[]; getPower?: () => number }[]) {
                    parts.push(`${unit.uuid}:${unit.damage ?? 0}:${unit.exhausted ? 'x' : ''}:${unit.upgrades?.length ?? 0}:${unit.getPower?.() ?? ''}`);
                }
            } catch {
                parts.push('?');
            }
        }
        return parts.join('|');
    }
}
