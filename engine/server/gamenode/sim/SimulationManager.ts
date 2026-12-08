import type { ChildProcess } from 'child_process';
import { fork } from 'child_process';
import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../../logger';
import type { SwuGameFormat } from '../../game/core/Constants';
import type { ISimulationReport } from './SimulationReport';
import { buildSimulationReport } from './SimulationReport';
import { getSimulationDataDir, readSimulationLimits } from './SimulationSettings';
import type { ISimulatedGameRecord, ISimulatedGameRequest, ISimulationDeck, ISimulationGauntletInfo, ISimulationLimits, ISimulationRunSummary, ISimulationVariantInfo } from './SimulationTypes';
import { SimulatedGameOutcome, SimulationRunStatus, SimulationSide, processorShareOf } from './SimulationTypes';

/** A request the manager refuses, with the HTTP status to answer it with. */
export class SimulationRequestError extends Error {
    public constructor(public readonly status: number, message: string) {
        super(message);
    }
}

export interface ISimulationRunRequest {
    format: SwuGameFormat;
    decks: [ISimulationDeck, ISimulationDeck];

    /** Leader and base titles of each deck, for the history list. */
    deckTitles: [{ leader: string; base: string }, { leader: string; base: string }];
    games: number;
    parallelGames?: number;

    /** The share of a processor core each game may use (see ISimulatedGameRequest); the settings' default when left out. */
    processorShare?: number;

    /** For a run of a changed copy of an earlier run's deck. */
    variantOf?: ISimulationVariantInfo;
}

/** The most opponents one gauntlet may have. */
export const maxGauntletOpponents = 64;

interface IStoredRun {
    userId: string;
    summary: ISimulationRunSummary;
    decks: ISimulationDeck[];
    report?: ISimulationReport;
}

/** A run being played (or waiting to be). */
class ActiveRun {
    public readonly records: ISimulatedGameRecord[] = [];
    public readonly workers = new Set<ChildProcess>();
    public nextGameIndex = 1;
    public gamesInFlight = 0;

    public constructor(
        public readonly userId: string,
        public readonly summary: ISimulationRunSummary,
        public readonly decks: [ISimulationDeck, ISimulationDeck],
        public readonly limits: ISimulationLimits,
    ) {}
}

interface IDailyUsage {
    date: string;
    games: Record<string, number>;
}

const usageFileName = 'usage.json';

/** How long past `maxGameMinutes` a game may go on before its worker is stopped (the game also checks the time itself). */
const gameWatchdogGraceMs = 60 * 1000;

/** Where the manager keeps its files and finds its limits and workers; the defaults suit the game server. */
export interface ISimulationManagerOptions {
    dataDir?: string;
    readLimits?: () => ISimulationLimits;

    /** The script each worker process runs (SimulationWorker.js by default). */
    workerPath?: string;

    /** How long one game may take before its worker is stopped; by default `maxGameMinutes` plus a minute. */
    gameTimeoutMs?: number;
}

/**
 * Runs deck simulations: games between two AI players, each in a worker process (SimulationWorker), as many at a time
 * as the run asks for within the limits of `simulator-settings.json`. Keeps every finished run's report on disk so the
 * Simulator page can list and compare them, and counts each user's games per day against the daily quota.
 */
export class SimulationManager {
    private readonly stored = new Map<string, IStoredRun>();
    private readonly active = new Map<string, ActiveRun>();
    private readonly queue: string[] = [];
    private readonly dataDir: string;
    private readonly readLimits: () => ISimulationLimits;
    private readonly workerPath: string;
    private readonly gameTimeoutMs?: number;

    public constructor(options: ISimulationManagerOptions = {}) {
        this.dataDir = options.dataDir ?? getSimulationDataDir();
        this.readLimits = options.readLimits ?? (() => readSimulationLimits());
        this.workerPath = options.workerPath ?? path.join(__dirname, 'SimulationWorker.js');
        this.gameTimeoutMs = options.gameTimeoutMs;

        try {
            fs.mkdirSync(this.dataDir, { recursive: true });
            for (const file of fs.readdirSync(this.dataDir)) {
                if (!file.endsWith('.json') || file === usageFileName) {
                    continue;
                }
                const run = JSON.parse(fs.readFileSync(path.join(this.dataDir, file), 'utf8')) as IStoredRun;

                // a run the engine stopped in the middle of is not coming back
                const interrupted = run.summary.status === SimulationRunStatus.Queued || run.summary.status === SimulationRunStatus.Running;
                if (interrupted) {
                    run.summary.status = SimulationRunStatus.Cancelled;
                    run.summary.error = 'The engine was restarted while this run was going';
                }
                this.stored.set(run.summary.id, { ...run, report: undefined });
                if (interrupted) {
                    this.save(run.summary.id);
                }
            }
        } catch (error) {
            logger.error('Simulator: could not read the saved simulations', { error: { message: error.message } });
        }
    }

    public get limits(): ISimulationLimits {
        return this.readLimits();
    }

    /**
     * How many more games `userId` may simulate today, or null when there is no daily quota. The games their runs
     * still have to play are held against the quota already, so that several runs at once cannot go over it.
     */
    public remainingToday(userId: string): number | null {
        const quota = this.limits.dailyGameQuotaPerUser;
        if (quota === 0) {
            return null;
        }
        const reserved = [...this.active.values()]
            .filter((run) => run.userId === userId)
            .reduce((sum, run) => sum + run.summary.gamesRequested - run.summary.gamesPlayed, 0);
        return Math.max(0, quota - (this.readUsage().games[userId] ?? 0) - reserved);
    }

    public startRun(userId: string, request: ISimulationRunRequest): ISimulationRunSummary {
        const games = Number(request.games);
        this.checkGames(userId, games, games);
        return this.createRun(userId, request, games);
    }

    /**
     * A gauntlet: the same deck against each of several opponents, one run per opponent, all queued at once and played
     * in turn. The whole gauntlet counts as one run for `maxGamesPerRun`, and all its games are held against the quota.
     */
    public startGauntlet(userId: string, name: string, requests: ISimulationRunRequest[]): ISimulationRunSummary[] {
        if (requests.length === 0) {
            throw new SimulationRequestError(400, 'Choose at least one opponent');
        }
        if (requests.length > maxGauntletOpponents) {
            throw new SimulationRequestError(400, `A gauntlet can have at most ${maxGauntletOpponents} opponents`);
        }
        const games = Number(requests[0].games);
        this.checkGames(userId, games, games * requests.length);

        const id = uuidv4();
        return requests.map((request, index) => this.createRun(userId, request, games, { id, name, index: index + 1, size: requests.length }));
    }

    /** Refuses a request for `games` games a run, `total` in all, that the limits or the user's quota do not allow. */
    private checkGames(userId: string, games: number, total: number): void {
        const limits = this.limits;
        if (!Number.isInteger(games) || games < 1) {
            throw new SimulationRequestError(400, 'Choose at least one game');
        }
        if (total > limits.maxGamesPerRun) {
            throw new SimulationRequestError(400, total === games
                ? `A run can have at most ${limits.maxGamesPerRun} games`
                : `A gauntlet can have at most ${limits.maxGamesPerRun} games in all (this one has ${total})`);
        }
        const remaining = this.remainingToday(userId);
        if (remaining != null && total > remaining) {
            throw new SimulationRequestError(429, remaining === 0
                ? 'You have used today\'s simulation quota'
                : `You can simulate ${remaining} more game${remaining === 1 ? '' : 's'} today`);
        }
    }

    private createRun(userId: string, request: ISimulationRunRequest, games: number, gauntlet?: ISimulationGauntletInfo): ISimulationRunSummary {
        const limits = this.limits;

        const parallelGames = Math.min(
            limits.maxParallelGames,
            games,
            Number.isInteger(request.parallelGames) && request.parallelGames > 0 ? request.parallelGames : limits.defaultParallelGames
        );

        const processorShare = processorShareOf(request.processorShare, limits.defaultProcessorShare);

        const summary: ISimulationRunSummary = {
            id: uuidv4(),
            gauntlet,
            variantOf: request.variantOf,
            status: SimulationRunStatus.Queued,
            createdAt: new Date().toISOString(),
            format: request.format,
            decks: request.decks.map((deck, index) => ({
                side: deck.side,
                name: deck.name,
                difficulty: deck.difficulty,
                leader: request.deckTitles[index].leader,
                base: request.deckTitles[index].base,
            })),
            gamesRequested: games,
            gamesPlayed: 0,
            parallelGames,
            processorShare: processorShare < 1 ? processorShare : undefined,
            wins: { [SimulationSide.A]: 0, [SimulationSide.B]: 0 },
        };

        const run = new ActiveRun(userId, summary, request.decks, limits);
        this.active.set(summary.id, run);
        this.stored.set(summary.id, { userId, summary, decks: request.decks });
        this.queue.push(summary.id);
        this.save(summary.id);
        this.startQueuedRuns();
        return this.withQueuePosition(summary);
    }

    /** The user's runs, newest first. */
    public listRuns(userId: string): ISimulationRunSummary[] {
        return [...this.stored.values()]
            .filter((run) => run.userId === userId)
            .map((run) => this.withQueuePosition(run.summary))
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }

    /** A run with its report: the final one once it has finished, or one of the games played so far while it runs. */
    public getRun(userId: string, id: string): { summary: ISimulationRunSummary; report: ISimulationReport | null } | null {
        const run = this.stored.get(id);
        if (!run || run.userId !== userId) {
            return null;
        }

        const active = this.active.get(id);
        if (active) {
            return { summary: this.withQueuePosition(run.summary), report: active.records.length > 0 ? buildSimulationReport(active.records) : null };
        }

        const fromDisk = this.readStored(id);
        return { summary: run.summary, report: fromDisk?.report ?? null };
    }

    /** The two decks of one of the user's runs, as they were played. */
    public getRunDecks(userId: string, id: string): { summary: ISimulationRunSummary; decks: ISimulationDeck[] } | null {
        const run = this.stored.get(id);
        return run && run.userId === userId && run.decks?.length === 2 ? { summary: run.summary, decks: run.decks } : null;
    }

    /** The runs of one of the user's gauntlets with their decks, in the gauntlet's order. */
    public getGauntletDecks(userId: string, gauntletId: string): { summary: ISimulationRunSummary; decks: ISimulationDeck[] }[] {
        return this.gauntletRuns(userId, gauntletId)
            .filter((run) => run.decks?.length === 2)
            .sort((a, b) => (a.summary.gauntlet?.index ?? 0) - (b.summary.gauntlet?.index ?? 0))
            .map((run) => ({ summary: run.summary, decks: run.decks }));
    }

    public cancelRun(userId: string, id: string): boolean {
        const run = this.active.get(id);
        if (!run || run.userId !== userId) {
            return false;
        }
        this.finishRun(run, SimulationRunStatus.Cancelled);
        return true;
    }

    public deleteRun(userId: string, id: string): boolean {
        const run = this.stored.get(id);
        if (!run || run.userId !== userId) {
            return false;
        }
        this.cancelRun(userId, id);
        this.stored.delete(id);
        fs.rmSync(this.runFile(id), { force: true });
        return true;
    }

    /** Stops every run of a gauntlet still going or waiting, the waiting ones first so that none of them starts. */
    public cancelGauntlet(userId: string, gauntletId: string): boolean {
        const runs = this.gauntletRuns(userId, gauntletId).filter((run) => this.active.has(run.summary.id));
        runs.sort((a, b) => Number(a.summary.status === SimulationRunStatus.Running) - Number(b.summary.status === SimulationRunStatus.Running));
        runs.forEach((run) => this.cancelRun(userId, run.summary.id));
        return runs.length > 0;
    }

    public deleteGauntlet(userId: string, gauntletId: string): boolean {
        this.cancelGauntlet(userId, gauntletId);
        const runs = this.gauntletRuns(userId, gauntletId);
        runs.forEach((run) => this.deleteRun(userId, run.summary.id));
        return runs.length > 0;
    }

    private gauntletRuns(userId: string, gauntletId: string): IStoredRun[] {
        return [...this.stored.values()].filter((run) => run.userId === userId && run.summary.gauntlet?.id === gauntletId);
    }

    /** Stops every worker, when the engine shuts down. */
    public shutdown(): void {
        for (const run of [...this.active.values()]) {
            this.finishRun(run, SimulationRunStatus.Cancelled, 'The engine was shut down while this run was going');
        }
    }

    private withQueuePosition(summary: ISimulationRunSummary): ISimulationRunSummary {
        const position = this.queue.indexOf(summary.id);
        return position >= 0 ? { ...summary, queuePosition: position + 1 } : { ...summary, queuePosition: undefined };
    }

    private startQueuedRuns(): void {
        const runningCount = () => [...this.active.values()].filter((run) => run.summary.status === SimulationRunStatus.Running).length;
        while (this.queue.length > 0 && runningCount() < this.limits.maxSimultaneousRuns) {
            const run = this.active.get(this.queue.shift());
            if (run) {
                this.beginRun(run);
            }
        }
    }

    private beginRun(run: ActiveRun): void {
        run.summary.status = SimulationRunStatus.Running;
        run.summary.startedAt = new Date().toISOString();
        this.save(run.summary.id);
        logger.info(`Simulator: starting run ${run.summary.id}: ${run.summary.gamesRequested} games, ${run.summary.parallelGames} at a time`);
        for (let i = 0; i < run.summary.parallelGames; i++) {
            this.startWorker(run);
        }
    }

    private startWorker(run: ActiveRun): void {
        const worker = fork(this.workerPath, [], {
            env: { ...process.env, BOT_TRACE: 'false', BOT_SEARCH_DEBUG: 'false' },
            stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
        });
        run.workers.add(worker);

        let stderr = '';
        worker.stderr?.on('data', (chunk) => {
            stderr = (stderr + String(chunk)).slice(-2000);
        });

        let currentGame: number | null = null;

        // a game stuck inside one AI decision never gets to check its own time limit: stop its worker instead
        let watchdog: NodeJS.Timeout | undefined;
        let timedOut = false;
        // a game held to a share of a core rests for the remainder, so its time limit is that much longer
        const gameTimeoutMs = this.gameTimeoutMs ?? this.maxGameMs(run) + gameWatchdogGraceMs;

        const playNext = () => {
            clearTimeout(watchdog);
            if (run.summary.status !== SimulationRunStatus.Running || run.nextGameIndex > run.summary.gamesRequested) {
                currentGame = null;
                worker.kill();
                return;
            }
            currentGame = run.nextGameIndex++;
            run.gamesInFlight++;
            worker.send({ type: 'play', request: this.gameRequest(run, currentGame) });
            watchdog = setTimeout(() => {
                timedOut = true;
                worker.kill();
            }, gameTimeoutMs);
        };

        worker.on('message', (message: { type: string; record?: ISimulatedGameRecord; gameIndex?: number; message?: string }) => {
            if (message.type === 'ready') {
                playNext();
                return;
            }
            if (message.type === 'result' || message.type === 'error') {
                run.gamesInFlight--;
                this.recordGame(run, message.type === 'result'
                    ? message.record
                    : this.failedRecord(message.gameIndex ?? currentGame ?? 0, message.message ?? 'unknown error'));
                playNext();
                return;
            }
            if (message.type === 'fatal') {
                logger.error(`Simulator: a worker could not start: ${message.message}`);
            }
        });

        worker.on('exit', (code) => {
            clearTimeout(watchdog);
            run.workers.delete(worker);
            if (currentGame != null && run.summary.status === SimulationRunStatus.Running) {
                // it stopped in the middle of a game: count that game as unfinished and carry on in a new worker
                run.gamesInFlight--;
                logger.warn(`Simulator: a worker stopped (code ${code}) during game ${currentGame}: ${stderr.trim().split('\n')
                    .pop() ?? ''}`);
                this.recordGame(run, this.failedRecord(currentGame, timedOut
                    ? `the game went on past the ${run.limits.maxGameMinutes} minute limit`
                    : `the game's process stopped (code ${code})`));
                currentGame = null;
                if (run.nextGameIndex <= run.summary.gamesRequested) {
                    this.startWorker(run);
                }
            }
            if (run.workers.size === 0 && run.summary.status === SimulationRunStatus.Running) {
                this.finishRun(run, run.records.length > 0 ? SimulationRunStatus.Finished : SimulationRunStatus.Failed,
                    run.records.length > 0 ? undefined : 'No game could be played');
            }
        });
    }

    private gameRequest(run: ActiveRun, gameIndex: number): ISimulatedGameRequest {
        return {
            gameIndex,
            format: run.summary.format,
            decks: run.decks,

            // the sides take turns choosing the first player (an AI always chooses to go first)
            firstChooser: gameIndex % 2 === 1 ? SimulationSide.A : SimulationSide.B,
            maxGameMs: this.maxGameMs(run),
            processorShare: run.summary.processorShare,
        };
    }

    private maxGameMs(run: ActiveRun): number {
        return (run.limits.maxGameMinutes * 60 * 1000) / processorShareOf(run.summary.processorShare);
    }

    private failedRecord(gameIndex: number, problem: string): ISimulatedGameRecord {
        return {
            gameIndex,
            outcome: SimulatedGameOutcome.Unfinished,
            winner: null,
            firstPlayer: null,
            rounds: 0,
            durationMs: 0,
            actionCount: 0,
            baseHpLeft: { [SimulationSide.A]: 0, [SimulationSide.B]: 0 },
            cardEvents: [],
            actions: [],
            log: [],
            problem,
        };
    }

    private recordGame(run: ActiveRun, record: ISimulatedGameRecord): void {
        if (run.summary.status !== SimulationRunStatus.Running) {
            return;
        }
        run.records.push(record);
        run.summary.gamesPlayed = run.records.length;
        if (record.winner) {
            run.summary.wins[record.winner]++;
        }
        this.countUsage(run.userId);

        if (run.records.length >= run.summary.gamesRequested) {
            this.finishRun(run, SimulationRunStatus.Finished);
        }
    }

    private finishRun(run: ActiveRun, status: SimulationRunStatus, error?: string): void {
        const id = run.summary.id;
        if (!this.active.has(id)) {
            return;
        }
        this.active.delete(id);
        const queued = this.queue.indexOf(id);
        if (queued >= 0) {
            this.queue.splice(queued, 1);
        }

        run.summary.status = status;
        run.summary.finishedAt = new Date().toISOString();
        run.summary.error = error;
        for (const worker of run.workers) {
            worker.kill();
        }

        const stored = this.stored.get(id);
        if (stored) {
            stored.summary = run.summary;
            this.save(id, run.records.length > 0 ? buildSimulationReport(run.records.sort((a, b) => a.gameIndex - b.gameIndex)) : undefined);
        }
        logger.info(`Simulator: run ${id} ${status} after ${run.records.length} games`);
        this.startQueuedRuns();
    }

    private runFile(id: string): string {
        return path.join(this.dataDir, `${id}.json`);
    }

    private save(id: string, report?: ISimulationReport): void {
        const run = this.stored.get(id);
        if (!run) {
            return;
        }
        try {
            fs.writeFileSync(this.runFile(id), JSON.stringify({ ...run, report: report ?? this.readStored(id)?.report }));
        } catch (error) {
            logger.error(`Simulator: could not save run ${id}`, { error: { message: error.message } });
        }
    }

    private readStored(id: string): IStoredRun | null {
        try {
            return JSON.parse(fs.readFileSync(this.runFile(id), 'utf8')) as IStoredRun;
        } catch {
            return null;
        }
    }

    private readUsage(): IDailyUsage {
        const today = new Date().toISOString()
            .slice(0, 10);
        try {
            const usage = JSON.parse(fs.readFileSync(path.join(this.dataDir, usageFileName), 'utf8')) as IDailyUsage;
            if (usage.date === today) {
                return usage;
            }
        } catch {
            // no usage counted yet today
        }
        return { date: today, games: {} };
    }

    private countUsage(userId: string): void {
        const usage = this.readUsage();
        usage.games[userId] = (usage.games[userId] ?? 0) + 1;
        try {
            fs.writeFileSync(path.join(this.dataDir, usageFileName), JSON.stringify(usage));
        } catch (error) {
            logger.error('Simulator: could not save the daily usage count', { error: { message: error.message } });
        }
    }
}
