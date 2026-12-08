// A child process that plays simulated games one at a time for the SimulationManager, so that the AI's thinking never
// holds up the game server's own games. Started with child_process.fork; it is sent { type: 'play', request } and
// answers { type: 'ready' } once, then { type: 'result', record } or { type: 'error', gameIndex, message } per game.

import fs from 'fs';
import os from 'os';
import path from 'path';
import type { ISimulationTools } from '../ai/BotSandbox';
import type { CardDataGetter } from '../../utils/cardData/CardDataGetter';
import { LocalFolderCardDataGetter } from '../../utils/cardData/LocalFolderCardDataGetter';
import { SimulatedGame } from './SimulatedGame';
import type { ISimulatedGameRequest } from './SimulationTypes';

interface IWorkerMessage {
    type: 'play';
    request: ISimulatedGameRequest;
}

/**
 * The card data, and the tools the AI looks ahead with: the development test tools when they are built (as on the
 * desktop app), otherwise card data from `SIM_CARD_DATA_PATH` and an AI that does not look ahead.
 */
async function loadToolsAsync(): Promise<{ cardDataGetter: CardDataGetter; tools: ISimulationTools | null }> {
    const builderPath = path.resolve(__dirname, '../../../test/helpers/GameStateBuilder.js');
    if (fs.existsSync(builderPath)) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const builderClass = require(builderPath);
        const builder = new builderClass();
        return { cardDataGetter: builder.cardDataGetter, tools: { builder, cardDataGetter: builder.cardDataGetter } };
    }

    const cardDataPath = process.env.SIM_CARD_DATA_PATH;
    if (!cardDataPath) {
        throw new Error('The simulator needs the test tools (npm run build-dev) or SIM_CARD_DATA_PATH');
    }
    return { cardDataGetter: await LocalFolderCardDataGetter.createAsync(cardDataPath, false), tools: null };
}

async function runAsync(): Promise<void> {
    // below the priority of the app itself: a game being played, and everything else on the computer, goes first
    try {
        os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
        // not allowed here: it plays at normal priority
    }

    const { cardDataGetter, tools } = await loadToolsAsync();
    const send = (message: unknown) => process.send?.(message);

    let queue = Promise.resolve();
    process.on('message', (message: IWorkerMessage) => {
        if (message?.type !== 'play') {
            return;
        }
        queue = queue.then(async () => {
            try {
                const record = await new SimulatedGame(message.request, cardDataGetter, tools).playAsync();
                send({ type: 'result', record });
            } catch (error) {
                send({ type: 'error', gameIndex: message.request.gameIndex, message: error?.message ?? String(error) });
            }
        });
    });

    send({ type: 'ready' });
}

process.on('disconnect', () => process.exit(0));

runAsync().catch((error) => {
    process.send?.({ type: 'fatal', message: error?.message ?? String(error) });
    process.exit(1);
});
