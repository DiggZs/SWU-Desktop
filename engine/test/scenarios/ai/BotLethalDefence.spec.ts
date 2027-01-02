import { BotBrain, BotDifficulty } from '../../../server/gamenode/ai/BotBrain';
import { BotSandbox } from '../../../server/gamenode/ai/BotSandbox';
import type { ISimulationTools } from '../../../server/gamenode/ai/BotSandbox';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const GameStateBuilder = require('../../helpers/GameStateBuilder.js');

// The AI player one attack away from losing, in a position from a real game (Kylo Ren against C-3PO, round 6).
describe('AI player facing lethal', function () {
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

        /** Both leaders were deployed and defeated earlier in the game: neither may deploy again. */
        const spendDeploys = (context: any) => {
            for (const player of [context.player1Object, context.player2Object]) {
                const leader = player.getAllDeckLeaders()[0];
                leader.getActionAbilities().find((ability: any) => String(ability.getTitle()).startsWith('Deploy')).limit.increment(player);
            }
        };

        /**
         * Round 6: the AI player's base has 1 HP left. Moff Gideon is the opponent's only ready unit; C-3PO's leader
         * action (1 resource, and the AI player controls the exhausted Ahsoka) can exhaust him, and nothing else can.
         */
        const setUpGideonBoardAsync = async () => {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    leader: 'kylo-ren#supreme-leader',
                    base: { card: 'shadowlands', damage: 4 },
                    hand: ['knight-of-ren'],
                    groundArena: [{ card: 'knight-of-ren', exhausted: true, damage: 3 }, 'moff-gideon#remnant-commander'],
                    spaceArena: [{ card: 'vonregs-tie-interceptor#ace-of-the-first-order', exhausted: true, upgrades: ['experience', 'craving-power', 'experience'] }],
                    discard: ['trask-walker', 'mining-guild-trespasser', 'moff-gideon#remnant-commander', 'commander-pyre#golden-menace', 'trask-walker'],
                    deck: ['general-grievous#scourge-of-dathomir', 'devastator#hunting-the-rebellion', 'general-veers#prepared', 'mining-guild-trespasser',
                        'general-grievous#scourge-of-dathomir', 'imperial-dark-trooper', 'thats-a-rock', 'battle-fury', 'imperial-dark-trooper', 'battle-fury'],
                    resources: ['sudden-ferocity', 'arena-reek#fixture-of-ceremony', 'moff-gideon#remnant-commander', 'devastator#hunting-the-rebellion',
                        'arena-reek#fixture-of-ceremony', 'special-forces-tie-fighter', 'commander-pyre#golden-menace'],
                },
                player2: {
                    leader: 'c3po#humancyborg-relations',
                    base: { card: 'tusken-camp', damage: 29 },
                    hand: ['lifetree-caravan', 'cunning-ploy', 'luke-skywalker#overplaying-his-hand'],
                    groundArena: [{ card: 'ahsoka-tano#chasing-whispers', exhausted: true }],
                    spaceArena: [{ card: 'phantom#spectre-shuttle', upgrades: ['experience', 'experience'] }],
                    discard: ['c3po#translation-protocol', 'cunning-ploy', 'breaking-in', 'ive-got-a-bad-feeling'],
                    deck: ['breaking-in', 'mace-windu#dropping-by', 'red-leader#wait-for-my-signal', 'c3po#translation-protocol', 'jod-na-nawood#keeping-secrets',
                        'jyn-erso#take-the-next-chance', 'c3po#translation-protocol', 'jyn-erso#take-the-next-chance', 'vernestra-rwoh#we-should-handle-this-ourselves',
                        'quigon-jinn#unwavering-belief'],
                    resources: [{ card: 'mace-windu#dropping-by', exhausted: true }, { card: 'quigon-jinn#unwavering-belief', exhausted: true },
                        { card: 'liberty#draw-their-fire', exhausted: true }, { card: 'liberty#draw-their-fire', exhausted: true },
                        'luminara-unduli#besieged-general', 'liberty#draw-their-fire', 'breaking-in'],
                    hasInitiative: true,
                },
            });
            spendDeploys(contextRef.context);
        };

        it('keeps the copy\'s spent deploys when it goes back to the start of the action', async function () {
            await setUpGideonBoardAsync();
            const { context } = contextRef;

            const sandbox = await BotSandbox.createAsync(tools, context.game, context.player2Object, Math.random);
            const deploysSpent = () => sandbox.game.getPlayers().map((player: any) => player.getAllDeckLeaders()[0].getSummary(player).epicDeployActionSpent);
            expect(deploysSpent()).toEqual([true, true]);

            // the copy took the snapshot of this timepoint before it was told of the deploys: going back must not undo that
            const mark = sandbox.mark();
            expect(sandbox.rewind(mark)).toBeTrue();
            expect(deploysSpent()).toEqual([true, true]);

            // C-3PO's only action left is to exhaust a unit, which goes straight to its targets
            const me = sandbox.me as any;
            sandbox.game.cardClicked(me.id, me.getAllDeckLeaders()[0].uuid);
            sandbox.game.continue();
            expect(me.promptState.buttons.map((button: any) => button.text)).toEqual(['Cancel']);
        });

        it('exhausts the unit that would win the game for the opponent', async function () {
            await setUpGideonBoardAsync();
            const { context } = contextRef;

            const brain = new BotBrain(BotDifficulty.Hard);
            const actionNumber = context.game.actionNumber;
            for (let i = 0; i < 6 && context.game.actionNumber === actionNumber && !context.game.isEnded; i++) {
                const command = await brain.chooseCommandAsync(context.game, context.player2Object, tools) as string[] | null;
                if (!command) {
                    break;
                }
                const [name, ...args] = command;
                context.game[name](context.player2Object.id, ...args);
                context.game.continue();
            }

            const moffGideon = context.player1.findCardsByName('moff-gideon#remnant-commander').find((card: any) => card.zoneName === 'groundArena');
            expect(moffGideon.exhausted).toBeTrue();
            context.ignoreUnresolvedActionPhasePrompts = true;
        });

        /**
         * Round 10 of the same match-up (Mace Windu this time): the opponent holds the initiative and has not taken it
         * yet. Next round their Mining Guild Trespasser (5 power, space) is ready again and the AI player has no Sentinel
         * in space, and 1 HP left on its base: 3 even after Mace Windu's attack with Restore 2. Whoever goes first next
         * round decides the game, so the initiative must be taken now, before the opponent takes it.
         */
        const setUpInitiativeBoardAsync = async () => {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    leader: 'kylo-ren#supreme-leader',
                    base: { card: 'shadowlands', damage: 22 },
                    hand: ['general-grievous#scourge-of-dathomir', 'knight-of-ren', 'general-veers#prepared'],
                    spaceArena: [{ card: 'mining-guild-trespasser', exhausted: true }],
                    discard: ['devastator#hunting-the-rebellion', 'arena-reek#fixture-of-ceremony', 'arena-reek#fixture-of-ceremony', 'wookiee-rangers', 'battle-fury',
                        'battle-fury', 'moff-gideon#remnant-commander', 'thats-a-rock', 'craving-power', 'sudden-ferocity', 'general-veers#prepared', 'battle-fury', 'thats-a-rock'],
                    deck: ['mining-guild-trespasser', 'vonregs-tie-interceptor#ace-of-the-first-order', 'commander-pyre#golden-menace', 'kylos-tie-silencer#follow-my-lead',
                        'fn-trooper-corps', 'kylos-tie-silencer#follow-my-lead', 'mining-guild-trespasser', 'kylos-tie-silencer#follow-my-lead',
                        'vonregs-tie-interceptor#ace-of-the-first-order', 'vonregs-tie-interceptor#ace-of-the-first-order'],
                    // spent on most of their round already: nothing they could hold that deals damage to a base when played
                    // (Mining Guild Trespasser, General Grievous) can still be paid for, so taking the initiative is right
                    // whatever is in their hand
                    resources: [{ card: 'commander-pyre#golden-menace', exhausted: true }, { card: 'fn-trooper-corps', exhausted: true },
                        { card: 'sudden-ferocity', exhausted: true }, { card: 'imperial-dark-trooper', exhausted: true },
                        { card: 'imperial-dark-trooper', exhausted: true }, 'trask-walker', 'devastator#hunting-the-rebellion', 'knight-of-ren', 'trask-walker'],
                    hasInitiative: true,
                },
                player2: {
                    leader: 'mace-windu#here-with-backup',
                    base: { card: 'freetown', damage: 29 },
                    hand: ['quigon-jinn#influencing-chance', 'sandcrawler-sales-team', 'c3po#impulse-buy', 'lifetree-caravan', 'mace-windu#dropping-by'],
                    groundArena: ['ahsoka-tano#chasing-whispers', 'mon-mothma#truth-is-an-abyss', { card: 'jod-na-nawood#keeping-secrets', exhausted: true }],
                    spaceArena: [{ card: 'phantom#spectre-shuttle', exhausted: true, damage: 1 }],
                    discard: ['liberty#draw-their-fire', 'luke-skywalker#overplaying-his-hand', 'c3po#translation-protocol', 'breaking-in', 'red-leader#wait-for-my-signal',
                        'ive-got-a-bad-feeling', 'jod-na-nawood#keeping-secrets', 'ive-got-a-bad-feeling'],
                    deck: ['jyn-erso#take-the-next-chance', 'mon-mothma#truth-is-an-abyss', 'cunning-ploy', 'shoot-first', 'liberty#draw-their-fire',
                        'quigon-jinn#unwavering-belief', 'quigon-jinn#unwavering-belief', 'vernestra-rwoh#we-should-handle-this-ourselves', 'sandcrawler-sales-team',
                        'luminara-unduli#besieged-general'],
                    resources: [{ card: 'liberty#draw-their-fire', exhausted: true }, { card: 'luke-skywalker#overplaying-his-hand', exhausted: true },
                        { card: 'vernestra-rwoh#we-should-handle-this-ourselves', exhausted: true }, { card: 'shoot-first', exhausted: true },
                        { card: 'breaking-in', exhausted: true }, { card: 'red-leader#wait-for-my-signal', exhausted: true },
                        { card: 'c3po#translation-protocol', exhausted: true }, 'lifetree-caravan'],
                },
            });
            const { context } = contextRef;
            spendDeploys(context);

            // the opponent's action: General Veers, who comes in exhausted (and would meet Jod Na Nawood, a Sentinel)
            context.player1.clickCard(context.player1.findCardsByName('general-veers#prepared').find((card: any) => card.zoneName === 'hand'));
        };

        for (const difficulty of [BotDifficulty.Normal, BotDifficulty.Hard]) {
            it(`takes the initiative when the opponent's first attack of next round would win (${difficulty})`, async function () {
                await setUpInitiativeBoardAsync();
                const { context } = contextRef;
                expect(context.player2).toBeActivePlayer();

                const brain = new BotBrain(difficulty);
                const command = await brain.chooseCommandAsync(context.game, context.player2Object, tools) as string[] | null;
                const [name, ...args] = command;
                context.game[name](context.player2Object.id, ...args);
                context.game.continue();

                expect(context.game.isInitiativeClaimed).toBeTrue();
                expect(context.game.initiativePlayer).toBe(context.player2Object);
                context.ignoreUnresolvedActionPhasePrompts = true;
            });
        }

        /**
         * Round 8 of a game: the opponent's Mining Guild Trespasser (8 power once Kylo Ren gives it a third Experience
         * token) can defeat the AI player's base (8 HP left) with the first attack of next round, and nothing in the AI
         * player's hand can stop it. Only taking the initiative now keeps the AI player in the game, and lets it open next
         * round with Mace Windu (and its leader's Restore) instead.
         */
        const setUpRoundEightBoardAsync = async () => {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    leader: 'kylo-ren#supreme-leader',
                    base: { card: 'shadowlands', damage: 19 },
                    hand: ['imperial-dark-trooper', 'thats-a-rock'],
                    spaceArena: [{ card: 'mining-guild-trespasser', exhausted: true, upgrades: ['experience', 'experience'] },
                        { card: 'kylos-tie-silencer#follow-my-lead', exhausted: true }],
                    discard: ['commander-pyre#golden-menace', 'knight-of-ren', 'devastator#hunting-the-rebellion', 'wookiee-rangers', 'thats-a-rock',
                        'fn-trooper-corps', 'special-forces-tie-fighter', 'arena-reek#fixture-of-ceremony'],
                    deck: ['mining-guild-trespasser', 'vonregs-tie-interceptor#ace-of-the-first-order', 'general-veers#prepared', 'knight-of-ren',
                        'battle-fury', 'craving-power', 'moff-gideon#remnant-commander', 'trask-walker'],
                    resources: [{ card: 'commander-pyre#golden-menace', exhausted: true }, { card: 'fn-trooper-corps', exhausted: true },
                        { card: 'sudden-ferocity', exhausted: true }, { card: 'imperial-dark-trooper', exhausted: true },
                        { card: 'trask-walker', exhausted: true }, { card: 'knight-of-ren', exhausted: true },
                        { card: 'general-grievous#scourge-of-dathomir', exhausted: true }, { card: 'battle-fury', exhausted: true }],
                    hasInitiative: true,
                },
                player2: {
                    leader: { card: 'mace-windu#here-with-backup', exhausted: true },
                    base: { card: 'freetown', damage: 22 },
                    hand: ['c3po#impulse-buy', 'breaking-in', 'jod-na-nawood#keeping-secrets'],
                    groundArena: [{ card: 'princess-leia#calculated-distraction', exhausted: true, upgrades: ['experience'] },
                        { card: 'mace-windu#dropping-by', exhausted: true, damage: 2, upgrades: ['experience'] }, 'lifetree-caravan'],
                    spaceArena: ['phantom#spectre-shuttle'],
                    discard: ['sandcrawler-sales-team', 'shoot-first', 'jod-na-nawood#keeping-secrets', 'quigon-jinn#influencing-chance', 'cunning-ploy',
                        'red-leader#wait-for-my-signal', 'shoot-first'],
                    deck: ['breaking-in', 'phantom#spectre-shuttle', 'liberty#draw-their-fire', 'mon-mothma#truth-is-an-abyss', 'ahsoka-tano#chasing-whispers',
                        'sandcrawler-sales-team', 'luminara-unduli#besieged-general', 'quigon-jinn#unwavering-belief'],
                    resources: [{ card: 'liberty#draw-their-fire', exhausted: true }, { card: 'luke-skywalker#overplaying-his-hand', exhausted: true },
                        { card: 'vernestra-rwoh#we-should-handle-this-ourselves', exhausted: true }, { card: 'ive-got-a-bad-feeling', exhausted: true },
                        { card: 'c3po#translation-protocol', exhausted: true }, { card: 'mon-mothma#truth-is-an-abyss', exhausted: true },
                        { card: 'ahsoka-tano#chasing-whispers', exhausted: true }, 'lifetree-caravan'],
                },
            });
            const { context } = contextRef;
            spendDeploys(context);

            // the opponent's action: Kylo Ren gives the Trespasser its third Experience token
            context.player1.clickCard(context.p1Leader);
            context.player1.clickCard(context.player1.findCardsByName('mining-guild-trespasser').find((card: any) => card.zoneName === 'spaceArena'));
            context.player1.clickCard(context.player1.findCardsByName('imperial-dark-trooper').find((card: any) => card.zoneName === 'hand'));
        };

        for (const difficulty of [BotDifficulty.Normal, BotDifficulty.Hard]) {
            it(`takes the initiative rather than play a card when the opponent's first attack of next round would win (${difficulty})`, async function () {
                await setUpRoundEightBoardAsync();
                const { context } = contextRef;
                expect(context.player2).toBeActivePlayer();
                expect(context.player1.findCardsByName('mining-guild-trespasser').find((card: any) => card.zoneName === 'spaceArena')
                    .getPower()).toBe(8);

                const brain = new BotBrain(difficulty);
                const command = await brain.chooseCommandAsync(context.game, context.player2Object, tools) as string[] | null;
                const [name, ...args] = command;
                context.game[name](context.player2Object.id, ...args);
                context.game.continue();

                expect(context.game.isInitiativeClaimed).toBeTrue();
                expect(context.game.initiativePlayer).toBe(context.player2Object);
                context.ignoreUnresolvedActionPhasePrompts = true;
            });
        }
    });
});
