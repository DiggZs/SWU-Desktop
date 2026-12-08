import { BotBrain, BotDifficulty } from '../../../server/gamenode/ai/BotBrain';
import { BotCredits } from '../../../server/gamenode/ai/BotCredits';

// How an AI player pays with Credit tokens: ready resources first, Credit tokens first only when an opponent's card in
// play can defeat or take them, and one kept back for a card of its own that spends Credit tokens.
describe('AI player paying with Credit tokens', function () {
    integration(function (contextRef) {
        /** Has the rules of thumb answer every prompt of the payment, and returns what they clicked. */
        const payAsBot = (context: any, player: any) => {
            const brain = new BotBrain(BotDifficulty.Normal, () => 0.5);
            const clicked: string[] = [];
            for (let i = 0; i < 4 && BotBrain.needsToAct(context.game, player) && player.promptState.promptType !== 'actionWindow'; i++) {
                const command = brain.chooseCommand(context.game, player) as string[];
                const [name, ...args] = command;
                const button = player.promptState.buttons.find((candidate: any) => candidate.arg === args[0]);
                clicked.push(button?.text ?? String(args[0]));
                context.game[name](player.id, ...args);
                context.game.continue();
            }
            return clicked;
        };

        it('pays with its ready resources and keeps its Credit tokens when it can', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { hand: ['wampa'], resources: 5, credits: 3 },
                player2: { groundArena: ['battlefield-marine'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.wampa);
            expect(payAsBot(context, context.player1Object)).toEqual(['Pay costs without Credit tokens']);
            expect(context.wampa).toBeInZone('groundArena');
            expect(context.player1Object.creditTokenCount).toBe(3);
            expect(context.player1Object.readyResourceCount).toBe(1);
        });

        it('uses only the Credit tokens the cost cannot be paid without', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { hand: ['wampa'], resources: 2, credits: 3 },
                player2: { groundArena: ['battlefield-marine'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.wampa);
            payAsBot(context, context.player1Object);
            expect(context.wampa).toBeInZone('groundArena');
            expect(context.player1Object.creditTokenCount).toBe(1);
            expect(context.player1Object.readyResourceCount).toBe(0);
        });

        it('spends its Credit tokens first when an opponent has a unit in play that takes them on attack', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { hand: ['wampa'], resources: 5, credits: 3 },
                player2: { groundArena: ['lieutenant-gorn#i-deserve-worse'] },
            });
            const { context } = contextRef;

            expect(BotCredits.areThreatened(context.player1Object)).toBeTrue();
            context.player1.clickCard(context.wampa);
            payAsBot(context, context.player1Object);
            expect(context.wampa).toBeInZone('groundArena');
            expect(context.player1Object.creditTokenCount).toBe(0);
            expect(context.player1Object.readyResourceCount).toBe(4);
        });

        it('is not worried by a unit in play whose ability took Credit tokens only when it was played', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { hand: ['wampa'], resources: 5, credits: 3 },
                player2: { groundArena: ['defiant-scrapper'] },
            });
            const { context } = contextRef;

            expect(BotCredits.areThreatened(context.player1Object)).toBeFalse();
        });

        it('keeps a Credit token for its leader that spends one when it deploys, even with one under threat', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { leader: 'lando-calrissian#full-sabacc', hand: ['wampa'], resources: 5, credits: 3 },
                player2: { groundArena: ['lieutenant-gorn#i-deserve-worse'] },
            });
            const { context } = contextRef;

            expect(BotCredits.reserveOf(context.player1Object)).toBe(1);
            context.player1.clickCard(context.wampa);
            payAsBot(context, context.player1Object);
            expect(context.wampa).toBeInZone('groundArena');
            expect(context.player1Object.creditTokenCount).toBe(1);
            expect(context.player1Object.readyResourceCount).toBe(3);
        });

        it('values Credit tokens above ready resources, unless they are under threat', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { credits: 2 },
                player2: { credits: 2, groundArena: ['lieutenant-gorn#i-deserve-worse'] },
            });
            const { context } = contextRef;

            // player2's Credit tokens are safe; player1's can be taken by Lieutenant Gorn's attacks
            expect(BotCredits.worthOfCredits(context.player2Object)).toBeCloseTo(1.6);
            expect(BotCredits.worthOfCredits(context.player1Object)).toBeCloseTo(0.3);
        });
    });
});
