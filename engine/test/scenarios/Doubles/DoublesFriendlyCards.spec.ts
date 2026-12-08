// Doubles (2v2): "Each player's cards are 'friendly' to their teammate", but "you do not 'own' or 'control' them".
// player1 + player2 are one team, player3 + player4 the other.
describe('Doubles: friendly cards and cards you control', function () {
    integration(function (contextRef) {
        const setup = (overrides: Record<string, any> = {}) => contextRef.setupTestAsync({
            phase: 'action',
            gameMode: 'doubles',
            player1: { leader: 'luke-skywalker#faithful-friend', base: 'kestro-city', resources: 12, hasInitiative: true, ...overrides.player1 },
            player2: { leader: 'sabine-wren#galvanized-revolutionary', base: 'echo-base', ...overrides.player2 },
            player3: { leader: 'darth-vader#dark-lord-of-the-sith', base: 'administrators-tower', ...overrides.player3 },
            player4: { leader: 'iden-versio#inferno-squad-commander', base: 'capital-city', ...overrides.player4 },
        });

        it('"each friendly unit" includes the teammate\'s units', async function () {
            await setup({
                player1: { hand: ['encouraging-leadership'], groundArena: ['wampa'] },
                player2: { groundArena: ['battlefield-marine'] },
                player3: { groundArena: ['atst'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.encouragingLeadership);

            expect(context.wampa.getPower()).toBe(5);
            expect(context.battlefieldMarine.getPower()).toBe(4);
            expect(context.atst.getPower()).toBe(6);
        });

        it('"for each other friendly unit" counts the teammate\'s units', async function () {
            await setup({
                player1: { spaceArena: ['clone-combat-squadron'] },
                player2: { spaceArena: ['green-squadron-awing'] },
                player3: { spaceArena: ['tieln-fighter'] },
            });
            const { context } = contextRef;

            // 3/3, +1/+1 for the teammate's space unit; the enemy one does not count
            expect(context.cloneCombatSquadron.getPower()).toBe(4);
            expect(context.cloneCombatSquadron.getHp()).toBe(4);
        });

        it('"when a friendly unit is defeated" sees the teammate\'s unit being defeated', async function () {
            await setup({
                player1: { groundArena: ['calculating-magnaguard'], hand: ['takedown'] },
                player2: { groundArena: ['battlefield-marine'] },
            });
            const { context } = contextRef;

            expect(context.calculatingMagnaguard.hasSomeKeyword('sentinel')).toBeFalse();
            context.player1.clickCard(context.takedown);
            context.player1.clickCard(context.battlefieldMarine);

            expect(context.battlefieldMarine).toBeInZone('discard', context.player2);
            expect(context.calculatingMagnaguard.hasSomeKeyword('sentinel')).toBeTrue();
        });

        // Exploit: "defeat up to X friendly units" (CR 7.5.16.A); a teammate's units are friendly (CR 1.5.2.C)
        it('Exploit can defeat the teammate\'s units, but not an enemy\'s', async function () {
            await setup({
                player1: { hand: ['droideka-security'], groundArena: ['wampa'] },
                player2: { groundArena: ['battlefield-marine'] },
                player3: { groundArena: ['atst'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.droidekaSecurity);
            context.player1.clickPrompt('Trigger Exploit');

            expect(context.player1).toBeAbleToSelectExactly([context.wampa, context.battlefieldMarine]);
            context.player1.clickCard(context.battlefieldMarine);
            context.player1.clickDone();
            expect(context.battlefieldMarine).toBeInZone('discard', context.player2);
            expect(context.wampa).toBeInZone('groundArena', context.player1);
            expect(context.droidekaSecurity).toBeInZone('groundArena', context.player1);
        });

        it('"each player" includes the teammate: Guerilla Insurgency makes all four defeat a resource', async function () {
            await setup({
                player1: { hand: ['guerilla-insurgency'], resources: ['wampa', ...Array(11).fill('atst')] },
                player2: { resources: ['yoda#old-master', 'rey#skywalker'] },
                player3: { resources: ['battlefield-marine', 'pyke-sentinel'] },
                player4: { resources: ['tieln-fighter', 'green-squadron-awing'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.guerillaInsurgency);
            context.player1.clickCard(context.wampa);
            context.player1.clickPrompt('player2');
            context.player1.clickPrompt('player3');
            expect(context.player2).toBeAbleToSelectExactly([context.yoda, context.rey]);
            context.player2.clickCard(context.rey);
            expect(context.player3).toBeAbleToSelectExactly([context.battlefieldMarine, context.pykeSentinel]);
            context.player3.clickCard(context.battlefieldMarine);
            expect(context.player4).toBeAbleToSelectExactly([context.tielnFighter, context.greenSquadronAwing]);
            context.player4.clickCard(context.tielnFighter);

            expect(context.wampa).toBeInZone('discard', context.player1);
            expect(context.rey).toBeInZone('discard', context.player2);
            expect(context.battlefieldMarine).toBeInZone('discard', context.player3);
            expect(context.tielnFighter).toBeInZone('discard', context.player4);
        });

        it('indirect damage is assigned among the damaged player\'s own cards, not their teammate\'s', async function () {
            await setup({
                player1: { hand: ['torpedo-barrage'] },
                player3: { groundArena: ['atst'] },
                player4: { groundArena: ['wampa'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.torpedoBarrage);
            context.player1.clickPrompt('Deal indirect damage to player4');

            expect(context.player4).toBeAbleToSelectExactly([context.wampa, context.p4Base]);
            context.player4.setDistributeIndirectDamagePromptState(new Map([
                [context.p4Base, 5],
            ]));
            expect(context.p4Base.damage).toBe(5);
            expect(context.p3Base.damage).toBe(0);
        });

        it('"choose a player" offers the teammate', async function () {
            await setup({
                player1: { hand: ['force-throw'] },
                player2: { hand: ['wampa', 'atst'] },
                player3: { hand: ['battlefield-marine'] },
                player4: { hand: ['pyke-sentinel'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.forceThrow);
            expect(context.player1).toHaveExactPromptButtons(['You discard', 'player2 discards', 'player3 discards', 'player4 discards', 'Cancel']);
            context.player1.clickPrompt('player2 discards');

            expect(context.player2).toBeAbleToSelectExactly([context.wampa, context.atst]);
            context.player2.clickCard(context.atst);
            expect(context.atst).toBeInZone('discard', context.player2);
            expect(context.battlefieldMarine).toBeInZone('hand', context.player3);
        });

        it('"play an upgrade on a friendly unit" (Lama Su) offers the teammate\'s unit', async function () {
            await setup({
                player1: { leader: 'lama-su#we-modified-their-genetics', hand: ['academy-training', 'entrenched'], groundArena: ['wampa'] },
                player2: { groundArena: ['battlefield-marine'] },
                player3: { groundArena: ['atst'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.lamaSu);
            context.player1.clickPrompt('Play an upgrade from your hand on a friendly non-Vehicle unit. It costs 1 resource less. If you do, deal 1 damage to that unit.');
            context.player1.clickCard(context.academyTraining);

            expect(context.player1).toBeAbleToSelectExactly([context.wampa, context.battlefieldMarine]);
            context.player1.clickCard(context.battlefieldMarine);

            expect(context.battlefieldMarine).toHaveExactUpgradeNames(['academy-training']);
            expect(context.battlefieldMarine.damage).toBe(1);
        });

        it('"if a friendly unit was defeated this phase" (Moff Gideon) sees the teammate\'s unit being defeated', async function () {
            await setup({
                player1: { leader: 'moff-gideon#indomitable-warlord', hand: ['clone-pilot'], resources: 4, hasInitiative: false },
                player2: { spaceArena: ['tie-advanced'] },
                player3: { hand: ['takedown'], hasInitiative: true },
            });
            const { context } = contextRef;

            context.player3.clickCard(context.takedown);
            context.player3.clickCard(context.tieAdvanced);
            expect(context.tieAdvanced).toBeInZone('discard', context.player2);

            expect(context.player1).toBeActivePlayer();
            context.player1.clickCard(context.moffGideon);
            context.player1.clickCard(context.clonePilot);

            expect(context.clonePilot).toBeInZone('groundArena', context.player1);
            expect(context.player1.exhaustedResourceCount).toBe(1);
        });

        it('"units you own but don\'t control" (Tobias Beckett) includes one the teammate controls', async function () {
            await setup({
                player1: { leader: 'tobias-beckett#people-are-predictable', groundArena: ['pyke-sentinel', 'battlefield-marine'] },
                player2: { hand: ['traitorous'], groundArena: ['atst'], resources: 10 },
                player3: { groundArena: ['wampa'] },
            });
            const { context } = contextRef;

            // player2 takes control of player1's Battlefield Marine
            context.player1.clickPrompt('Teammate Acts');
            context.player2.clickCard(context.traitorous);
            context.player2.clickCard(context.battlefieldMarine);
            expect(context.battlefieldMarine).toBeInZone('groundArena', context.player2);

            context.player3.clickPrompt('Claim Initiative');
            context.player2.clickPrompt('Teammate Acts');

            const creditsBefore = context.player1.credits;
            context.player1.clickCard(context.tobiasBeckett);
            context.player1.clickPrompt('Deploy Tobias Beckett');

            // not player1's own Pyke Sentinel, nor units player1 does not own
            expect(context.player1).toBeAbleToSelectExactly([context.battlefieldMarine]);
            context.player1.clickCard(context.battlefieldMarine);
            context.player1.clickPrompt('Done');

            expect(context.battlefieldMarine).toBeInZone('discard', context.player1);
            expect(context.player1.credits).toBe(creditsBefore + 1);
        });
    });
});
