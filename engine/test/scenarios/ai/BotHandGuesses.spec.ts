import { BotBrain, BotDifficulty } from '../../../server/gamenode/ai/BotBrain';
import { BotSandbox } from '../../../server/gamenode/ai/BotSandbox';
import type { ISimulationTools } from '../../../server/gamenode/ai/BotSandbox';
import { DeckKnowledge } from '../../../server/gamenode/ai/DeckKnowledge';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const GameStateBuilder = require('../../helpers/GameStateBuilder.js');

// Hard's second look at its best lines, with each opponent's likely hand pictured from their deck list: it knows the list,
// never which of its cards are in the hand or face down among the resources.
describe('AI player deals the opponents\' hands from their deck lists', function () {
    integration(function (contextRef) {
        let tools: ISimulationTools;
        let savedBudget: string | undefined;

        beforeAll(function () {
            const builder = new GameStateBuilder();
            tools = { builder, cardDataGetter: builder.cardDataGetter };

            // the search stops at its depth long before this; a tight budget would make the specs depend on the machine
            savedBudget = process.env.BOT_SEARCH_STEPS;
            process.env.BOT_SEARCH_STEPS = '10000';
        });

        afterAll(function () {
            if (savedBudget === undefined) {
                delete process.env.BOT_SEARCH_STEPS;
            } else {
                process.env.BOT_SEARCH_STEPS = savedBudget;
            }
        });

        const setupAsync = (player2Hand: string[] = ['wampa', 'atst']) => contextRef.setupTestAsync({
            phase: 'action',
            player1: {
                hand: ['battlefield-marine'],
                groundArena: ['wampa'],
                resources: 3,
                hasInitiative: true,
            },
            player2: {
                hand: player2Hand,
                groundArena: ['death-star-stormtrooper'],
                deck: ['open-fire', 'vanquish', 'pyke-sentinel'],
                resources: 3,
            },
        });

        /** The hand the summary says was dealt to the one opponent, or null when none was. */
        const dealtIn = (summary: string | null) => {
            const match = (/dealt (\S+?)(?:,|$)/).exec(summary ?? '');
            return match ? match[1].split('+') : null;
        };

        it('puts a dealt card in the opponent\'s hand in the copy, where the opponent may play it', async function () {
            await setupAsync();
            const { context } = contextRef;

            const sandbox = await BotSandbox.createAsync(tools, context.game, context.player1Object, Math.random, null, (opponent) => (opponent.id === context.player2Object.id ? ['open-fire'] : []));
            expect(sandbox).not.toBeNull();
            const hand = sandbox.game.getPlayerById(context.player2Object.id).handZone.cards;
            expect(hand.length).toBe(2);
            const dealt = hand.filter((card) => card.internalName === 'open-fire');
            expect(dealt.length).toBe(1);
            expect(sandbox.isUnknown(dealt[0].uuid)).toBeFalse();
            expect(hand.filter((card) => sandbox.isUnknown(card.uuid)).length).toBe(1);
        });

        it('(Hard) deals the opponent a hand of its size from the cards of their list it cannot see', async function () {
            await setupAsync();
            const { context } = contextRef;
            const opponent = context.player2Object;
            const unseen = new Set([...opponent.handZone.cards, ...opponent.resourceZone.cards, ...opponent.deckZone.cards].map((card) => card.internalName));

            const brain = new BotBrain(BotDifficulty.Hard, () => 0.5, { handGuesses: true });
            await brain.chooseCommandAsync(context.game, context.player1Object, tools);
            const dealt = dealtIn(brain.lastSearchSummary);
            expect(dealt).not.toBeNull();
            expect(dealt.length).toBe(2);
            for (const name of dealt) {
                expect(unseen.has(name)).toBeTrue();
            }
            expect(dealt).not.toContain('death-star-stormtrooper');
        });

        it('pictures a hand that leans to the cards the opponent would keep, as the rest went down as resources', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player2: {
                    hand: ['wampa', 'atst'],
                    resources: ['battlefield-marine', 'pyke-sentinel', 'open-fire', 'vanquish'],
                    deck: ['avenger#hunting-star-destroyer', 'battlefield-marine', 'pyke-sentinel', 'wampa', 'atst', 'open-fire'],
                },
            });
            const { context } = contextRef;
            const opponent = context.player2Object;
            const unseen = [...opponent.handZone.cards, ...opponent.resourceZone.cards, ...opponent.deckZone.cards];

            // a 9-cost card is one to put down early: it turns up in the hand far less often than a random deal has it
            const samples = 1000;
            let withAvenger = 0;
            for (let sample = 0; sample < samples; sample++) {
                const hand = DeckKnowledge.likelyHand(unseen, 2, 4, Math.random);
                expect(hand.length).toBe(2);
                if (hand.some((card) => card.internalName === 'avenger#hunting-star-destroyer')) {
                    withAvenger++;
                }
            }
            const randomDealShare = 2 / unseen.length;
            expect(withAvenger / samples).toBeLessThan(randomDealShare / 2);
        });

        it('(Hard) deals nothing to an empty hand', async function () {
            await setupAsync([]);
            const { context } = contextRef;

            const hard = new BotBrain(BotDifficulty.Hard, () => 0.5, { handGuesses: true });
            await hard.chooseCommandAsync(context.game, context.player1Object, tools);
            expect(hard.lastSearchSummary).not.toBeNull();
            expect(dealtIn(hard.lastSearchSummary)).toBeNull();
        });

        it('(Normal) deals no hands', async function () {
            await setupAsync();
            const { context } = contextRef;

            const normal = new BotBrain(BotDifficulty.Normal, () => 0.5, { handGuesses: true });
            await normal.chooseCommandAsync(context.game, context.player1Object, tools);
            expect(normal.lastSearchSummary).not.toBeNull();
            expect(dealtIn(normal.lastSearchSummary)).toBeNull();
        });
    });
});
