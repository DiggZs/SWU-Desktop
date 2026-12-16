import { BotBrain, BotDifficulty } from '../../../server/gamenode/ai/BotBrain';
import type { ISimulationTools } from '../../../server/gamenode/ai/BotSandbox';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const GameStateBuilder = require('../../helpers/GameStateBuilder.js');

// Kylo Ren, Supreme Leader gives a unit an Experience token for a card discarded from hand. A position values the card
// about as much as the token, so the AI player paid with cards its hand needed for the coming rounds. Game 63c5a323:
// Kylo's TIE Silencer (round 2) and FN Trooper Corps (round 3) went that way, the hand was empty by the end of round 3,
// and 8 resources stayed unused over rounds 2 to 5.
describe('AI player and an action that costs a card from its hand', function () {
    integration(function (contextRef) {
        let tools: ISimulationTools;

        beforeAll(function () {
            const builder = new GameStateBuilder();
            tools = { builder, cardDataGetter: builder.cardDataGetter };
        });

        const names = (cards: any[]) => cards.map((card) => card.internalName).sort();

        /** The Kylo Ren player (player 1) answers by rule of thumb until its action is over. */
        const actByRuleOfThumb = (context: any) => {
            const brain = new BotBrain(BotDifficulty.Hard, () => 0.5, { search: false });
            const bot = context.player1Object;
            for (let answers = 0; answers < 8 && BotBrain.needsToAct(context.game, bot); answers++) {
                const [name, ...args] = brain.chooseCommand(context.game, bot) as string[];
                context.game[name](bot.id, ...args);
                context.game.continue();
                if (bot.promptState.promptType === 'actionWindow') {
                    break;
                }
            }
            context.ignoreUnresolvedActionPhasePrompts = true;
        };

        const kyloRen = (hand: string[]) => ({
            phase: 'action',
            player1: {
                leader: 'kylo-ren#supreme-leader',
                hand,
                resources: { readyCount: 0, exhaustedCount: 4 },
                groundArena: [{ card: 'imperial-dark-trooper', exhausted: true }],
            },
            player2: { groundArena: [{ card: 'battlefield-marine', exhausted: true }] },
        });

        describe('by rule of thumb', function () {
            it('keeps the one card it can play next round', async function () {
                await contextRef.setupTestAsync(kyloRen(['fn-trooper-corps']));
                const { context } = contextRef;

                actByRuleOfThumb(context);

                expect(names(context.player1Object.handZone.cards)).toEqual(['fn-trooper-corps']);
                expect(context.p1Leader.exhausted).toBeFalse();
            });

            it('keeps the cards it can play over the next two rounds', async function () {
                await contextRef.setupTestAsync(kyloRen(['fn-trooper-corps', 'mining-guild-trespasser']));
                const { context } = contextRef;

                actByRuleOfThumb(context);

                expect(names(context.player1Object.handZone.cards)).toEqual(['fn-trooper-corps', 'mining-guild-trespasser']);
                expect(context.p1Leader.exhausted).toBeFalse();
            });

            it('pays with a card it could not play for rounds yet', async function () {
                await contextRef.setupTestAsync(kyloRen(['fn-trooper-corps', 'avenger#hunting-star-destroyer']));
                const { context } = contextRef;

                actByRuleOfThumb(context);

                expect(names(context.player1Object.handZone.cards)).toEqual(['fn-trooper-corps']);
                expect(names(context.player1Object.discardZone.cards)).toEqual(['avenger#hunting-star-destroyer']);
                expect(context.imperialDarkTrooper).toHaveExactUpgradeNames(['experience']);
            });

            it('pays with one of more cards than it can play over the next two rounds', async function () {
                await contextRef.setupTestAsync(kyloRen(['fn-trooper-corps', 'knight-of-ren', 'arena-reek#fixture-of-ceremony', 'special-forces-tie-fighter', 'battlefield-marine']));
                const { context } = contextRef;

                actByRuleOfThumb(context);

                expect(context.player1Object.handZone.cards.length).toBe(4);
                expect(context.imperialDarkTrooper).toHaveExactUpgradeNames(['experience']);
            });
        });

        describe('looking ahead', function () {
            // Game 63c5a323, round 3, after Latts Razzi attacked the base: FN Trooper Corps (5) is next round's play
            it('does not pay with next round\'s play', async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    player1: {
                        leader: 'kylo-ren#supreme-leader',
                        base: { card: 'shadowlands', damage: 3 },
                        hand: ['fn-trooper-corps', 'imperial-dark-trooper'],
                        resources: ['kylos-tie-silencer#follow-my-lead', 'fn-trooper-corps', 'general-grievous#scourge-of-dathomir', 'battle-fury'],
                        spaceArena: ['special-forces-tie-fighter'],
                        discard: ['thats-a-rock', 'kylos-tie-silencer#follow-my-lead', 'imperial-dark-trooper'],
                        deck: ['mining-guild-trespasser', 'craving-power', 'moff-gideon#remnant-commander', 'arena-reek#fixture-of-ceremony', 'battle-fury', 'knight-of-ren'],
                    },
                    player2: {
                        leader: 'mace-windu#here-with-backup',
                        base: 'kachirho',
                        hand: ['luminara-unduli#besieged-general', 'overgrowth', 'mina-bonteri#stop-this-war'],
                        resources: 4,
                        groundArena: [
                            { card: 'huyang#your-aptitude-falls-short', damage: 1 },
                            { card: 'latts-razzi#deadly-whipmaster', upgrades: ['experience'], exhausted: true },
                        ],
                        deck: ['kelleran-beq#the-sabered-hand', 'captain-typho#all-necessary-precautions', 'yaddle#a-chance-to-make-things-right', 'captain-rex#staunch-advocate', 'blue-leader#scarif-air-support', 'yoda#a-disturbing-puzzle'],
                    },
                });
                const { context } = contextRef;

                const command = await new BotBrain(BotDifficulty.Hard, () => 0.5).chooseCommandAsync(context.game, context.player1Object, tools) as string[];

                expect(command[1]).not.toBe(context.p1Leader.uuid);
            });

            it('pays with the card its hand needs when the token wins the game', async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    player1: {
                        leader: 'kylo-ren#supreme-leader',
                        hand: ['fn-trooper-corps'],
                        resources: { readyCount: 0, exhaustedCount: 4 },
                        groundArena: ['imperial-dark-trooper'],
                    },
                    player2: {
                        base: { card: 'dagobah-swamp', damage: 26 },
                        hand: ['battlefield-marine'],
                    },
                });
                const { context } = contextRef;
                const game = context.game;
                const bot = context.player1Object;

                const brain = new BotBrain(BotDifficulty.Hard, () => 0.5);
                const takeActionAsync = async () => {
                    for (let answers = 0; answers < 8 && !game.isEnded && BotBrain.needsToAct(game, bot); answers++) {
                        const [name, ...args] = await brain.chooseCommandAsync(game, bot, tools) as string[];
                        game[name](bot.id, ...args);
                        game.continue();
                    }
                };

                // the token first (the unit has 3 power, the base 4 HP left), then the attack
                await takeActionAsync();
                expect(context.imperialDarkTrooper).toHaveExactUpgradeNames(['experience']);
                context.player2.passAction();
                await takeActionAsync();
                context.ignoreUnresolvedActionPhasePrompts = true;

                expect(game.isEnded).toBeTrue();
                expect(game.winnerNames).toContain(bot.name);
            });
        });
    });
});
