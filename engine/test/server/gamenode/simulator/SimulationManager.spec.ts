import fs from 'fs';
import os from 'os';
import path from 'path';
import type { ISimulationRunRequest } from '../../../../server/gamenode/sim/SimulationManager';
import { SimulationManager, SimulationRequestError } from '../../../../server/gamenode/sim/SimulationManager';
import { defaultSimulationLimits, readSimulationLimits } from '../../../../server/gamenode/sim/SimulationSettings';
import type { ISimulationDeck, ISimulationLimits, ISimulationRunSummary } from '../../../../server/gamenode/sim/SimulationTypes';
import { SimulationRunStatus, SimulationSide, leastProcessorShare, processorShareOf } from '../../../../server/gamenode/sim/SimulationTypes';
import { SwuGameFormat } from '../../../../server/game/core/Constants';
import type { ISwuDbFormatDecklist } from '../../../../server/utils/deck/DeckInterfaces';
import { BotDifficulty } from '../../../../server/gamenode/ai/BotBrain';

// The manager forks real processes here, running fakeSimulationWorker (which answers each game at once), so these
// specs wait in real time; each wait is short and gives up after a few seconds.

const fakeWorkerPath = path.join(__dirname, 'fakeSimulationWorker.js');

let savedEnv: NodeJS.ProcessEnv;

function deck(side: SimulationSide): ISimulationDeck {
    // the fake worker never reads the deck list
    const decklist: ISwuDbFormatDecklist = { metadata: { name: `Deck ${side}`, author: 'spec' } };
    return { side, name: `Deck ${side}`, decklist, difficulty: BotDifficulty.Normal };
}

function request(games: number, parallelGames = 1): ISimulationRunRequest {
    return {
        format: SwuGameFormat.Premier,
        decks: [deck(SimulationSide.A), deck(SimulationSide.B)],
        deckTitles: [{ leader: 'Leader A', base: 'Base A' }, { leader: 'Leader B', base: 'Base B' }],
        games,
        parallelGames,
    };
}

async function waitForAsync(condition: () => boolean, what: string, timeoutMs = 8000): Promise<void> {
    const started = Date.now();
    while (!condition()) {
        if (Date.now() - started > timeoutMs) {
            throw new Error(`Timed out waiting for ${what}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
}

function expectRefusal(action: () => unknown, status: number, message: string | RegExp): void {
    let error: unknown;
    try {
        action();
    } catch (caught) {
        error = caught;
    }
    expect(error instanceof SimulationRequestError).toBeTrue();
    const refusal = error as SimulationRequestError;
    expect(refusal.status).toBe(status);
    if (typeof message === 'string') {
        expect(refusal.message).toBe(message);
    } else {
        expect(refusal.message).toMatch(message);
    }
}

describe('Simulation manager', function() {
    let dataDir: string;
    let limits: ISimulationLimits;
    let managers: SimulationManager[];

    const createManager = (gameTimeoutMs?: number) => {
        const manager = new SimulationManager({ dataDir, readLimits: () => limits, workerPath: fakeWorkerPath, gameTimeoutMs });
        managers.push(manager);
        return manager;
    };
    const statusOf = (manager: SimulationManager, userId: string, id: string) => manager.getRun(userId, id)?.summary.status;
    const waitUntilDoneAsync = (manager: SimulationManager, userId: string, run: ISimulationRunSummary) =>
        waitForAsync(() => ![SimulationRunStatus.Queued, SimulationRunStatus.Running].includes(statusOf(manager, userId, run.id)), `run ${run.id} to end`);

    beforeEach(function() {
        savedEnv = { ...process.env };
        dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'swu-sim-spec-'));
        limits = { ...defaultSimulationLimits };
        managers = [];
    });

    afterEach(function() {
        managers.forEach((manager) => manager.shutdown());
        process.env = savedEnv;
        fs.rmSync(dataDir, { recursive: true, force: true });
    });

    it('plays every game, alternating who chooses the first player, and keeps the report on disk', async function() {
        const manager = createManager();
        const run = manager.startRun('user-1', request(4, 2));
        expect(run.parallelGames).toBe(2);

        await waitUntilDoneAsync(manager, 'user-1', run);
        const { summary, report } = manager.getRun('user-1', run.id);
        expect(summary.status).toBe(SimulationRunStatus.Finished);
        expect(summary.gamesPlayed).toBe(4);
        expect(summary.wins).toEqual({ [SimulationSide.A]: 2, [SimulationSide.B]: 2 });
        expect(report.sides.A.goingFirst).toEqual({ games: 2, wins: 2, winRate: 1 });
        expect(report.sides.A.goingSecond).toEqual({ games: 2, wins: 0, winRate: 0 });

        // a new manager (the engine restarted) still has it
        const restarted = createManager();
        expect(restarted.listRuns('user-1').map((listed) => listed.id)).toEqual([run.id]);
        expect(restarted.getRun('user-1', run.id).report.gamesPlayed).toBe(4);
    });

    it('never plays more games at once than the limit, or than the run has games', function() {
        limits.maxParallelGames = 3;
        const manager = createManager();
        expect(manager.startRun('user-1', request(10, 8)).parallelGames).toBe(3);
        manager.shutdown();
        expect(manager.startRun('user-2', request(2, 3)).parallelGames).toBe(2);
    });

    it('holds a run to the share of a processor core asked for, or to the default of the settings', function() {
        const manager = createManager();

        // all of a core is the usual case and is not written down
        expect(manager.startRun('user', request(1)).processorShare).toBeUndefined();
        expect(manager.startRun('user', { ...request(1), processorShare: 0.5 }).processorShare).toBe(0.5);
        expect(manager.startRun('user', { ...request(1), processorShare: 0.001 }).processorShare).toBe(leastProcessorShare);
        expect(manager.startRun('user', { ...request(1), processorShare: 7 }).processorShare).toBeUndefined();

        limits.defaultProcessorShare = 0.25;
        expect(manager.startRun('user', request(1)).processorShare).toBe(0.25);
        expect(manager.startRun('user', { ...request(1), processorShare: 1 }).processorShare).toBeUndefined();
    });

    it('reads a processor share as a number from just above none to all of a core', function() {
        expect(processorShareOf(0.5)).toBe(0.5);
        expect(processorShareOf('0.25')).toBe(0.25);
        expect(processorShareOf(undefined)).toBe(1);
        expect(processorShareOf(null, 0.5)).toBe(0.5);
        expect(processorShareOf('half', 0.5)).toBe(0.5);
        expect(processorShareOf(0)).toBe(1);
        expect(processorShareOf(3)).toBe(1);

        const settingsFile = path.join(dataDir, 'settings.json');
        fs.mkdirSync(dataDir, { recursive: true });
        fs.writeFileSync(settingsFile, JSON.stringify({ defaultProcessorShare: 0.5 }));
        expect(readSimulationLimits(settingsFile).defaultProcessorShare).toBe(0.5);
        expect(readSimulationLimits(path.join(dataDir, 'missing.json')).defaultProcessorShare).toBe(1);
    });

    it('refuses a run with no games or more than the most a run may have', function() {
        limits.maxGamesPerRun = 50;
        const manager = createManager();
        expectRefusal(() => manager.startRun('user-1', request(0)), 400, 'Choose at least one game');
        expectRefusal(() => manager.startRun('user-1', request(51)), 400, 'A run can have at most 50 games');
        expect(manager.listRuns('user-1')).toEqual([]);
    });

    it('holds the games a running run still has to play against the daily quota', async function() {
        limits.dailyGameQuotaPerUser = 5;
        process.env.FAKE_SIM_DELAY_MS = '150';
        const manager = createManager();
        expect(manager.remainingToday('user-1')).toBe(5);

        const run = manager.startRun('user-1', request(3));
        expect(manager.remainingToday('user-1')).toBe(2);
        expectRefusal(() => manager.startRun('user-1', request(3)), 429, 'You can simulate 2 more games today');

        // another user has a quota of their own
        expect(manager.remainingToday('user-2')).toBe(5);

        await waitUntilDoneAsync(manager, 'user-1', run);
        expect(manager.remainingToday('user-1')).toBe(2);
        const last = manager.startRun('user-1', request(2));
        await waitUntilDoneAsync(manager, 'user-1', last);
        expect(manager.remainingToday('user-1')).toBe(0);
        expectRefusal(() => manager.startRun('user-1', request(1)), 429, 'You have used today\'s simulation quota');
    });

    it('frees the quota held by a run that is stopped', function() {
        limits.dailyGameQuotaPerUser = 10;
        process.env.FAKE_SIM_HANG_GAME = '1';
        const manager = createManager();
        const run = manager.startRun('user-1', request(8));
        expect(manager.remainingToday('user-1')).toBe(2);

        expect(manager.cancelRun('user-1', run.id)).toBeTrue();
        expect(manager.remainingToday('user-1')).toBe(10);
    });

    it('queues runs beyond the number that may play at once, and starts them in turn', async function() {
        limits.maxSimultaneousRuns = 1;
        process.env.FAKE_SIM_DELAY_MS = '100';
        const manager = createManager();
        const first = manager.startRun('user-1', request(2));
        const second = manager.startRun('user-2', request(2));

        expect(first.status).toBe(SimulationRunStatus.Running);
        expect(second.status).toBe(SimulationRunStatus.Queued);
        expect(second.queuePosition).toBe(1);
        expect(first.startedAt).toBeDefined();
        expect(second.startedAt).toBeUndefined();

        await waitUntilDoneAsync(manager, 'user-1', first);
        await waitUntilDoneAsync(manager, 'user-2', second);
        expect(statusOf(manager, 'user-2', second.id)).toBe(SimulationRunStatus.Finished);
        expect(manager.getRun('user-2', second.id).summary.queuePosition).toBeUndefined();
        // it started once the first run had finished, so the time it waited is not counted as its own
        expect(Date.parse(manager.getRun('user-2', second.id).summary.startedAt)).toBeGreaterThanOrEqual(Date.parse(manager.getRun('user-1', first.id).summary.finishedAt));
    });

    it('stops a run on request, keeping the games already played, and starts the next one in the queue', async function() {
        limits.maxSimultaneousRuns = 1;
        process.env.FAKE_SIM_HANG_GAME = '2';
        const manager = createManager();
        const hanging = manager.startRun('user-1', request(3));
        const waiting = manager.startRun('user-1', request(1));

        await waitForAsync(() => manager.getRun('user-1', hanging.id).summary.gamesPlayed === 1, 'the first game');
        expect(manager.cancelRun('user-1', hanging.id)).toBeTrue();

        const stopped = manager.getRun('user-1', hanging.id);
        expect(stopped.summary.status).toBe(SimulationRunStatus.Cancelled);
        expect(stopped.report.gamesPlayed).toBe(1);

        // the queued run has a single game, so the hang on game 2 does not touch it
        await waitUntilDoneAsync(manager, 'user-1', waiting);
        expect(statusOf(manager, 'user-1', waiting.id)).toBe(SimulationRunStatus.Finished);
    });

    it('counts a game whose process stopped as unfinished, and plays the rest in a new process', async function() {
        process.env.FAKE_SIM_CRASH_GAME = '2';
        const manager = createManager();
        const run = manager.startRun('user-1', request(3));

        await waitUntilDoneAsync(manager, 'user-1', run);
        const { summary, report } = manager.getRun('user-1', run.id);
        expect(summary.status).toBe(SimulationRunStatus.Finished);
        expect(summary.gamesPlayed).toBe(3);
        expect(report.gamesFinished).toBe(2);
        expect(report.unfinished).toEqual([{ gameIndex: 2, problem: 'the game\'s process stopped (code 3)' }]);
    });

    it('stops a game that runs past the time limit and goes on with the next', async function() {
        process.env.FAKE_SIM_HANG_GAME = '1';
        limits.maxGameMinutes = 1;
        const manager = createManager(300);
        const run = manager.startRun('user-1', request(2));

        await waitUntilDoneAsync(manager, 'user-1', run);
        const { report } = manager.getRun('user-1', run.id);
        expect(report.gamesFinished).toBe(1);
        expect(report.unfinished).toEqual([{ gameIndex: 1, problem: 'the game went on past the 1 minute limit' }]);
    });

    it('fails a run when no worker can start', async function() {
        process.env.FAKE_SIM_FATAL = '1';
        const manager = createManager();
        const run = manager.startRun('user-1', request(2, 2));

        await waitUntilDoneAsync(manager, 'user-1', run);
        const { summary } = manager.getRun('user-1', run.id);
        expect(summary.status).toBe(SimulationRunStatus.Failed);
        expect(summary.error).toBe('No game could be played');
    });

    it('marks a run that was going when the engine stopped as stopped', function() {
        process.env.FAKE_SIM_HANG_GAME = '1';
        const manager = createManager();
        const run = manager.startRun('user-1', request(2));

        // a second manager reads the files as they were left: the first never finished the run
        const restarted = createManager();
        const [listed] = restarted.listRuns('user-1');
        expect(listed.id).toBe(run.id);
        expect(listed.status).toBe(SimulationRunStatus.Cancelled);
        expect(listed.error).toBe('The engine was restarted while this run was going');

        const onDisk = JSON.parse(fs.readFileSync(path.join(dataDir, `${run.id}.json`), 'utf8'));
        expect(onDisk.summary.status).toBe(SimulationRunStatus.Cancelled);
    });

    it('plays a gauntlet as one run per opponent, one after another, and stops or deletes it as a whole', async function() {
        limits.maxSimultaneousRuns = 1;
        process.env.FAKE_SIM_DELAY_MS = '50';
        const manager = createManager();
        const runs = manager.startGauntlet('user-1', 'Tested deck', [request(2), request(2), request(2)]);

        expect(runs.map((run) => run.gauntlet?.index)).toEqual([1, 2, 3]);
        expect(new Set(runs.map((run) => run.gauntlet?.id)).size).toBe(1);
        expect(runs.map((run) => run.status)).toEqual([SimulationRunStatus.Running, SimulationRunStatus.Queued, SimulationRunStatus.Queued]);
        expect(runs[0].gauntlet).toEqual(jasmine.objectContaining({ name: 'Tested deck', size: 3 }));

        // let the first matchup finish, then stop the rest: the waiting one never starts
        await waitUntilDoneAsync(manager, 'user-1', runs[0]);
        expect(manager.cancelGauntlet('user-1', runs[0].gauntlet.id)).toBeTrue();
        expect(runs.map((run) => statusOf(manager, 'user-1', run.id)))
            .toEqual([SimulationRunStatus.Finished, SimulationRunStatus.Cancelled, SimulationRunStatus.Cancelled]);
        expect(manager.getRun('user-1', runs[2].id).summary.gamesPlayed).toBe(0);

        expect(manager.deleteGauntlet('user-2', runs[0].gauntlet.id)).toBeFalse();
        expect(manager.deleteGauntlet('user-1', runs[0].gauntlet.id)).toBeTrue();
        expect(manager.listRuns('user-1')).toEqual([]);
    });

    it('holds a gauntlet to the games a run may have and the daily quota, all its matchups together', function() {
        limits.maxGamesPerRun = 50;
        limits.dailyGameQuotaPerUser = 80;
        const manager = createManager();

        expectRefusal(() => manager.startGauntlet('user-1', 'Tested deck', [request(20), request(20), request(20)]), 400,
            'A gauntlet can have at most 50 games in all (this one has 60)');
        expectRefusal(() => manager.startGauntlet('user-1', 'Tested deck', []), 400, 'Choose at least one opponent');
        expect(manager.listRuns('user-1')).toEqual([]);

        process.env.FAKE_SIM_HANG_GAME = '1';
        manager.startGauntlet('user-1', 'Tested deck', [request(25), request(25)]);
        expect(manager.remainingToday('user-1')).toBe(30);
        expectRefusal(() => manager.startGauntlet('user-1', 'Tested deck', [request(20), request(20)]), 429, 'You can simulate 30 more games today');
    });

    it('shows, stops and deletes runs only for the user who started them', async function() {
        const manager = createManager();
        const run = manager.startRun('user-1', request(1));
        await waitUntilDoneAsync(manager, 'user-1', run);

        expect(manager.listRuns('user-2')).toEqual([]);
        expect(manager.getRun('user-2', run.id)).toBeNull();
        expect(manager.cancelRun('user-2', run.id)).toBeFalse();
        expect(manager.deleteRun('user-2', run.id)).toBeFalse();
        expect(fs.existsSync(path.join(dataDir, `${run.id}.json`))).toBeTrue();

        expect(manager.deleteRun('user-1', run.id)).toBeTrue();
        expect(manager.listRuns('user-1')).toEqual([]);
        expect(fs.existsSync(path.join(dataDir, `${run.id}.json`))).toBeFalse();
    });

    it('keeps the decks of a run for its owner, and what a changed copy of a deck was changed from', async function() {
        const manager = createManager();
        const original = manager.startRun('user-1', request(1));
        await waitUntilDoneAsync(manager, 'user-1', original);

        const kept = manager.getRunDecks('user-1', original.id);
        expect(kept.decks.map((kept) => kept.name)).toEqual(['Deck A', 'Deck B']);
        expect(manager.getRunDecks('user-2', original.id)).toBeNull();
        expect(manager.getRunDecks('user-1', 'no-such-run')).toBeNull();

        const variantOf = { runId: original.id, side: SimulationSide.A, changes: [{ title: 'Wampa', before: 3, after: 1 }] };
        const changed = manager.startRun('user-1', { ...request(1), variantOf });
        await waitUntilDoneAsync(manager, 'user-1', changed);
        expect(changed.variantOf).toEqual(variantOf);

        // both are still there after a restart
        const restarted = createManager();
        expect(restarted.getRunDecks('user-1', original.id).decks.length).toBe(2);
        expect(restarted.listRuns('user-1').find((run) => run.id === changed.id).variantOf).toEqual(variantOf);
    });

    it('gives the runs of a gauntlet with their decks, in the order of the gauntlet', async function() {
        const manager = createManager();
        const runs = manager.startGauntlet('user-1', 'Deck A', [request(1), request(1)]);
        for (const run of runs) {
            await waitUntilDoneAsync(manager, 'user-1', run);
        }

        const kept = manager.getGauntletDecks('user-1', runs[0].gauntlet.id);
        expect(kept.map((entry) => entry.summary.gauntlet.index)).toEqual([1, 2]);
        expect(kept.every((entry) => entry.decks.length === 2)).toBeTrue();
        expect(manager.getGauntletDecks('user-2', runs[0].gauntlet.id)).toEqual([]);
    });
});
