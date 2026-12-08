describe('Twin Suns with four players', function () {
    integration(function (contextRef) {
        const fourPlayerSetup = (overrides: Record<string, any> = {}) => ({
            phase: 'action',
            format: 'twinSuns',
            player1: {
                leader: 'luke-skywalker#faithful-friend',
                secondLeader: 'saw-gerrera#bring-down-the-empire',
                base: 'kestro-city',
                hand: ['battlefield-marine'],
                deck: ['wampa', 'wampa'],
                hasInitiative: true,
                ...overrides.player1,
            },
            player2: {
                leader: 'darth-vader#dark-lord-of-the-sith',
                secondLeader: 'grand-inquisitor#hunting-the-jedi',
                base: 'administrators-tower',
                hand: ['battlefield-marine'],
                deck: ['wampa', 'moment-of-peace'],
                ...overrides.player2,
            },
            player3: {
                leader: 'sabine-wren#galvanized-revolutionary',
                base: 'echo-base',
                hand: ['battlefield-marine'],
                deck: ['wampa', 'wampa'],
                ...overrides.player3,
            },
            player4: {
                leader: 'iden-versio#inferno-squad-commander',
                base: 'capital-city',
                hand: ['battlefield-marine'],
                deck: ['wampa', 'wampa'],
                ...overrides.player4,
            },
        });

        describe('turn order', function () {
            beforeEach(function () {
                return contextRef.setupTestAsync(fourPlayerSetup());
            });

            it('seats four players clockwise', function () {
                const { context } = contextRef;

                expect(context.game.getPlayers().map((player) => player.name)).toEqual(['player1', 'player2', 'player3', 'player4']);
                expect(context.player4Object.seatIndex).toBe(3);
                expect(context.player4Object.opponents).toEqual([context.player1Object, context.player2Object, context.player3Object]);
                expect(context.player2Object.opponents).toEqual([context.player3Object, context.player4Object, context.player1Object]);
                expect(context.game.isMultiplayer).toBeTrue();
            });

            it('rotates the action through all four seats and back to the first', function () {
                const { context } = contextRef;

                expect(context.player1).toBeActivePlayer();
                context.player1.clickCard(context.player1.findCardByName('battlefield-marine'));
                expect(context.player2).toBeActivePlayer();
                context.player2.clickCard(context.player2.findCardByName('battlefield-marine'));
                expect(context.player3).toBeActivePlayer();
                context.player3.clickCard(context.player3.findCardByName('battlefield-marine'));
                expect(context.player4).toBeActivePlayer();
                context.player4.clickCard(context.player4.findCardByName('battlefield-marine'));
                expect(context.player1).toBeActivePlayer();
            });

            it('deals Blast damage to all three opponents', function () {
                const { context } = contextRef;

                context.player1.clickPrompt('Claim Blast');

                expect(context.p1Base.damage).toBe(0);
                expect(context.p2Base.damage).toBe(1);
                expect(context.p3Base.damage).toBe(1);
                expect(context.p4Base.damage).toBe(1);
                expect(context.player2).toBeActivePlayer();
            });

            it('lets the last player left acting pass once all three counters are claimed, which ends the phase', function () {
                const { context } = contextRef;

                context.player1.clickPrompt('Claim Blast');
                context.player2.clickPrompt('Claim Initiative');

                expect(context.player3).toBeActivePlayer();
                context.player3.clickPrompt('Claim Plan');
                expect(context.player3).toHavePrompt('Choose a card from your hand to put on the bottom of your deck');
                context.player3.clickCard(context.player3.findCardByName('battlefield-marine'));

                // every counter is gone, so player4 is allowed to pass; nobody else is acting, so the pass ends the phase
                expect(context.player4).toBeActivePlayer();
                expect(context.player4).toHaveExactPromptButtons(['Pass']);
                expect(context.player4).not.toHaveDisabledPromptButton('Pass');

                context.player4.clickCard(context.player4.findCardByName('battlefield-marine'));
                expect(context.player4).toBeActivePlayer();
                context.player4.passAction();
                expect(context.game.currentPhase).toBe('regroup');
                expect(context.game.initiativePlayer).toBe(context.player2Object);
            });
        });

        describe('elimination', function () {
            beforeEach(function () {
                return contextRef.setupTestAsync(fourPlayerSetup({
                    player2: { base: { card: 'administrators-tower', damage: 29 } },
                    player4: { base: { card: 'capital-city', damage: 3 } },
                }));
            });

            it('skips an eliminated player for the rest of the phase and ranks the survivors by remaining HP', function () {
                const { context } = contextRef;

                context.player1.clickPrompt('Claim Blast');
                expect(context.player2Object.eliminated).toBeTrue();
                expect(context.player2.findCardByName('battlefield-marine')).toBeInZone('outsideTheGame', context.player2);

                // player2 is skipped, and player1 has not been damaged so there is nothing to heal
                expect(context.player3).toBeActivePlayer();
                expect(context.p1Base.damage).toBe(0);
                expect(context.p3Base.damage).toBe(1);
                expect(context.p4Base.damage).toBe(4);

                // three players remain: Initiative and Plan are still claimable so nobody can pass yet
                expect(context.player3).toHaveDisabledPromptButton('Pass');
                context.player3.clickPrompt('Claim Initiative');
                expect(context.player4).toBeActivePlayer();
                context.player4.clickPrompt('Claim Plan');
                context.player4.clickCard(context.player4.findCardByName('battlefield-marine'));

                // player1 already claimed Blast, so no one is left acting: the phase ends and with it the game
                expect(context.game).toBeOver();
                // player1 has 30 HP left, player3 29, player4 26
                expect(context.player1).toBeGameWinner();
            });
        });
    });
});
