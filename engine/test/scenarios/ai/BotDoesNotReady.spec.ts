import { BotBrain, BotDifficulty } from '../../../server/gamenode/ai/BotBrain';
import { BotEvaluator } from '../../../server/gamenode/ai/BotEvaluator';
import type { ISimulationTools } from '../../../server/gamenode/ai/BotSandbox';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const GameStateBuilder = require('../../helpers/GameStateBuilder.js');

// A unit whose own rule keeps it exhausted at the regroup phase (Rampart, Enjoy the Exit, while its power is below 4)
// attacks no more. The AI player used to value it like any other unit of its power and HP, so it saw nothing in the
// Experience token that lets it ready.
describe('AI player with a unit that does not ready at the regroup phase', function () {
    integration(function (contextRef) {
        let tools: ISimulationTools;
        let savedBudget: string | undefined;

        beforeAll(function () {
            const builder = new GameStateBuilder();
            tools = { builder, cardDataGetter: builder.cardDataGetter };

            // time enough to look as deep as Hard looks: with the 4 seconds of a real game the look ahead below is cut
            // short on a busy machine (it takes about that long here), and what it finds then depends on the clock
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

        it('values the unit below one of the same power and HP, until its rule no longer holds', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    spaceArena: [{ card: 'rampart#enjoy-the-exit', exhausted: true }],
                },
                player2: {
                    spaceArena: [{ card: 'rampart#enjoy-the-exit', exhausted: true, upgrades: ['experience'] }],
                },
            });
            const { context } = contextRef;
            const [held] = context.player1Object.getArenaUnits() as any[];
            const [freed] = context.player2Object.getArenaUnits() as any[];
            expect(held.getPower()).toBe(3);
            expect(freed.getPower()).toBe(4);

            // at 3 power it is worth well under what its power, HP and cost come to (6.5); the token's +1/+1 is worth 2
            // on another unit, and on this one more than twice that
            const evaluator = new BotEvaluator();
            expect(evaluator.unitWorth(held)).toBeLessThan(4.5);
            expect(evaluator.unitWorth(freed)).toBeCloseTo(8.5, 5);
            expect(evaluator.unitWorth(freed) - evaluator.unitWorth(held)).toBeGreaterThan(4);

            context.ignoreUnresolvedActionPhasePrompts = true;
        });

        it('gives an Experience token to the unit it lets ready', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    leader: 'kylo-ren#supreme-leader',
                    hand: ['aurra-sing#patient-and-deadly'],
                    spaceArena: [{ card: 'black-sun-patroller', upgrades: ['shield', 'experience'] }, { card: 'rampart#enjoy-the-exit', exhausted: true }],
                    resources: 2,
                },
                player2: {
                    spaceArena: ['black-sun-patroller'],
                },
            });
            const { context } = contextRef;
            const rampart = (context.player1Object.getArenaUnits() as any[]).find((unit) => unit.internalName === 'rampart#enjoy-the-exit');

            context.player1.clickCard(context.kyloRen);
            expect(context.player1).toHavePrompt('Give an Experience token to a unit');

            const brain = new BotBrain(BotDifficulty.Hard, () => 0.5);
            expect(brain.chooseCommand(context.game, context.player1Object)).toEqual(['cardClicked', rampart.uuid]);

            context.ignoreUnresolvedActionPhasePrompts = true;
        });

        // Game 934f8cde, round 3 (position 425, with Rampart played): Kylo Ren (Supreme Leader) gives an Experience
        // token to a unit for a card discarded from hand. The AI player gave it to its Black Sun Patroller, and Rampart
        // stayed exhausted for the rest of the game; on Rampart it makes a 4/4 that readies.
        it('looking ahead, has Kylo Ren give his Experience token to Rampart', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    leader: 'kylo-ren#supreme-leader',
                    base: { card: 'canto-bight', damage: 2 },
                    hand: ['chancellor-palpatine#i-am-the-senate', 'aurra-sing#patient-and-deadly'],
                    groundArena: [{ card: 'knight-of-ren', exhausted: true }],
                    spaceArena: [{ card: 'black-sun-patroller', upgrades: ['shield', 'experience'] }, { card: 'rampart#enjoy-the-exit', exhausted: true }],
                    discard: ['breaking-in'],
                    resources: [
                        'nightbrother#mauls-gauntlet', 'stolen-athauler',
                        { card: 'jar-jar-binks#mesa-propose', exhausted: true }, { card: 'victor-squadron#in-attack-formation', exhausted: true },
                    ],
                    deck: [
                        'cunning-ploy', 'kylos-tie-silencer#follow-my-lead', 'kylos-tie-silencer#follow-my-lead', 'aurra-sing#patient-and-deadly',
                        'general-veers#prepared', 'the-first-legion#vaders-fist', 'black-sun-patroller', 'moff-gideon#remnant-commander',
                    ],
                    hasInitiative: true,
                },
                player2: {
                    leader: { card: 'kylo-ren#supreme-leader', exhausted: true },
                    base: { card: 'canto-bight', damage: 4 },
                    hand: ['victor-squadron#in-attack-formation', 'craving-power'],
                    groundArena: [{ card: 'knight-of-ren', upgrades: ['experience', 'experience'] }],
                    spaceArena: [{ card: 'black-sun-patroller', upgrades: ['shield'] }],
                    discard: ['kylos-tie-silencer#follow-my-lead', 'black-sun-patroller'],
                    resources: ['chancellor-palpatine#i-am-the-senate', 'the-first-legion#vaders-fist', 'jar-jar-binks#mesa-propose', 'the-first-legion#vaders-fist'],
                    deck: [
                        'general-veers#prepared', 'jar-jar-binks#mesa-propose', 'breaking-in', 'kylos-tie-silencer#follow-my-lead',
                        'black-sun-patroller', 'knight-of-ren', 'stolen-athauler', 'cunning-ploy',
                    ],
                },
            });
            const { context } = contextRef;
            const game = context.game;
            const bot = context.player1Object;
            const opponent = context.player2Object;
            const leader = bot.getAllDeckLeaders()[0] as any;
            const rampart = (bot.getArenaUnits() as any[]).find((unit) => unit.internalName === 'rampart#enjoy-the-exit');
            expect(rampart.getPower()).toBe(3);

            // the round, until Kylo Ren has given his token: the AI player looks ahead, its opponent plays by rule of thumb.
            // What it pictures in the opponent's hand is dealt the same way every run: dealt at random, a hand now and
            // then has the opponent play Kylo's TIE Silencer (4/4) next, and against that the token is better on the
            // shielded Patroller, which then defeats it
            const brain = new BotBrain(BotDifficulty.Hard, () => 0.5);
            const opponentBrain = new BotBrain(BotDifficulty.Normal, () => 0.5, { search: false });
            for (let commands = 0; commands < 60 && game.currentPhase === 'action'; commands++) {
                const botActs = BotBrain.needsToAct(game, bot);
                if (botActs && leader.exhausted && bot.promptState.promptType === 'actionWindow') {
                    break;
                }
                const actor = botActs ? bot : opponent;
                if (!botActs && !BotBrain.needsToAct(game, opponent)) {
                    break;
                }
                const [name, ...args] = (botActs ? await brain.chooseCommandAsync(game, bot, tools) : opponentBrain.chooseCommand(game, opponent)) as string[];
                game[name](actor.id, ...args);
                game.continue();
            }

            expect(leader.exhausted).toBeTrue();
            expect(rampart.zoneName).toBe('spaceArena');
            expect(rampart.getPower()).toBe(4);

            context.ignoreUnresolvedActionPhasePrompts = true;
        });
    });
});

// Giving up a card of its hand (to pay for Kylo Ren's token, say), the AI player's rules of thumb took the cheapest
// card whatever it could still play. In game 934f8cde (position 427) that was Aurra Sing, which its last 2 resources
// would have paid for, and not Chancellor Palpatine (3), which they could not.
describe('AI player giving up a card of its hand', function () {
    integration(function (contextRef) {
        const discardFor = async (resources: number) => {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    leader: 'kylo-ren#supreme-leader',
                    hand: ['aurra-sing#patient-and-deadly', 'chancellor-palpatine#i-am-the-senate'],
                    spaceArena: ['black-sun-patroller'],
                    resources,
                },
            });
            const { context } = contextRef;
            context.player1.clickCard(context.kyloRen);
            context.player1.clickCard(context.blackSunPatroller);
            expect(context.player1).toHavePrompt('Choose a card to discard');

            const brain = new BotBrain(BotDifficulty.Hard, () => 0.5);
            const command = brain.chooseCommand(context.game, context.player1Object);
            context.ignoreUnresolvedActionPhasePrompts = true;
            return { context, command };
        };

        it('gives up the card it cannot pay for this round, not the one it can', async function () {
            const { context, command } = await discardFor(2);
            expect(command).toEqual(['cardClicked', context.chancellorPalpatine.uuid]);
        });

        it('gives up the cheaper card when it can pay for either', async function () {
            const { context, command } = await discardFor(4);
            expect(command).toEqual(['cardClicked', context.aurraSing.uuid]);
        });
    });
});
