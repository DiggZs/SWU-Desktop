import { BotBrain, BotDifficulty } from '../../../server/gamenode/ai/BotBrain';
import { BotSandbox } from '../../../server/gamenode/ai/BotSandbox';
import type { ISimulationTools } from '../../../server/gamenode/ai/BotSandbox';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const GameStateBuilder = require('../../helpers/GameStateBuilder.js');

// A card that may be played from the discard pile for the rest of the phase (Kylo's TIE Silencer, discarded from hand)
// is as good as a card in hand until the phase ends: the AI player discards it to a cost rather than a card it can only
// play from hand, and then plays it from the discard pile.
describe('AI player and cards it may play from its discard pile', function () {
    integration(function (contextRef) {
        let tools: ISimulationTools;
        let savedBudget: string | undefined;
        let savedDepth: string | undefined;

        beforeAll(function () {
            const builder = new GameStateBuilder();
            tools = { builder, cardDataGetter: builder.cardDataGetter };

            // a fixed depth, so that the specs do not depend on the machine
            savedBudget = process.env.BOT_SEARCH_STEPS;
            savedDepth = process.env.BOT_SEARCH_DEPTH;
            process.env.BOT_SEARCH_STEPS = '10000';
            process.env.BOT_SEARCH_DEPTH = '2';
        });

        afterAll(function () {
            if (savedBudget === undefined) {
                delete process.env.BOT_SEARCH_STEPS;
            } else {
                process.env.BOT_SEARCH_STEPS = savedBudget;
            }
            if (savedDepth === undefined) {
                delete process.env.BOT_SEARCH_DEPTH;
            } else {
                process.env.BOT_SEARCH_DEPTH = savedDepth;
            }
        });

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

        // player1 + player2 are one team (player2 is the AI player, with Kylo Ren), player3 + player4 the other
        const setup = (player2: Record<string, any>) => ({
            phase: 'action',
            gameMode: 'doubles',
            player1: { leader: 'luke-skywalker#faithful-friend', base: 'kestro-city', hand: [], resources: 0, hasInitiative: true },
            player2: {
                leader: 'kylo-ren#supreme-leader',
                base: 'administrators-tower',
                resources: 4,
                deck: ['tieln-fighter', 'death-star-stormtrooper', 'cell-block-guard', 'first-legion-snowtrooper'],
                ...player2,
            },
            player3: { leader: 'sabine-wren#galvanized-revolutionary', base: 'echo-base', hand: [], resources: 0, groundArena: ['battlefield-marine'] },
            player4: { leader: 'hera-syndulla#spectre-two', base: 'capital-city', hand: [], resources: 0, spaceArena: ['alliance-xwing'] },
        });

        const names = (cards: readonly { internalName: string }[]) => cards.map((card) => card.internalName).sort();

        /** Player2 (the AI player) starts Kylo Ren's ability and leaves its prompts to `brain`. */
        const useKyloRenAsync = async (context: any, brain: BotBrain) => {
            context.player1.clickPrompt('Teammate Acts');
            expect(context.player2).toBeActivePlayer();
            context.player2.clickCard(context.p2Leader);
            return await playActionAsync(context, brain, context.player2Object);
        };

        it('discards Kylo\'s TIE Silencer to Kylo Ren\'s ability rather than a card it can only play from hand', async function () {
            await contextRef.setupTestAsync(setup({
                hand: ['kylos-tie-silencer#follow-my-lead', 'general-veers#blizzard-force-commander'],
                groundArena: ['atst'],
            }));
            const { context } = contextRef;
            context.player2Object.user.isBot = true;

            await useKyloRenAsync(context, new BotBrain(BotDifficulty.Hard, () => 0.5));

            expect(names(context.player2Object.discardZone.cards)).toEqual(['kylos-tie-silencer#follow-my-lead']);
            expect(names(context.player2Object.handZone.cards)).toEqual(['general-veers#blizzard-force-commander']);
            expect(context.atst.hasExperience()).toBeTrue();
        });

        it('keeps Kylo\'s TIE Silencer when it could not pay for it from the discard pile this phase', async function () {
            await contextRef.setupTestAsync(setup({
                hand: ['kylos-tie-silencer#follow-my-lead', 'general-veers#blizzard-force-commander'],
                groundArena: ['atst'],
                resources: 2,
            }));
            const { context } = contextRef;
            context.player2Object.user.isBot = true;

            await useKyloRenAsync(context, new BotBrain(BotDifficulty.Hard, () => 0.5));

            expect(names(context.player2Object.handZone.cards)).toEqual(['kylos-tie-silencer#follow-my-lead']);
        });

        it('plays Kylo\'s TIE Silencer from its discard pile on its next action', async function () {
            await contextRef.setupTestAsync(setup({
                // nothing else to spend the resources on: the other card costs too much, and the AT-ST has attacked
                hand: ['kylos-tie-silencer#follow-my-lead', 'avenger#hunting-star-destroyer'],
                groundArena: [{ card: 'atst', exhausted: true }],
            }));
            const { context } = contextRef;
            context.player2Object.user.isBot = true;

            await useKyloRenAsync(context, new BotBrain(BotDifficulty.Hard, () => 0.5));
            expect(names(context.player2Object.discardZone.cards)).toEqual(['kylos-tie-silencer#follow-my-lead']);
            expect(names(context.player2Object.handZone.cards)).toEqual(['avenger#hunting-star-destroyer']);

            // the other team takes the initiative, which leaves the action with player1, who leaves it to player2
            context.player3.claimInitiative();
            context.player1.clickPrompt('Teammate Acts');
            expect(context.player2).toBeActivePlayer();

            const clicked = await playActionAsync(context, new BotBrain(BotDifficulty.Hard, () => 0.5), context.player2Object);
            expect(clicked[0]).toBe('kylos-tie-silencer#follow-my-lead');
            expect(context.player2.findCardByName('kylos-tie-silencer#follow-my-lead')).toBeInZone('spaceArena', context.player2);
        });

        it('plays Kylo\'s TIE Silencer (Ruthlessly Efficient) from its discard pile: the copy knows it was discarded from hand this phase', async function () {
            await contextRef.setupTestAsync(setup({
                hand: ['kylos-tie-silencer#ruthlessly-efficient', 'avenger#hunting-star-destroyer'],
                groundArena: [{ card: 'atst', exhausted: true }],
            }));
            const { context } = contextRef;
            context.player2Object.user.isBot = true;

            await useKyloRenAsync(context, new BotBrain(BotDifficulty.Hard, () => 0.5));
            expect(names(context.player2Object.discardZone.cards)).toEqual(['kylos-tie-silencer#ruthlessly-efficient']);

            context.player3.claimInitiative();
            context.player1.clickPrompt('Teammate Acts');
            expect(context.player2).toBeActivePlayer();

            // the AI player's copy of the game offers it too: it holds what the game has kept track of this phase
            const sandbox = await BotSandbox.createAsync(tools, context.game, context.player2Object, () => 0.5);
            expect(sandbox).not.toBeNull();
            expect(sandbox.me.promptState.selectableCards.map((card: any) => card.internalName)).toContain('kylos-tie-silencer#ruthlessly-efficient');

            const clicked = await playActionAsync(context, new BotBrain(BotDifficulty.Hard, () => 0.5), context.player2Object);
            expect(clicked[0]).toBe('kylos-tie-silencer#ruthlessly-efficient');
            expect(context.player2.findCardByName('kylos-tie-silencer#ruthlessly-efficient')).toBeInZone('spaceArena', context.player2);
        });
    });
});
