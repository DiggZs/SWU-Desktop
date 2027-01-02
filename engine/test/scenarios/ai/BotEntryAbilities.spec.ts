import { BotBrain, BotDifficulty } from '../../../server/gamenode/ai/BotBrain';
import { BotEntryAbilities } from '../../../server/gamenode/ai/BotEntryAbilities';
import type { ISimulationTools } from '../../../server/gamenode/ai/BotSandbox';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const GameStateBuilder = require('../../helpers/GameStateBuilder.js');

// A unit that is mostly text (a small body for its cost, the rest in a When Played ability) is kept in hand while that
// ability would do nothing, rather than played for the body alone; a unit that is mostly body is played all the same.
// The AI is told nothing about any card: it reads the cost, power and HP, and sees in its look-ahead what a play did.
describe('AI player with units that do something when they are played', function () {
    integration(function (contextRef) {
        let tools: ISimulationTools;
        let savedBudget: string | undefined;

        beforeAll(function () {
            const builder = new GameStateBuilder();
            tools = { builder, cardDataGetter: builder.cardDataGetter };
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

        /** Has `brain` play `player`'s whole action, as the lobby does. */
        const playActionAsync = async (context: any, brain: BotBrain, player: any) => {
            const actionNumber = context.game.actionNumber;
            for (let i = 0; i < 12 && context.game.actionNumber === actionNumber && !context.game.isEnded; i++) {
                const command = await brain.chooseCommandAsync(context.game, player, tools) as string[] | null;
                if (!command) {
                    break;
                }
                const [name, ...args] = command;
                context.game[name](player.id, ...args);
                context.game.continue();
            }
        };

        it('works out from cost, power and HP how much of a unit is in its When Played ability', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    groundArena: ['lifetree-caravan', 'cham-syndulla#rallying-ryloth', 'battlefield-marine', 'superlaser-technician'],
                    spaceArena: ['battlescarred-destroyer'],
                },
            });
            const { context } = contextRef;

            // 2/1 for 3: nearly all of the card is the ability
            expect(BotEntryAbilities.entryWorth(context.lifetreeCaravan)).toBeGreaterThan(2.5);
            // 5/4 for 4: nearly all of the card is the body
            expect(BotEntryAbilities.entryWorth(context.chamSyndulla)).toBeLessThan(0.6);
            // no text, a When Defeated ability, and a When Played ability that is a drawback
            expect(BotEntryAbilities.entryWorth(context.battlefieldMarine)).toBe(0);
            expect(BotEntryAbilities.entryWorth(context.superlaserTechnician)).toBe(0);
            expect(BotEntryAbilities.entryWorth(context.battlescarredDestroyer)).toBe(0);
        });

        for (const difficulty of [BotDifficulty.Normal, BotDifficulty.Hard]) {
            it(`keeps a small unit whose When Played ability would do nothing (${difficulty})`, async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    player1: { hand: ['lifetree-caravan'], groundArena: [{ card: 'battlefield-marine', exhausted: true }], base: 'echo-base', resources: 3, hasInitiative: true },
                    player2: { groundArena: ['wampa'] },
                });
                const { context } = contextRef;
                const resources = context.player1.resources.length;

                await playActionAsync(context, new BotBrain(difficulty), context.player1Object);

                expect(context.lifetreeCaravan).toBeInZone('hand');
                expect(context.player1.resources.length).toBe(resources);
                context.ignoreUnresolvedActionPhasePrompts = true;
            });

            it(`plays that unit when the ability works (${difficulty})`, async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    player1: {
                        hand: ['lifetree-caravan'],
                        groundArena: [{ card: 'battlefield-marine', exhausted: true }, { card: 'wampa', exhausted: true }],
                        base: 'echo-base',
                        resources: 3,
                        hasInitiative: true,
                    },
                    player2: { groundArena: ['atst'] },
                });
                const { context } = contextRef;
                const resources = context.player1.resources.length;

                await playActionAsync(context, new BotBrain(difficulty), context.player1Object);

                expect(context.lifetreeCaravan).toBeInZone('groundArena');
                expect(context.player1.resources.length).toBe(resources + 1);
                context.ignoreUnresolvedActionPhasePrompts = true;
            });
        }

        it('keeps it even when the only other thing to do is pass', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { groundArena: ['wampa'] },
                player2: { hand: ['lifetree-caravan'], groundArena: [{ card: 'battlefield-marine', exhausted: true }], base: 'echo-base', resources: 3 },
            });
            const { context } = contextRef;

            context.player1.claimInitiative();
            await playActionAsync(context, new BotBrain(BotDifficulty.Hard), context.player2Object);

            expect(context.lifetreeCaravan).toBeInZone('hand');
            context.ignoreUnresolvedActionPhasePrompts = true;
        });

        it('still plays a unit that is mostly body when its When Played ability would do nothing', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { hand: ['cham-syndulla#rallying-ryloth'], groundArena: [{ card: 'battlefield-marine', exhausted: true }], resources: 4, hasInitiative: true },
                player2: { groundArena: ['wampa'], resources: 4 },
            });
            const { context } = contextRef;

            await playActionAsync(context, new BotBrain(BotDifficulty.Hard), context.player1Object);

            expect(context.chamSyndulla).toBeInZone('groundArena');
            context.ignoreUnresolvedActionPhasePrompts = true;
        });
    });
});
