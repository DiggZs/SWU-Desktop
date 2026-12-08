// Rules edge cases at a table of three: passing while a counter is available (CR 12.6.1a), the one defending player of a
// multi-unit attack, and another player's resource left in an eliminated player's resource row (CR 11.3.1).
describe('Twin Suns edge cases, with three players', function () {
    integration(function (contextRef) {
        const setup = (overrides: Record<string, any> = {}) => contextRef.setupTestAsync({
            phase: 'action',
            format: 'twinSuns',
            player1: { leader: 'luke-skywalker#faithful-friend', base: 'kestro-city', hasInitiative: true, ...overrides.player1 },
            player2: { leader: 'darth-vader#dark-lord-of-the-sith', base: 'administrators-tower', ...overrides.player2 },
            player3: { leader: 'sabine-wren#galvanized-revolutionary', base: 'echo-base', ...overrides.player3 },
        });

        it('a player cannot pass while a counter is available, even after a player who took one is eliminated', async function () {
            await setup();
            const { context } = contextRef;

            // two counters taken, one of them by player3, who is then eliminated: the Blast counter is still available
            context.game.isInitiativeClaimed = true;
            context.game.isPlanCounterClaimed = true;
            context.game.eliminatePlayer(context.player3Object, null);
            context.game.continue();

            expect(context.player1).toHaveDisabledPromptButton('Pass');
            expect(context.player1).toHaveEnabledPromptButton('Claim Blast');
        });

        it('a unit that can attack 2 units attacks units of one opponent only', async function () {
            await setup({
                player1: { groundArena: ['darth-maul#revenge-at-last'] },
                player2: { groundArena: ['moisture-farmer', 'wampa'] },
                player3: { groundArena: ['cantina-braggart'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.darthMaul);
            expect(context.player1).toBeAbleToSelectExactly([context.moistureFarmer, context.wampa, context.cantinaBraggart, context.p2Base, context.p3Base]);
            context.player1.clickCard(context.moistureFarmer);

            expect(context.player1).toBeAbleToSelectExactly([context.moistureFarmer, context.wampa]);
            context.player1.clickCard(context.wampa);
            context.player1.clickDone();

            expect(context.moistureFarmer).toBeInZone('discard', context.player2);
            expect(context.wampa).toBeInZone('discard', context.player2);
            expect(context.cantinaBraggart).toBeInZone('groundArena', context.player3);
        });

        it('a resource another player owns goes to its owner\'s discard pile when the player controlling it is eliminated', async function () {
            await setup({
                player1: { resources: ['atst', 'wampa'] },
            });
            const { context } = contextRef;

            context.atst.takeControl(context.player2Object, 'resource');
            expect(context.atst).toBeInZone('resource', context.player2);

            context.game.eliminatePlayer(context.player2Object, null);
            context.game.continue();

            expect(context.atst).toBeInZone('discard', context.player1);
            expect(context.wampa).toBeInZone('resource', context.player1);
        });

        it('players tied for the most HP remaining on their bases at the end of the game share the victory (CR 12.7.3)', async function () {
            // both bases have 30 HP, so 10 remains on each
            await setup({
                player1: { base: { card: 'kestro-city', damage: 20 } },
                player2: { base: { card: 'administrators-tower', damage: 20 } },
            });
            const { context } = contextRef;

            context.game.eliminatePlayer(context.player3Object, null);
            context.game.checkEndOfPhaseGameEnd();

            expect(context.game.winnerNames).toEqual(['player1', 'player2']);
            expect(context.getChatLogs(1)).toContain('player1, player2 share the victory');
            context.ignoreUnresolvedActionPhasePrompts = true;
        });
    });
});
