// The action log: where in the game log each player's latest action is, which clients use to show what each player
// (an AI above all) did on their last turn, and which the lobby uses to space out the turns of several AI players.

const actionLogSetup = {
    phase: 'action',
    player1: {
        hand: ['battlefield-marine'],
        groundArena: ['wampa'],
    },
    player2: {
        groundArena: ['atst'],
    },
};

const linesOf = (context, entry) => context.game.messages.slice(entry.start, entry.end).map((message) => JSON.stringify(message.message));

describe('Action log', function() {
    integration(function(contextRef) {
        beforeEach(async function () {
            await contextRef.setupTestAsync(actionLogSetup);
        });

        it('records each player\'s latest action as the stretch of the game log it wrote', function () {
            const { context } = contextRef;

            expect(context.game.actionLog.currentAction.playerId).toBe(context.player1.id);

            context.player1.clickCard(context.battlefieldMarine);
            const marineAction = context.game.actionLog.latest;
            expect(marineAction.playerId).toBe(context.player1.id);
            expect(linesOf(context, marineAction).some((line) => line.includes('Battlefield Marine'))).toBeTrue();
            expect(context.game.actionLog.currentAction.playerId).toBe(context.player2.id);

            context.player2.clickCard(context.atst);
            context.player2.clickCard(context.wampa);
            const attack = context.game.actionLog.latest;
            expect(attack.playerId).toBe(context.player2.id);
            expect(attack.start).toBe(marineAction.end);
            expect(linesOf(context, attack).some((line) => line.includes('AT-ST'))).toBeTrue();
            expect(linesOf(context, attack).some((line) => line.includes('Battlefield Marine'))).toBeFalse();

            const state = context.game.getState(context.player1.id);
            expect(state.actionLog.actions.map((entry) => entry.playerId)).toEqual([context.player1.id, context.player2.id]);
            expect(state.actionLog.currentPlayerId).toBe(context.player1.id);
        });

        it('counts a pass as an action', function () {
            const { context } = contextRef;

            context.player1.passAction();
            const pass = context.game.actionLog.latest;
            expect(pass.playerId).toBe(context.player1.id);
            expect(linesOf(context, pass).some((line) => line.includes('passes'))).toBeTrue();
        });
    });
});

describe('Action log with undo', function() {
    undoIntegration(function(contextRef) {
        beforeEach(async function () {
            await contextRef.setupTestAsync(actionLogSetup);
        });

        it('forgets the actions a rollback undoes', function () {
            const { context } = contextRef;

            context.player1.clickCard(context.battlefieldMarine);
            expect(context.game.actionLog.latest.playerId).toBe(context.player1.id);

            // back to the start of player 1's action, before the Battlefield Marine was played
            contextRef.snapshot.quickRollback(context.player1.id);

            expect(context.battlefieldMarine).toBeInZone('hand');
            expect(context.game.actionLog.latest).toBeNull();
            expect(context.game.actionLog.currentAction.playerId).toBe(context.player1.id);
            expect(context.game.getState(context.player1.id).actionLog.actions).toEqual([]);
        });
    });
});
