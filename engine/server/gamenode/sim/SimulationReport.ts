import { BotEvaluator } from '../ai/BotEvaluator';
import type { ISimulatedAction, ISimulatedGameRecord, ISimulatedRoundRecord } from './SimulationTypes';
import { SimulatedCardMetric, SimulatedGameOutcome, SimulationSide } from './SimulationTypes';

/** Games won out of games played: what every rate in the report is made of. */
export interface IWinCount {
    games: number;
    wins: number;

    /** wins / games, or null when there were no games */
    winRate: number | null;
}

export interface ICardImpact {
    title: string;
    gamesDrawn: number;
    gamesPlayed: number;
    gamesResourced: number;

    /** Games in which it was drawn but never played. */
    gamesDrawnNotPlayed: number;
    whenPlayed: IWinCount;
    whenDrawnNotPlayed: IWinCount;

    /** The average round in which it was first played, in the games it was played. */
    averageFirstPlayRound: number | null;
}

export interface IOpeningSequence {

    /** The cards the deck played in rounds 1 and 2, in order ("(nothing)" for none). */
    cards: string[];
    result: IWinCount;
}

export interface ISwingPlay {
    gameIndex: number;
    round: number;
    description: string;

    /** How much the acting AI's own score of the position moved. */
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

    /** The decided games in which the deck played this round to the end of its action phase. */
    games: number;
    averageResources: number;

    /**
     * The games in which it held no card it could play at its first action of the round (drawing dead), and how
     * those games went. The share of games is `nothingPlayable.games / games`.
     */
    nothingPlayable: IWinCount;

    /** The games in which it played no card in the round, whatever it held, and how those went. */
    noCardPlayed: IWinCount;

    /** The games in which at least one resource was still ready when the action phase ended, and how those went. */
    leftUnspent: IWinCount;

    /** The resources still ready at the end of the action phase, on average, and as a share of those it had. */
    averageUnspent: number;
    unspentShare: number;
}

/** The same counts taken over a span of rounds, every round of every game counting once. */
export interface IConsistencyTotals {
    rounds: number;
    nothingPlayableShare: number | null;
    noCardPlayedShare: number | null;
    leftUnspentShare: number | null;

    /** Resources spent out of resources available. */
    spentShare: number | null;
    averageUnspent: number | null;
}

/**
 * How reliably a deck had something to do with its resources. A round is counted when its action phase was played
 * to the end; the round a game ended in is left out, since nobody finishes spending in it.
 */
export interface IConsistencyReport {
    rounds: IRoundConsistency[];

    /** Rounds 1 to 4, where a missed play costs the most, and every round. */
    early: IConsistencyTotals;
    all: IConsistencyTotals;

    /** The games with at least one of rounds 1 to 4 in which nothing could be played, and how those went. */
    gamesWithEarlyDeadRound: IWinCount;
}

export interface ISideReport {
    side: SimulationSide;
    overall: IWinCount;
    goingFirst: IWinCount;
    goingSecond: IWinCount;

    /** The two cards most often resourced from the opening hand, and so on: every card resourced in setup. */
    setupResources: { title: string; result: IWinCount }[];

    /** Cards played in round 1. */
    roundOnePlays: { title: string; result: IWinCount }[];
    cards: ICardImpact[];
    strongestOpenings: IOpeningSequence[];
    weakestOpenings: IOpeningSequence[];
    bestSwings: ISwingPlay[];
    worstSwings: ISwingPlay[];
    bestWin: IReplay | null;
    worstLoss: IReplay | null;

    /** Null for a run whose games were recorded before rounds were kept. */
    consistency: IConsistencyReport | null;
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

        /** Finished games by the round they ended in. */
        roundsHistogram: Record<number, number>;
        averageGameSeconds: number | null;
        totalSeconds: number;
        averageActions: number | null;
    };
    sides: Record<SimulationSide, ISideReport>;
}

const listedSwings = 10;

/** The last round listed by itself, and the least share of the decided games a round must have been played in. */
const lastListedRound = 10;
const leastShareOfGamesForRound = 0.2;
const earlyRounds = 4;
const listedOpenings = 6;
const openingRounds = 2;

/** The number of games an opening must have been seen in to be ranked, given how many games were played. */
function minimumOpeningGames(gamesPlayed: number): number {
    return gamesPlayed >= 40 ? 3 : gamesPlayed >= 10 ? 2 : 1;
}

function winCount(games: number, wins: number): IWinCount {
    return { games, wins, winRate: games > 0 ? wins / games : null };
}

function average(values: number[]): number | null {
    return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function otherSide(side: SimulationSide): SimulationSide {
    return side === SimulationSide.A ? SimulationSide.B : SimulationSide.A;
}

/** Tallies win counts under a key, one game counting once per key. */
class WinTally {
    private readonly counts = new Map<string, { games: number; wins: number }>();

    public add(key: string, won: boolean): void {
        const count = this.counts.get(key) ?? { games: 0, wins: 0 };
        count.games++;
        count.wins += won ? 1 : 0;
        this.counts.set(key, count);
    }

    public entries(): { key: string; result: IWinCount }[] {
        return [...this.counts.entries()]
            .map(([key, count]) => ({ key, result: winCount(count.games, count.wins) }))
            .sort((a, b) => b.result.games - a.result.games || (b.result.winRate ?? 0) - (a.result.winRate ?? 0));
    }
}

/**
 * A score change caused by the game ending (a won or lost game) says nothing about the play itself, and nor does one
 * that takes in the regroup phase (cards drawn and resourced) after the step that ended a round.
 */
function isOrdinarySwing(action: ISimulatedAction): boolean {
    const limit = BotEvaluator.win / 2;
    return !action.endsRound && Math.abs(action.scoreBefore) < limit && Math.abs(action.scoreAfter) < limit;
}

function consistencyTotals(rounds: ISimulatedRoundRecord[]): IConsistencyTotals {
    const share = (count: number, of: number) => (of > 0 ? count / of : null);
    const known = rounds.filter((round) => round.playableAtStart != null);
    const resources = rounds.reduce((sum, round) => sum + round.resources, 0);
    const unspent = rounds.reduce((sum, round) => sum + round.unspent, 0);
    return {
        rounds: rounds.length,
        nothingPlayableShare: share(known.filter((round) => round.playableAtStart === 0).length, known.length),
        noCardPlayedShare: share(rounds.filter((round) => round.cardsPlayed === 0).length, rounds.length),
        leftUnspentShare: share(rounds.filter((round) => round.unspent > 0).length, rounds.length),
        spentShare: resources > 0 ? (resources - unspent) / resources : null,
        averageUnspent: average(rounds.map((round) => round.unspent)),
    };
}

function consistencyReport(side: SimulationSide, decided: ISimulatedGameRecord[]): IConsistencyReport | null {
    const games = decided
        .filter((record) => record.roundStats != null)
        .map((record) => ({ won: record.winner === side, rounds: record.roundStats.filter((round) => round.side === side) }));
    if (games.length === 0) {
        return null;
    }

    const rounds: IRoundConsistency[] = [];
    const leastGames = Math.max(1, Math.ceil(games.length * leastShareOfGamesForRound));
    for (let number = 1; number <= lastListedRound; number++) {
        const played = games.flatMap((game) => game.rounds.filter((round) => round.round === number).map((round) => ({ won: game.won, round })));
        if (played.length < leastGames) {
            break;
        }
        const tally = (matches: (round: ISimulatedRoundRecord) => boolean) => {
            const matching = played.filter((entry) => matches(entry.round));
            return winCount(matching.length, matching.filter((entry) => entry.won).length);
        };
        const resources = played.reduce((sum, entry) => sum + entry.round.resources, 0);
        const unspent = played.reduce((sum, entry) => sum + entry.round.unspent, 0);
        rounds.push({
            round: number,
            games: played.length,
            averageResources: resources / played.length,
            nothingPlayable: tally((round) => round.playableAtStart === 0),
            noCardPlayed: tally((round) => round.cardsPlayed === 0),
            leftUnspent: tally((round) => round.unspent > 0),
            averageUnspent: unspent / played.length,
            unspentShare: resources > 0 ? unspent / resources : 0,
        });
    }

    const withEarlyDeadRound = games.filter((game) => game.rounds.some((round) => round.round <= earlyRounds && round.playableAtStart === 0));
    return {
        rounds,
        early: consistencyTotals(games.flatMap((game) => game.rounds.filter((round) => round.round <= earlyRounds))),
        all: consistencyTotals(games.flatMap((game) => game.rounds)),
        gamesWithEarlyDeadRound: winCount(withEarlyDeadRound.length, withEarlyDeadRound.filter((game) => game.won).length),
    };
}

function sideReport(side: SimulationSide, records: ISimulatedGameRecord[], decided: ISimulatedGameRecord[]): ISideReport {
    const won = (record: ISimulatedGameRecord) => record.winner === side;

    const goingFirst = decided.filter((record) => record.firstPlayer === side);
    const goingSecond = decided.filter((record) => record.firstPlayer === otherSide(side));

    const setupResources = new WinTally();
    const roundOnePlays = new WinTally();
    const openings = new WinTally();
    const cards = new Map<string, {
        drawn: number; played: number; resourced: number; drawnNotPlayed: number;
        playedWins: number; drawnNotPlayedWins: number; firstRounds: number[];
    }>();
    const cardOf = (title: string) => {
        let card = cards.get(title);
        if (!card) {
            card = { drawn: 0, played: 0, resourced: 0, drawnNotPlayed: 0, playedWins: 0, drawnNotPlayedWins: 0, firstRounds: [] };
            cards.set(title, card);
        }
        return card;
    };

    for (const record of decided) {
        const events = record.cardEvents.filter((event) => event.side === side);
        const gameWon = won(record);

        // the first two cards resourced are the ones put down from the opening hand during setup
        const resourcedEvents = events.filter((event) => event.metric === SimulatedCardMetric.Resourced);
        for (const title of new Set(resourcedEvents.slice(0, 2).map((event) => event.title))) {
            setupResources.add(title, gameWon);
        }

        const played = events.filter((event) => event.metric === SimulatedCardMetric.Played);
        for (const title of new Set(played.filter((event) => event.round === 1).map((event) => event.title))) {
            roundOnePlays.add(title, gameWon);
        }

        const opening = played.filter((event) => event.round >= 1 && event.round <= openingRounds).map((event) => event.title);
        openings.add(opening.length > 0 ? opening.join(' → ') : '(nothing)', gameWon);

        const drawnTitles = new Set(events.filter((event) => event.metric === SimulatedCardMetric.Drawn).map((event) => event.title));
        const playedTitles = new Set(played.map((event) => event.title));
        const resourcedTitles = new Set(resourcedEvents.map((event) => event.title));
        for (const title of new Set([...drawnTitles, ...playedTitles, ...resourcedTitles])) {
            const card = cardOf(title);
            if (drawnTitles.has(title)) {
                card.drawn++;
            }
            if (resourcedTitles.has(title)) {
                card.resourced++;
            }
            if (playedTitles.has(title)) {
                card.played++;
                card.playedWins += gameWon ? 1 : 0;
                card.firstRounds.push(played.find((event) => event.title === title).round);
            } else if (drawnTitles.has(title) && !resourcedTitles.has(title)) {
                card.drawnNotPlayed++;
                card.drawnNotPlayedWins += gameWon ? 1 : 0;
            }
        }
    }

    const minimum = minimumOpeningGames(decided.length);
    const rankedOpenings = openings.entries()
        .filter((entry) => entry.result.games >= minimum)
        .map((entry) => ({ cards: entry.key.split(' → '), result: entry.result }));
    const byRate = (direction: number) => (a: IOpeningSequence, b: IOpeningSequence) =>
        direction * ((a.result.winRate ?? 0) - (b.result.winRate ?? 0)) || b.result.games - a.result.games;

    // the strongest come from the better half and the weakest from the rest, so no opening is listed as both
    const strongestOpenings = [...rankedOpenings].sort(byRate(-1))
        .slice(0, Math.min(listedOpenings, Math.ceil(rankedOpenings.length / 2)));
    const weakestOpenings = rankedOpenings.filter((opening) => !strongestOpenings.includes(opening)).sort(byRate(1))
        .slice(0, listedOpenings);

    const swings: ISwingPlay[] = records.flatMap((record) => record.actions
        .filter((action) => action.side === side && isOrdinarySwing(action))
        .map((action) => ({
            gameIndex: record.gameIndex,
            round: action.round,
            description: action.description,
            change: Math.round(action.scoreAfter - action.scoreBefore),
            wonGame: won(record),
        })));

    const margin = (record: ISimulatedGameRecord) => record.baseHpLeft[side] - record.baseHpLeft[otherSide(side)];
    const replay = (record: ISimulatedGameRecord | undefined): IReplay | null => (record
        ? { gameIndex: record.gameIndex, rounds: record.rounds, baseHpLeft: record.baseHpLeft, log: record.log }
        : null);
    const wins = decided.filter(won).sort((a, b) => margin(b) - margin(a) || a.rounds - b.rounds);
    const losses = decided.filter((record) => record.winner === otherSide(side)).sort((a, b) => margin(a) - margin(b) || a.rounds - b.rounds);

    return {
        side,
        overall: winCount(decided.length, decided.filter(won).length),
        goingFirst: winCount(goingFirst.length, goingFirst.filter(won).length),
        goingSecond: winCount(goingSecond.length, goingSecond.filter(won).length),
        setupResources: setupResources.entries().map((entry) => ({ title: entry.key, result: entry.result })),
        roundOnePlays: roundOnePlays.entries().map((entry) => ({ title: entry.key, result: entry.result })),
        cards: [...cards.entries()]
            .map(([title, card]) => ({
                title,
                gamesDrawn: card.drawn,
                gamesPlayed: card.played,
                gamesResourced: card.resourced,
                gamesDrawnNotPlayed: card.drawnNotPlayed,
                whenPlayed: winCount(card.played, card.playedWins),
                whenDrawnNotPlayed: winCount(card.drawnNotPlayed, card.drawnNotPlayedWins),
                averageFirstPlayRound: average(card.firstRounds),
            }))
            .sort((a, b) => b.gamesPlayed - a.gamesPlayed || b.gamesDrawn - a.gamesDrawn),
        strongestOpenings,
        weakestOpenings,
        bestSwings: swings.filter((swing) => swing.change > 0).sort((a, b) => b.change - a.change)
            .slice(0, listedSwings),
        worstSwings: swings.filter((swing) => swing.change < 0).sort((a, b) => a.change - b.change)
            .slice(0, listedSwings),
        bestWin: replay(wins[0]),
        worstLoss: replay(losses[0]),
        consistency: consistencyReport(side, decided),
    };
}

/**
 * Turns the records of a simulation's games into its report. Rates count decided games only (a draw counts as a
 * game not won); unfinished games are listed with what went wrong and left out of every rate.
 */
export function buildSimulationReport(records: ISimulatedGameRecord[]): ISimulationReport {
    const decided = records.filter((record) => record.outcome !== SimulatedGameOutcome.Unfinished);
    const rounds = decided.map((record) => record.rounds);
    const roundsHistogram: Record<number, number> = {};
    for (const round of rounds) {
        roundsHistogram[round] = (roundsHistogram[round] ?? 0) + 1;
    }

    return {
        gamesPlayed: records.length,
        gamesFinished: decided.length,
        draws: decided.filter((record) => record.outcome === SimulatedGameOutcome.Draw).length,
        unfinished: records
            .filter((record) => record.outcome === SimulatedGameOutcome.Unfinished)
            .map((record) => ({ gameIndex: record.gameIndex, problem: record.problem ?? 'the game did not finish' })),
        length: {
            averageRounds: average(rounds),
            fewestRounds: rounds.length > 0 ? Math.min(...rounds) : null,
            mostRounds: rounds.length > 0 ? Math.max(...rounds) : null,
            roundsHistogram,
            averageGameSeconds: average(decided.map((record) => record.durationMs / 1000)),
            totalSeconds: records.reduce((sum, record) => sum + record.durationMs, 0) / 1000,
            averageActions: average(decided.map((record) => record.actionCount)),
        },
        sides: {
            [SimulationSide.A]: sideReport(SimulationSide.A, records, decided),
            [SimulationSide.B]: sideReport(SimulationSide.B, records, decided),
        },
    };
}
