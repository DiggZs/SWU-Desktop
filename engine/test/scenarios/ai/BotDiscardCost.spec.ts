import { BotBrain, BotDifficulty } from '../../../server/gamenode/ai/BotBrain';
import type { ISimulationTools } from '../../../server/gamenode/ai/BotSandbox';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const GameStateBuilder = require('../../helpers/GameStateBuilder.js');

// A card given up from hand as a cost is the one the rest of the hand needs least to use up the resources still ready
// this round. Game 934f8cde, positions 425 to 427 (round 3): with Chancellor Palpatine (3), Rampart (2) and Aurra Sing
// (2) in hand and 4 resources ready, the AI player discarded Aurra Sing to Kylo Ren's ability. Palpatine and Rampart
// cost 5 together, so it played Rampart alone and left 2 resources unspent; without Palpatine the two others use all 4.
describe('AI player giving up a card of its hand as a cost', function () {
    integration(function (contextRef) {
        let tools: ISimulationTools;

        beforeAll(function () {
            const builder = new GameStateBuilder();
            tools = { builder, cardDataGetter: builder.cardDataGetter };
        });

        const setUpAsync = (readyResources: number) => contextRef.setupTestAsync({
            phase: 'action',
            player1: {
                leader: 'kylo-ren#supreme-leader',
                base: { card: 'canto-bight', damage: 2 },
                hand: ['chancellor-palpatine#i-am-the-senate', 'rampart#enjoy-the-exit', 'aurra-sing#patient-and-deadly'],
                groundArena: [{ card: 'knight-of-ren', exhausted: true }],
                spaceArena: [{ card: 'black-sun-patroller', upgrades: ['shield', 'experience'] }],
                discard: ['breaking-in'],
                resources: ['nightbrother#mauls-gauntlet', 'stolen-athauler', 'jar-jar-binks#mesa-propose', 'victor-squadron#in-attack-formation']
                    .map((card, index) => ({ card, exhausted: index >= readyResources })),
                deck: [
                    'cunning-ploy', 'kylos-tie-silencer#follow-my-lead', 'kylos-tie-silencer#follow-my-lead', 'aurra-sing#patient-and-deadly',
                    'general-veers#prepared', 'the-first-legion#vaders-fist', 'black-sun-patroller', 'rampart#enjoy-the-exit',
                    'moff-gideon#remnant-commander', 'craving-power',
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
                    'general-veers#prepared', 'jar-jar-binks#mesa-propose', 'breaking-in', 'kylos-tie-silencer#follow-my-lead', 'black-sun-patroller',
                    'chancellor-palpatine#i-am-the-senate', 'kylos-tie-silencer#follow-my-lead', 'knight-of-ren', 'stolen-athauler', 'cunning-ploy',
                ],
            },
        });

        const inHand = (bot: any, name: string) => (bot.handZone.cards as any[]).find((card) => card.internalName === name);

        // Kylo Ren's ability, up to the card to discard for it
        const useKyloRen = () => {
            const { context } = contextRef;
            const bot = context.player1Object;
            const patroller = (bot.getArenaUnits() as any[]).find((unit) => unit.internalName === 'black-sun-patroller');
            context.player1.clickCard(bot.getAllDeckLeaders()[0]);
            context.player1.clickCard(patroller);
            expect(context.player1).toHavePrompt('Choose a card to discard');
            context.ignoreUnresolvedActionPhasePrompts = true;
        };

        for (const difficulty of [BotDifficulty.Hard, BotDifficulty.Normal]) {
            it(`by rule of thumb (${difficulty}), gives up the card that the rest of its hand can spend its resources without`, async function () {
                await setUpAsync(4);
                const { context } = contextRef;
                const bot = context.player1Object;
                useKyloRen();

                const brain = new BotBrain(difficulty, () => 0.5, { search: false });
                expect(brain.chooseCommand(context.game, bot)).toEqual(['cardClicked', inHand(bot, 'chancellor-palpatine#i-am-the-senate').uuid]);
            });
        }

        // with 3 resources ready, Palpatine alone spends them all: one of the two others goes
        it('keeps the card that uses all its resources by itself', async function () {
            await setUpAsync(3);
            const { context } = contextRef;
            const bot = context.player1Object;
            useKyloRen();

            const brain = new BotBrain(BotDifficulty.Hard, () => 0.5, { search: false });
            const [name, uuid] = brain.chooseCommand(context.game, bot) as string[];
            expect(name).toBe('cardClicked');
            expect(uuid).not.toBe(inHand(bot, 'chancellor-palpatine#i-am-the-senate').uuid);
        });

        // The round as it was played, the AI player looking ahead and its opponent playing by rule of thumb. The card to
        // discard is part of the line it looks ahead along: whenever Kylo Ren's ability is used, both 2-cost units are
        // played with the 4 resources.
        it('looking ahead, spends all four resources on Rampart and Aurra Sing', async function () {
            await setUpAsync(4);
            const { context } = contextRef;
            const game = context.game;
            const bot = context.player1Object;
            const opponent = context.player2Object;

            const brain = new BotBrain(BotDifficulty.Hard);
            const opponentBrain = new BotBrain(BotDifficulty.Normal, () => 0.5, { search: false });
            for (let commands = 0; commands < 80 && game.currentPhase === 'action'; commands++) {
                const botActs = BotBrain.needsToAct(game, bot);
                if (!botActs && !BotBrain.needsToAct(game, opponent)) {
                    break;
                }
                const actor = botActs ? bot : opponent;
                const [name, ...args] = (botActs ? await brain.chooseCommandAsync(game, bot, tools) : opponentBrain.chooseCommand(game, opponent)) as string[];
                game[name](actor.id, ...args);
                game.continue();
            }

            const played = (bot.getArenaUnits() as any[]).map((unit) => unit.internalName);
            expect(played).toContain('rampart#enjoy-the-exit');
            expect(played).toContain('aurra-sing#patient-and-deadly');
            expect(inHand(bot, 'rampart#enjoy-the-exit')).toBeUndefined();
            expect(inHand(bot, 'aurra-sing#patient-and-deadly')).toBeUndefined();

            context.ignoreUnresolvedActionPhasePrompts = true;
        });
    });
});
