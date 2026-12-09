import { BotEvaluator } from '../../../server/gamenode/ai/BotEvaluator';

// Two players: the side whose base will fall first, at the rate each side's units deal damage, counts its own base for
// more (and so prefers stopping damage to dealing it); the side ahead counts the other base for more.
describe('AI player weighs the bases by how the race stands', function () {
    integration(function (contextRef) {
        const evaluator = new BotEvaluator();

        it('counts its own base for more when it will lose the race', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { groundArena: ['battlefield-marine'], base: { card: 'dagobah-swamp', damage: 20 } },
                player2: { groundArena: ['atst', 'wampa'] },
            });
            const { context } = contextRef;

            const stance = evaluator.raceStanceOf(context.game, context.player1Object);
            expect(stance.ownBaseWeight).toBeGreaterThan(1);
            expect(stance.theirBaseWeight).toBeLessThan(1);
        });

        it('counts the other base for more when it will win the race', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { groundArena: ['atst', 'wampa'] },
                player2: { groundArena: ['battlefield-marine'], base: { card: 'dagobah-swamp', damage: 20 } },
            });
            const { context } = contextRef;

            const stance = evaluator.raceStanceOf(context.game, context.player1Object);
            expect(stance.ownBaseWeight).toBeLessThan(1);
            expect(stance.theirBaseWeight).toBeGreaterThan(1);
        });

        it('counts both bases the same in an even race', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { groundArena: ['wampa'] },
                player2: { groundArena: ['wampa'] },
            });
            const { context } = contextRef;

            const stance = evaluator.raceStanceOf(context.game, context.player1Object);
            expect(stance.ownBaseWeight).toBeCloseTo(1);
            expect(stance.theirBaseWeight).toBeCloseTo(1);
        });

        it('scores damage on its own base as worse when behind', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { groundArena: ['battlefield-marine'], base: { card: 'dagobah-swamp', damage: 20 } },
                player2: { groundArena: ['atst', 'wampa'] },
            });
            const { context } = contextRef;
            const me = context.player1Object;
            const myBase = context.player1Object.base;

            const lossOf2 = (weigh: boolean) => {
                evaluator.raceStance = weigh ? evaluator.raceStanceOf(context.game, me) : null;
                const before = evaluator.evaluate(context.game, me);
                myBase.addDamage(2, {} as any);
                const after = evaluator.evaluate(context.game, me);
                myBase.removeDamage(2);
                return before - after;
            };
            expect(lossOf2(true)).toBeGreaterThan(lossOf2(false));
            evaluator.raceStance = null;
        });
    });
});
