import { BotBrain, BotDifficulty } from '../../../server/gamenode/ai/BotBrain';
import type { ISimulationTools } from '../../../server/gamenode/ai/BotSandbox';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const GameStateBuilder = require('../../helpers/GameStateBuilder.js');

// Twin Suns: when the other players beat the AI player whatever it does, every first action it looked into scores as
// the same loss, and its pick among them said nothing. It now takes the one that leaves it best off if the others
// then leave its base alone: a win first, then a win shared, then the place it would come in.
describe('AI player at a Twin Suns table where every action loses', function () {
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

        // Game 047c21a1, round 8, the AI player (here in the first seat) to act first. Its base has 2 HP left and it has
        // nothing on the ground (its leaders are gone), where the next player has 22 power ready: it is out of the game as soon as anybody
        // cares to attack. Its Crucible (11 power) can defeat any of the three other bases: 8, 9 and 6 HP left. That
        // ends the game with the phase and heals its own base to 7 HP.
        const table = {
            phase: 'action',
            format: 'twinSuns',
            // the round opens with the next player's Grand Admiral Thrawn looking at the decks: answered during the setup,
            // so that the snapshot the undo run goes back to is of the first action
            phaseTransitionHandler: (phase: string) => {
                if (phase === 'action') {
                    contextRef.context.player2.clickPrompt('Done');
                }
            },
            player1: {
                leader: { card: 'the-mandalorian#sworn-to-the-creed', exhausted: true },
                secondLeader: { card: 'the-armorer#steel-shapes-us', exhausted: true },
                base: { card: 'dookus-palace', damage: 25 },
                hand: ['congress-of-malastare', 'resupply', 'galactic-escalation', 'underestimated', 'devotion'],
                spaceArena: [{ card: 'crucible#centuries-of-wisdom', damage: 1, upgrades: ['figure-of-unity', 'warriors-legacy', 'experience', 'experience'] }],
                resources: 9,
                deck: ['pyke-sentinel', 'daring-raid', 'echo-base-defender', 'moment-of-peace', 'wampa', 'wampa'],
                hasInitiative: true,
            },
            player2: {
                leader: { card: 'grand-admiral-thrawn#patient-and-insightful', deployed: true, damage: 4 },
                secondLeader: { card: 'moff-gideon#indomitable-warlord', deployed: true },
                base: { card: 'shadowlands', damage: 22 },
                hand: ['vanquish', 'daring-raid', 'open-fire', 'tieln-fighter'],
                groundArena: ['ninth-sister#hulking-inquisitor', 'atst'],
                resources: 9,
                deck: ['consular-security-force', 'superlaser-technician', 'tie-advanced', 'wampa', 'wampa', 'wampa'],
            },
            player3: {
                leader: { card: 'mace-windu#here-with-backup', exhausted: true },
                secondLeader: { card: 'yoda#sensing-darkness', exhausted: true },
                base: { card: 'the-holy-city', damage: 19 },
                hand: ['surprise-strike'],
                groundArena: ['battlefield-marine', 'consular-security-force'],
                resources: 9,
                deck: ['alliance-xwing', 'cartel-spacer', 'waylay', 'wampa', 'wampa', 'wampa'],
            },
            player4: {
                leader: { card: 'wicket#few-greater-battles-to-fight', exhausted: true },
                secondLeader: { card: 'c3po#humancyborg-relations', exhausted: true },
                base: { card: 'bright-tree-village', damage: 24 },
                hand: ['open-fire', 'cartel-spacer', 'waylay'],
                groundArena: ['battlefield-marine'],
                spaceArena: ['saw-gerreras-uwing#breaking-the-rules'],
                resources: 9,
                deck: ['tieln-fighter', 'first-legion-snowtrooper', 'maximum-firepower', 'wampa', 'wampa', 'wampa'],
            },
        };

        const setUpAsync = async () => {
            await contextRef.setupTestAsync(table);
            const { context } = contextRef;
            // as in that game, both its leaders have been deployed and defeated: neither comes back
            for (const leader of context.player1Object.getAllDeckLeaders()) {
                leader.deployEpicActionLimit.increment(context.player1Object);
            }
        };

        /** Has `brain` play `player`'s whole action, as the lobby does, and returns what it clicked. */
        const playActionAsync = async (context: any, brain: BotBrain, player: any, maxCommands = 12) => {
            const clicked: string[] = [];
            const actionNumber = context.game.actionNumber;
            for (let i = 0; i < maxCommands && context.game.actionNumber === actionNumber && !context.game.isEnded; i++) {
                if (!BotBrain.needsToAct(context.game, player)) {
                    break;
                }
                const command = await brain.chooseCommandAsync(context.game, player, tools) as string[] | null;
                if (!command) {
                    break;
                }
                const [name, ...args] = command;
                if (name === 'cardClicked') {
                    clicked.push(context.game.allCards.find((card: any) => card.uuid === args[0])?.internalName ?? args[0]);
                } else {
                    clicked.push(`[${args[0]}]`);
                }
                context.game[name](player.id, ...args);
                context.game.continue();
            }
            return clicked;
        };

        const remainingHp = (player: any) => player.base.getHp() - player.base.damage;

        for (const difficulty of [BotDifficulty.Normal, BotDifficulty.Hard]) {
            // As it was played: it put Congress of Malastare on the table, and was out of the game an action later.
            // Defeating the base with 9 HP left is the one action that leaves nobody ahead of it once the Blast counter
            // is taken: 7 HP against 8 and 6. Defeating either of the others leaves a player ahead of it for good.
            it(`(${difficulty}) defeats the base that leaves it a share of the win if nobody hits back`, async function () {
                await setUpAsync();
                const { context } = contextRef;
                const bot = context.player1Object;
                expect(context.crucible.getPower()).toBe(11);
                expect(context.game.getPlayers().map(remainingHp)).toEqual([2, 8, 9, 6]);

                const clicked = await playActionAsync(context, new BotBrain(difficulty, () => 0.5), bot);

                expect(clicked).toEqual(['crucible#centuries-of-wisdom', 'the-holy-city']);
                expect(context.player3Object.eliminated).toBeTrue();
                expect(context.game.endsAtEndOfPhase).toBeTrue();
                expect(remainingHp(bot)).toBe(7);
                context.ignoreUnresolvedActionPhasePrompts = true;
            });
        }

        it('goes on to take the Blast counter for that share when the others end their round instead', async function () {
            await setUpAsync();
            const { context } = contextRef;
            const bot = context.player1Object;
            const brain = new BotBrain(BotDifficulty.Hard, () => 0.5);

            await playActionAsync(context, brain, bot);
            expect(context.player3Object.eliminated).toBeTrue();

            // neither of the two players left attacks its base
            context.player2.clickPrompt('Claim Initiative');
            context.player4.clickPrompt('Claim Plan');
            context.player4.clickCard(context.player4.hand[0]);

            const clicked: string[] = [];
            for (let action = 0; action < 6 && !context.game.isEnded && context.game.getActivePlayer() === bot; action++) {
                clicked.push(...await playActionAsync(context, brain, bot));
            }

            expect(clicked[clicked.length - 1]).toBe('[claimBlast]');
            expect(context.game.isEnded).toBeTrue();
            expect(context.game.winnerNames.slice().sort()).toEqual([bot.name, context.player2Object.name].sort());
        });
    });
});
