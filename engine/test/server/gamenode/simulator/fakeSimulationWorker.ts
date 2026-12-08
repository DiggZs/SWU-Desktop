// A stand-in for SimulationWorker in SimulationManager.spec: answers each game at once with a made-up record, so the
// manager's queueing, limits and recovery can be tested without playing real games. Its behaviour is set through the
// environment the manager passes on to its workers:
//   FAKE_SIM_FATAL=1        fail before saying ready
//   FAKE_SIM_CRASH_GAME=n   exit in the middle of game n
//   FAKE_SIM_HANG_GAME=n    never answer game n
//   FAKE_SIM_DELAY_MS=ms    take this long over each game

import type { ISimulatedGameRecord, ISimulatedGameRequest } from '../../../../server/gamenode/sim/SimulationTypes';
import { SimulatedGameOutcome, SimulationSide } from '../../../../server/gamenode/sim/SimulationTypes';

const send = (message: unknown) => process.send?.(message);
const gameNumber = (name: string) => (process.env[name] ? Number(process.env[name]) : null);

if (process.env.FAKE_SIM_FATAL === '1') {
    send({ type: 'fatal', message: 'fake worker told to fail' });
    process.exit(1);
}

process.on('disconnect', () => process.exit(0));
process.on('message', (message: { type: string; request: ISimulatedGameRequest }) => {
    if (message?.type !== 'play') {
        return;
    }
    const request = message.request;
    if (request.gameIndex === gameNumber('FAKE_SIM_CRASH_GAME')) {
        process.exit(3);
    }
    if (request.gameIndex === gameNumber('FAKE_SIM_HANG_GAME')) {
        return;
    }

    // whoever chooses the first player goes first and wins, so the records show the alternation
    const winner = request.firstChooser;
    const record: ISimulatedGameRecord = {
        gameIndex: request.gameIndex,
        outcome: SimulatedGameOutcome.Win,
        winner,
        firstPlayer: winner,
        rounds: 5,
        durationMs: 10,
        actionCount: 20,
        baseHpLeft: { [SimulationSide.A]: winner === SimulationSide.A ? 10 : 0, [SimulationSide.B]: winner === SimulationSide.B ? 10 : 0 },
        cardEvents: [],
        actions: [],
        log: [`fake game ${request.gameIndex}`],
    };
    setTimeout(() => send({ type: 'result', record }), Number(process.env.FAKE_SIM_DELAY_MS ?? 0));
});

send({ type: 'ready' });
