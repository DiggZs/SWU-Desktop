// CR 11.4.5: "During an attack, if the defending player loses control of the defending unit to a player other than the
// attacking player, the attack continues with the new controller becoming the defending player."
describe('A defending unit that changes controller during an attack, with three players', function () {
    integration(function (contextRef) {
        it('stays in the attack when it passes to a third player', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                format: 'twinSuns',
                player1: {
                    leader: 'luke-skywalker#faithful-friend',
                    base: 'kestro-city',
                    hasInitiative: true,
                    groundArena: ['poe-dameron#quick-to-improvise'],
                    hand: ['wampa'],
                },
                player2: { leader: 'darth-vader#dark-lord-of-the-sith', base: 'administrators-tower', hand: ['traitorous'], resources: 8 },
                player3: { leader: 'sabine-wren#galvanized-revolutionary', base: 'echo-base', groundArena: ['battlefield-marine'] },
            });
            const { context } = contextRef;
            context.game.isInitiativeClaimed = true;
            context.game.isPlanCounterClaimed = true;
            context.game.isBlastCounterClaimed = true;
            context.game.continue();

            // player2 takes player3's unit with Traitorous
            context.player1.passAction();
            context.player2.clickCard(context.traitorous);
            context.player2.clickCard(context.battlefieldMarine);
            expect(context.battlefieldMarine.controller).toBe(context.player2Object);
            context.player3.passAction();

            // player1 attacks it and defeats Traitorous on attack: the unit goes back to player3 in the middle of the attack
            context.player1.clickCard(context.poeDameron);
            context.player1.clickCard(context.battlefieldMarine);
            context.player1.clickCard(context.wampa);
            context.player1.clickPrompt('Done');
            context.player1.clickPrompt('player2');
            context.player1.clickPrompt('Defeat an upgrade.');
            context.player1.clickCard(context.traitorous);

            // the attack carries on against the same unit, now defended by player3
            expect(context.battlefieldMarine).toBeInZone('discard', context.player3);
            expect(context.poeDameron.damage).toBe(3);
            expect(context.p2Base.damage).toBe(0);
            expect(context.p3Base.damage).toBe(0);
        });
    });
});
