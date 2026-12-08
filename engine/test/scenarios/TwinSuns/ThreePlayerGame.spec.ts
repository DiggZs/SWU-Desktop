describe('Twin Suns with three players', function () {
    integration(function (contextRef) {
        const threePlayerSetup = (overrides: Record<string, any> = {}) => ({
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
        });

        /**
         * In a counter format a player may not pass while a counter is still claimable (CR 12.5.1), so to test
         * plain passing we mark every counter as already claimed, as the two-player Faux Suns specs do.
         */
        const claimAllCounters = (context) => {
            context.game.isInitiativeClaimed = true;
            context.game.isPlanCounterClaimed = true;
            context.game.isBlastCounterClaimed = true;
            context.game.continue();
        };

        describe('turn order', function () {
            beforeEach(function () {
                return contextRef.setupTestAsync(threePlayerSetup());
            });

            it('seats the players clockwise and gives each a seat index', function () {
                const { context } = contextRef;

                expect(context.game.getPlayers().map((player) => player.name)).toEqual(['player1', 'player2', 'player3']);
                expect(context.player3Object.seatIndex).toBe(2);
                expect(context.player1Object.opponents).toEqual([context.player2Object, context.player3Object]);
                expect(context.player3Object.opponents).toEqual([context.player1Object, context.player2Object]);
                expect(context.game.isMultiplayer).toBeTrue();
                expect(context.game.isCounterFormat).toBeTrue();
            });

            it('passes the action clockwise and only ends the phase after every player passes in a row', function () {
                const { context } = contextRef;
                claimAllCounters(context);

                expect(context.player1).toBeActivePlayer();
                context.player1.passAction();
                expect(context.player2).toBeActivePlayer();
                context.player2.passAction();
                expect(context.player3).toBeActivePlayer();

                // an action resets the run of passes
                context.player3.clickCard(context.player3.findCardByName('battlefield-marine'));
                expect(context.player3.findCardByName('battlefield-marine')).toBeInZone('groundArena', context.player3);
                expect(context.game.currentPhase).toBe('action');
                expect(context.player1).toBeActivePlayer();

                context.player1.passAction();
                context.player2.passAction();
                expect(context.game.currentPhase).toBe('action');
                expect(context.player3).toBeActivePlayer();

                // the third consecutive pass ends the phase
                context.player3.passAction();
                expect(context.game.currentPhase).toBe('regroup');
            });

            it('keeps the active player acting once every other player has passed for the phase', function () {
                const { context } = contextRef;
                claimAllCounters(context);

                context.player1.passAction();
                context.player2.passAction();

                // player3 acts: player1 and player2 have passed only once, so they are still in the phase
                context.player3.clickCard(context.player3.findCardByName('battlefield-marine'));
                expect(context.player1).toBeActivePlayer();
                context.player1.passAction();
                context.player2.passAction();

                // player3 is the only player who has not passed since the last action; their pass ends the phase
                expect(context.player3).toBeActivePlayer();
                context.player3.passAction();
                expect(context.game.currentPhase).toBe('regroup');
            });

            it('deals Blast damage to every opponent\'s base', function () {
                const { context } = contextRef;

                context.player1.clickPrompt('Claim Blast');

                expect(context.p1Base.damage).toBe(0);
                expect(context.p2Base.damage).toBe(1);
                expect(context.p3Base.damage).toBe(1);
                expect(context.player2).toBeActivePlayer();
            });

            it('lets a player who has claimed a counter drop out of the rotation', function () {
                const { context } = contextRef;

                context.player1.clickPrompt('Claim Initiative');
                expect(context.player2).toBeActivePlayer();
                context.player2.clickCard(context.player2.findCardByName('battlefield-marine'));
                expect(context.player3).toBeActivePlayer();
                context.player3.clickCard(context.player3.findCardByName('battlefield-marine'));

                // player1 has left the phase, so the rotation goes player2 -> player3 only
                expect(context.player2).toBeActivePlayer();
                context.player2.clickPrompt('Claim Blast');
                expect(context.p1Base.damage).toBe(1);
                expect(context.p3Base.damage).toBe(1);

                // player3 is the only player still acting and the Plan counter is still unclaimed, so they cannot pass
                expect(context.player3).toBeActivePlayer();
                expect(context.game.currentPhase).toBe('action');
                expect(context.player3).toHaveExactPromptButtons(['Pass', 'Claim Plan']);
                expect(context.player3).toHaveDisabledPromptButton('Pass');
            });
        });

        describe('elimination', function () {
            beforeEach(function () {
                return contextRef.setupTestAsync(threePlayerSetup({
                    player1: { base: { card: 'kestro-city', damage: 10 } },
                    player3: { base: { card: 'echo-base', damage: 29 } },
                }));
            });

            it('removes a player whose base is defeated, heals the player responsible and ends the game at the end of the phase', function () {
                const { context } = contextRef;

                context.player1.clickPrompt('Claim Blast');

                // player3's base took its last point of damage from player1's Blast
                expect(context.player3Object.eliminated).toBeTrue();
                expect(context.player3.findCardByName('battlefield-marine')).toBeInZone('outsideTheGame', context.player3);
                expect(context.player3Object.drawDeck.length).toBe(0);
                expect(context.player3Object.resources.length).toBe(0);

                // player1 heals 5 for the elimination (CR 12.6.2)
                expect(context.p1Base.damage).toBe(5);
                expect(context.p2Base.damage).toBe(1);

                // the game goes on until the end of the phase
                expect(context.game.isEnded).toBeFalse();
                expect(context.player2).toBeActivePlayer();
                // only two players remain, so only two counters are claimable and player2 may not pass (CR 12.5.1)
                expect(context.player2).toHaveDisabledPromptButton('Pass');
                context.player2.clickPrompt('Claim Initiative');

                // player1 has claimed Blast and player3 is out: the claim ends the phase, and with it the game
                expect(context.game).toBeOver();
                // player1 has 25 HP left, player2 29: player2 wins
                expect(context.player2).toBeGameWinner();
            });
        });
    });
});
