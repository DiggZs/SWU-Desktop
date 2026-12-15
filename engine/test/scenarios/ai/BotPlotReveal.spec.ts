import { BotBrain, BotDifficulty } from '../../../server/gamenode/ai/BotBrain';
import type { ISimulationTools } from '../../../server/gamenode/ai/BotSandbox';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const GameStateBuilder = require('../../helpers/GameStateBuilder.js');

// A player who deploys a leader with Plot cards among their resources is first asked which of them to reveal: only a
// revealed card can then be played. The AI player's look ahead could not get past that prompt and so never offered the
// deploy at all. Game 63c5a323: FN Trooper Corps was a resource from the start, and Kylo Ren stayed on his base for
// the whole game (round 5: three passes with resources ready, an empty hand and a base going down).
describe('AI player with Plot cards among its resources', function () {
    integration(function (contextRef) {
        let tools: ISimulationTools;

        beforeAll(function () {
            const builder = new GameStateBuilder();
            tools = { builder, cardDataGetter: builder.cardDataGetter };
        });

        /** Both players' prompts are answered by rule of thumb until the action is over. */
        const answerPrompts = (context: any) => {
            const brains = new Map<any, BotBrain>([
                [context.player1Object, new BotBrain(BotDifficulty.Hard, () => 0.5, { search: false })],
                [context.player2Object, new BotBrain(BotDifficulty.Normal, () => 0.5, { search: false })],
            ]);
            for (let i = 0; i < 16 && !context.game.isEnded; i++) {
                const player = [...brains.keys()].find((candidate) => BotBrain.needsToAct(context.game, candidate) && candidate.promptState.promptType !== 'actionWindow');
                if (!player) {
                    break;
                }
                const [name, ...args] = brains.get(player).chooseCommand(context.game, player) as string[];
                context.game[name](player.id, ...args);
                context.game.continue();
            }
        };

        /** Player 1 deploys Iden Versio with these resources, and the rules of thumb answer what follows. */
        const idenVersioDeploys = async (resources: any[]) => {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { leader: 'iden-versio#inferno-squad-commander', resources, deck: ['pyke-sentinel', 'moisture-farmer'] },
            });
            const { context } = contextRef;
            context.player1.clickCard(context.idenVersio);
            context.player1.clickPrompt('Deploy Iden Versio');
            expect(context.player1).toHavePrompt('Reveal Cards for Plot');
            answerPrompts(context);
            return context;
        };

        it('reveals a Plot card its ready resources pay for, and plays it', async function () {
            const context = await idenVersioDeploys(['dogmatic-shock-squad', 'wampa', 'wampa', 'wampa', 'wampa', 'wampa']);
            expect(context.idenVersio.deployed).toBeTrue();
            expect(context.dogmaticShockSquad).toBeInZone('groundArena');
            expect(context.player2).toBeActivePlayer();
        });

        it('reveals none it cannot pay for', async function () {
            const context = await idenVersioDeploys([
                'dogmatic-shock-squad', 'wampa', 'wampa',
                { card: 'wampa', exhausted: true }, { card: 'wampa', exhausted: true }, { card: 'wampa', exhausted: true },
            ]);
            expect(context.idenVersio.deployed).toBeTrue();
            expect(context.dogmaticShockSquad).toBeInZone('resource');
            expect(context.getChatLogs(8).join('\n')).not.toContain('reveals');
            expect(context.player2).toBeActivePlayer();
        });

        it('of two, reveals only the one it has the resources for', async function () {
            const context = await idenVersioDeploys(['dogmatic-shock-squad', 'cad-bane#impressed-now', 'wampa', 'wampa', 'wampa', 'wampa', 'wampa']);
            expect(context.dogmaticShockSquad).toBeInZone('groundArena');
            expect(context.cadBane).toBeInZone('resource');
            const log = context.getChatLogs(12).join('\n');
            expect(log).toContain('reveals Dogmatic Shock Squad to play using Plot');
            expect(log).not.toContain('Cad Bane');
            expect(context.player2).toBeActivePlayer();
        });

        // Game 63c5a323, round 5, after Hunter defeated Knight of Ren: an empty hand, 3 of 6 resources ready (FN Trooper
        // Corps, which costs 5, among them), and a discard pile for Kylo Ren's When Deployed to take a unit from.
        it('still looks at deploying its leader, and deploys it', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    leader: 'kylo-ren#supreme-leader',
                    base: { card: 'shadowlands', damage: 10 },
                    hand: [],
                    resources: [
                        'kylos-tie-silencer#follow-my-lead', 'fn-trooper-corps', 'general-grievous#scourge-of-dathomir',
                        { card: 'battle-fury', exhausted: true }, { card: 'arena-reek#fixture-of-ceremony', exhausted: true }, { card: 'imperial-dark-trooper', exhausted: true },
                    ],
                    discard: [
                        'imperial-dark-trooper', 'kylos-tie-silencer#follow-my-lead', 'fn-trooper-corps', 'thats-a-rock',
                        'special-forces-tie-fighter', 'sudden-ferocity', 'knight-of-ren', 'imperial-dark-trooper',
                    ],
                    deck: ['mining-guild-trespasser', 'craving-power', 'moff-gideon#remnant-commander', 'arena-reek#fixture-of-ceremony', 'battle-fury', 'commander-pyre#golden-menace'],
                },
                player2: {
                    leader: 'mace-windu#here-with-backup',
                    base: 'kachirho',
                    hand: ['luminara-unduli#besieged-general', 'overgrowth', 'mina-bonteri#stop-this-war'],
                    resources: { readyCount: 0, exhaustedCount: 6 },
                    groundArena: [
                        { card: 'huyang#your-aptitude-falls-short', damage: 1 },
                        'yoda#a-disturbing-puzzle',
                        'quigon-jinn#well-handle-this',
                        { card: 'hunter#everyone-get-to-cover', exhausted: true },
                    ],
                    deck: ['kelleran-beq#the-sabered-hand', 'captain-typho#all-necessary-precautions', 'yaddle#a-chance-to-make-things-right', 'captain-rex#staunch-advocate', 'latts-razzi#deadly-whipmaster', 'blue-leader#scarif-air-support'],
                },
            });
            const { context } = contextRef;
            const game = context.game;
            const bot = context.player1Object;
            const kyloRen = context.p1Leader as any;
            const resourcedCorps = bot.resourceZone.cards.find((card: any) => card.internalName === 'fn-trooper-corps');

            const brain = new BotBrain(BotDifficulty.Hard);
            const first = await brain.chooseCommandAsync(game, bot, tools) as string[];
            let command = first;
            for (let answers = 0; answers < 10; answers++) {
                const [name, ...args] = command;
                game[name](bot.id, ...args);
                game.continue();
                if (!BotBrain.needsToAct(game, bot) || bot.promptState.promptType === 'actionWindow') {
                    break;
                }
                command = await brain.chooseCommandAsync(game, bot, tools) as string[];
            }
            context.ignoreUnresolvedActionPhasePrompts = true;

            expect(first.slice(0, 2)).toEqual(['cardClicked', kyloRen.uuid]);
            expect(kyloRen.deployed).toBeTrue();
            expect(resourcedCorps).toBeInZone('resource');
            // (his When Deployed took a unit back from the discard pile)
            expect(bot.handZone.cards.length).toBe(1);
        });
    });
});
