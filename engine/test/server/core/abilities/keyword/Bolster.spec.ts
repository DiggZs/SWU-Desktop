// Bolster X: "When a friendly unit enters play, you may defeat a friendly unit with Bolster X to give X Experience tokens
// to the unit that just entered." Luke Skywalker, See You Around, Kid has Bolster 2.
describe('Bolster keyword', function() {
    integration(function(contextRef) {
        const bolsterTitle = 'Bolster 2: defeat this unit to give 2 Experience tokens to';

        it('may defeat the unit with Bolster to give its Experience to a friendly unit played after it', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { hand: ['wampa'], groundArena: ['luke-skywalker#see-you-around-kid'], resources: 4 },
                player2: { groundArena: ['atst'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.wampa);
            expect(context.player1).toHavePassAbilityPrompt(`${bolsterTitle} Wampa`);
            context.player1.clickPrompt('Trigger');

            expect(context.lukeSkywalker).toBeInZone('discard');
            expect(context.wampa).toHaveExactUpgradeNames(['experience', 'experience']);
            expect(context.player2).toBeActivePlayer();
        });

        it('is optional', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { hand: ['wampa'], groundArena: ['luke-skywalker#see-you-around-kid'], resources: 4 },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.wampa);
            context.player1.clickPrompt('Pass');

            expect(context.lukeSkywalker).toBeInZone('groundArena');
            expect(context.wampa.upgrades.length).toBe(0);
            expect(context.player2).toBeActivePlayer();
        });

        it('is offered for a token unit that is created', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { hand: ['droid-deployment'], groundArena: ['luke-skywalker#see-you-around-kid'], resources: 2 },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.droidDeployment);

            // two Battle Droids enter at once: Luke can be defeated for one of them only
            const droids = context.player1.findCardsByName('battle-droid', 'groundArena');
            expect(droids.length).toBe(2);
            context.player1.clickPrompt('Resolve next');
            context.player1.clickPrompt('Trigger');

            // Luke is gone after the first: the second Battle Droid's Bolster has nothing left to defeat
            expect(context.lukeSkywalker).toBeInZone('discard');
            const experienced = droids.filter((droid) => droid.upgrades.length === 2);
            expect(experienced.length).toBe(1);
            expect(context.player2).toBeActivePlayer();
        });

        it('is offered for a leader deployed as a unit', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    leader: 'darth-vader#dark-lord-of-the-sith',
                    groundArena: ['luke-skywalker#see-you-around-kid'],
                    resources: 10,
                },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.darthVader);
            context.player1.clickPrompt('Deploy Darth Vader');
            expect(context.player1).toHavePassAbilityPrompt(`${bolsterTitle} Darth Vader`);
            context.player1.clickPrompt('Trigger');
            expect(context.darthVader).toHaveExactUpgradeNames(['experience', 'experience']);
            expect(context.lukeSkywalker).toBeInZone('discard');
        });

        it('is not offered for a leader deployed as a Pilot', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    leader: 'kazuda-xiono#best-pilot-in-the-galaxy',
                    groundArena: ['luke-skywalker#see-you-around-kid'],
                    spaceArena: ['alliance-xwing'],
                    resources: 6,
                },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.kazudaXiono);
            context.player1.clickPrompt('Deploy Kazuda Xiono as a pilot');
            context.player1.clickCard(context.allianceXwing);

            expect(context.allianceXwing).toHaveExactUpgradeNames(['kazuda-xiono#best-pilot-in-the-galaxy']);
            expect(context.lukeSkywalker).toBeInZone('groundArena');
            expect(context.player2).toBeActivePlayer();
        });

        it('is not offered for a unit an opponent plays', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { groundArena: ['luke-skywalker#see-you-around-kid'] },
                player2: { hand: ['wampa'], resources: 10 },
            });
            const { context } = contextRef;

            context.player1.passAction();
            context.player2.clickCard(context.wampa);

            expect(context.lukeSkywalker).toBeInZone('groundArena');
            expect(context.wampa.upgrades.length).toBe(0);
            expect(context.player1).toBeActivePlayer();
        });

        it('is not offered when the unit with Bolster was defeated to bring the new unit into play', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    hand: ['separatist-super-tank'],
                    groundArena: ['luke-skywalker#see-you-around-kid', 'battle-droid'],
                    resources: 10,
                },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.separatistSuperTank);
            context.player1.clickPrompt('Trigger Exploit');
            context.player1.clickCard(context.lukeSkywalker);
            context.player1.clickCard(context.battleDroid);
            context.player1.clickDone();

            expect(context.separatistSuperTank).toBeInZone('groundArena');
            expect(context.lukeSkywalker).toBeInZone('discard');
            expect(context.separatistSuperTank.upgrades.length).toBe(0);
            expect(context.player2).toBeActivePlayer();
        });

        it('lets the player choose whether a friendly "when defeated" trigger resolves before or after the Experience', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { hand: ['wampa'], groundArena: ['luke-skywalker#see-you-around-kid', 'calculating-magnaguard'], resources: 4 },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.wampa);
            context.player1.clickPrompt('Trigger');

            // Luke's defeat sets off both Calculating MagnaGuard and the Bolster Experience: the player picks the order
            expect(context.player1).toHaveEnabledPromptButtons([
                'Bolster 2: give 2 Experience tokens to Wampa',
                'This unit gains Sentinel for this phase',
            ]);
            context.player1.clickPrompt('This unit gains Sentinel for this phase');
            expect(context.wampa).toHaveExactUpgradeNames(['experience', 'experience']);
            expect(context.calculatingMagnaguard.hasSomeKeyword('sentinel')).toBeTrue();
            expect(context.player2).toBeActivePlayer();
        });

        // Doubles (2v2): player1 + player2 are one team, player3 + player4 the other. A teammate's cards are friendly.
        describe('in Doubles', function () {
            const luke = 'luke-skywalker#see-you-around-kid';
            const setup = (overrides: Record<string, any> = {}) => contextRef.setupTestAsync({
                phase: 'action',
                gameMode: 'doubles',
                player1: { leader: 'sabine-wren#galvanized-revolutionary', base: 'kestro-city', hand: ['wampa'], resources: 10, hasInitiative: true, ...overrides.player1 },
                player2: { leader: 'hera-syndulla#spectre-two', base: 'echo-base', ...overrides.player2 },
                player3: { leader: 'darth-vader#dark-lord-of-the-sith', base: 'administrators-tower', ...overrides.player3 },
                player4: { leader: 'iden-versio#inferno-squad-commander', base: 'capital-city', ...overrides.player4 },
            });

            it('offers the teammate\'s unit with Bolster, to the teammate, when a player plays a unit', async function () {
                await setup({ player2: { groundArena: [luke] } });
                const { context } = contextRef;

                context.player1.clickCard(context.wampa);
                expect(context.player2).toHavePassAbilityPrompt(`${bolsterTitle} Wampa`);
                context.player2.clickPrompt('Trigger');

                expect(context.lukeSkywalker).toBeInZone('discard', context.player2);
                expect(context.wampa).toHaveExactUpgradeNames(['experience', 'experience']);
            });

            it('offers every friendly unit with Bolster, each to its controller, and they add up', async function () {
                await setup({ player1: { groundArena: [luke] }, player2: { groundArena: [luke] } });
                const { context } = contextRef;
                const p1Luke = context.player1.findCardByName(luke, 'groundArena');
                const p2Luke = context.player2.findCardByName(luke, 'groundArena');

                context.player1.clickCard(context.wampa);
                expect(context.player1).toHavePassAbilityPrompt(`${bolsterTitle} Wampa`);
                context.player1.clickPrompt('Trigger');
                expect(context.player2).toHavePassAbilityPrompt(`${bolsterTitle} Wampa`);
                context.player2.clickPrompt('Trigger');

                expect(p1Luke).toBeInZone('discard', context.player1);
                expect(p2Luke).toBeInZone('discard', context.player2);
                expect(context.wampa).toHaveExactUpgradeNames(['experience', 'experience', 'experience', 'experience']);
            });

            it('does not offer an enemy unit with Bolster', async function () {
                await setup({ player3: { groundArena: [luke] } });
                const { context } = contextRef;

                context.player1.clickCard(context.wampa);

                expect(context.lukeSkywalker).toBeInZone('groundArena', context.player3);
                expect(context.wampa.upgrades.length).toBe(0);
            });
        });
    });
});
