describe('Undo past the end of the game', function() {
    undoIntegration(function(contextRef) {
        it('makes the game live again, finish time included, so that its players (and an AI) carry on', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { groundArena: ['wampa'] },
                player2: { base: { card: 'administrators-tower', damage: 27 } },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.wampa);
            context.player1.clickCard(context.p2Base);
            expect(context.game.isEnded).toBeTrue();
            expect(context.game.finishedAt).toBeDefined();

            contextRef.snapshot.quickRollback(context.player1Object.id);

            expect(context.game.isEnded).toBeFalse();
            expect(context.game.finishedAt).toBeUndefined();
            expect(context.wampa.exhausted).toBeFalse();
            expect(context.player1).toBeActivePlayer();

            // the game goes on as before
            context.player1.clickCard(context.wampa);
            context.player1.clickCard(context.p2Base);
            expect(context.game.winnerNames).toEqual(['player1']);
            context.ignoreUnresolvedActionPhasePrompts = true;
        });
    });
});
