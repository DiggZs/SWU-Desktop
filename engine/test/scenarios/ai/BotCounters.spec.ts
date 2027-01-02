import { BotBrain, BotDifficulty } from '../../../server/gamenode/ai/BotBrain';
import { BotCounters, CounterButton } from '../../../server/gamenode/ai/BotCounters';
import { BotEvaluator } from '../../../server/gamenode/ai/BotEvaluator';
import type { ISimulationTools } from '../../../server/gamenode/ai/BotSandbox';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const GameStateBuilder = require('../../helpers/GameStateBuilder.js');

// How the AI player weighs the Twin Suns counters: the initiative by the next round's turn order it gives (who can
// defeat whose unit before it attacks), against Blast and Plan, and what the counters it leaves cost it.
describe('AI player and the Twin Suns counters', function () {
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

        const allCounters = [CounterButton.Initiative, CounterButton.Blast, CounterButton.Plan];
        const newCounters = () => new BotCounters(new BotEvaluator());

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

        // four seats, nobody with anything in hand or any resources: the boards are all there is
        const twinSunsSetup = (overrides: Record<string, any> = {}) => ({
            phase: 'action',
            format: 'twinSuns',
            player1: {
                leader: 'luke-skywalker#faithful-friend',
                secondLeader: 'saw-gerrera#bring-down-the-empire',
                base: 'kestro-city',
                hand: [],
                resources: 0,
                deck: ['pyke-sentinel', 'daring-raid', 'echo-base-defender', 'moment-of-peace'],
                hasInitiative: true,
                ...overrides.player1,
            },
            player2: {
                leader: 'darth-vader#dark-lord-of-the-sith',
                secondLeader: 'grand-inquisitor#hunting-the-jedi',
                base: 'administrators-tower',
                hand: [],
                resources: 0,
                deck: ['consular-security-force', 'superlaser-technician', 'tie-advanced'],
                ...overrides.player2,
            },
            player3: {
                leader: 'sabine-wren#galvanized-revolutionary',
                secondLeader: 'hera-syndulla#spectre-two',
                base: 'echo-base',
                hand: [],
                resources: 0,
                deck: ['alliance-xwing', 'cartel-spacer', 'waylay'],
                ...overrides.player3,
            },
            player4: {
                leader: 'iden-versio#inferno-squad-commander',
                secondLeader: 'grand-moff-tarkin#oversector-governor',
                base: 'capital-city',
                hand: [],
                resources: 0,
                deck: ['tieln-fighter', 'first-legion-snowtrooper', 'maximum-firepower'],
                ...overrides.player4,
            },
        });

        // Next round player1's AT-ST (6/7) can defeat player4's Wampa (4/5) before the Wampa attacks, and survive it.
        // player4 sits just before player1, so player1 acts before player4 only if player1 has the initiative. Both units
        // are exhausted: nothing happens between them this round.
        const firstStrikeBoard = {
            player1: { groundArena: [{ card: 'atst', exhausted: true }] },
            player4: { groundArena: [{ card: 'wampa', exhausted: true }] },
        };

        // the other way round: player4's AT-ST can defeat player1's Wampa next round before the Wampa attacks
        const struckFirstBoard = {
            player1: { groundArena: [{ card: 'wampa', exhausted: true }] },
            player4: { groundArena: [{ card: 'atst', exhausted: true }] },
        };

        it('values the turn order by the units that can be defeated before they attack', async function () {
            await contextRef.setupTestAsync(twinSunsSetup(firstStrikeBoard));
            const { context } = contextRef;
            const counters = newCounters();
            const [p1, p2, p3, p4] = [context.player1Object, context.player2Object, context.player3Object, context.player4Object];

            // first: ahead of everybody. Against player4 a first strike (the Wampa's 4 power, at 0.7) is at stake on top
            // of the 1.5 any turn order is worth: (1.5 + 1.5 + 4.3) / 2
            expect(counters.turnOrderValue(context.game, p1, p1)).toBeCloseTo(3.65, 5);

            // last, after player2, player3 and player4
            expect(counters.turnOrderValue(context.game, p1, p2)).toBeCloseTo(-3.65, 5);

            // after player3 and player4, ahead of player2
            expect(counters.turnOrderValue(context.game, p1, p3)).toBeCloseTo(-2.15, 5);

            // after player4, ahead of player2 and player3
            expect(counters.turnOrderValue(context.game, p1, p4)).toBeCloseTo(-0.65, 5);

            // between player3 and player4 nothing is at stake but the turn order itself
            expect(counters.turnOrderValue(context.game, p3, p3)).toBeCloseTo(2.25, 5);
        });

        it('takes the initiative at once only when a first strike is at stake and the action is worth less', async function () {
            await contextRef.setupTestAsync(twinSunsSetup(firstStrikeBoard));
            const { context } = contextRef;
            const counters = newCounters();

            expect(counters.claimsInitiativeNow(context.game, context.player1Object, allCounters, 1)).toBeTrue();
            expect(counters.claimsInitiativeNow(context.game, context.player1Object, allCounters, 5)).toBeFalse();

            // player3 has nothing to strike first with, nor anything to fear
            expect(counters.claimsInitiativeNow(context.game, context.player3Object, allCounters, 0.5)).toBeFalse();
        });

        it('does not count a Plan counter for an empty hand: the card drawn is the one that goes back', async function () {
            await contextRef.setupTestAsync(twinSunsSetup({ player2: { hand: ['wampa', 'atst'] } }));
            const { context } = contextRef;

            expect(BotEvaluator.planBonus(context.player1Object)).toBe(0);
            expect(BotEvaluator.planBonus(context.player2Object)).toBe(2.2);
        });

        for (const difficulty of [BotDifficulty.Normal, BotDifficulty.Hard]) {
            for (const [name, board] of [['to strike first', firstStrikeBoard], ['not to be struck first', struckFirstBoard]] as const) {
                it(`(${difficulty}) takes the initiative over Blast and Plan ${name}`, async function () {
                    await contextRef.setupTestAsync(twinSunsSetup(board));
                    const { context } = contextRef;

                    const clicked = await playActionAsync(context, new BotBrain(difficulty, () => 0.5), context.player1Object);

                    expect(clicked).toEqual(['[claimInitiative]']);
                    expect(context.game.initiativePlayer).toBe(context.player1Object);
                });
            }

            it(`(${difficulty}) still takes the Blast counter when its damage ends the game in its favour`, async function () {
                // player2 has 1 HP left; the AT-ST would make the initiative worth having too
                await contextRef.setupTestAsync(twinSunsSetup({
                    player1: { groundArena: [{ card: 'atst', exhausted: true }], base: { card: 'kestro-city', damage: 5 } },
                    player2: { base: { card: 'administrators-tower', damage: 29 } },
                    player3: { base: { card: 'echo-base', damage: 10 } },
                    player4: { groundArena: [{ card: 'wampa', exhausted: true }], base: { card: 'capital-city', damage: 10 } },
                }));
                const { context } = contextRef;

                const clicked = await playActionAsync(context, new BotBrain(difficulty, () => 0.5), context.player1Object);

                expect(clicked).toEqual(['[claimBlast]']);
                expect(context.player2Object.eliminated).toBeTrue();
            });
        }
    });
});
