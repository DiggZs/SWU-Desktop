import { BotBrain, BotDifficulty } from '../../../server/gamenode/ai/BotBrain';
import { BotSandbox } from '../../../server/gamenode/ai/BotSandbox';
import type { ISimulationTools } from '../../../server/gamenode/ai/BotSandbox';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const GameStateBuilder = require('../../helpers/GameStateBuilder.js');

// A unit carrying The Darksaber is a leader unit. The copy of the game an AI player plans on is built from a
// description that lists a player's leaders apart from their arenas, and used to leave such a unit out altogether.
describe('AI player and a unit that an upgrade has made a leader unit', function () {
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

        /**
         * Round 5 of a Lama Su mirror from a real game. The AI player's Lobot carries The Darksaber and 5 damage: with
         * Grit that is 9 power on a unit with 1 HP left, and the opponent has four ready units to finish it with.
         */
        const setUpLobotBoardAsync = async () => {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    leader: 'lama-su#we-modified-their-genetics',
                    base: { card: 'theed-palace', damage: 8 },
                    hand: ['cybernetic-enhancements', 'reforge', 'opee-sea-killer'],
                    groundArena: ['director-krennic#on-the-verge-of-greatness', { card: 'gar-saxon#coveting-power', damage: 2, upgrades: ['craving-power', 'craving-power'] },
                        'mandalorian', { card: 'mandalorian', upgrades: ['shield'] }, { card: 'han-solo#hibernation-sick', upgrades: ['shield'] }],
                    deck: ['mastery', 'sando-aqua-monster', 'the-darksaber#icon-of-leadership', 'director-krennic#on-the-verge-of-greatness', 'oggdo-bogdo#bogano-brute',
                        'general-grievous#fourarmed-menace', 'zam-wesell#inconspicuous-assassin', 'the-darksaber#icon-of-leadership', 'opee-sea-killer',
                        'gar-saxon#coveting-power'],
                    resources: ['mastery', 'axe-woves#accomplished-warrior', 'tireless-magnaguard', 'gar-saxon#coveting-power', 'sando-aqua-monster', 'han-solo#hibernation-sick'],
                },
                player2: {
                    leader: 'lama-su#we-modified-their-genetics',
                    base: { card: 'theed-palace', damage: 2 },
                    hand: ['tireless-magnaguard', 'zam-wesell#inconspicuous-assassin', 'cybernetic-enhancements', 'tireless-magnaguard', 'tireless-magnaguard'],
                    groundArena: [{ card: 'lobot#cloud-city-coordinator', damage: 5, upgrades: ['the-darksaber#icon-of-leadership'] }],
                    discard: ['oggdo-bogdo#bogano-brute', 'durasteel-plating', 'cybernetic-enhancements'],
                    deck: ['the-darksaber#icon-of-leadership', 'opee-sea-killer', 'gar-saxon#coveting-power', 'reforge', 'general-grievous#fourarmed-menace', 'opee-sea-killer',
                        'axe-woves#accomplished-warrior', 'han-solo#hibernation-sick', 'mastery', 'mastery'],
                    resources: ['craving-power', 'no-glory-only-results', 'han-solo#hibernation-sick', 'emergency-powers', 'sando-aqua-monster'],
                    hasInitiative: true,
                },
            });
        };

        const groundUnitsOf = (game: any, playerId: string) =>
            game.groundArena.getCards({ controller: game.getPlayerById(playerId) }).filter((card: any) => card.isUnit() && !card.isUpgrade());

        it('has its own such unit in the copy it plans on, with its upgrade and its damage', async function () {
            await setUpLobotBoardAsync();
            const { context } = contextRef;
            expect(context.lobot.isLeaderUnit()).toBeTrue();

            const sandbox = await BotSandbox.createAsync(tools, context.game, context.player2Object, Math.random);
            const units = groundUnitsOf(sandbox.game, context.player2Object.id);
            expect(units.map((card: any) => card.internalName)).toEqual(['lobot#cloud-city-coordinator']);
            expect(units[0].upgrades.map((card: any) => card.internalName)).toEqual(['the-darksaber#icon-of-leadership']);
            expect(units[0].damage).toBe(5);
            expect(units[0].getPower()).toBe(9);
            expect(sandbox.liveUuidOf(units[0].uuid)).toBe(context.lobot.uuid);
        });

        it('has an opponent\'s such unit in the copy, where it stands among their other units', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    leader: 'lama-su#we-modified-their-genetics',
                    groundArena: ['director-krennic#on-the-verge-of-greatness',
                        { card: 'axe-woves#accomplished-warrior', upgrades: ['shield', 'the-darksaber#icon-of-leadership', 'mastery'] }, 'battlefield-marine'],
                },
                player2: {
                    leader: 'lama-su#we-modified-their-genetics',
                    groundArena: ['wampa'],
                    hasInitiative: true,
                },
            });
            const { context } = contextRef;

            const sandbox = await BotSandbox.createAsync(tools, context.game, context.player2Object, Math.random);
            const units = groundUnitsOf(sandbox.game, context.player1Object.id);
            expect(units.map((card: any) => card.internalName)).toEqual(['director-krennic#on-the-verge-of-greatness', 'axe-woves#accomplished-warrior', 'battlefield-marine']);
            expect(units[1].getPower()).toBe(context.axeWoves.getPower());
            expect(sandbox.liveUuidOf(units[1].uuid)).toBe(context.axeWoves.uuid);
        });

        it('attacks with its own such unit rather than leave it to be defeated', async function () {
            await setUpLobotBoardAsync();
            const { context } = contextRef;

            const brain = new BotBrain(BotDifficulty.Hard);
            const command = await brain.chooseCommandAsync(context.game, context.player2Object, tools) as string[] | null;
            expect(command).toEqual(['cardClicked', context.lobot.uuid]);
            context.ignoreUnresolvedActionPhasePrompts = true;
        });
    });
});
