import { BotEvaluator } from '../../../server/gamenode/ai/BotEvaluator';

// A constant effect on every unit of a side (Supreme Leader Snoke, Shadow Ruler: each enemy non-leader unit gets
// -2/-2) changes the units that side plays later too: the AI player counts those as well as the units it changes now.
describe('AI player counts lasting effects for the units still to come', function () {
    integration(function (contextRef) {
        const evaluator = new BotEvaluator();

        it('counts an effect on every enemy unit for the units the opponent may yet play', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { groundArena: ['supreme-leader-snoke#shadow-ruler'] },
                player2: { hand: ['wampa', 'atst', 'battlefield-marine'] },
            });
            const { context } = contextRef;

            expect(evaluator.lastingEffectValue(context.player1Object)).toBeGreaterThan(0);
            expect(evaluator.lastingEffectValue(context.player2Object)).toBe(0);
        });

        it('counts nothing more against an opponent with no cards in hand', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { groundArena: ['supreme-leader-snoke#shadow-ruler'] },
                player2: { hand: [] },
            });
            const { context } = contextRef;

            expect(evaluator.lastingEffectValue(context.player1Object)).toBe(0);
        });

        it('counts nothing for a unit whose stats change only its own', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { groundArena: ['supreme-leader-snoke#darkness-rising', 'wampa'] },
                player2: { hand: ['wampa', 'atst'] },
            });
            const { context } = contextRef;

            expect(evaluator.lastingEffectValue(context.player1Object)).toBe(0);
        });
    });
});
