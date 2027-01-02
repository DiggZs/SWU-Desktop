import { BotBrain, BotDifficulty, parseBotDifficulty } from '../../../server/gamenode/ai/BotBrain';
import { BotMemory } from '../../../server/gamenode/ai/BotMemory';
import { BotSandbox } from '../../../server/gamenode/ai/BotSandbox';
import type { ISimulationTools } from '../../../server/gamenode/ai/BotSandbox';
import { DeckKnowledge } from '../../../server/gamenode/ai/DeckKnowledge';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const GameStateBuilder = require('../../helpers/GameStateBuilder.js');

// The AI player's look-ahead: it copies the game, tries its lines of play on the copy, and plays the best one.
describe('AI player look-ahead', function () {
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

        /** Has `brain` play `player`'s whole action, as the lobby does, and returns the names of the cards it clicked. */
        const playActionAsync = async (context: any, brain: BotBrain, player: any, maxCommands = 12) => {
            const clicked: string[] = [];
            const actionNumber = context.game.actionNumber;
            for (let i = 0; i < maxCommands && context.game.actionNumber === actionNumber && !context.game.isEnded; i++) {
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

        describe('the copy of the game', function () {
            beforeEach(function () {
                return contextRef.setupTestAsync({
                    phase: 'action',
                    player1: {
                        hand: ['vanquish', 'battlefield-marine', 'waylay'],
                        groundArena: [{ card: 'wampa', damage: 2 }, { card: 'atst', exhausted: true }],
                        spaceArena: ['alliance-xwing'],
                        deck: ['wampa', 'daring-raid', 'echo-base-defender', 'moment-of-peace', 'surprise-strike'],
                        discard: ['daring-raid'],
                        resources: 5,
                        base: { card: 'kestro-city', damage: 7 },
                    },
                    player2: {
                        hand: ['daring-raid', 'vanquish'],
                        groundArena: ['death-star-stormtrooper'],
                        deck: ['atst', 'wampa', 'superlaser-technician', 'tie-advanced'],
                        discard: ['cartel-spacer'],
                        resources: 4,
                        hasInitiative: true,
                    },
                });
            });

            it('holds the same board, with the AI player to act', async function () {
                const { context } = contextRef;
                context.player2.passAction();

                const sandbox = await BotSandbox.createAsync(tools, context.game, context.player1Object, Math.random);
                expect(sandbox).not.toBeNull();

                const me = sandbox.me;
                const them = me.opponent;
                expect(sandbox.game.getActivePlayer()).toBe(me);
                expect(sandbox.game.isSimulation).toBeTrue();
                expect(me.promptState.promptType).toBe('actionWindow');
                expect(me.promptState.buttons.map((button) => button.text)).toContain('Pass');
                expect(me.promptState.selectableCards.map((card) => card.internalName)).toContain('wampa');
                expect(them.promptState.promptType).not.toBe('actionWindow');
                expect(me.base.damage).toBe(7);
                expect(me.readyResourceCount).toBe(5);
                expect(me.handZone.cards.map((card) => card.internalName)).toEqual(['vanquish', 'battlefield-marine', 'waylay']);
                expect(me.getArenaUnits().map((unit: any) => `${unit.internalName}:${unit.damage}:${unit.exhausted}`)
                    .sort())
                    .toEqual(['alliance-xwing:0:false', 'atst:0:true', 'wampa:2:false']);
                expect(them.getArenaUnits().map((unit) => unit.internalName)).toEqual(['death-star-stormtrooper']);
                expect(them.readyResourceCount).toBe(4);

                // the opponent passed just before: if the AI player passes too, the round is over
                expect(sandbox.game.prevActionPhasePlayerPassed).toBeTrue();
            });

            const names = (cards: readonly { internalName: string }[]) => cards.map((card) => card.internalName).sort();
            const hiddenCardsOf = (player: any) => [...player.handZone.cards, ...player.resourceZone.cards, ...player.deckZone.cards];

            it('holds nothing of the cards the AI player cannot see', async function () {
                const { context } = contextRef;
                context.player2.passAction();

                const sandbox = await BotSandbox.createAsync(tools, context.game, context.player1Object, Math.random);
                const me = sandbox.me;
                const them = me.opponent;

                // its own deck: the same cards
                expect(names(me.deckZone.cards)).toEqual(names(context.player1Object.deckZone.cards));

                // the opponent's hand, deck and resources: as many cards, every one of them a stand-in for a card unknown
                expect(them.handZone.cards.length).toBe(2);
                expect(them.deckZone.cards.length).toBe(4);
                expect(them.resourceZone.cards.length).toBe(4);
                for (const card of hiddenCardsOf(them)) {
                    expect(card.internalName).toBe('battlefield-marine');
                    expect(sandbox.isUnknown(card.uuid)).toBeTrue();
                }

                // what is on the table is no stand-in
                expect(sandbox.isUnknown(them.getArenaUnits()[0].uuid)).toBeFalse();
                expect(names(them.discardZone.cards)).toEqual(['cartel-spacer']);
            });

            it('does not expect the opponent to play a card the AI player knows nothing about', async function () {
                const { context } = contextRef;
                context.player2.passAction();

                const sandbox = await BotSandbox.createAsync(tools, context.game, context.player1Object, Math.random);
                const me = sandbox.me;
                const them = me.opponent;

                // in the copy the opponent could afford the stand-in cards in their hand
                expect(sandbox.apply(me.id, ['cardClicked', me.getArenaUnits().find((unit) => unit.internalName === 'wampa').uuid] as any)).toBeTrue();
                expect(sandbox.apply(me.id, ['cardClicked', them.base.uuid] as any)).toBeTrue();
                expect(sandbox.game.getActivePlayer()).toBe(them);
                const playable = them.promptState.selectableCards.filter((card) => card.zoneName === 'hand');
                expect(playable.length).toBe(2);
                expect(playable.every((card) => sandbox.isUnknown(card.uuid))).toBeTrue();
            });

            it('with a memory, expects more copies of the cards the opponent has shown', async function () {
                const { context } = contextRef;
                context.player2.passAction();

                const memory = new BotMemory();
                memory.observe(context.game, context.player1Object);
                expect(memory.likelyUnseenCopies(context.player2Object).sort())
                    .toEqual(['cartel-spacer', 'cartel-spacer', 'death-star-stormtrooper', 'death-star-stormtrooper']);
                expect(memory.likelyUnseenCopies(context.player1Object)).toEqual([]);

                const sandbox = await BotSandbox.createAsync(tools, context.game, context.player1Object, Math.random, memory);
                const hidden = hiddenCardsOf(sandbox.me.opponent);

                // ten places it cannot see: the four likely copies are somewhere among them, the rest is unknown
                expect(hidden.length).toBe(10);
                expect(names(hidden.filter((card) => !sandbox.isUnknown(card.uuid))))
                    .toEqual(['cartel-spacer', 'cartel-spacer', 'death-star-stormtrooper', 'death-star-stormtrooper']);

                // and never the cards the opponent really holds
                for (const name of ['daring-raid', 'vanquish', 'atst', 'wampa', 'superlaser-technician', 'tie-advanced']) {
                    expect(names(hidden)).not.toContain(name);
                }
            });

            it('with a memory, knows the card it watched go back to the opponent\'s hand', async function () {
                const { context } = contextRef;
                context.player2.passAction();

                const memory = new BotMemory();
                memory.observe(context.game, context.player1Object);
                context.player1.clickCard(context.waylay);
                context.player1.clickCard(context.deathStarStormtrooper);
                expect(context.deathStarStormtrooper).toBeInZone('hand');
                context.player2.passAction();
                memory.observe(context.game, context.player1Object);

                const sandbox = await BotSandbox.createAsync(tools, context.game, context.player1Object, Math.random, memory);
                const hand = sandbox.me.opponent.handZone.cards;
                expect(hand.length).toBe(3);
                expect(hand.some((card) => card.internalName === 'death-star-stormtrooper' && !sandbox.isUnknown(card.uuid))).toBeTrue();

                // a copy built without the memory has no idea
                const blind = await BotSandbox.createAsync(tools, context.game, context.player1Object, Math.random);
                expect(blind.me.opponent.handZone.cards.every((card) => blind.isUnknown(card.uuid))).toBeTrue();
            });

            it('can be played on and rewound without touching the real game', async function () {
                const { context } = contextRef;
                context.player2.passAction();
                const before = JSON.stringify(context.game.captureGameState('any'));

                const sandbox = await BotSandbox.createAsync(tools, context.game, context.player1Object, Math.random);
                const me = sandbox.me;
                const mark = sandbox.mark();
                const wampa = me.getArenaUnits().find((unit) => unit.internalName === 'wampa');
                const trooper = me.opponent.getArenaUnits()[0];

                expect(sandbox.apply(me.id, ['cardClicked', wampa.uuid] as any)).toBeTrue();
                expect(sandbox.apply(me.id, ['cardClicked', trooper.uuid] as any)).toBeTrue();
                expect(me.opponent.getArenaUnits().length).toBe(0);
                expect(sandbox.game.getActivePlayer()).toBe(me.opponent);

                expect(sandbox.rewind(mark)).toBeTrue();
                expect(me.opponent.getArenaUnits().length).toBe(1);
                expect(sandbox.game.getActivePlayer()).toBe(me);
                expect(wampa.exhausted).toBeFalse();

                // and again, from the same mark
                expect(sandbox.apply(me.id, ['cardClicked', wampa.uuid] as any)).toBeTrue();
                expect(sandbox.rewind(mark)).toBeTrue();
                expect(wampa.exhausted).toBeFalse();

                expect(JSON.stringify(context.game.captureGameState('any'))).toBe(before);
            });
        });

        describe('choosing a line of play', function () {
            it('takes the win when it is on the board', async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    player1: { groundArena: ['wampa'], hand: ['battlefield-marine'], resources: 3, hasInitiative: true },
                    player2: { groundArena: ['atst'], base: { card: 'administrators-tower', damage: 27 } },
                });
                const { context } = contextRef;

                const clicked = await playActionAsync(context, new BotBrain(BotDifficulty.Hard), context.player1Object);

                expect(clicked).toEqual(['wampa', 'administrators-tower']);
                expect(context.game.isEnded).toBeTrue();
                expect(context.game.winnerNames).toEqual(['player1']);
                context.ignoreUnresolvedActionPhasePrompts = true;
            });

            it('deals with the unit that would win the game for the opponent', async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    player1: { groundArena: ['wampa'], resources: 0, base: { card: 'kestro-city', damage: 27 }, hasInitiative: true },
                    player2: { groundArena: ['battlefield-marine'], resources: 0, hand: [] },
                });
                const { context } = contextRef;

                // attacking the base does 4 damage; the Battlefield Marine would then finish off the AI player's own base
                const clicked = await playActionAsync(context, new BotBrain(BotDifficulty.Hard), context.player1Object);

                expect(clicked).toEqual(['wampa', 'battlefield-marine']);
                expect(context.battlefieldMarine).toBeInZone('discard');
            });

            it('aims removal at the unit that matters', async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    player1: { hand: ['vanquish'], resources: 9, hasInitiative: true },
                    player2: { groundArena: ['death-star-stormtrooper', 'atst'], resources: 0, hand: [] },
                });
                const { context } = contextRef;

                const clicked = await playActionAsync(context, new BotBrain(BotDifficulty.Hard), context.player1Object);

                expect(clicked).toEqual(['vanquish', 'atst']);
                expect(context.atst).toBeInZone('discard');
            });

            it('knows that a leader who was deployed and defeated cannot be deployed again', async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    player1: { leader: { card: 'luke-skywalker#faithful-friend', deployed: true, damage: 6 }, groundArena: ['battlefield-marine'], resources: 6 },
                    player2: { groundArena: ['wampa'], hasInitiative: true },
                });
                const { context } = contextRef;

                context.player2.clickCard(context.wampa);
                context.player2.clickCard(context.lukeSkywalker);
                expect(context.lukeSkywalker.deployed).toBeFalse();
                expect(context.player1).toBeActivePlayer();

                // a description of the board does not say that the deploy has been used: the copy is told separately
                const sandbox = await BotSandbox.createAsync(tools, context.game, context.player1Object, Math.random);
                const leader = sandbox.game.getPlayerById(context.player1Object.id).getAllDeckLeaders()[0] as any;
                expect(leader.deployed).toBeFalse();
                expect(leader.getSummary(sandbox.me).epicDeployActionSpent).toBeTrue();

                for (const difficulty of [BotDifficulty.Normal, BotDifficulty.Hard]) {
                    const brain = new BotBrain(difficulty);
                    const command = await brain.chooseCommandAsync(context.game, context.player1Object, tools);
                    expect(command).toEqual(['cardClicked', context.battlefieldMarine.uuid] as any);
                }
            });

            it('leaves the real game exactly as it was while it thinks', async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    player1: { hand: ['vanquish', 'battlefield-marine'], groundArena: ['wampa'], resources: 5, hasInitiative: true },
                    player2: { groundArena: ['death-star-stormtrooper', 'atst'], hand: ['daring-raid'], resources: 3 },
                });
                const { context } = contextRef;
                const before = JSON.stringify(context.game.captureGameState('any'));
                const chatBefore = context.game.gameChat.messages.length;

                const command = await new BotBrain(BotDifficulty.Hard).chooseCommandAsync(context.game, context.player1Object, tools);

                expect(command).not.toBeNull();
                expect(JSON.stringify(context.game.captureGameState('any'))).toBe(before);
                expect(context.game.gameChat.messages.length).toBe(chatBefore);
                expect(context.player1).toBeActivePlayer();
            });

            it('falls back on its heuristics when the game cannot be copied', async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    player1: { groundArena: ['wampa'], hasInitiative: true },
                    player2: { base: { card: 'administrators-tower', damage: 27 } },
                });
                const { context } = contextRef;

                const command = await new BotBrain(BotDifficulty.Hard).chooseCommandAsync(context.game, context.player1Object, null);

                expect(command).toEqual(['cardClicked', context.wampa.uuid] as any);
            });
        });

        describe('how far it looks', function () {
            const board = {
                phase: 'action',
                player1: { groundArena: ['wampa', 'battlefield-marine', 'atst'], spaceArena: ['alliance-xwing'], resources: 0, hand: [], hasInitiative: true },
                player2: { groundArena: ['death-star-stormtrooper', 'consular-security-force', 'pyke-sentinel'], spaceArena: ['tie-advanced'], resources: 0, hand: [] },
            };
            const depthOf = (brain: BotBrain) => Number((/depth (\d+)/).exec(brain.lastSearchSummary ?? '')?.[1]);

            it('is two actions ahead on Normal', async function () {
                await contextRef.setupTestAsync(board);
                const { context } = contextRef;

                const brain = new BotBrain(BotDifficulty.Normal);
                expect(await brain.chooseCommandAsync(context.game, context.player1Object, tools)).not.toBeNull();
                expect(depthOf(brain)).toBe(2);
            });

            it('is up to five actions ahead on Hard', async function () {
                await contextRef.setupTestAsync(board);
                const { context } = contextRef;

                const brain = new BotBrain(BotDifficulty.Hard);
                expect(await brain.chooseCommandAsync(context.game, context.player1Object, tools)).not.toBeNull();
                expect(depthOf(brain)).toBe(5);
            });

            it('on Hard, judges a line by how the round ends, which Normal does not', async function () {
                await contextRef.setupTestAsync(board);
                const { context } = contextRef;

                const hard = new BotBrain(BotDifficulty.Hard);
                expect(await hard.chooseCommandAsync(context.game, context.player1Object, tools)).not.toBeNull();
                expect(hard.lastSearchSummary).toContain('played out');

                const normal = new BotBrain(BotDifficulty.Normal);
                expect(await normal.chooseCommandAsync(context.game, context.player1Object, tools)).not.toBeNull();
                expect(normal.lastSearchSummary).not.toContain('played out');
            });

            it('stops at the last look it finished when time runs out', async function () {
                await contextRef.setupTestAsync(board);
                const { context } = contextRef;
                process.env.BOT_SEARCH_STEPS = '1';

                const brain = new BotBrain(BotDifficulty.Hard);
                const command = await brain.chooseCommandAsync(context.game, context.player1Object, tools);
                process.env.BOT_SEARCH_STEPS = '10000';

                expect(command).not.toBeNull();
                expect(depthOf(brain)).toBe(1);
            });
        });

        describe('the difficulty levels', function () {
            it('are Normal and Hard, and the names of the earlier levels still work', function () {
                expect(Object.values(BotDifficulty)).toEqual([BotDifficulty.Normal, BotDifficulty.Hard]);
                expect(parseBotDifficulty('hard')).toBe(BotDifficulty.Hard);
                expect(parseBotDifficulty('normal')).toBe(BotDifficulty.Normal);
                expect(parseBotDifficulty('medium')).toBe(BotDifficulty.Normal);
                expect(parseBotDifficulty('easy')).toBe(BotDifficulty.Normal);
                expect(parseBotDifficulty('impossible')).toBeNull();
                expect(parseBotDifficulty(undefined)).toBeNull();
            });

            it('both go by their own deck list for the mulligan', async function () {
                await contextRef.setupTestAsync({
                    phase: 'setup',
                    player1: { deck: ['battlefield-marine', 'wampa', 'atst', 'vanquish', 'daring-raid', 'alliance-xwing', 'tie-advanced', 'cartel-spacer', 'pyke-sentinel', 'waylay', 'consular-security-force', 'superlaser-technician'] },
                    player2: {},
                });
                const { context } = contextRef;
                context.ignoreUnresolvedActionPhasePrompts = true;
                context.selectInitiativePlayer(context.player1);

                // with a generator that always says 0 the comparison deals the same hand over and over: both keep or both
                // mulligan, as the deck list says, and neither just counts cheap cards
                const answers = [BotDifficulty.Normal, BotDifficulty.Hard].map((difficulty) =>
                    new BotBrain(difficulty, () => 0).chooseCommand(context.game, context.player1Object));
                expect(answers[0]).not.toBeNull();
                expect(answers[0]).toEqual(answers[1]);
            });
        });

        describe('knowing its own deck', function () {
            it('works out the odds of drawing a card', function () {
                // 2 wanted cards among 10, drawing 2: 1 - (8/10 * 7/9)
                expect(DeckKnowledge.chanceOfAtLeastOne(10, 2, 2)).toBeCloseTo(1 - (56 / 90), 6);
                expect(DeckKnowledge.chanceOfAtLeastOne(10, 0, 2)).toBe(0);
                expect(DeckKnowledge.chanceOfAtLeastOne(3, 3, 1)).toBe(1);
            });

            it('rates a hand that plays a card every round above one that does nothing early', function () {
                const units = (...costs: number[]) => costs.map((cost) => ({ cost, isUnit: true }));
                expect(DeckKnowledge.openingScore(units(2, 3, 4, 5, 2, 1))).toBeGreaterThan(DeckKnowledge.openingScore(units(6, 7, 7, 8, 6, 5)));
            });

            it('does not count an event that needs a unit as an early play when there is no unit to play first', function () {
                const unit = (cost: number) => ({ cost, isUnit: true });
                const event = (cost: number) => ({ cost, isUnit: false });

                // two 3-cost units with two "attack with a unit" events, against cheap events and nothing to attack with
                // until 5 resources (the AI once mulliganed the first into the second)
                const twoThreeDrops = [unit(3), unit(3), event(2), event(2), unit(6), unit(6)];
                const eventsOnly = [event(1), event(2), event(4), event(4), unit(5), unit(6)];
                expect(DeckKnowledge.openingScore(twoThreeDrops)).toBeGreaterThan(DeckKnowledge.openingScore(eventsOnly));

                // an event follows a unit played in an earlier round
                expect(DeckKnowledge.openingScore([unit(2), event(3)])).toBe(3 + 4);
                expect(DeckKnowledge.openingScore([event(3)])).toBe(0);
            });

            it('resources the card it will not be able to play for longest', async function () {
                await contextRef.setupTestAsync({
                    // the choice is made in the regroup phase, but keepValue reads only the hand, deck and resources
                    // (and a board set up in the regroup phase cannot be snapshotted for the undo test run)
                    phase: 'action',
                    player1: { hand: ['battlefield-marine', 'wampa', 'devastator#inescapable'], resources: 3, deck: ['atst', 'wampa', 'vanquish', 'daring-raid'] },
                    player2: { resources: 3 },
                });
                const { context } = contextRef;

                const knowledge = new DeckKnowledge(context.player1Object);
                const hand = context.player1Object.handZone.cards;
                const leastMissed = hand.reduce((least, card) => (knowledge.keepValue(card, hand) < knowledge.keepValue(least, hand) ? card : least), hand[0]);

                expect(leastMissed.internalName).toBe('devastator#inescapable');
                context.ignoreUnresolvedActionPhasePrompts = true;
            });

            it('resources past its most expensive card when that lets the rest of the hand play more in a round', async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    // nothing in hand or deck costs more than 8; a 6 and a 3 together do, and the 1-cost card is spare
                    player1: {
                        hand: ['quigon-jinn#influencing-chance', 'sandcrawler-sales-team', 'c3po#impulse-buy', 'lifetree-caravan', 'mace-windu#dropping-by'],
                        resources: 8,
                        deck: ['jyn-erso#take-the-next-chance', 'mon-mothma#truth-is-an-abyss', 'cunning-ploy', 'shoot-first', 'sandcrawler-sales-team'],
                    },
                    player2: { resources: 3 },
                });
                const { context } = contextRef;

                expect(new DeckKnowledge(context.player1Object).wantsAnotherResource(context.player1Object.handZone.cards)).toBeTrue();
                context.ignoreUnresolvedActionPhasePrompts = true;
            });

            it('keeps its cards once one more resource would not let it play more of them', async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    // every card it holds is worth keeping, and with 8 resources the hand already plays as much as 9 would
                    player1: {
                        hand: ['quigon-jinn#influencing-chance', 'mon-mothma#truth-is-an-abyss', 'ahsoka-tano#chasing-whispers'],
                        resources: 8,
                        deck: ['jyn-erso#take-the-next-chance', 'cunning-ploy', 'shoot-first', 'sandcrawler-sales-team'],
                    },
                    player2: { resources: 3 },
                });
                const { context } = contextRef;

                expect(new DeckKnowledge(context.player1Object).wantsAnotherResource(context.player1Object.handZone.cards)).toBeFalse();
                context.ignoreUnresolvedActionPhasePrompts = true;
            });

            // From a real game (a Lama Su mirror): with 5 resources, nothing in hand cost more than 5 and a sixth would
            // not have let the hand play more in a round, so the AI player kept its cards and never deployed its leader.
            const lamaSuAtFiveResources = (leader: any) => ({
                phase: 'action',
                player1: {
                    leader,
                    hand: ['opee-sea-killer', 'oggdo-bogdo#bogano-brute', 'director-krennic#on-the-verge-of-greatness', 'reforge', 'han-solo#hibernation-sick'],
                    resources: 5,
                    deck: ['mastery', 'emergency-powers', 'gar-saxon#coveting-power', 'zam-wesell#inconspicuous-assassin', 'lobot#cloud-city-coordinator',
                        'cybernetic-enhancements', 'tireless-magnaguard', 'axe-woves#accomplished-warrior'],
                },
                player2: { resources: 5 },
            });

            it('resources up to what its leader needs to deploy', async function () {
                await contextRef.setupTestAsync(lamaSuAtFiveResources('lama-su#we-modified-their-genetics'));
                const { context } = contextRef;

                expect(new DeckKnowledge(context.player1Object).wantsAnotherResource(context.player1Object.handZone.cards)).toBeTrue();
                context.ignoreUnresolvedActionPhasePrompts = true;
            });

            it('does not resource for a leader that is deployed already', async function () {
                await contextRef.setupTestAsync(lamaSuAtFiveResources({ card: 'lama-su#we-modified-their-genetics', deployed: true }));
                const { context } = contextRef;

                expect(new DeckKnowledge(context.player1Object).wantsAnotherResource(context.player1Object.handZone.cards)).toBeFalse();
                context.ignoreUnresolvedActionPhasePrompts = true;
            });

            it('does not resource for a leader that was deployed and defeated', async function () {
                await contextRef.setupTestAsync(lamaSuAtFiveResources('lama-su#we-modified-their-genetics'));
                const { context } = contextRef;
                const leader = context.player1Object.getAllDeckLeaders()[0];
                leader.getActionAbilities().find((ability: any) => String(ability.getTitle()).startsWith('Deploy')).limit.increment(context.player1Object);

                expect(new DeckKnowledge(context.player1Object).wantsAnotherResource(context.player1Object.handZone.cards)).toBeFalse();
                context.ignoreUnresolvedActionPhasePrompts = true;
            });

            it('gives up its last card only for the resource that deploys its leader next round', async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    player1: { leader: 'lama-su#we-modified-their-genetics', hand: ['oggdo-bogdo#bogano-brute'], resources: 4, deck: ['mastery', 'reforge'] },
                    player2: { leader: 'lama-su#we-modified-their-genetics', hand: ['oggdo-bogdo#bogano-brute'], resources: 5, deck: ['mastery', 'reforge'] },
                });
                const { context } = contextRef;

                expect(new DeckKnowledge(context.player1Object).wantsAnotherResource(context.player1Object.handZone.cards)).toBeFalse();
                expect(new DeckKnowledge(context.player2Object).wantsAnotherResource(context.player2Object.handZone.cards)).toBeTrue();
                context.ignoreUnresolvedActionPhasePrompts = true;
            });
        });

        // 1v1 Twin Suns (the format the engine calls Faux Suns): two players with Twin Suns decks, two leaders each,
        // and the Plan and Blast counters beside the initiative
        describe('1v1 Twin Suns', function () {
            const oneOnOneTwinSunsSetup = (overrides: Record<string, any> = {}) => ({
                phase: 'action',
                format: 'fauxSuns',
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
                    hand: ['vanquish', 'daring-raid'],
                    resources: 3,
                    deck: ['consular-security-force', 'superlaser-technician', 'tie-advanced'],
                    ...overrides.player2,
                },
            });

            it('copies the game with both leaders of each player and the counters already taken', async function () {
                await contextRef.setupTestAsync(oneOnOneTwinSunsSetup({ player2: { groundArena: ['wampa'] } }));
                const { context } = contextRef;

                // player1 takes the Blast counter: 1 damage to the other base, and their round is over
                context.player1.clickPrompt('Claim Blast');
                expect(context.player2).toBeActivePlayer();

                const sandbox = await BotSandbox.createAsync(tools, context.game, context.player2Object, Math.random);
                expect(sandbox).not.toBeNull();
                const sim = sandbox.game;
                const me = sandbox.me;

                expect(sim.format).toBe(context.game.format);
                expect(sim.getPlayers().length).toBe(2);
                expect(sim.getActivePlayer()).toBe(me);
                expect(sim.isBlastCounterClaimed).toBeTrue();
                expect(sim.blastCounterClaimedByPlayer.id).toBe(context.player1Object.id);
                expect(sim.isPlanCounterClaimed).toBeFalse();
                expect(me.base.damage).toBe(1);
                const leaderNames = (player: any) => player.getAllDeckLeaders().map((leader: any) => leader.internalName);
                expect(leaderNames(me)).toEqual(['darth-vader#dark-lord-of-the-sith', 'grand-inquisitor#hunting-the-jedi']);
                expect(leaderNames(me.opponent)).toEqual(['luke-skywalker#faithful-friend', 'saw-gerrera#bring-down-the-empire']);

                const buttons = me.promptState.buttons.filter((button) => !button.disabled).map((button) => button.text);
                expect(buttons).toContain('Claim Plan');
                expect(buttons).toContain('Claim Initiative');
                expect(buttons).not.toContain('Claim Blast');
            });

            it('with a memory, expects no further copies of a card: the deck holds one of each', async function () {
                await contextRef.setupTestAsync(oneOnOneTwinSunsSetup({
                    player2: { groundArena: ['wampa'], discard: ['cartel-spacer'] },
                }));
                const { context } = contextRef;

                const memory = new BotMemory();
                memory.observe(context.game, context.player1Object);
                expect(memory.hasSeen(context.wampa)).toBeTrue();
                expect(memory.likelyUnseenCopies(context.player2Object)).toEqual([]);
            });

            for (const difficulty of [BotDifficulty.Normal, BotDifficulty.Hard]) {
                it(`(${difficulty}) takes the win when it is on the board`, async function () {
                    await contextRef.setupTestAsync(oneOnOneTwinSunsSetup({
                        player1: { groundArena: ['wampa'] },
                        player2: { base: { card: 'administrators-tower', damage: 27 }, hand: [], resources: 0 },
                    }));
                    const { context } = contextRef;

                    const clicked = await playActionAsync(context, new BotBrain(difficulty, () => 0.5), context.player1Object);

                    expect(clicked).toEqual(['wampa', 'administrators-tower']);
                    expect(context.game.isEnded).toBeTrue();
                    expect(context.game.winnerNames).toEqual(['player1']);
                    context.ignoreUnresolvedActionPhasePrompts = true;
                });
            }

            it('takes the Blast counter when its damage wins the game', async function () {
                // nothing to play and nothing to attack with: the action is to take a counter, and Blast's 1 damage is the
                // last HP of the other base
                await contextRef.setupTestAsync(oneOnOneTwinSunsSetup({
                    player2: { base: { card: 'administrators-tower', damage: 29 }, hand: [], resources: 0 },
                }));
                const { context } = contextRef;

                const clicked = await playActionAsync(context, new BotBrain(BotDifficulty.Normal, () => 0.5), context.player1Object);

                expect(clicked).toEqual(['[claimBlast]']);
                expect(context.game.isEnded).toBeTrue();
                expect(context.game.winnerNames).toEqual(['player1']);
                context.ignoreUnresolvedActionPhasePrompts = true;
            });
        });
    });
});
