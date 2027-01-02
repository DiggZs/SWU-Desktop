import { BotBrain, BotDifficulty } from '../../../server/gamenode/ai/BotBrain';
import { BotDiscounts } from '../../../server/gamenode/ai/BotDiscounts';
import { BotEvaluator } from '../../../server/gamenode/ai/BotEvaluator';
import { BotSandbox } from '../../../server/gamenode/ai/BotSandbox';
import type { ISimulationTools } from '../../../server/gamenode/ai/BotSandbox';
import { DeckKnowledge } from '../../../server/gamenode/ai/DeckKnowledge';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const GameStateBuilder = require('../../helpers/GameStateBuilder.js');

// A deck that plays its cards for less than they say (Admiral Piett, Commanding the Armada: his action takes 1 off a
// Capital Ship, his unit side 2; GNK Power Droid's attack takes 1 off the next unit). In three games with it the AI
// player put its Devastators and GNK Power Droids down as resources, never played a GNK Power Droid, left its
// opponent's alive, and paid the full price for ships with Piett ready (games ca87f3bb, 382208b7, 0eb9e58e).
describe('AI player with a deck that plays its cards for less', function () {
    integration(function (contextRef) {
        let tools: ISimulationTools;
        let savedBudget: string | undefined;

        beforeAll(function () {
            const builder = new GameStateBuilder();
            tools = { builder, cardDataGetter: builder.cardDataGetter };

            savedBudget = process.env.BOT_SEARCH_STEPS;
            process.env.BOT_SEARCH_STEPS = '2000';
        });

        afterAll(function () {
            if (savedBudget === undefined) {
                delete process.env.BOT_SEARCH_STEPS;
            } else {
                process.env.BOT_SEARCH_STEPS = savedBudget;
            }
        });

        const piett = 'admiral-piett#commanding-the-armada';
        const base = 'research-station-9';
        const restOfDeck = ['b1-security-team', 'turbolaser-salvo', 'devastator#lord-vaders-flagship', 'surveillance-cruiser', 'mc30-assault-frigate', 'wat-tambor#warped-warbling'];

        const inHand = (player: any, name: string) => player.handZone.cards.find((card: any) => card.internalName === name);

        const leastMissed = (player: any) => {
            const knowledge = new DeckKnowledge(player);
            const hand = player.handZone.cards;
            return hand.reduce((least: any, card: any) => (knowledge.keepValue(card, hand) < knowledge.keepValue(least, hand) ? card : least), hand[0]);
        };

        it('reads from the cards what its leader and its units take off the cost of a card', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    leader: piett, base,
                    hand: ['devastator#lord-vaders-flagship', 'gozanti-assault-carrier', 'imperial-dark-trooper', 'cunning-ploy'],
                    groundArena: ['gnk-power-droid'],
                    resources: 3,
                },
                player2: { leader: piett, base, resources: 3 },
            });
            const { context } = contextRef;
            const player = context.player1Object;

            // Piett's action takes 1 off a Capital Ship; a ship that has to wait for him to deploy anyway (5 resources)
            // gets the 2 of his unit side. The droid in play takes 1 more off a unit, and nothing off an event.
            expect(BotDiscounts.plannedDiscount(player, inHand(player, 'devastator#lord-vaders-flagship'))).toBe(3);
            expect(BotDiscounts.plannedDiscount(player, inHand(player, 'gozanti-assault-carrier'))).toBe(2);
            expect(BotDiscounts.plannedDiscount(player, inHand(player, 'imperial-dark-trooper'))).toBe(1);
            expect(BotDiscounts.plannedDiscount(player, inHand(player, 'cunning-ploy'))).toBe(0);

            // a unit whose attacks save resources is worth more than its power and HP say, in play and in hand
            expect(BotDiscounts.engineWorth(context.gnkPowerDroid)).toBe(1.5);
            expect(BotDiscounts.engineWorth(inHand(player, 'imperial-dark-trooper'))).toBe(0);

            // so the droid (1 power, 3 HP, cost 2) is worth taking off the table before it attacks: 1.5 more than its stats
            expect(new BotEvaluator().unitWorth(context.gnkPowerDroid)).toBeCloseTo((1 * 1.1) + (3 * 0.9) + (2 * 0.25) + 1.5, 5);

            context.ignoreUnresolvedActionPhasePrompts = true;
        });

        // Game 0eb9e58e, round 4 (position 613): 5 resources, Piett deployed, so the Devastator (10) costs 8 and is three
        // rounds away. The AI player put it down as a resource; the card it misses least is the Interrogation Droid.
        it('keeps the Devastator its deployed leader plays for less, and puts a cheap unit down instead', async function () {
            await contextRef.setupTestAsync({
                // the choice is made in the regroup phase, but keepValue reads only the leader, hand, deck, board and resources
                phase: 'action',
                player1: {
                    leader: { card: piett, deployed: true }, base,
                    hand: ['interrogation-droid', 'gnk-power-droid', 'cunning-ploy', 'moff-gideon#remnant-commander', 'gozanti-assault-carrier', 'devastator#lord-vaders-flagship'],
                    groundArena: ['imperial-dark-trooper'],
                    resources: 5,
                    deck: restOfDeck,
                },
                player2: { leader: piett, base, resources: 5 },
            });
            const { context } = contextRef;

            expect(leastMissed(context.player1Object).internalName).toBe('interrogation-droid');
            context.ignoreUnresolvedActionPhasePrompts = true;
        });

        // Game ca87f3bb, round 2 (position 473): 3 resources, and the GNK Power Droid went down as a resource, as it did
        // in every game. Its attacks are what the deck plays its ships ahead of its resources with.
        it('keeps a GNK Power Droid over another unit of its cost', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    leader: piett, base,
                    hand: ['gnk-power-droid', 'moff-gideon#remnant-commander', 'imperial-dark-trooper', 'b1-security-team', 'gozanti-assault-carrier'],
                    groundArena: ['wat-tambor#warped-warbling'],
                    resources: 3,
                    deck: restOfDeck,
                },
                player2: { leader: piett, base, resources: 3 },
            });
            const { context } = contextRef;
            const player = context.player1Object;
            const knowledge = new DeckKnowledge(player);
            const keep = (name: string) => knowledge.keepValue(inHand(player, name), player.handZone.cards);

            expect(leastMissed(player).internalName).toBe('b1-security-team');
            expect(keep('gnk-power-droid')).toBeGreaterThan(keep('imperial-dark-trooper'));
            context.ignoreUnresolvedActionPhasePrompts = true;
        });

        it('counts a discount set up for the phase as resources its player still has, until it is used', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { leader: piett, base, hand: ['imperial-dark-trooper', 'b1-security-team'], groundArena: ['gnk-power-droid'], resources: 4 },
                player2: { leader: piett, base, resources: 4 },
            });
            const { context } = contextRef;
            const player = context.player1Object;
            expect(BotDiscounts.pendingDiscount(player)).toBe(0);

            context.player1.clickCard(context.gnkPowerDroid);
            context.player1.clickCard(context.p2Base);
            expect(BotDiscounts.pendingDiscount(player)).toBe(1);
            expect(BotDiscounts.pendingDiscount(context.player2Object)).toBe(0);

            context.player2.passAction();
            context.player1.clickCard(context.imperialDarkTrooper);
            expect(BotDiscounts.pendingDiscount(player)).toBe(0);

            context.ignoreUnresolvedActionPhasePrompts = true;
        });

        // Game 382208b7, round 1 (position 518): GNK Power Droid in hand, 2 resources, and the opponent's own droid
        // already out. The AI player took the initiative instead and never played a GNK Power Droid in three games.
        it('plays its GNK Power Droid rather than take the initiative on an empty board', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                // the opponent, who has the initiative, plays their own droid first, as in the game
                player1: {
                    leader: piett, base,
                    hand: ['gnk-power-droid', 'cunning-ploy', 'surveillance-cruiser', 'craving-power'],
                    resources: ['interrogation-droid', 'wat-tambor#warped-warbling'],
                    deck: ['gnk-power-droid', 'gozanti-assault-carrier', 'imperial-dark-trooper', 'the-invisible-hand#confederate-might', 'surveillance-cruiser', ...restOfDeck],
                    hasInitiative: true,
                },
                player2: {
                    leader: piett, base,
                    hand: ['gnk-power-droid', 'hold-for-questioning', 'moff-gideon#remnant-commander', 'gozanti-assault-carrier'],
                    resources: ['gozanti-assault-carrier', 'mc30-assault-frigate'],
                    deck: ['cunning-ploy', 'craving-power', 'hold-for-questioning', 'mc30-assault-frigate', 'devastator#lord-vaders-flagship', ...restOfDeck],
                },
            });
            const { context } = contextRef;
            const bot = context.player2Object;
            context.player1.clickCard(inHand(context.player1Object, 'gnk-power-droid'));
            expect(context.player2).toBeActivePlayer();
            expect(context.player1Object.readyResourceCount).toBe(0);

            const command = await new BotBrain(BotDifficulty.Hard).chooseCommandAsync(context.game, bot, tools);

            expect(command).toEqual(['cardClicked', inHand(bot, 'gnk-power-droid').uuid]);
            context.ignoreUnresolvedActionPhasePrompts = true;
        });

        it('values acting first in the next round by what the first attack would take off the table', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { groundArena: ['battlefield-marine'], spaceArena: ['green-squadron-awing'] },
                player2: { groundArena: ['battlefield-marine'] },
            });
            const { context } = contextRef;
            const evaluator = new BotEvaluator();

            // two units that defeat each other (3 power, 3 HP): whoever attacks first keeps theirs
            const contested = evaluator.initiativeWorth(context.game);
            expect(contested).toBeCloseTo(0.5 + (0.35 * 3), 5);

            expect(contested).toBeLessThanOrEqual(2);

            context.ignoreUnresolvedActionPhasePrompts = true;
        });

        it('values acting first in the next round at little when no first attack would defeat anything', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { groundArena: ['battlefield-marine'], spaceArena: ['cartel-spacer'] },
                player2: { spaceArena: ['cartel-spacer'] },
            });
            const { context } = contextRef;

            // the marine has nothing to attack but the base, and neither Cartel Spacer (2 power, 3 HP) defeats the other
            expect(new BotEvaluator().initiativeWorth(context.game)).toBe(0.5);

            context.ignoreUnresolvedActionPhasePrompts = true;
        });

        // Game 0eb9e58e, round 5 (position 616): Cunning Ploy showed Craving Power and Gozanti Assault Carrier, both 5.
        // The AI player discarded the ship; the upgrade then took its next unit off with the 8 power of the Invincible.
        it('takes the card that removes a unit from a hand it is shown, before a unit of the same cost', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    leader: piett, base,
                    hand: ['cunning-ploy', 'gnk-power-droid'],
                    groundArena: ['imperial-dark-trooper'],
                    resources: 6,
                    deck: restOfDeck,
                },
                player2: {
                    leader: piett, base,
                    hand: ['gozanti-assault-carrier', 'craving-power'],
                    spaceArena: ['invincible#naval-adversary'],
                    resources: 6,
                    deck: restOfDeck,
                },
            });
            const { context } = contextRef;
            const bot = context.player1Object;

            context.player1.clickCard(context.cunningPloy);
            expect(context.player1).toHavePrompt('Discard a card. If you do, that player draws a card.');

            const command = new BotBrain(BotDifficulty.Hard, () => 0.5).chooseCommand(context.game, bot);
            expect(command.slice(0, 2)).toEqual(['menuButton', context.cravingPower.uuid]);

            context.ignoreUnresolvedActionPhasePrompts = true;
        });

        // Game 382208b7, round 4 (position 530): 5 resources, Piett ready, Gozanti Assault Carrier (5) in hand. The AI
        // player paid 5 for it, and again for an MC30 in game 0eb9e58e (position 629): a ready leader counted for 0.5,
        // more than the resource his action saves, so the ship at its full price scored higher.
        it('scores a Capital Ship played with Piett above the same ship at its full price', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { leader: piett, base, hand: ['surveillance-cruiser', 'cunning-ploy'], resources: 4, deck: restOfDeck },
                player2: { leader: piett, base, resources: 4, deck: restOfDeck },
            });
            const { context } = contextRef;
            const bot = context.player1Object;
            const cruiser = inHand(bot, 'surveillance-cruiser');

            const sandbox = await BotSandbox.createAsync(tools, context.game, bot, Math.random);
            const copy = sandbox.game;
            const botInCopy = copy.getPlayerById(bot.id);
            const click = (card: any) => sandbox.apply(bot.id, ['cardClicked', sandbox.simUuidOf(card.uuid)] as any);
            const evaluator = new BotEvaluator();
            const start = sandbox.mark();

            click(cruiser);
            expect(botInCopy.getArenaUnits().length).toBe(1);
            expect(botInCopy.readyResourceCount).toBe(0);
            const atFullPrice = evaluator.evaluate(copy, botInCopy);
            expect(sandbox.rewind(start)).toBeTrue();

            click(context.p1Leader);
            click(cruiser);
            expect(botInCopy.getArenaUnits().length).toBe(1);
            expect(botInCopy.readyResourceCount).toBe(1);
            expect(evaluator.evaluate(copy, botInCopy)).toBeGreaterThan(atFullPrice);

            context.ignoreUnresolvedActionPhasePrompts = true;
        });
    });
});
