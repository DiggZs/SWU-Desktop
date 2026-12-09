import { BotBrain, BotDifficulty } from '../../../server/gamenode/ai/BotBrain';
import { BotEvaluator } from '../../../server/gamenode/ai/BotEvaluator';
import { BotRemoval } from '../../../server/gamenode/ai/BotRemoval';
import type { IRemovalProfile } from '../../../server/gamenode/ai/BotRemoval';

// An attack put off is one the opponents can take away first, by defeating or bouncing the unit before it attacks: the
// AI player weighs that risk from the board and (Hard) from the removal in the opponents' deck lists, and by rule of
// thumb attacks before it plays a unit that changes nothing as it arrives.
describe('AI player attacks before it plays what can wait', function () {
    integration(function (contextRef) {
        describe('reading removal', function () {
            it('reads what each event takes off the table from its own words', async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    player2: { hand: ['vanquish', 'open-fire', 'takedown', 'waylay', 'confiscate', 'battlefield-marine'] },
                });
                const { context } = contextRef;

                expect(BotRemoval.removalOf(context.vanquish)).toEqual({ cost: 5, reach: Infinity, leadersToo: false, byDamage: false });
                expect(BotRemoval.removalOf(context.openFire)).toEqual({ cost: 3, reach: 4, leadersToo: true, byDamage: true });
                expect(BotRemoval.removalOf(context.takedown)).toEqual({ cost: 4, reach: 5, leadersToo: true, byDamage: false });
                expect(BotRemoval.removalOf(context.waylay)).toEqual({ cost: 3, reach: Infinity, leadersToo: false, byDamage: false });
                expect(BotRemoval.removalOf(context.confiscate)).toBeNull();
                expect(BotRemoval.removalOf(context.battlefieldMarine)).toBeNull();
            });

            it('gives the chance a hand holds removal that fits the unit and can be paid for', function () {
                const openFire: IRemovalProfile = { cards: [{ cost: 3, reach: 4, leadersToo: true, byDamage: true }], poolSize: 10 };

                expect(BotRemoval.chanceOfRemoval(openFire, 3, false, false, 3, 1)).toBeCloseTo(0.1);
                expect(BotRemoval.chanceOfRemoval(openFire, 3, false, false, 3, 2)).toBeCloseTo(0.19);
                expect(BotRemoval.chanceOfRemoval(openFire, 3, false, false, 2, 5)).toBe(0);
                expect(BotRemoval.chanceOfRemoval(openFire, 5, false, false, 3, 5)).toBe(0);
                expect(BotRemoval.chanceOfRemoval(openFire, 3, false, true, 3, 5)).toBe(0);
            });
        });

        describe('weighing an attack left for later', function () {
            const evaluator = new BotEvaluator();

            it('puts a unit an enemy can defeat in an attack at risk', async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    player1: { groundArena: ['wampa'] },
                    player2: { groundArena: ['atst'] },
                });
                const { context } = contextRef;

                expect(evaluator.exposedAttackValue(context.game, context.player1Object, null)).toBeGreaterThan(0);
            });

            it('takes a unit behind a friendly Sentinel, or out of reach of any enemy, to be safe', async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    player1: { groundArena: ['wampa', { card: 'pyke-sentinel', exhausted: true }], spaceArena: ['cartel-spacer'] },
                    player2: { groundArena: ['atst'] },
                });
                const { context } = contextRef;

                expect(evaluator.exposedAttackValue(context.game, context.player1Object, null)).toBe(0);
            });

            it('takes a Sentinel to be open to attack beside another Sentinel', async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    player1: { groundArena: [{ card: 'marrok#mysterious-warrior', damage: 3 }, { card: 'pyke-sentinel', exhausted: true }] },
                    player2: { groundArena: ['battlefield-marine'] },
                });
                const { context } = contextRef;

                // the attacker must attack a Sentinel, and may pick either: Marrok, with 3 HP left, is the one it can defeat
                expect(evaluator.exposedAttackValue(context.game, context.player1Object, null)).toBeGreaterThan(0);
                expect(evaluator.isThreatenedBeforeAttacking(context.game, context.player1Object, context.marrok)).toBeTrue();
            });

            it('sees the unit an enemy attack would defeat as more at risk when it is the best one in reach', async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    player1: { groundArena: [{ card: 'marrok#mysterious-warrior', damage: 3 }] },
                    player2: { groundArena: ['battlefield-marine'] },
                });
                const { context } = contextRef;
                const before = new BotEvaluator();
                before.threatenedFirst = false;

                expect(evaluator.exposedAttackValue(context.game, context.player1Object, null))
                    .toBeGreaterThan(before.exposedAttackValue(context.game, context.player1Object, null));
            });

            it('sees no risk once the opponent has ended their round', async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    player1: { groundArena: ['wampa'] },
                    player2: { groundArena: ['atst'], hasInitiative: true },
                });
                const { context } = contextRef;

                // a pass alone does not end a round (a player who passed may still act), taking the initiative does
                context.player2.claimInitiative();

                expect(evaluator.exposedAttackValue(context.game, context.player1Object, null)).toBe(0);
            });

            describe('with the opponent\'s deck list', function () {
                const vanquish: IRemovalProfile = { cards: [{ cost: 5, reach: Infinity, leadersToo: false, byDamage: false }], poolSize: 5 };
                const exposureWith = async (resources: number) => {
                    await contextRef.setupTestAsync({
                        phase: 'action',
                        player1: { groundArena: ['wampa'] },
                        player2: { hand: ['atst', 'atst', 'atst'], resources },
                    });
                    const { context } = contextRef;
                    const threats = new Map([[context.player2Object.id, vanquish]]);
                    return {
                        boardOnly: evaluator.exposedAttackValue(context.game, context.player1Object, null),
                        withRemoval: evaluator.exposedAttackValue(context.game, context.player1Object, threats),
                    };
                };

                it('counts removal they may hold and can pay for', async function () {
                    const exposure = await exposureWith(5);
                    expect(exposure.boardOnly).toBe(0);
                    expect(exposure.withRemoval).toBeGreaterThan(0);
                });

                it('does not count removal they cannot pay for yet', async function () {
                    const exposure = await exposureWith(4);
                    expect(exposure.withRemoval).toBe(0);
                });
            });
        });

        describe('by rule of thumb', function () {
            const firstActionWith = async (hand: string[], board: { own?: any[]; enemy?: string[] } = {}) => {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    // enough resources for either card, whatever the leader and base add for their aspects; the leader is already in play, and spent
                    player1: { hand, groundArena: board.own ?? ['wampa'], resources: 8, leader: { card: 'darth-vader#dark-lord-of-the-sith', deployed: true, exhausted: true } },
                    player2: { groundArena: board.enemy ?? [] },
                });
                const { context } = contextRef;
                const brain = new BotBrain(BotDifficulty.Normal, () => 0.5);
                const command = brain.chooseCommand(context.game, context.player1Object) as string[];
                return context.game.allCards.find((card) => card.uuid === command[1]);
            };

            it('attacks before it plays a unit that changes nothing as it arrives', async function () {
                const card = await firstActionWith(['battlefield-marine']);
                expect(card?.internalName).toBe('wampa');
            });

            it('still plays a Sentinel first', async function () {
                const card = await firstActionWith(['pyke-sentinel']);
                expect(card?.internalName).toBe('pyke-sentinel');
            });

            // Marrok with 3 HP left, and an enemy that deals 3 ready to attack him: he attacks before anything that can wait
            it('attacks first with a unit an enemy attack is about to defeat', async function () {
                const card = await firstActionWith(['imperial-armored-commando'], { own: [{ card: 'marrok#mysterious-warrior', damage: 3 }], enemy: ['battlefield-marine'] });
                expect(card?.internalName).toBe('marrok#mysterious-warrior');
            });

            it('plays the Sentinel first when the unit is not in danger', async function () {
                const card = await firstActionWith(['imperial-armored-commando'], { own: ['marrok#mysterious-warrior'], enemy: ['battlefield-marine'] });
                expect(card?.internalName).toBe('imperial-armored-commando');
            });
        });
    });
});
