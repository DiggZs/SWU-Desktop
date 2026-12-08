describe('Twin Suns player elimination cleanup (CR 11.3)', function () {
    integration(function (contextRef) {
        beforeEach(function () {
            return contextRef.setupTestAsync({
                phase: 'action',
                format: 'twinSuns',
                player1: {
                    leader: 'luke-skywalker#faithful-friend',
                    secondLeader: 'saw-gerrera#bring-down-the-empire',
                    base: 'kestro-city',
                    hand: ['wampa'],
                    deck: ['wampa', 'wampa'],
                    hasInitiative: true,
                    // player1 controls a unit that player2 owns, and holds a player2 unit captive
                    groundArena: [
                        { card: 'wampa', capturedUnits: ['battlefield-marine'] },
                        { card: 'pyke-sentinel', owner: 'player2' },
                        // player1's own unit carrying an upgrade that player2 owns
                        { card: 'battlefield-marine', upgrades: [{ card: 'resilient', ownerAndController: 'player2' }] },
                    ],
                },
                player2: {
                    leader: 'darth-vader#dark-lord-of-the-sith',
                    secondLeader: 'grand-inquisitor#hunting-the-jedi',
                    base: { card: 'administrators-tower', damage: 29 },
                    hand: ['moment-of-peace'],
                    deck: ['wampa'],
                    resources: 4,
                    // player2 controls a unit that player1 owns, holds a player1 unit captive, and has player1's upgrade on their own unit
                    groundArena: [
                        { card: 'wampa', upgrades: [{ card: 'entrenched', ownerAndController: 'player1' }] },
                    ],
                    spaceArena: [
                        { card: 'alliance-xwing', owner: 'player1' },
                        { card: 'cartel-spacer', capturedUnits: [{ card: 'consular-security-force', owner: 'player1' }] },
                    ],
                },
                player3: {
                    leader: 'sabine-wren#galvanized-revolutionary',
                    base: 'echo-base',
                    hand: ['battlefield-marine'],
                    deck: ['wampa', 'wampa'],
                    groundArena: ['battlefield-marine'],
                },
            });
        });

        it('removes everything the eliminated player owns and returns the rest to its owners', function () {
            const { context } = contextRef;

            const p1Wampa = context.player1.findCardByName('wampa', 'groundArena');
            const capturedByP1 = p1Wampa.captureZone.cards[0];
            const p1Marine = context.player1.findCardByName('battlefield-marine', 'groundArena');
            const p2OwnedUpgrade = p1Marine.upgrades[0];
            // the test wrapper looks cards up by owner, so player2's sentinel (controlled by player1) is found through player2
            const pykeSentinel = context.player2.findCardByName('pyke-sentinel');
            const p1OwnedXwing = context.player1.findCardByName('alliance-xwing');
            const momentOfPeace = context.player2.findCardByName('moment-of-peace');
            const cartelSpacer = context.player2.findCardByName('cartel-spacer');
            const capturedByP2 = cartelSpacer.captureZone.cards[0];
            const p2Wampa = context.player2.findCardByName('wampa', 'groundArena');
            const p1OwnedUpgrade = p2Wampa.upgrades[0];
            const p3Marine = context.player3.findCardByName('battlefield-marine', 'groundArena');

            expect(capturedByP1.owner).toBe(context.player2Object);
            expect(capturedByP2.owner).toBe(context.player1Object);
            expect(pykeSentinel.owner).toBe(context.player2Object);
            expect(pykeSentinel.controller).toBe(context.player1Object);
            expect(p2OwnedUpgrade.owner).toBe(context.player2Object);
            expect(p1OwnedUpgrade.owner).toBe(context.player1Object);

            context.player1.clickPrompt('Claim Blast');
            expect(context.player2Object.eliminated).toBeTrue();

            // cards player2 owns are removed from play, wherever they were
            expect(capturedByP1).toBeInZone('outsideTheGame', context.player2);
            expect(pykeSentinel).toBeInZone('outsideTheGame', context.player2);
            expect(p2OwnedUpgrade).toBeInZone('outsideTheGame', context.player2);
            expect(cartelSpacer).toBeInZone('outsideTheGame', context.player2);
            expect(p2Wampa).toBeInZone('outsideTheGame', context.player2);
            expect(momentOfPeace).toBeInZone('outsideTheGame', context.player2);
            expect(context.player2Object.hand.length).toBe(0);
            expect(context.player2Object.drawDeck.length).toBe(0);
            expect(context.player2Object.resources.length).toBe(0);
            expect(context.player2Object.getArenaUnits().length).toBe(0);

            // leaders and base stay where they are
            expect(context.p2Leader).toBeInZone('base', context.player2);
            expect(context.p2Base.damage).toBe(30);

            // cards other players own that were in player2's play area go to their owners' discard piles
            expect(p1OwnedXwing).toBeInZone('discard', context.player1);
            expect(p1OwnedUpgrade).toBeInZone('discard', context.player1);

            // a unit captured by player2's unit is returned to its owner's control
            expect(capturedByP2).toBeInZone('groundArena', context.player1);
            expect(capturedByP2.controller).toBe(context.player1Object);

            // player1's unit stays in play, now without player2's upgrade
            expect(p1Marine).toBeInZone('groundArena', context.player1);
            expect(p1Marine.upgrades.length).toBe(0);
            expect(p1Wampa).toBeInZone('groundArena', context.player1);
            expect(p1Wampa.captureZone.cards.length).toBe(0);

            // player3 is untouched and takes the next action
            expect(p3Marine).toBeInZone('groundArena', context.player3);
            expect(context.p3Base.damage).toBe(1);
            expect(context.player3).toBeActivePlayer();
            expect(context.game.isEnded).toBeFalse();
        });

        it('returns the initiative counter to the table when the eliminated player held it', function () {
            const { context } = contextRef;

            // player2 takes the initiative counter, then player3 acts, then player1 eliminates player2 with Blast
            context.player1.clickCard(context.player1.findCardByName('wampa', 'hand'));
            context.player2.clickPrompt('Claim Initiative');
            expect(context.game.initiativePlayer).toBe(context.player2Object);
            expect(context.player3).toBeActivePlayer();
            context.player3.clickCard(context.player3.findCardByName('battlefield-marine', 'hand'));

            expect(context.player1).toBeActivePlayer();
            context.player1.clickPrompt('Claim Blast');
            expect(context.player2Object.eliminated).toBeTrue();

            // the counter is available again, so player3 may claim it (and cannot pass while it is claimable)
            expect(context.game.isInitiativeClaimed).toBeFalse();
            expect(context.player3).toBeActivePlayer();
            expect(context.player3).toHaveExactPromptButtons(['Pass', 'Claim Initiative', 'Claim Plan']);
            expect(context.player3).toHaveDisabledPromptButton('Pass');
            context.player3.clickPrompt('Claim Initiative');
            expect(context.game.initiativePlayer).toBe(context.player3Object);

            // player1 has claimed Blast and player2 is out: the phase ends and the game with it
            expect(context.game).toBeOver();
            // player1 has 30 HP, player3 29
            expect(context.player1).toBeGameWinner();
        });
    });
});

describe('Twin Suns player elimination cleanup with tokens and control changes (CR 11.3)', function () {
    integration(function (contextRef) {
        it('removes units carrying several upgrades, tokens that already left play, and units another player controls', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                format: 'twinSuns',
                player1: {
                    leader: 'luke-skywalker#faithful-friend',
                    secondLeader: 'saw-gerrera#bring-down-the-empire',
                    base: 'kestro-city',
                    deck: ['wampa', 'wampa'],
                    hasInitiative: true,
                    groundArena: [
                        'wampa',
                        // a unit player2 owns that player1 has taken control of, carrying a token
                        { card: 'pyke-sentinel', owner: 'player2', upgrades: ['shield'] },
                    ],
                },
                player2: {
                    leader: 'darth-vader#dark-lord-of-the-sith',
                    secondLeader: 'grand-inquisitor#hunting-the-jedi',
                    base: { card: 'administrators-tower', damage: 29 },
                    deck: ['wampa'],
                    groundArena: [
                        // several upgrades on one unit, tokens among them
                        { card: 'wampa', upgrades: ['shield', 'experience', 'entrenched', 'resilient'] },
                        { card: 'battlefield-marine', upgrades: ['shield'] },
                    ],
                },
                player3: {
                    leader: 'sabine-wren#galvanized-revolutionary',
                    base: 'echo-base',
                    hand: ['battlefield-marine'],
                    deck: ['wampa', 'wampa'],
                },
            });
            const { context } = contextRef;

            const p1Wampa = context.player1.findCardByName('wampa', 'groundArena');
            const p2Wampa = context.player2.findCardByName('wampa', 'groundArena');
            const p2Marine = context.player2.findCardByName('battlefield-marine', 'groundArena');
            const pykeSentinel = context.player2.findCardByName('pyke-sentinel');
            const entrenched = context.player2.findCardByName('entrenched');
            const resilient = context.player2.findCardByName('resilient');

            expect(p2Wampa.upgrades.length).toBe(4);
            expect(pykeSentinel.controller).toBe(context.player1Object);

            // player1's attack uses up the Shield token on player2's marine, so that token has already left the game
            context.player1.clickCard(p1Wampa);
            context.player1.clickCard(p2Marine);
            expect(p2Marine.upgrades.length).toBe(0);

            context.player2.clickPrompt('Claim Initiative');
            context.player3.clickCard(context.player3.findCardByName('battlefield-marine', 'hand'));

            expect(context.player1).toBeActivePlayer();
            context.player1.clickPrompt('Claim Blast');
            expect(context.player2Object.eliminated).toBeTrue();

            // every card player2 owns is out of the game, with all of the upgrades that were on them
            expect(p2Wampa).toBeInZone('outsideTheGame', context.player2);
            expect(p2Marine).toBeInZone('outsideTheGame', context.player2);
            expect(entrenched).toBeInZone('outsideTheGame', context.player2);
            expect(resilient).toBeInZone('outsideTheGame', context.player2);
            expect(context.player2Object.getArenaUnits().length).toBe(0);

            // the unit player1 had taken control of leaves too
            expect(pykeSentinel).toBeInZone('outsideTheGame', context.player2);
            expect(context.player1Object.getArenaUnits()).toEqual([p1Wampa]);

            // the game goes on to the end of the phase with the players who are left
            expect(context.game.isEnded).toBeFalse();
            expect(context.player3).toBeActivePlayer();
        });
    });
});
