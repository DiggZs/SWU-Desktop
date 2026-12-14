import { CardPool, GamesToWinMode, SwuGameFormat } from '../../../../server/game/core/Constants';
import { premierBestOfOne } from '../../../helpers/server/MatchConfigs';
import { serverIntegration } from '../../../helpers/server/ServerIntegrationHelper';

const twinSuns = { format: SwuGameFormat.TwinSuns, cardPool: CardPool.Unlimited, gamesToWinMode: GamesToWinMode.BestOfOne };

/** SWU Desktop: a table against AI players starts once its one human is ready, whatever its number of seats. */
describe('Starting a table against AI players', function () {
    serverIntegration(function (contextRef) {
        for (const { config, playerCount } of [
            { config: premierBestOfOne, playerCount: 2 },
            { config: twinSuns, playerCount: 3 },
            { config: twinSuns, playerCount: 4 },
        ]) {
            it(`starts a ${playerCount}-seat ${config.format} game`, async function () {
                const { harness } = contextRef;
                const player = harness.createClient();
                const deck = harness.decklists.validDecklist({ format: config.format, cardPool: config.cardPool });

                const created = await player.requestAsync('post', '/api/create-lobby', {
                    lobbyName: harness.uniqueLobbyName(),
                    deck,
                    isPrivate: true,
                    ...config,
                    playerCount,
                    aiOpponents: Array.from({ length: playerCount - 1 }, () => ({ difficulty: 'normal' })),
                });
                expect(created.status).toBe(200);

                await player.connectAsync();
                expect(player.lobbyState.users.length).toBe(playerCount);

                await player.setReadyStatusAsync(true);
                await player.startGameAsync();

                expect(player.rejections).toEqual([]);
                expect(Object.keys(player.gameState?.players ?? {}).length).toBe(playerCount);
            });
        }
    }, { database: false }); // the app runs without a database, which also leaves Twin Suns open to everyone
});
