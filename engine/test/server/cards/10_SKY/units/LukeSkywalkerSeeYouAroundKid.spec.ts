describe('Luke Skywalker, See You Around, Kid', function() {
    integration(function(contextRef) {
        it('when played, exhausts each other unit in the arena chosen', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { hand: ['luke-skywalker#see-you-around-kid'], groundArena: ['wampa'], spaceArena: ['alliance-xwing'], resources: 10 },
                player2: { groundArena: ['atst'], spaceArena: ['tieln-fighter'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.lukeSkywalker);
            expect(context.player1).toHaveExactPromptButtons(['Ground', 'Space']);
            context.player1.clickPrompt('Ground');

            expect(context.wampa.exhausted).toBeTrue();
            expect(context.atst.exhausted).toBeTrue();
            expect(context.allianceXwing.exhausted).toBeFalse();
            expect(context.tielnFighter.exhausted).toBeFalse();
            expect(context.lukeSkywalker).toBeInZone('groundArena');
        });

        it('is defeated when the regroup phase starts', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { groundArena: ['luke-skywalker#see-you-around-kid', 'wampa'] },
            });
            const { context } = contextRef;

            context.moveToRegroupPhase();
            expect(context.lukeSkywalker).toBeInZone('discard');
            expect(context.wampa).toBeInZone('groundArena');
        });

        it('has Bolster 2', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { groundArena: ['luke-skywalker#see-you-around-kid'] },
            });
            const { context } = contextRef;

            expect(context.lukeSkywalker.getNumericKeywordTotal('bolster')).toBe(2);
        });
    });
});
