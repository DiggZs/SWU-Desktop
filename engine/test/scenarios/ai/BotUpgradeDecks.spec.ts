import { DeckKnowledge } from '../../../server/gamenode/ai/DeckKnowledge';

// Which card goes down as a resource is rated by cost and by how soon the card can be played. For an upgrade that is
// not all there is to it: a leader may play it for less, and a deck may be built on units that pay off on their upgrades.
// From two games of a Lama Su mirror, in which the AI player put its dearest upgrades down as resources.
describe('AI player with a deck built on upgrades', function () {
    integration(function (contextRef) {
        // the AI player's deck in each of the two games, as it was at the choice (the Lama Su list less its hand and resources)
        const deckOfOpeningHand = [
            'gar-saxon#coveting-power', 'director-krennic#on-the-verge-of-greatness', 'lobot#cloud-city-coordinator',
            'director-krennic#on-the-verge-of-greatness', 'tireless-magnaguard', 'opee-sea-killer', 'emergency-powers', 'mastery',
            'axe-woves#accomplished-warrior', 'cybernetic-enhancements', 'craving-power', 'axe-woves#accomplished-warrior',
            'zam-wesell#inconspicuous-assassin', 'han-solo#hibernation-sick', 'durasteel-plating', 'no-glory-only-results',
            'oggdo-bogdo#bogano-brute', 'sando-aqua-monster', 'durasteel-plating', 'mastery', 'oggdo-bogdo#bogano-brute',
            'general-grievous#fourarmed-menace', 'zam-wesell#inconspicuous-assassin', 'han-solo#hibernation-sick',
            'general-grievous#fourarmed-menace', 'craving-power', 'cybernetic-enhancements', 'general-grievous#fourarmed-menace',
            'lobot#cloud-city-coordinator', 'reforge', 'axe-woves#accomplished-warrior', 'cybernetic-enhancements', 'emergency-powers',
            'gar-saxon#coveting-power', 'tireless-magnaguard', 'craving-power', 'the-darksaber#icon-of-leadership', 'han-solo#hibernation-sick',
            'reforge', 'no-glory-only-results', 'mastery', 'opee-sea-killer', 'tireless-magnaguard', 'director-krennic#on-the-verge-of-greatness',
        ];
        const deckInRoundOne = [
            'han-solo#hibernation-sick', 'zam-wesell#inconspicuous-assassin', 'no-glory-only-results', 'director-krennic#on-the-verge-of-greatness',
            'reforge', 'han-solo#hibernation-sick', 'emergency-powers', 'mastery', 'reforge', 'durasteel-plating', 'tireless-magnaguard',
            'gar-saxon#coveting-power', 'emergency-powers', 'craving-power', 'opee-sea-killer', 'general-grievous#fourarmed-menace',
            'no-glory-only-results', 'gar-saxon#coveting-power', 'oggdo-bogdo#bogano-brute', 'lobot#cloud-city-coordinator',
            'director-krennic#on-the-verge-of-greatness', 'director-krennic#on-the-verge-of-greatness', 'craving-power',
            'lobot#cloud-city-coordinator', 'general-grievous#fourarmed-menace', 'cybernetic-enhancements', 'general-grievous#fourarmed-menace',
            'the-darksaber#icon-of-leadership', 'mastery', 'axe-woves#accomplished-warrior', 'tireless-magnaguard',
            'zam-wesell#inconspicuous-assassin', 'cybernetic-enhancements', 'axe-woves#accomplished-warrior', 'tireless-magnaguard', 'mastery',
            'zam-wesell#inconspicuous-assassin', 'axe-woves#accomplished-warrior', 'the-darksaber#icon-of-leadership', 'han-solo#hibernation-sick',
            'cybernetic-enhancements', 'lobot#cloud-city-coordinator',
        ];

        // The cards a player would put down, one at a time, as the AI player chooses them: each time the card the rest
        // of the hand would miss least.
        const putDown = (player: any, count: number): string[] => {
            const knowledge = new DeckKnowledge(player);
            const hand: any[] = player.handZone.cards.slice();
            const chosen: string[] = [];
            for (let pick = 0; pick < count; pick++) {
                const least = hand.reduce((worst, card) => (knowledge.keepValue(card, hand) < knowledge.keepValue(worst, hand) ? card : worst), hand[0]);
                hand.splice(hand.indexOf(least), 1);
                chosen.push(least.internalName);
            }
            return chosen;
        };

        // Game 3ead03f9, the opening hand (positions 139 to 141): the AI player put down Sando Aqua Monster and The
        // Darksaber. Lama Su plays the Darksaber for 3 resources, a round sooner than a 4-cost card, onto Zam Wesell or
        // Gar Saxon, who are in the same hand and pay off on it.
        const openingHand = ['the-darksaber#icon-of-leadership', 'oggdo-bogdo#bogano-brute', 'zam-wesell#inconspicuous-assassin', 'sando-aqua-monster',
            'gar-saxon#coveting-power', 'lobot#cloud-city-coordinator'];

        it('keeps The Darksaber in the opening hand of a Lama Su deck', async function () {
            await contextRef.setupTestAsync({
                // the choice is made before the first round, but keepValue reads only the leader, hand, deck and resources
                phase: 'action',
                player1: { leader: 'lama-su#we-modified-their-genetics', base: 'theed-palace', hand: openingHand, resources: 0, deck: deckOfOpeningHand },
                player2: { resources: 0 },
            });
            const { context } = contextRef;

            expect(putDown(context.player1Object, 2)).toEqual(['sando-aqua-monster', 'oggdo-bogdo#bogano-brute']);
            context.ignoreUnresolvedActionPhasePrompts = true;
        });

        // The same choice in a deck that makes nothing of upgrades (another leader, no unit that pays off on them): a
        // 4-cost upgrade is a card for round 3, and goes down before the cards for rounds 1 and 2.
        it('rates an upgrade like any other card where neither the leader nor the deck makes more of it', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    leader: 'leia-organa#someone-who-loves-you',
                    hand: ['the-darksaber#icon-of-leadership', 'oggdo-bogdo#bogano-brute', 'lobot#cloud-city-coordinator', 'sando-aqua-monster',
                        'director-krennic#on-the-verge-of-greatness', 'han-solo#hibernation-sick'],
                    resources: 0,
                    deck: ['tireless-magnaguard', 'opee-sea-killer', 'lobot#cloud-city-coordinator', 'han-solo#hibernation-sick', 'tireless-magnaguard',
                        'director-krennic#on-the-verge-of-greatness', 'opee-sea-killer', 'han-solo#hibernation-sick'],
                },
                player2: { resources: 0 },
            });
            const { context } = contextRef;

            expect(putDown(context.player1Object, 2)).toEqual(['sando-aqua-monster', 'the-darksaber#icon-of-leadership']);
            context.ignoreUnresolvedActionPhasePrompts = true;
        });

        // Game 87a6aae2, round 1 (position 100): with 2 resources down the AI player put down Craving Power, a 5-cost
        // upgrade that Lama Su plays for 4. Opee Sea Killer, the other 5-cost card in hand, waits a round longer.
        it('keeps Craving Power over a unit of the same cost in round 1', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    leader: 'lama-su#we-modified-their-genetics',
                    base: 'theed-palace',
                    hand: ['craving-power', 'opee-sea-killer', 'durasteel-plating', 'gar-saxon#coveting-power', 'oggdo-bogdo#bogano-brute', 'oggdo-bogdo#bogano-brute'],
                    resources: ['sando-aqua-monster', 'sando-aqua-monster'],
                    deck: deckInRoundOne,
                },
                player2: { resources: 2 },
            });
            const { context } = contextRef;

            expect(putDown(context.player1Object, 1)).toEqual(['opee-sea-killer']);
            context.ignoreUnresolvedActionPhasePrompts = true;
        });

        // Mastery (4) with 1 resource down, in a deck with no unit that pays off on upgrades: a card worth 5 that waits
        // 2 rounds, or 1 round when Lama Su plays it for 3.
        const masteryEarly = (leader: any) => ({
            phase: 'action',
            player1: { leader, hand: ['mastery', 'opee-sea-killer'], resources: 1, deck: ['tireless-magnaguard', 'lobot#cloud-city-coordinator', 'han-solo#hibernation-sick'] },
            player2: { resources: 1 },
        });
        const keepValueOfMastery = (player: any) => {
            const mastery = player.handZone.cards.find((card: any) => card.internalName === 'mastery');
            return new DeckKnowledge(player).keepValue(mastery, player.handZone.cards);
        };

        it('counts an upgrade as in play a round sooner while Lama Su can play it', async function () {
            await contextRef.setupTestAsync(masteryEarly('lama-su#we-modified-their-genetics'));
            const { context } = contextRef;

            expect(keepValueOfMastery(context.player1Object)).toBeCloseTo(5 * 0.55, 5);
            context.ignoreUnresolvedActionPhasePrompts = true;
        });

        // Once Lama Su is deployed he no longer plays upgrades from hand for less. Mastery itself costs 1 less on a unique
        // unit, and the deployed Lama Su is one, so it is still a card that waits 1 round; counted for Lama Su's action
        // as well it would be the play of the coming round (5 + 2).
        it('does not count the leader for an upgrade once he is deployed', async function () {
            await contextRef.setupTestAsync(masteryEarly({ card: 'lama-su#we-modified-their-genetics', deployed: true }));
            const { context } = contextRef;

            expect(keepValueOfMastery(context.player1Object)).toBeCloseTo(5 * 0.55, 5);
            context.ignoreUnresolvedActionPhasePrompts = true;
        });
    });
});
