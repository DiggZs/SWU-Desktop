describe('Bolster keyword', function() {
    integration(function(contextRef) {
        describe('when a friendly unit enters play while a unit with Bolster is in play', function() {
            const bolsterMarinePrompt = 'Bolster 2: Defeat Luke Skywalker to give 2 Experience tokens to Battlefield Marine';

            beforeEach(async function() {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    player1: {
                        hand: ['battlefield-marine', 'drop-in'],
                        groundArena: ['luke-skywalker#see-you-around-kid'],
                        leader: 'third-sister#seething-with-ambition',
                    },
                    player2: {
                        hand: ['wampa'],
                    }
                });
            });

            it('should allow defeating the Bolster unit to give the entering unit Experience tokens equal to the Bolster amount', function() {
                const { context } = contextRef;

                // Play Battlefield Marine and accept Bolster
                context.player1.clickCard(context.battlefieldMarine);
                expect(context.player1).toHavePassAbilityPrompt(bolsterMarinePrompt);
                context.player1.clickPrompt('Trigger');

                expect(context.lukeSkywalker).toBeInZone('discard');
                expect(context.battlefieldMarine).toHaveExactUpgradeNames(['experience', 'experience']);
                expect(context.battlefieldMarine.getPower()).toBe(5);
                expect(context.battlefieldMarine.getHp()).toBe(5);
                expect(context.player2).toBeActivePlayer();
            });

            it('should leave the Bolster unit in play and give no Experience when passed', function() {
                const { context } = contextRef;

                // Play Battlefield Marine and pass on Bolster
                context.player1.clickCard(context.battlefieldMarine);
                expect(context.player1).toHavePassAbilityPrompt(bolsterMarinePrompt);
                context.player1.clickPrompt('Pass');

                expect(context.lukeSkywalker).toBeInZone('groundArena');
                expect(context.battlefieldMarine.isUpgraded()).toBeFalse();
                expect(context.player2).toBeActivePlayer();
            });

            it('should trigger when a friendly leader deploys as a unit', function() {
                const { context } = contextRef;

                // Deploy Third Sister and accept Bolster
                context.player1.clickCard(context.thirdSister);
                context.player1.clickPrompt('Deploy Third Sister');

                expect(context.player1).toHavePassAbilityPrompt('Bolster 2: Defeat Luke Skywalker to give 2 Experience tokens to Third Sister');
                context.player1.clickPrompt('Trigger');

                expect(context.lukeSkywalker).toBeInZone('discard');
                expect(context.thirdSister).toHaveExactUpgradeNames(['experience', 'experience']);
                expect(context.player2).toBeActivePlayer();
            });

            it('should trigger once for each friendly token unit created, and can only be used once', function() {
                const { context } = contextRef;

                // Play Drop In to create two Clone Troopers, then resolve the first Bolster trigger
                context.player1.clickCard(context.dropIn);

                const cloneTroopers = context.player1.findCardsByName('clone-trooper');
                expect(cloneTroopers.length).toBe(2);

                expect(context.player1).toHavePrompt('Resolve "Bolster 2"');
                expect(context.player1).toHaveExactPromptButtons(['Resolve next', 'Resolve all (2)']);
                context.player1.clickPrompt('Resolve next');
                expect(context.player1).toHavePassAbilityPrompt('Bolster 2: Defeat Luke Skywalker to give 2 Experience tokens to Clone Trooper');
                context.player1.clickPrompt('Trigger');

                expect(context.lukeSkywalker).toBeInZone('discard');

                // Assert only one Clone Trooper is upgraded, since Luke is already defeated for the second trigger
                const upgradedTroopers = cloneTroopers.filter((trooper) => trooper.isUpgraded());
                expect(upgradedTroopers.length).toBe(1);
                expect(upgradedTroopers[0]).toHaveExactUpgradeNames(['experience', 'experience']);
                expect(context.player2).toBeActivePlayer();
            });

            it('should not trigger when an enemy unit enters play', function() {
                const { context } = contextRef;

                // Player 2 plays Wampa
                context.player1.passAction();
                context.player2.clickCard(context.wampa);

                expect(context.lukeSkywalker).toBeInZone('groundArena');
                expect(context.wampa.isUpgraded()).toBeFalse();
                expect(context.player1).toBeActivePlayer();
            });
        });

        it('should not trigger when the unit with Bolster itself enters play', async function() {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    hand: ['luke-skywalker#see-you-around-kid'],
                    groundArena: ['battlefield-marine'],
                    spaceArena: ['cartel-spacer'],
                }
            });
            const { context } = contextRef;

            // Play Luke; only his When Played ability is offered, with no Bolster prompt for his own entry
            context.player1.clickCard(context.lukeSkywalker);
            expect(context.player1).toHaveExactPromptButtons(['Space', 'Ground']);
            context.player1.clickPrompt('Space');

            expect(context.lukeSkywalker).toBeInZone('groundArena');
            expect(context.lukeSkywalker.isUpgraded()).toBeFalse();
            expect(context.battlefieldMarine.isUpgraded()).toBeFalse();
            expect(context.player2).toBeActivePlayer();
        });

        it('should not trigger when a friendly card is played as a Pilot upgrade', async function() {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    hand: ['dagger-squadron-pilot'],
                    groundArena: ['luke-skywalker#see-you-around-kid'],
                    spaceArena: ['concord-dawn-interceptors'],
                }
            });
            const { context } = contextRef;

            // Play Dagger Squadron Pilot as an upgrade
            context.player1.clickCard(context.daggerSquadronPilot);
            context.player1.clickPrompt('Play Dagger Squadron Pilot with Piloting');
            context.player1.clickCard(context.concordDawnInterceptors);

            expect(context.concordDawnInterceptors).toHaveExactUpgradeNames(['dagger-squadron-pilot']);
            expect(context.lukeSkywalker).toBeInZone('groundArena');
            expect(context.player2).toBeActivePlayer();
        });

        it('should still defeat the Bolster unit if the entering unit has left play, giving no Experience', async function() {
            const bolsterMarinePrompt = 'Bolster 2: Defeat Luke Skywalker to give 2 Experience tokens to Battlefield Marine';
            const trapFieldPrompt = 'Defeat this upgrade to deal 3 damage to Battlefield Marine';

            await contextRef.setupTestAsync({
                phase: 'action',
                player1: {
                    base: { card: 'kestro-city', upgrades: ['trap-field'] },
                    hand: ['battlefield-marine'],
                    groundArena: ['luke-skywalker#see-you-around-kid'],
                }
            });
            const { context } = contextRef;

            // Play Battlefield Marine; Trap Field and Bolster both trigger
            context.player1.clickCard(context.battlefieldMarine);

            // Resolve Trap Field first, defeating the Battlefield Marine before Bolster resolves
            expect(context.player1).toHaveExactPromptButtons([
                bolsterMarinePrompt,
                trapFieldPrompt
            ]);
            context.player1.clickPrompt(trapFieldPrompt);
            expect(context.battlefieldMarine).toBeInZone('discard');

            expect(context.player1).toHavePassAbilityPrompt(bolsterMarinePrompt);
            context.player1.clickPrompt('Trigger');

            expect(context.lukeSkywalker).toBeInZone('discard');
            expect(context.player1.findCardsByName('experience').length).toBe(0);
            expect(context.player2).toBeActivePlayer();
        });

        // There is not yet a way for a unit to gain a second instance of Bolster. Once there is, a unit with
        // Bolster 2 that gains Bolster 1 should have a single Bolster 3 (numeric keywords stack, CR 7.5.4).
        xit('should stack with another instance of Bolster into a single, combined Bolster ability', function() {
            pending('No card can give a unit Bolster yet');
        });

        // SWU Desktop: Doubles (2v2): player1 + player2 are one team, player3 + player4 the other. A teammate's cards are
        // friendly, so a teammate's unit with Bolster answers a unit either of them plays.
        describe('in Doubles', function () {
            const bolsterWampaPrompt = 'Bolster 2: Defeat Luke Skywalker to give 2 Experience tokens to Wampa';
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
                expect(context.player2).toHavePassAbilityPrompt(bolsterWampaPrompt);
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
                expect(context.player1).toHavePassAbilityPrompt(bolsterWampaPrompt);
                context.player1.clickPrompt('Trigger');
                expect(context.player2).toHavePassAbilityPrompt(bolsterWampaPrompt);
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
