import { useEffect, useRef, useState } from 'react';
import { AiDifficulty } from '@/app/_constants/constants';
import { ISimulationRunSummary, SimulationRunStatus, isRunActive } from './simulatorTypes';

/**
 * Rough seconds of thinking per game for each side, by AI level, measured on this app's engine: a Normal against
 * Normal game takes about 7 seconds, a Hard against Normal one about 60. Used until a run's own games give its pace.
 */
export const secondsPerSide: Record<AiDifficulty, number> = {
    [AiDifficulty.Normal]: 3.5,
    [AiDifficulty.Hard]: 55,
};

/** How often the forecasts are worked out again. */
export const forecastIntervalMs = 60_000;

export const formatDuration = (seconds: number) => {
    if (seconds < 90) {
        return `about ${Math.max(5, Math.round(seconds / 5) * 5)} seconds`;
    }
    if (seconds < 90 * 60) {
        return `about ${Math.round(seconds / 60)} minutes`;
    }
    return `about ${(seconds / 3600).toFixed(1)} hours`;
};

/** A clock time such as 3:52 pm, `seconds` after `fromMs`. */
export const clockTime = (fromMs: number, seconds = 0) =>
    new Date(fromMs + seconds * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** The processor loads a run can be held to: the share of a core each game may use. A game at half takes twice as long. */
export const processorLoads: { share: number; name: string }[] = [
    { share: 1, name: 'Full' },
    { share: 0.5, name: 'Half' },
    { share: 0.25, name: 'Quarter' },
];

/**
 * Seconds a run of `games` games is expected to take from its start, before any of its games have finished. A run
 * held to a share of a processor core rests for the remainder, so it takes that much longer.
 */
export function plannedSeconds(games: number, parallelGames: number, difficulties: AiDifficulty[], processorShare = 1): number {
    const perGame = difficulties.reduce((sum, difficulty) => sum + secondsPerSide[difficulty], 0) / Math.min(1, Math.max(0.1, processorShare));
    return Math.ceil(games / Math.max(1, parallelGames)) * perGame;
}

export interface IRunForecast {

    /** Seconds from the forecast's time until the run is expected to finish. */
    secondsLeft: number;

    /** For a run waiting in the queue: seconds until it is expected to start. */
    secondsToStart?: number;

    /** Whether the forecast comes from the run's own finished games, rather than the usual game length. */
    measured: boolean;
}

/** The time a running run still needs: from its own pace once games have finished, else from the usual game length. */
function runningForecast(run: ISimulationRunSummary, nowMs: number): IRunForecast {
    const parallel = Math.max(1, run.parallelGames);
    const elapsed = Math.max(0, (nowMs - Date.parse(run.startedAt ?? run.createdAt)) / 1000);
    const left = Math.max(0, run.gamesRequested - run.gamesPlayed);
    if (run.gamesPlayed === 0) {
        // no game has finished yet: each round of games at once takes at least as long as has gone by
        const perRound = Math.max(plannedSeconds(parallel, parallel, run.decks.map((deck) => deck.difficulty), run.processorShare), elapsed);
        return { secondsLeft: Math.max(0, Math.ceil(run.gamesRequested / parallel) * perRound - elapsed), measured: false };
    }

    // the games being played now are counted as half done, so the pace is not overstated while they finish
    const done = run.gamesPlayed + Math.min(parallel, left) / 2;
    return { secondsLeft: left === 0 ? 0 : elapsed * (run.gamesRequested / done - 1), measured: true };
}

/**
 * The forecast of every run that is still going. Runs waiting in the queue start, in queue order, as the runs ahead
 * of them free a place (`maxSimultaneousRuns` play at once), and then take their usual length.
 */
export function forecastRuns(runs: ISimulationRunSummary[], maxSimultaneousRuns: number, nowMs: number): Map<string, IRunForecast> {
    const forecasts = new Map<string, IRunForecast>();
    const places: number[] = [];
    for (const run of runs) {
        if (run.status === SimulationRunStatus.Running) {
            const forecast = runningForecast(run, nowMs);
            forecasts.set(run.id, forecast);
            places.push(forecast.secondsLeft);
        }
    }
    while (places.length < Math.max(1, maxSimultaneousRuns)) {
        places.push(0);
    }

    /** Takes the place that frees first for a run of `seconds`: when the run starts. */
    const startIn = (seconds: number) => {
        places.sort((a, b) => a - b);
        const start = places[0];
        places[0] = start + seconds;
        return start;
    };

    const queued = runs
        .filter((run) => run.status === SimulationRunStatus.Queued)
        .sort((a, b) => (a.queuePosition ?? Infinity) - (b.queuePosition ?? Infinity) || a.createdAt.localeCompare(b.createdAt));
    for (const run of queued) {
        const length = plannedSeconds(run.gamesRequested, run.parallelGames, run.decks.map((deck) => deck.difficulty), run.processorShare);
        const start = startIn(length);
        forecasts.set(run.id, { secondsLeft: start + length, secondsToStart: start, measured: false });
    }
    return forecasts;
}

/** The forecast of a group of runs played one after another (a gauntlet): until the last of them is expected to end. */
export function forecastGroup(runs: ISimulationRunSummary[], forecasts: Map<string, IRunForecast>): IRunForecast | null {
    const own = runs.map((run) => forecasts.get(run.id)).filter((forecast): forecast is IRunForecast => !!forecast);
    if (own.length === 0) {
        return null;
    }
    return {
        secondsLeft: Math.max(...own.map((forecast) => forecast.secondsLeft)),
        measured: own.some((forecast) => forecast.measured),
    };
}

/**
 * Seconds until a new run could start: at once while fewer than `maxSimultaneousRuns` are going, else when the first
 * place frees after the runs already going and waiting.
 */
export function secondsUntilFreePlace(forecasts: Map<string, IRunForecast>, maxSimultaneousRuns: number): number {
    const ends = [...forecasts.values()].map((forecast) => forecast.secondsLeft).sort((a, b) => b - a);
    const places = Math.max(1, maxSimultaneousRuns);
    return ends.length < places ? 0 : ends[places - 1];
}

/** Seconds a run that has stopped took to play, from its first game to its end. */
export function secondsTaken(run: ISimulationRunSummary): number | null {
    if (isRunActive(run) || !run.finishedAt) {
        return null;
    }
    return Math.max(0, (Date.parse(run.finishedAt) - Date.parse(run.startedAt ?? run.createdAt)) / 1000);
}

/** Seconds a group of runs (a gauntlet) took, from its first game to the end of its last run, once all have stopped. */
export function gauntletTaken(runs: ISimulationRunSummary[]): number | null {
    if (runs.length === 0 || runs.some((run) => isRunActive(run) || !run.finishedAt)) {
        return null;
    }
    const start = Math.min(...runs.map((run) => Date.parse(run.startedAt ?? run.createdAt)));
    const end = Math.max(...runs.map((run) => Date.parse(run.finishedAt!)));
    return Math.max(0, (end - start) / 1000);
}

export interface IForecastSnapshot {

    /** When the forecasts were worked out. */
    at: number;
    byRun: Map<string, IRunForecast>;
}

/**
 * The forecasts of the runs still going, worked out again every minute (and at once when a run starts, finishes or
 * joins the queue), so they do not jump about with every update of the games played.
 */
export function useMinuteForecast(runs: ISimulationRunSummary[], maxSimultaneousRuns: number): IForecastSnapshot {
    const runsRef = useRef(runs);
    runsRef.current = runs;
    const compute = (): IForecastSnapshot => {
        const now = Date.now();
        return { at: now, byRun: forecastRuns(runsRef.current, maxSimultaneousRuns, now) };
    };
    const [snapshot, setSnapshot] = useState<IForecastSnapshot>(compute);

    const activeKey = runs.filter((run) => isRunActive(run)).map((run) => `${run.id}:${run.status}`).join(',');
    useEffect(() => {
        const update = () => {
            const now = Date.now();
            setSnapshot({ at: now, byRun: forecastRuns(runsRef.current, maxSimultaneousRuns, now) });
        };
        update();
        const timer = setInterval(update, forecastIntervalMs);
        return () => clearInterval(timer);
    }, [activeKey, maxSimultaneousRuns]);

    return snapshot;
}
