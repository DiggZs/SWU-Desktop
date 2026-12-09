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
    });
});
