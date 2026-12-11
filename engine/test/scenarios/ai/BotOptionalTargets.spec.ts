import { BotBrain, BotDifficulty } from '../../../server/gamenode/ai/BotBrain';

// A "may" ability that only harms what it is put on (Doctor Hemlock's On Attack: you may give a Weakness token to a
// unit) goes on an enemy unit, and is passed when the only units it could go on are the AI player's own.
describe('AI player passes a "may" ability it would only turn against itself', function () {
    integration(function (contextRef) {
        /** A leader attacks the enemy base, and the rules of thumb answer what its On Attack asks; returns the prompts seen. */
        const leaderAttacksBase = async (leader: string, setup: { ownUnits: string[]; enemyUnits: string[]; autoSingleTarget: boolean }) => {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    leader: { card: leader, deployed: true },
                    groundArena: setup.ownUnits,
                    autoSingleTarget: setup.autoSingleTarget,
                },
                player2: { groundArena: setup.enemyUnits },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.player1.findCardByName(leader));
            if (!setup.autoSingleTarget) {
                context.player1.clickCard(context.p2Base);
            }

            const player = context.player1Object;
            const brain = new BotBrain(BotDifficulty.Normal, () => 0.5);
            const prompts: string[] = [];
            for (let i = 0; i < 6 && BotBrain.needsToAct(context.game, player) && player.promptState.promptType !== 'actionWindow'; i++) {
                prompts.push(String(player.promptState.menuTitle ?? player.promptState.promptTitle ?? ''));
                const [name, ...args] = brain.chooseCommand(context.game, player) as string[];
                context.game[name](player.id, ...args);
                context.game.continue();
            }
            return { context, prompts };
        };

        it('gives the Weakness token to an enemy unit when there is one', async function () {
            const { context } = await leaderAttacksBase('doctor-hemlock#emotion-has-no-place-here', { ownUnits: ['wampa'], enemyUnits: ['battlefield-marine'], autoSingleTarget: false });
            expect(context.battlefieldMarine.hasWeakness()).toBeTrue();
            expect(context.wampa.hasWeakness()).toBeFalse();
            expect(context.doctorHemlock.hasWeakness()).toBeFalse();
        });

        it('passes, rather than weaken one of its own units, when no enemy unit can take it', async function () {
            const { context } = await leaderAttacksBase('doctor-hemlock#emotion-has-no-place-here', { ownUnits: ['wampa'], enemyUnits: [], autoSingleTarget: false });
            expect(context.wampa.hasWeakness()).toBeFalse();
            expect(context.doctorHemlock.hasWeakness()).toBeFalse();
            expect(context.player2).toBeActivePlayer();
        });

        it('passes when asked "You may trigger this ability" with its own unit as the only target', async function () {
            const { context, prompts } = await leaderAttacksBase('doctor-hemlock#emotion-has-no-place-here', { ownUnits: [], enemyUnits: [], autoSingleTarget: true });
            expect(prompts).toContain('You may trigger this ability');
            expect(context.doctorHemlock.hasWeakness()).toBeFalse();
            expect(context.player2).toBeActivePlayer();
        });

        // and the other way round: Luke Skywalker's On Attack may give a Shield token to another unit
        it('triggers a helpful "may" ability on its own unit', async function () {
            const { context, prompts } = await leaderAttacksBase('luke-skywalker#faithful-friend', { ownUnits: ['wampa'], enemyUnits: [], autoSingleTarget: true });
            expect(prompts).toContain('You may trigger this ability');
            expect(context.wampa).toHaveExactUpgradeNames(['shield']);
        });

        it('passes a helpful "may" ability when the only unit it could go on belongs to the enemy', async function () {
            const { context, prompts } = await leaderAttacksBase('luke-skywalker#faithful-friend', { ownUnits: [], enemyUnits: ['wampa'], autoSingleTarget: true });
            expect(prompts).toContain('You may trigger this ability');
            expect(context.wampa).toHaveExactUpgradeNames([]);
            expect(context.player2).toBeActivePlayer();
        });

        /** The rules of thumb answer every prompt in front of player 1 until it is back at its action, or its turn is over. */
        const answerPrompts = (context: any) => {
            const player = context.player1Object;
            const brain = new BotBrain(BotDifficulty.Hard, () => 0.5);
            for (let i = 0; i < 6 && BotBrain.needsToAct(context.game, player) && player.promptState.promptType !== 'actionWindow'; i++) {
                const [name, ...args] = brain.chooseCommand(context.game, player) as string[];
                context.game[name](player.id, ...args);
                context.game.continue();
            }
        };

        // A penalty that reads like a gift: Huyang's On Attack, "you may give an upgraded unit -4/-0 for this phase".
        // Game 7b0a4bdd, position 219: the AI player's Huyang, carrying Chewbacca's Bowcaster, was the only upgraded
        // unit as it attacked Obi-Wan Kenobi, and it took the -4/-0 itself.
        const huyangAttacks = async (enemyUnits: any[], autoSingleTarget: boolean) => {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    leader: 'chewbacca#relentless-rebel',
                    base: 'kachirho',
                    groundArena: [{ card: 'huyang#your-aptitude-falls-short', upgrades: ['chewbaccas-bowcaster#handcrafted-tradition'] }],
                    autoSingleTarget,
                },
                player2: { groundArena: enemyUnits },
            });
            const { context } = contextRef;
            const power = context.huyang.getPower();

            context.player1.clickCard(context.huyang);
            context.player1.clickCard(context.obiwanKenobi);
            answerPrompts(context);
            return { context, power };
        };

        it('does not give its own attacking unit a stat penalty', async function () {
            const { context, power } = await huyangAttacks(['gungi#finding-himself', 'obiwan-kenobi#protective-padawan'], false);
            expect(context.huyang.getPower()).toBe(power);
            expect(context.player2).toBeActivePlayer();
        });

        it('does not give its own attacking unit a stat penalty when asked "You may trigger this ability"', async function () {
            const { context, power } = await huyangAttacks(['gungi#finding-himself', 'obiwan-kenobi#protective-padawan'], true);
            expect(context.huyang.getPower()).toBe(power);
            expect(context.player2).toBeActivePlayer();
        });

        it('gives the stat penalty to an enemy unit when one can take it', async function () {
            const { context, power } = await huyangAttacks([{ card: 'gungi#finding-himself', upgrades: ['experience'] }, 'obiwan-kenobi#protective-padawan'], false);
            expect(context.huyang.getPower()).toBe(power);
            expect(context.gungi.getPower()).toBe(0);
            expect(context.player2).toBeActivePlayer();
        });

        // In a real game the bot remembers what it answered a prompt with, and answers something else when asked again
        // (the first answer was refused). A look ahead asks about each prompt more than once, and used to play its lines
        // with the second answer: here the weaker enemy unit, then no unit at all.
        it('answers a prompt the same way however often a look ahead asks', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { groundArena: [{ card: 'huyang#your-aptitude-falls-short', upgrades: ['chewbaccas-bowcaster#handcrafted-tradition'] }], autoSingleTarget: false },
                player2: { groundArena: [{ card: 'gungi#finding-himself', upgrades: ['experience'] }, { card: 'wampa', upgrades: ['experience'] }] },
            });
            const { context } = contextRef;
            context.player1.clickCard(context.huyang);
            context.player1.clickCard(context.gungi);

            const advisor = new BotBrain(BotDifficulty.Hard, () => 0.5, { search: false });
            const first = advisor.adviseAfresh(context.game, context.player1Object);
            expect(first).toEqual(['cardClicked', context.wampa.uuid]);
            expect(advisor.adviseAfresh(context.game, context.player1Object)).toEqual(first);
            expect(advisor.adviseAfresh(context.game, context.player1Object)).toEqual(first);

            context.ignoreUnresolvedActionPhasePrompts = true;
        });

        // An ability with two targets says in each prompt which one it is choosing: Mislead gives one unit a Shield
        // token and another -3/-0
        it('gives each of the two effects of an event to the side it is meant for', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { hand: ['mislead'], groundArena: ['wampa'], autoSingleTarget: false },
                player2: { groundArena: ['atst'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.mislead);
            answerPrompts(context);

            expect(context.wampa).toHaveExactUpgradeNames(['shield']);
            expect(context.wampa.getPower()).toBe(4);
            expect(context.atst).toHaveExactUpgradeNames([]);
            expect(context.atst.getPower()).toBe(3);
        });

        // "Heal 2 damage" names damage and deals none
        it('heals its own unit, not an enemy unit', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { groundArena: ['21b-surgical-droid', { card: 'wampa', damage: 3 }], autoSingleTarget: false },
                player2: { groundArena: [{ card: 'atst', damage: 4 }] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.player1.findCardByName('21b-surgical-droid'));
            context.player1.clickCard(context.p2Base);
            answerPrompts(context);

            expect(context.wampa.damage).toBe(1);
            expect(context.atst.damage).toBe(4);
        });
    });
});
