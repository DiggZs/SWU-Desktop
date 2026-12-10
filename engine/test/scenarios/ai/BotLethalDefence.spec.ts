import { BotBrain, BotDifficulty } from '../../../server/gamenode/ai/BotBrain';
import { BotSandbox } from '../../../server/gamenode/ai/BotSandbox';
import type { ISimulationTools } from '../../../server/gamenode/ai/BotSandbox';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const GameStateBuilder = require('../../helpers/GameStateBuilder.js');

// The AI player one attack away from losing, in a position from a real game (Kylo Ren against C-3PO, round 6).
describe('AI player facing lethal', function () {
    integration(function (contextRef) {
        let tools: ISimulationTools;
        let savedBudget: string | undefined;

        beforeAll(function () {
            const builder = new GameStateBuilder();
            tools = { builder, cardDataGetter: builder.cardDataGetter };

            // the search stops at its depth long before this; a tight budget would make the specs depend on the machine
            savedBudget = process.env.BOT_SEARCH_MS;
            process.env.BOT_SEARCH_MS = '20000';
        });

        afterAll(function () {
            if (savedBudget === undefined) {
                delete process.env.BOT_SEARCH_MS;
            } else {
                process.env.BOT_SEARCH_MS = savedBudget;
            }
        });

        /** Both leaders were deployed and defeated earlier in the game: neither may deploy again. */
        const spendDeploys = (context: any) => {
            for (const player of [context.player1Object, context.player2Object]) {
                const leader = player.getAllDeckLeaders()[0];
                leader.getActionAbilities().find((ability: any) => String(ability.getTitle()).startsWith('Deploy')).limit.increment(player);
            }
        };

        beforeEach(async function () {
            // The AI player's base has 1 HP left. Moff Gideon is the opponent's only ready unit; C-3PO's leader action
            // (1 resource, and the AI player controls the exhausted Ahsoka) can exhaust him, and nothing else can.
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    leader: 'kylo-ren#supreme-leader',
                    base: { card: 'shadowlands', damage: 4 },
                    hand: ['knight-of-ren'],
                    groundArena: [{ card: 'knight-of-ren', exhausted: true, damage: 3 }, 'moff-gideon#remnant-commander'],
                    spaceArena: [{ card: 'vonregs-tie-interceptor#ace-of-the-first-order', exhausted: true, upgrades: ['experience', 'craving-power', 'experience'] }],
                    discard: ['trask-walker', 'mining-guild-trespasser', 'moff-gideon#remnant-commander', 'commander-pyre#golden-menace', 'trask-walker'],
                    deck: ['general-grievous#scourge-of-dathomir', 'devastator#hunting-the-rebellion', 'general-veers#prepared', 'mining-guild-trespasser',
                        'general-grievous#scourge-of-dathomir', 'imperial-dark-trooper', 'thats-a-rock', 'battle-fury', 'imperial-dark-trooper', 'battle-fury'],
                    resources: ['sudden-ferocity', 'arena-reek#fixture-of-ceremony', 'moff-gideon#remnant-commander', 'devastator#hunting-the-rebellion',
                        'arena-reek#fixture-of-ceremony', 'special-forces-tie-fighter', 'commander-pyre#golden-menace'],
                },
                player2: {
                    leader: 'c3po#humancyborg-relations',
                    base: { card: 'tusken-camp', damage: 29 },
                    hand: ['lifetree-caravan', 'cunning-ploy', 'luke-skywalker#overplaying-his-hand'],
                    groundArena: [{ card: 'ahsoka-tano#chasing-whispers', exhausted: true }],
                    spaceArena: [{ card: 'phantom#spectre-shuttle', upgrades: ['experience', 'experience'] }],
                    discard: ['c3po#translation-protocol', 'cunning-ploy', 'breaking-in', 'ive-got-a-bad-feeling'],
                    deck: ['breaking-in', 'mace-windu#dropping-by', 'red-leader#wait-for-my-signal', 'c3po#translation-protocol', 'jod-na-nawood#keeping-secrets',
                        'jyn-erso#take-the-next-chance', 'c3po#translation-protocol', 'jyn-erso#take-the-next-chance', 'vernestra-rwoh#we-should-handle-this-ourselves',
                        'quigon-jinn#unwavering-belief'],
                    resources: [{ card: 'mace-windu#dropping-by', exhausted: true }, { card: 'quigon-jinn#unwavering-belief', exhausted: true },
                        { card: 'liberty#draw-their-fire', exhausted: true }, { card: 'liberty#draw-their-fire', exhausted: true },
                        'luminara-unduli#besieged-general', 'liberty#draw-their-fire', 'breaking-in'],
                    hasInitiative: true,
                },
            });
            spendDeploys(contextRef.context);
        });

        it('keeps the copy\'s spent deploys when it goes back to the start of the action', async function () {
            const { context } = contextRef;

            const sandbox = await BotSandbox.createAsync(tools, context.game, context.player2Object, Math.random);
            const deploysSpent = () => sandbox.game.getPlayers().map((player: any) => player.getAllDeckLeaders()[0].getSummary(player).epicDeployActionSpent);
            expect(deploysSpent()).toEqual([true, true]);

            // the copy took the snapshot of this timepoint before it was told of the deploys: going back must not undo that
            const mark = sandbox.mark();
            expect(sandbox.rewind(mark)).toBeTrue();
            expect(deploysSpent()).toEqual([true, true]);

            // C-3PO's only action left is to exhaust a unit, which goes straight to its targets
            const me = sandbox.me as any;
            sandbox.game.cardClicked(me.id, me.getAllDeckLeaders()[0].uuid);
            sandbox.game.continue();
            expect(me.promptState.buttons.map((button: any) => button.text)).toEqual(['Cancel']);
        });

        it('exhausts the unit that would win the game for the opponent', async function () {
            const { context } = contextRef;

            const brain = new BotBrain(BotDifficulty.Hard);
            const actionNumber = context.game.actionNumber;
            for (let i = 0; i < 6 && context.game.actionNumber === actionNumber && !context.game.isEnded; i++) {
                const command = await brain.chooseCommandAsync(context.game, context.player2Object, tools) as string[] | null;
                if (!command) {
                    break;
                }
                const [name, ...args] = command;
                context.game[name](context.player2Object.id, ...args);
                context.game.continue();
            }

            const moffGideon = context.player1.findCardsByName('moff-gideon#remnant-commander').find((card: any) => card.zoneName === 'groundArena');
            expect(moffGideon.exhausted).toBeTrue();
            context.ignoreUnresolvedActionPhasePrompts = true;
        });
    });
});
