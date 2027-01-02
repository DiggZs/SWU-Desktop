import { BotBrain, BotDifficulty } from '../../../server/gamenode/ai/BotBrain';
import { BotEvaluator } from '../../../server/gamenode/ai/BotEvaluator';
import type { ISimulationTools } from '../../../server/gamenode/ai/BotSandbox';
import { BotUpgrades } from '../../../server/gamenode/ai/BotUpgrades';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const GameStateBuilder = require('../../helpers/GameStateBuilder.js');

// Upgrades and tokens made for an enemy unit (Condemn, a Bounty, can't ready, a Weakness token): the AI puts them on the
// opponent's units, never its own, at any level.
describe('AI player with upgrades and tokens made for enemy units', function () {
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

        /** Has the rules of thumb answer the prompts in front of `player` (not the action window). */
        const answerAsBot = (context: any, player: any) => {
            const brain = new BotBrain(BotDifficulty.Normal, () => 0.5);
            for (let i = 0; i < 4 && BotBrain.needsToAct(context.game, player) && player.promptState.promptType !== 'actionWindow'; i++) {
                const [name, ...args] = brain.chooseCommand(context.game, player) as string[];
                context.game[name](player.id, ...args);
                context.game.continue();
            }
        };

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

        it('knows the upgrades made for an enemy unit from their text and stats', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    hand: [
                        'condemn', 'death-mark', 'imprisoned', 'frozen-in-carbonite', 'kill-switch', 'traitorous', 'deadly-vulnerability', 'grav-charge',
                        'in-debt-to-crimson-dawn', 'pointless-to-resist', 'targeted-for-removal', 'the-conflict-within',
                        'entrenched', 'academy-training', 'protector', 'twice-the-pride', 'battle-fury', 'second-chance',
                    ],
                },
            });
            const { context } = contextRef;

            for (const card of [
                context.condemn, context.deathMark, context.imprisoned, context.frozenInCarbonite, context.killSwitch, context.traitorous, context.deadlyVulnerability,
                context.gravCharge, context.inDebtToCrimsonDawn, context.pointlessToResist, context.targetedForRemoval, context.theConflictWithin,
            ]) {
                expect(BotUpgrades.isHarmfulUpgrade(card)).withContext(card.title)
                    .toBeTrue();
            }
            // a drawback paid for with better stats (Twice the Pride, Battle Fury) is still made for one's own unit
            for (const card of [context.entrenched, context.academyTraining, context.protector, context.twiceThePride, context.battleFury, context.secondChance]) {
                expect(BotUpgrades.isHarmfulUpgrade(card)).withContext(card.title)
                    .toBeFalse();
            }
        });

        it('attaches Condemn to an enemy unit, not its own', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { hand: ['condemn'], groundArena: ['battlefield-marine'], resources: 10 },
                player2: { groundArena: ['wampa'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.condemn);
            answerAsBot(context, context.player1Object);

            expect(context.wampa).toHaveExactUpgradeNames(['condemn']);
            expect(context.battlefieldMarine.upgrades.length).toBe(0);
        });

        it('gives a Weakness token to an enemy unit, not its own', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { hand: ['torrent'], groundArena: ['battlefield-marine'], resources: 10 },
                player2: { groundArena: ['wampa'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.torrent);
            answerAsBot(context, context.player1Object);

            expect(context.wampa).toHaveExactUpgradeNames(['weakness']);
            expect(context.battlefieldMarine.upgrades.length).toBe(0);
        });

        it('counts an upgrade made for enemies against the unit that carries it', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { groundArena: [{ card: 'wampa', upgrades: ['condemn'] }, 'atst'] },
                player2: { groundArena: ['wampa'] },
            });
            const { context } = contextRef;
            const evaluator = new BotEvaluator();
            const [condemned, plain] = [context.player1.findCardByName('wampa', 'groundArena'), context.player2.findCardByName('wampa', 'groundArena')];

            expect(evaluator.unitWorth(condemned)).toBeLessThan(evaluator.unitWorth(plain));
        });

        for (const difficulty of [BotDifficulty.Normal, BotDifficulty.Hard]) {
            it(`never puts Condemn or a Weakness token on its own unit when it plans ahead (${difficulty})`, async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    player1: { hand: ['condemn', 'torrent'], groundArena: ['battlefield-marine'], resources: 10, hasInitiative: true },
                    player2: { groundArena: ['wampa'] },
                });
                const { context } = contextRef;

                await playActionAsync(context, new BotBrain(difficulty), context.player1Object);

                expect(context.battlefieldMarine.upgrades.length).toBe(0);
                context.ignoreUnresolvedActionPhasePrompts = true;
            });
        }

        it('does not play Condemn when the opponent has no unit to put it on', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { hand: ['condemn'], groundArena: ['battlefield-marine'], resources: 10, hasInitiative: true },
            });
            const { context } = contextRef;

            await playActionAsync(context, new BotBrain(BotDifficulty.Normal), context.player1Object);

            expect(context.condemn).toBeInZone('hand');
            expect(context.battlefieldMarine.upgrades.length).toBe(0);
            context.ignoreUnresolvedActionPhasePrompts = true;
        });
    });
});
