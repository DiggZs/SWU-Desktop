import { BotBrain, BotDifficulty } from '../../../server/gamenode/ai/BotBrain';
import type { ISimulationTools } from '../../../server/gamenode/ai/BotSandbox';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const GameStateBuilder = require('../../helpers/GameStateBuilder.js');

// The Twin Suns bases have an Epic Action that does something for each friendly leader unit (Dooku's Palace,
// Executioner's Arena, First Battle Memorial, Sundari Palace). With both its leaders deployed, the AI player uses the
// action in the course of its round when it has something to show for it.
describe('AI player with a Twin Suns base', function () {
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

        const setup = (base: string, own: Record<string, unknown> = {}) => ({
            phase: 'action',
            format: 'twinSuns',
            player1: {
                leader: { card: 'luke-skywalker#faithful-friend', deployed: true },
                secondLeader: { card: 'saw-gerrera#bring-down-the-empire', deployed: true },
                base,
                hand: ['wampa', 'battlefield-marine', 'consular-security-force'],
                groundArena: ['pyke-sentinel'],
                resources: 5,
                deck: ['pyke-sentinel', 'daring-raid', 'echo-base-defender', 'moment-of-peace', 'wampa', 'wampa'],
                hasInitiative: true,
                ...own,
            },
            player2: {
                leader: 'darth-vader#dark-lord-of-the-sith',
                secondLeader: 'grand-inquisitor#hunting-the-jedi',
                base: 'administrators-tower',
                hand: ['vanquish'],
                groundArena: ['battlefield-marine', 'death-star-stormtrooper'],
                spaceArena: ['tieln-fighter'],
                resources: 3,
                deck: ['consular-security-force', 'superlaser-technician', 'tie-advanced', 'wampa'],
            },
            player3: {
                leader: 'sabine-wren#galvanized-revolutionary',
                secondLeader: 'hera-syndulla#spectre-two',
                base: 'echo-base',
                hand: ['surprise-strike'],
                groundArena: ['wampa'],
                resources: 3,
                deck: ['alliance-xwing', 'cartel-spacer', 'waylay', 'wampa'],
            },
            player4: {
                leader: 'iden-versio#inferno-squad-commander',
                secondLeader: 'grand-moff-tarkin#oversector-governor',
                base: 'capital-city',
                hand: ['open-fire'],
                spaceArena: ['cartel-spacer'],
                resources: 3,
                deck: ['tieln-fighter', 'first-legion-snowtrooper', 'maximum-firepower', 'wampa'],
            },
        });

        /**
         * Plays the round until the AI player in the first seat has passed: it looks ahead at `level`, the others play by
         * rule of thumb. Returns the cards it clicked while its base's Epic Action was being resolved.
         */
        const playRoundAsync = async (context: any, level: BotDifficulty) => {
            const game = context.game;
            const bot = context.player1Object;
            const brains = new Map<any, BotBrain>(game.getPlayers().map((player: any) =>
                [player, player === bot ? new BotBrain(level, () => 0.5) : new BotBrain(BotDifficulty.Normal, () => 0.5, { search: false })]));
            const chosenForBase: any[] = [];

            for (let commands = 0; commands < 150 && game.currentPhase === 'action' && !game.isEnded && !bot.passedActionPhase; commands++) {
                const actor = game.getPlayers().find((player: any) => BotBrain.needsToAct(game, player));
                if (!actor) {
                    break;
                }
                const brain = brains.get(actor);
                const command = (actor === bot ? await brain.chooseCommandAsync(game, actor, tools) : brain.chooseCommand(game, actor)) as string[] | null;
                if (!command) {
                    break;
                }
                const [name, ...args] = command;
                if (actor === bot && name === 'cardClicked' && actor.promptState.promptTitle === bot.base.title) {
                    chosenForBase.push(game.allCards.find((card: any) => card.uuid === args[0]));
                }
                game[name](actor.id, ...args);
                game.continue();
            }
            context.ignoreUnresolvedActionPhasePrompts = true;
            return chosenForBase;
        };

        for (const level of [BotDifficulty.Normal, BotDifficulty.Hard]) {
            it(`deals the damage of Executioner's Arena to enemy units (${level})`, async function () {
                await contextRef.setupTestAsync(setup('executioners-arena'));
                const { context } = contextRef;

                const chosen = await playRoundAsync(context, level);

                expect(context.p1Base.epicActionSpent).toBeTrue();
                expect(chosen.length).toBe(2);
                expect(chosen.every((card) => card.controller !== context.player1Object)).toBeTrue();
            });
        }

        it('gives the Experience tokens of First Battle Memorial to its own units', async function () {
            await contextRef.setupTestAsync(setup('first-battle-memorial'));
            const { context } = contextRef;

            const chosen = await playRoundAsync(context, BotDifficulty.Normal);

            expect(context.p1Base.epicActionSpent).toBeTrue();
            expect(chosen.length).toBe(2);
            expect(chosen.every((card) => card.controller === context.player1Object)).toBeTrue();
        });

        it('plays a unit for 2 resources less with Dooku\'s Palace', async function () {
            await contextRef.setupTestAsync(setup('dookus-palace'));
            const { context } = contextRef;

            const chosen = await playRoundAsync(context, BotDifficulty.Normal);

            expect(context.p1Base.epicActionSpent).toBeTrue();
            expect(chosen.length).toBe(1);
            expect(chosen[0].zoneName).toBe('groundArena');
            expect(chosen[0].controller).toBe(context.player1Object);
        });

        // Sundari Palace lends resources: a card of the hand becomes a ready resource, and a resource is defeated at the
        // regroup phase. That is worth it only when the resource buys something this round.
        it('resources a card with Sundari Palace to play a unit it could not pay for', async function () {
            await contextRef.setupTestAsync(setup('sundari-palace', { hand: ['wampa', 'battlefield-marine'], resources: 3, groundArena: [] }));
            const { context } = contextRef;

            const chosen = await playRoundAsync(context, BotDifficulty.Hard);

            expect(context.p1Base.epicActionSpent).toBeTrue();
            expect(chosen.map((card) => `${card.internalName} of ${card.owner.name}, ${card.zoneName}`)).toEqual([`battlefield-marine of ${context.player1Object.name}, resource`]);
            expect(context.player1Object.getArenaUnits().map((unit: any) => unit.internalName)).toContain('wampa');
        });
    });
});
