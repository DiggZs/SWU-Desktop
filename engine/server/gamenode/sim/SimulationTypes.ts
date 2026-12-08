import type { BotDifficulty } from '../ai/BotBrain';
import type { ISwuDbFormatDecklist } from '../../utils/deck/DeckInterfaces';
import type { SwuGameFormat } from '../../game/core/Constants';

/** The two sides of a simulation: seat A and seat B. */
export enum SimulationSide {
    A = 'A',
    B = 'B',
}

/** One deck of a simulation, as the AI that plays it sees it. */
export interface ISimulationDeck {
    side: SimulationSide;

    /** The name shown in the report and the replays. */
    name: string;
    decklist: ISwuDbFormatDecklist;
    difficulty: BotDifficulty;
}

/** What one worker needs to play one game. */
export interface ISimulatedGameRequest {
    gameIndex: number;
    format: SwuGameFormat;
    decks: [ISimulationDeck, ISimulationDeck];

    /** Which side chooses who has the initiative first: the sides take turns, so each goes first in half the games. */
    firstChooser: SimulationSide;

    /** The game is abandoned (and counted as unfinished) after this long. */
    maxGameMs: number;

    /**
     * The share of one processor core the game may use, from just above 0 to 1 (all of it, when left out). Below 1
     * the game rests between the AIs' answers, so it takes longer and the processor runs cooler.
     */
    processorShare?: number;
}

/** The smallest share of a core a run can be held to. */
export const leastProcessorShare = 0.1;

/** A processor share as asked for, kept between {@link leastProcessorShare} and 1; `fallback` when it is not a number. */
export function processorShareOf(value: unknown, fallback = 1): number {
    const share = Number(value);
    return value == null || !Number.isFinite(share) || share <= 0 ? fallback : Math.min(1, Math.max(leastProcessorShare, share));
}

export enum SimulatedGameOutcome {
    Win = 'win',
    Draw = 'draw',

    /** It ran out of time, or neither AI had an answer to give. */
    Unfinished = 'unfinished',
}

export enum SimulatedCardMetric {
    Drawn = 'drawn',
    Played = 'played',
    Resourced = 'resourced',
    Discarded = 'discarded',
}

export interface ISimulatedCardEvent {
    side: SimulationSide;
    metric: SimulatedCardMetric;
    title: string;

    /** 0 during setup (the opening hand and its resources), then the round it happened in. */
    round: number;
}

/** One answer an AI gave, with how its own score of the position changed. */
export interface ISimulatedAction {
    side: SimulationSide;
    round: number;

    /** What happened, as the game log put it (or the command, when the log said nothing). */
    description: string;

    /** The acting AI's score of the position before and after, from its own point of view. */
    scoreBefore: number;
    scoreAfter: number;

    /** Whether this step ended the round, so that its score change also holds the regroup phase that followed. */
    endsRound?: boolean;
}

/**
 * How one deck's round went, for a round that was played to the end of its action phase (the round a game ended in
 * is not recorded: it was cut short).
 */
export interface ISimulatedRoundRecord {
    side: SimulationSide;
    round: number;

    /** The resources the deck had in this round, and how many of them were still ready when the action phase ended. */
    resources: number;
    unspent: number;

    /** The cards in hand at the deck's first action of the round, and how many of them it could have played then. */
    handAtStart: number | null;
    playableAtStart: number | null;

    /** The cards it played during the round. */
    cardsPlayed: number;
}

export interface ISimulatedGameRecord {
    gameIndex: number;
    outcome: SimulatedGameOutcome;
    winner: SimulationSide | null;

    /** The side that had the initiative in round 1. */
    firstPlayer: SimulationSide | null;
    rounds: number;
    durationMs: number;
    actionCount: number;
    baseHpLeft: Record<SimulationSide, number>;
    cardEvents: ISimulatedCardEvent[];
    actions: ISimulatedAction[];

    /** Each deck's rounds, in order (missing in records made before this was kept). */
    roundStats?: ISimulatedRoundRecord[];

    /** The game log, line by line. Kept in the report only for the games picked as replays. */
    log: string[];

    /** What went wrong, for an unfinished game. */
    problem?: string;
}

/** The limits on simulations, read from `simulator-settings.json` (see SimulationSettings). */
export interface ISimulationLimits {

    /** The most games one run may ask for. */
    maxGamesPerRun: number;

    /** The most games one user may simulate in a day (UTC); 0 for no limit. */
    dailyGameQuotaPerUser: number;

    /** How many runs play at once across all users; the rest wait in a queue. */
    maxSimultaneousRuns: number;

    /** The most games of one run played at the same time (each in its own process). */
    maxParallelGames: number;

    /** The share of a processor core each game uses unless the run says otherwise: 1 for all of it, 0.5 for half. */
    defaultProcessorShare: number;

    /** The number of games played at the same time when a run does not say. */
    defaultParallelGames: number;

    /** A game still going after this many minutes is abandoned. */
    maxGameMinutes: number;
}

export enum SimulationRunStatus {
    Queued = 'queued',
    Running = 'running',
    Finished = 'finished',
    Cancelled = 'cancelled',
    Failed = 'failed',
}

/** A run that is one matchup of a gauntlet: one deck played against several opponents, a run for each. */
export interface ISimulationGauntletInfo {
    id: string;

    /** The name of the deck tried against every opponent. */
    name: string;

    /** This run's place among the gauntlet's runs, from 1. */
    index: number;
    size: number;
}

/** One card of a deck that a changed copy of the deck has more or fewer of. */
export interface ISimulationDeckChange {
    title: string;
    before: number;
    after: number;
}

/** A run of a changed copy of a deck from an earlier run (or gauntlet): which one, and what was changed. */
export interface ISimulationVariantInfo {
    runId?: string;
    gauntletId?: string;

    /** The side of the earlier run whose deck was changed; the changed deck plays the same side. */
    side: SimulationSide;
    changes: ISimulationDeckChange[];
}

export interface ISimulationRunSummary {
    id: string;
    gauntlet?: ISimulationGauntletInfo;
    variantOf?: ISimulationVariantInfo;
    status: SimulationRunStatus;
    createdAt: string;

    /** When the run left the queue and its first games began: the client forecasts the time left from it. */
    startedAt?: string;
    finishedAt?: string;
    format: SwuGameFormat;
    decks: { side: SimulationSide; name: string; difficulty: BotDifficulty; leader: string; base: string }[];
    gamesRequested: number;
    gamesPlayed: number;
    parallelGames: number;

    /** The share of a processor core each of its games may use; left out for all of it. */
    processorShare?: number;
    wins: Record<SimulationSide, number>;
    queuePosition?: number;
    error?: string;
}
