// CR 11.2.1: at a table of more than two, each player chooses whether to mulligan in clockwise order from the active
// player, and CR 5.5.1c: "Starting with the active player, each player may choose 1 card from their hand to resource".
describe('Choices made in turn at a three-player table', function () {
    integration(function (contextRef) {
        beforeEach(async function () {
            await contextRef.setupTestAsync({
                phase: 'setup',
                format: 'twinSuns',
                player1: { leader: 'luke-skywalker#faithful-friend', base: 'kestro-city' },
                player2: { leader: 'darth-vader#dark-lord-of-the-sith', base: 'administrators-tower' },
                player3: { leader: 'sabine-wren#galvanized-revolutionary', base: 'echo-base' },
            });
        });

        it('each player sees the mulligan choices of every player before them, once all of them have chosen', function () {
            const { context } = contextRef;
            context.selectInitiativePlayer(context.player1);

            context.player1.clickPrompt('Mulligan');
            expect(context.player3.currentPrompt().promptDescription).toBe('The players before you have not all chosen yet');
            expect(context.player2.currentPrompt().promptDescription).toBe('player1 has taken a mulligan');

            context.player2.clickPrompt('Keep');
            expect(context.player3.currentPrompt().promptDescription).toBe('player1 has taken a mulligan; player2 has kept their hand');
            context.player3.clickPrompt('Keep');

            expect(context.getChatLogs(6)).toEqual(jasmine.arrayContaining(['player1 will mulligan', 'player2 will keep their hand', 'player3 will keep their hand']));
        });

        it('a player who chooses early can take it back until every player before them has chosen', function () {
            const { context } = contextRef;
            context.selectInitiativePlayer(context.player1);

            context.player3.clickPrompt('Keep');
            context.player1.clickPrompt('Keep');
            // player2 has not chosen, so player3 may still change their mind
            expect(context.player3).toHaveExactPromptButtons(['Cancel', 'Waiting']);
            context.player3.clickPrompt('Cancel');
            expect(context.player3).toHaveExactPromptButtons(['Mulligan', 'Keep']);

            context.player2.clickPrompt('Keep');
            context.player3.clickPrompt('Mulligan');
            expect(context.getChatLogs(3)).toContain('player3 will mulligan');
        });
    });
});
