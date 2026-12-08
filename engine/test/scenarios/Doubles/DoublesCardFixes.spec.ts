// Doubles (2v2) readings of cards that use a teammate's units: player1 + player2 are one team, player3 + player4 the other.
describe('Doubles: cards that use a teammate\'s units', function () {
    integration(function (contextRef) {
        const setup = (overrides: Record<string, any> = {}) => contextRef.setupTestAsync({
            phase: 'action',
            gameMode: 'doubles',
            player1: { leader: 'luke-skywalker#faithful-friend', base: 'kestro-city', ...overrides.player1 },
            player2: { leader: 'sabine-wren#galvanized-revolutionary', base: 'echo-base', ...overrides.player2 },
            player3: { leader: 'darth-vader#dark-lord-of-the-sith', base: 'administrators-tower', ...overrides.player3 },
            player4: { leader: 'iden-versio#inferno-squad-commander', base: 'capital-city', ...overrides.player4 },
        });

        it('Asajj Ventress (Death From Above) can take over the teammate\'s attack on a base', async function () {
            await setup({
                player1: {
                    leader: 'asajj-ventress#unparalleled-adversary',
                    resources: 12,
                    hasInitiative: true,
                    hand: ['asajj-ventress#death-from-above'],
                },
                player2: { groundArena: ['battlefield-marine'] },
            });
            const { context } = contextRef;

            context.player1.clickPrompt('Teammate Acts');

            context.player2.clickCard(context.battlefieldMarine);
            context.player2.clickCard(context.p3Base);

            expect(context.player1).toHavePassAbilityPrompt(
                'Reveal Asajj Ventress and pay 5 resources (Cunning, Villainy) to return Battlefield Marine to its owner\'s hand and put Asajj Ventress into play as the attacker'
            );
            context.player1.clickPrompt('Trigger');

            expect(context.battlefieldMarine).toBeInZone('hand', context.player2);
            expect(context.asajjVentressDeathFromAbove).toBeInZone('groundArena', context.player1);
            expect(context.asajjVentressDeathFromAbove.exhausted).toBeTrue();
            expect(context.p3Base.damage).toBe(5);
            expect(context.player1.exhaustedResourceCount).toBe(5);
        });

        it('Vuutun Palaa can exhaust the teammate\'s Droid units to pay, but not an enemy\'s', async function () {
            await setup({
                player1: {
                    leader: 'dryden-vos#i-never-ask-twice',
                    resources: 12,
                    hasInitiative: true,
                    hand: ['atst'],
                    spaceArena: ['vuutun-palaa#droid-control-ship'],
                    groundArena: ['generals-guardian', 'wampa'],
                },
                player2: { groundArena: ['battle-droid'] },
                player3: { groundArena: ['separatist-commando'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.atst);
            context.player1.clickPrompt('Pay cost by exhausting units');

            expect(context.player1).toBeAbleToSelectExactly([context.generalsGuardian, context.battleDroid]);
            context.player1.clickCard(context.generalsGuardian);
            context.player1.clickCard(context.battleDroid);
            context.player1.clickPrompt('Done');

            expect(context.atst).toBeInZone('groundArena', context.player1);
            expect(context.player1.exhaustedResourceCount).toBe(4);
            expect(context.battleDroid.exhausted).toBeTrue();
            expect(context.separatistCommando.exhausted).toBeFalse();
        });

        it('Bothan-5 captures a unit the teammate controlled only if it went to its controller\'s discard pile', async function () {
            await setup({
                player1: { spaceArena: ['bothan5#new-republic-prison-ship'] },
                player2: { groundArena: ['battlefield-marine'] },
                player3: { hasInitiative: true, hand: ['takedown'] },
            });
            const { context } = contextRef;

            // the teammate's own unit goes to the teammate's discard pile: nothing for Bothan-5 to capture
            context.player3.clickCard(context.takedown);
            context.player3.clickCard(context.battlefieldMarine);
            expect(context.battlefieldMarine).toBeInZone('discard', context.player2);
            expect(context.player1).not.toHavePassAbilityPrompt('Bothan-5 captures Battlefield Marine from your discard pile');
        });

        it('Bothan-5 captures a unit player1 owns that the teammate controlled', async function () {
            await setup({
                player1: { spaceArena: ['bothan5#new-republic-prison-ship'], groundArena: ['wampa'] },
                player3: { hasInitiative: true, hand: ['takedown'] },
            });
            const { context } = contextRef;
            context.wampa.takeControl(context.player2Object);
            expect(context.wampa).toBeInZone('groundArena', context.player2);

            context.player3.clickCard(context.takedown);
            context.player3.clickCard(context.wampa);

            expect(context.player1).toHavePassAbilityPrompt('Bothan-5 captures Wampa from your discard pile');
            context.player1.clickPrompt('Trigger');
            expect(context.wampa).toBeCapturedBy(context.bothan5);
        });

        it('Padme Amidala (Follow My Lead) counts the teammate\'s new units but attacks only with the player\'s own', async function () {
            await setup({
                player1: { leader: 'padme-amidala#follow-my-lead', resources: 20, hasInitiative: true, hand: ['atst'] },
                player2: { resources: 10, hand: ['battlefield-marine'] },
                player3: { resources: 10, groundArena: ['wampa'], hand: ['alliance-xwing', 'green-squadron-awing'] },
            });
            const { context } = contextRef;

            // (no one may pass while a counter is unclaimed, so player3 plays units in between)
            context.player1.clickCard(context.atst);
            context.player3.clickCard(context.allianceXwing);
            context.player1.clickPrompt('Teammate Acts');
            context.player2.clickCard(context.battlefieldMarine);
            context.player3.clickCard(context.greenSquadronAwing);
            context.player2.clickPrompt('Teammate Acts');

            // two friendly units entered play this phase (one of them the teammate's), but a player attacks only with
            // units they control, so the AT-ST is the only one that can attack
            context.player1.clickCard(context.padmeAmidala);
            context.player1.clickPrompt('Attack with a friendly unit that entered play this phase even if it\'s exhausted. It can\'t attack bases for this attack');
            expect(context.player1).toBeAbleToSelectExactly([context.atst]);
            context.player1.clickCard(context.atst);
            context.player1.clickCard(context.wampa);

            expect(context.wampa).toBeInZone('discard', context.player3);
            expect(context.battlefieldMarine).toBeInZone('groundArena', context.player2);
        });

        it('Bail Organa (Doing Everything He Can) can return the teammate\'s resource to its owner\'s hand', async function () {
            await setup({
                player1: { leader: 'bail-organa#doing-everything-he-can', resources: 10, hasInitiative: true, hand: ['takedown'] },
                player2: { groundArena: ['battlefield-marine'], resources: ['atst', 'pyke-sentinel'] },
                player3: { resources: 10, hand: ['alliance-xwing'] },
            });
            const { context } = contextRef;

            // a friendly unit (the teammate's) is defeated this phase
            context.player1.clickCard(context.takedown);
            context.player1.clickCard(context.battlefieldMarine);
            context.player3.clickCard(context.allianceXwing);

            context.player1.clickCard(context.bailOrgana);
            expect(context.player1).toBeAbleToSelectAllOf([context.atst, context.pykeSentinel]);
            context.player1.clickCard(context.atst);

            expect(context.atst).toBeInZone('hand', context.player2);
            expect(context.player2.resources.length).toBe(1);
            expect(context.player1.resources.length).toBe(11);
        });

        it('Tobias Beckett (People Are Predictable) can give the teammate\'s unit to an opponent', async function () {
            await setup({
                player1: { leader: 'tobias-beckett#people-are-predictable', hasInitiative: true, groundArena: ['wampa'] },
                player2: { groundArena: ['battlefield-marine'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.tobiasBeckett);
            context.player1.clickPrompt('Give control of a friendly unit to create a Credit token');
            context.player1.clickPrompt('player3');
            expect(context.player1).toBeAbleToSelectExactly([context.wampa, context.battlefieldMarine]);
            context.player1.clickCard(context.battlefieldMarine);

            expect(context.battlefieldMarine).toBeInZone('groundArena', context.player3);
            expect(context.player1.credits).toBe(1);
        });

        // the user's ruling (the rules do not cover a teammate): the player who defeats the unit collects its Bounty
        it('a teammate who defeats the player\'s Bounty unit collects the Bounty', async function () {
            await setup({
                player1: { hasInitiative: true, groundArena: ['hylobon-enforcer'] },
                player2: { resources: 10, hand: ['takedown'] },
            });
            const { context } = contextRef;

            context.player1.clickPrompt('Teammate Acts');
            context.player2.clickCard(context.takedown);
            context.player2.clickCard(context.hylobonEnforcer);

            expect(context.player2).toHavePassAbilityPrompt('Collect Bounty: Draw a card');
            context.player2.clickPrompt('Trigger');
            expect(context.player2.handSize).toBe(1);
            expect(context.player3).toBeActivePlayer();
        });
    });
});
