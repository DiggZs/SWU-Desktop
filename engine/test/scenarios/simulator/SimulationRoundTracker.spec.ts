import { SimulationRoundTracker } from '../../../server/gamenode/sim/SimulationRoundTracker';
import { SimulationSide } from '../../../server/gamenode/sim/SimulationTypes';

// What the simulator's report reads about each round of a game: cards held and playable at the first action, cards
// played, and resources left ready when the action phase ended. Followed here on a game played by hand.
describe('Simulation round tracker', function () {
    integration(function (contextRef) {
        it('records what each side could play, what it played and what it left unspent in a round', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { hand: ['battlefield-marine', 'atst'], leader: 'luke-skywalker#faithful-friend', base: 'echo-base', resources: 3 },
                player2: { hand: ['atst'], resources: 3 },
            });
            const { context } = contextRef;
            const tracker = new SimulationRoundTracker(context.game, (player) => (player === context.player1Object ? SimulationSide.A : SimulationSide.B));

            tracker.noteBeforeAnswer(context.player1Object);
            context.player1.clickCard(context.battlefieldMarine);
            tracker.noteBeforeAnswer(context.player2Object);
            context.player2.passAction();
            // a later answer in the same round changes nothing of what was read at the first
            tracker.noteBeforeAnswer(context.player1Object);
            context.player1.passAction();

            expect(tracker.rounds).toEqual([
                // Battlefield Marine (2) could be played with 3 resources, the AT-ST (6) could not; 1 resource was left
                { side: SimulationSide.A, round: 1, resources: 3, unspent: 1, handAtStart: 2, playableAtStart: 1, cardsPlayed: 1 },
                // nothing to play: drawing dead, and all 3 resources left
                { side: SimulationSide.B, round: 1, resources: 3, unspent: 3, handAtStart: 1, playableAtStart: 0, cardsPlayed: 0 },
            ]);
            context.ignoreUnresolvedActionPhasePrompts = true;
        });
    });
});
