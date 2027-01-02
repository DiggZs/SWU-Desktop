import { BotBrain, BotDifficulty } from '../../../server/gamenode/ai/BotBrain';
import type { ISimulationTools } from '../../../server/gamenode/ai/BotSandbox';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const GameStateBuilder = require('../../helpers/GameStateBuilder.js');

// When the opponent wins in reply to whatever the AI player does, every first action scores as the same loss. It used
// to take the one with nothing left to lose, ending its round. It now sets the replies that win aside, takes the
// opponent to make the best of their other replies, and does what leaves it best off after that: the game is only
// lost once the opponent has found the win.
describe('AI player in a position where every action loses to the reply', function () {
    integration(function (contextRef) {
        let tools: ISimulationTools;
        let savedBudget: string | undefined;

        beforeAll(function () {
            const builder = new GameStateBuilder();
            tools = { builder, cardDataGetter: builder.cardDataGetter };

            // Enough for the whole of it. What it has left once the opponent's replies are known goes to telling its own
            // first actions apart, one after another, and the one that sets up the win is not the first looked at. As a
            // time (8 s, then 20 s) this ran out now and then on GitHub's machine, four test workers sharing it and some
            // four times slower than a desktop; as a number of answers played it is the same on every machine.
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

        // Game 84ea60cb, position 94 (round 7, the AI player to act first): its base has 2 HP left, and the opponent's
        // Jyn Erso (7 power) and Sabine Wren (9 power) both have Saboteur, so its Sentinel stops neither. Whatever it
        // does, either of them wins in reply. `opponentBaseDamage` is 20 in that game (7 HP left).
        const setUpAsync = (opponentBaseDamage: number) => contextRef.setupTestAsync({
            phase: 'action',
            player1: {
                leader: { card: 'leia-organa#someone-who-loves-you', deployed: true, damage: 2, upgrades: ['experience', 'experience', 'experience'] },
                base: { card: 'partisan-hideout', damage: 25 },
                hand: ['moral-authority', 'red-leader#wait-for-my-signal', 'ascension-cable', 'kanan-jarrus#spectre-one'],
                groundArena: [
                    { card: 'jyn-erso#take-the-next-chance', upgrades: ['experience'] },
                    { card: 'sabine-wren#i-learned-the-hard-way', upgrades: ['shield', 'moral-authority'] },
                ],
                spaceArena: [{ card: 'red-leader#wait-for-my-signal', upgrades: ['chewbacca#faithful-first-mate'] }],
                resources: [
                    'sabine-wren#i-learned-the-hard-way', 'millennium-falcon#dodging-patrols', 'ascension-cable', 'bravo-squadron-fighter',
                    'mandos-n1-starfighter#faster-than-a-fathier', 'ascension-cable', 'breaking-in', 'emissarys-sheathipede',
                ],
                deck: [
                    'sabines-lightsaber#not-alone', 'jyn-erso#take-the-next-chance', 'han-solo#has-his-moments', 'yellow-aces-bomber',
                    'han-solo#has-his-moments', 'chewbacca#faithful-first-mate', 'chewbacca#faithful-first-mate', 'moral-authority',
                ],
                hasInitiative: true,
            },
            player2: {
                leader: 'leia-organa#someone-who-loves-you',
                base: { card: 'partisan-hideout', damage: opponentBaseDamage },
                hand: ['sabine-wren#spectre-five', 'han-solo#has-his-moments', 'mandos-n1-starfighter#faster-than-a-fathier'],
                groundArena: [
                    { card: 'jyn-erso#take-the-next-chance', upgrades: ['experience', 'ascension-cable', 'experience', 'experience', 'experience'] },
                    {
                        card: 'sabine-wren#i-learned-the-hard-way',
                        upgrades: ['shield', 'moral-authority', 'sabines-lightsaber#not-alone', 'ascension-cable'],
                        capturedUnits: ['blue-leader#scarif-air-support'],
                    },
                ],
                spaceArena: ['red-leader#wait-for-my-signal'],
                discard: ['kanan-jarrus#spectre-one'],
                resources: [
                    'bravo-squadron-fighter', 'sabines-lightsaber#not-alone', 'jyn-erso#take-the-next-chance', 'mandos-n1-starfighter#faster-than-a-fathier',
                    'breaking-in', 'bravo-squadron-fighter', 'millennium-falcon#dodging-patrols',
                ],
                deck: [
                    'mon-mothma#truth-is-an-abyss', 'sabine-wren#spectre-five', 'han-solo#has-his-moments', 'kanan-jarrus#spectre-one',
                    'kanan-jarrus#spectre-one', 'phoenix-squadron-awing', 'yellow-aces-bomber', 'sabine-wren#i-learned-the-hard-way',
                ],
            },
        });

        // The whole of the AI player's action, prompt by prompt. Returns the first command of it.
        const takeActionAsync = async () => {
            const { context } = contextRef;
            const game = context.game;
            const bot = context.player1Object;
            const brain = new BotBrain(BotDifficulty.Hard);
            const first = await brain.chooseCommandAsync(game, bot, tools);
            let command = first;
            for (let answers = 0; answers < 8; answers++) {
                const [name, ...args] = command as string[];
                game[name](bot.id, ...args);
                game.continue();
                if (!BotBrain.needsToAct(game, bot) || bot.promptState.promptType === 'actionWindow') {
                    break;
                }
                command = await brain.chooseCommandAsync(game, bot, tools);
            }
            context.ignoreUnresolvedActionPhasePrompts = true;
            return first;
        };

        const winnersOf = (opponent: any) => (opponent.getArenaUnits() as any[]).filter((unit) => unit.zoneName === 'groundArena');

        // As it was played: the AI player claimed the initiative. But the opponent's base has 7 HP left, and its own
        // Sabine Wren hits it for 6 (Leia Organa for 5): if the opponent then does anything but win, another of its
        // attackers wins the game. Only an attack on the base gives it a win for one mistake of the opponent's.
        it('sets up a win of its own for when the opponent does not find theirs, rather than end its round', async function () {
            await setUpAsync(20);
            const { context } = contextRef;
            const bot = context.player1Object;
            const opponent = context.player2Object;
            expect(winnersOf(opponent).map((unit) => unit.getPower())).toEqual([7, 9]);
            const attackers = (bot.getArenaUnits() as any[]).map((unit) => unit.uuid);

            const first = await takeActionAsync();

            expect(first[0]).toBe('cardClicked');
            expect(attackers).toContain(first[1]);
            expect(bot.passedActionPhase).toBeFalse();
            expect(opponent.base.damage).toBeGreaterThanOrEqual(25);
            // what is left for its next action: an attack that wins
            const hpLeft = opponent.base.getHp() - opponent.base.damage;
            const stillToAttack = (bot.getArenaUnits() as any[]).filter((unit) => !unit.exhausted);
            expect(stillToAttack.some((unit) => unit.getPower() >= hpLeft)).toBeTrue();
        });

        // The same table with the opponent's base out of reach (17 HP left): nothing wins for one mistake, and the
        // opponent has two attackers that win. Of the actions that lose either way it takes the one that leaves it the
        // best position after the opponent's best other reply: Kanan Jarrus sends Jyn Erso back to her owner's hand,
        // one attacker less to lose to. It does not end its round.
        it('takes one of the two attackers that would win away when it has no win to set up', async function () {
            await setUpAsync(10);
            const { context } = contextRef;
            const bot = context.player1Object;
            const opponent = context.player2Object;
            const winners = winnersOf(opponent);
            expect(winners.map((unit) => unit.getPower())).toEqual([7, 9]);

            const first = await takeActionAsync();

            expect(first[0]).toBe('cardClicked');
            expect(bot.passedActionPhase).toBeFalse();
            const stillAttack = winners.filter((unit) => unit.zoneName === 'groundArena' && unit.controller === opponent && !unit.exhausted);
            expect(stillAttack.length).toBe(1);
        });
    });
});
