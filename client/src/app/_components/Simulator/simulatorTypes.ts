import { AiDifficulty, SwuGameFormat } from '@/app/_constants/constants';

// The shapes the game server's /api/simulations routes answer with (engine: server/gamenode/sim/).

export enum SimulationSide {
    A = 'A',
    B = 'B',
}

export enum SimulationRunStatus {
    Queued = 'queued',
    Running = 'running',
    Finished = 'finished',
    Cancelled = 'cancelled',
    Failed = 'failed',
}

export interface ISimulationLimits {
    maxGamesPerRun: number;
    dailyGameQuotaPerUser: number;
    maxSimultaneousRuns: number;
    maxParallelGames: number;
    defaultParallelGames: number;

    /** The share of a processor core each game uses unless the run says otherwise (1 = all of it). */
    defaultProcessorShare?: number;
    maxGameMinutes: number;
}

/** A run that is one matchup of a gauntlet: one deck against several opponents, a run for each. */
export interface ISimulationGauntletInfo {
    id: string;
    name: string;
    index: number;
    size: number;
}

/** A published list a gauntlet can be played against (tools/bench-decks on the game server). */
export interface ISimulationOpponent {
    id: string;
    name: string;
    author: string;
    team: string;
    leader: string;
    base: string;
    legal: boolean;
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
    side: SimulationSide;
    changes: ISimulationDeckChange[];
}

/** One card of a deck (or one a deck could take in), as the page that changes a deck shows it. */
export interface ISimulationDeckCard {

    /** Its set code, as a deck list names it ("SOR_095"). */
    id: string;
    title: string;
    count: number;
    cost: number | null;
    type: string;
    aspects: string[];
}

/** A deck of an earlier run, card by card. */
export interface ISimulationDeckView {
    side: SimulationSide;
    name: string;
    difficulty: AiDifficulty;
    leader: string;
    base: string;
    cards: ISimulationDeckCard[];
}

export interface ISimulationRunSummary {
    id: string;
    gauntlet?: ISimulationGauntletInfo;
    variantOf?: ISimulationVariantInfo;
    status: SimulationRunStatus;
    createdAt: string;

    /** When the run left the queue and its first games began (missing on runs from before it was recorded). */
    startedAt?: string;
    finishedAt?: string;
    format: SwuGameFormat;
    decks: { side: SimulationSide; name: string; difficulty: AiDifficulty; leader: string; base: string }[];
    gamesRequested: number;
    gamesPlayed: number;
    parallelGames: number;

    /** The share of a processor core each of its games may use; left out for all of it. */
    processorShare?: number;
    wins: Record<SimulationSide, number>;
    queuePosition?: number;
    error?: string;
}

export interface IWinCount {
    games: number;
    wins: number;
    winRate: number | null;
}

export interface ICardImpact {
    title: string;
    gamesDrawn: number;
    gamesPlayed: number;
    gamesResourced: number;
    gamesDrawnNotPlayed: number;
    whenPlayed: IWinCount;
    whenDrawnNotPlayed: IWinCount;
    averageFirstPlayRound: number | null;
}

export interface IOpeningSequence {
    cards: string[];
    result: IWinCount;
}

export interface ISwingPlay {
    gameIndex: number;
    round: number;
    description: string;
    change: number;
    wonGame: boolean;
}

export interface IReplay {
    gameIndex: number;
    rounds: number;
    baseHpLeft: Record<SimulationSide, number>;
    log: string[];
}

/** How a deck's hands and resources worked out in one round, over the games in which it played that round out. */
export interface IRoundConsistency {
    round: number;
    games: number;
    averageResources: number;

    /** Games with no card it could play at its first action of the round, and how those went. */
    nothingPlayable: IWinCount;

    /** Games in which it played no card in the round, and how those went. */
    noCardPlayed: IWinCount;

    /** Games with at least one resource still ready at the end of the round, and how those went. */
    leftUnspent: IWinCount;
    averageUnspent: number;
    unspentShare: number;
}

export interface IConsistencyTotals {
    rounds: number;
    nothingPlayableShare: number | null;
    noCardPlayedShare: number | null;
    leftUnspentShare: number | null;
    spentShare: number | null;
    averageUnspent: number | null;
}

export interface IConsistencyReport {
    rounds: IRoundConsistency[];

    /** Rounds 1 to 4, and every round. */
    early: IConsistencyTotals;
    all: IConsistencyTotals;
    gamesWithEarlyDeadRound: IWinCount;
}

export interface ISideReport {
    side: SimulationSide;
    overall: IWinCount;
    goingFirst: IWinCount;
    goingSecond: IWinCount;
    setupResources: { title: string; result: IWinCount }[];
    roundOnePlays: { title: string; result: IWinCount }[];
    cards: ICardImpact[];
    strongestOpenings: IOpeningSequence[];
    weakestOpenings: IOpeningSequence[];
    bestSwings: ISwingPlay[];
    worstSwings: ISwingPlay[];
    bestWin: IReplay | null;
    worstLoss: IReplay | null;

    /** Missing or null for a run made before rounds were recorded. */
    consistency?: IConsistencyReport | null;
}

export interface ISimulationReport {
    gamesPlayed: number;
    gamesFinished: number;
    draws: number;
    unfinished: { gameIndex: number; problem: string }[];
    length: {
        averageRounds: number | null;
        fewestRounds: number | null;
        mostRounds: number | null;
        roundsHistogram: Record<number, number>;
        averageGameSeconds: number | null;
        totalSeconds: number;
        averageActions: number | null;
    };
    sides: Record<SimulationSide, ISideReport>;
}

export interface ISimulationView {
    summary: ISimulationRunSummary;
    report: ISimulationReport | null;
}

/** Whether a run is still going (and so worth asking about again). */
export const isRunActive = (summary: ISimulationRunSummary) =>
    summary.status === SimulationRunStatus.Queued || summary.status === SimulationRunStatus.Running;
