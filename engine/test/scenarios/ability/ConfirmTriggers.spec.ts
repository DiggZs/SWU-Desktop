// A player who has asked to confirm their triggers (as every person does in a local game) clicks each of their
// triggered abilities to resolve it, the only one waiting included, so that none of them goes by unseen.
describe('Confirming triggered abilities', function () {
    integration(function (contextRef) {
        const onlyTriggerPrompt = 'Your ability has triggered. Choose it to resolve it:';
        const severalTriggersPrompt = 'You have multiple triggers to resolve. Choose which to resolve first:';

        describe('a single trigger', function () {
            beforeEach(function () {
                return contextRef.setupTestAsync({
                    phase: 'action',
                    player1: { hand: ['patrolling-vwing'] },
                    player2: { hand: ['patrolling-vwing'] },
                });
            });

            it('resolves by itself for a player who has not asked to confirm', function () {
                const { context } = contextRef;

                context.player1.clickCard(context.player1.findCardByName('patrolling-vwing'));

                expect(context.player1.hand.length).toBe(1);
                expect(context.player2).toBeActivePlayer();
            });

            it('waits for a click from a player who has', function () {
                const { context } = contextRef;
                context.player1Object.optionSettings.confirmTriggers = true;

                context.player1.clickCard(context.player1.findCardByName('patrolling-vwing'));

                expect(context.player1).toHavePrompt(onlyTriggerPrompt);
                expect(context.player1).toHaveExactPromptButtons(['Draw a card']);
                expect(context.player2).toHavePrompt('Waiting for opponent');
                expect(context.player1.hand.length).toBe(0);

                context.player1.clickPrompt('Draw a card');

                expect(context.player1.hand.length).toBe(1);
                expect(context.player2).toBeActivePlayer();
            });

            it('is asked only of the player who wants it', function () {
                const { context } = contextRef;
                context.player1Object.optionSettings.confirmTriggers = true;

                context.player1.passAction();
                context.player2.clickCard(context.player2.findCardByName('patrolling-vwing'));

                expect(context.player2.hand.length).toBe(1);
                expect(context.player1).toBeActivePlayer();
            });

            it('is not asked in a copy of the game that an AI player plans on', function () {
                const { context } = contextRef;
                context.player1Object.optionSettings.confirmTriggers = true;
                context.game.isSimulation = true;

                context.player1.clickCard(context.player1.findCardByName('patrolling-vwing'));

                expect(context.player1.hand.length).toBe(1);
                expect(context.player2).toBeActivePlayer();
                context.game.isSimulation = false;
            });
        });

        describe('the last of several triggers', function () {
            it('waits for a click too', async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    player1: { hand: ['superlaser-blast'], hasInitiative: true },
                    player2: { spaceArena: ['rhokai-gunship', 'inferno-four#unforgetting'], deck: ['wampa', 'atst', 'vanquish'] },
                });
                const { context } = contextRef;
                context.player2Object.optionSettings.confirmTriggers = true;
                const buttonTexts = () => context.player2Object.promptState.buttons.map((button) => button.text);

                context.player1.clickCard(context.superlaserBlast);

                // both units were defeated at once: two triggers to put in order
                expect(context.player2).toHavePrompt(severalTriggersPrompt);
                const [first, second] = buttonTexts();
                expect(second).toBeDefined();
                context.player2.clickPrompt(first);

                // play the first one out, whatever it asks, until the other is the only trigger left: it asks as well
                for (let i = 0; i < 6 && context.player2Object.promptState.menuTitle !== onlyTriggerPrompt; i++) {
                    const state = context.player2Object.promptState;
                    if (state.selectableCards.length > 0) {
                        context.player2.clickCard(state.selectableCards[0]);
                    } else {
                        context.player2.clickPrompt(state.buttons.find((button) => !button.disabled).text);
                    }
                }
                expect(context.player2).toHavePrompt(onlyTriggerPrompt);
                expect(buttonTexts()).toEqual([second]);
                context.ignoreUnresolvedActionPhasePrompts = true;
            });
        });
    });
});
