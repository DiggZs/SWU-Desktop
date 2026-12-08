// Cards whose text has "an opponent" choose, "its controller" decide or "each player" choose, played with three players:
// the controller picks which opponent it is (CR 11.4.2) and that player chooses among their own cards only,
// "its controller" is the controller of the chosen card, and "each player" is every player in turn.
describe('Cards that have an opponent or each player choose, with three players', function () {
    integration(function (contextRef) {
        const setup = (overrides: Record<string, any> = {}) => contextRef.setupTestAsync({
            phase: 'action',
            format: 'twinSuns',
            player1: { leader: 'luke-skywalker#faithful-friend', base: 'kestro-city', hasInitiative: true, ...overrides.player1 },
            player2: { leader: 'darth-vader#dark-lord-of-the-sith', base: 'administrators-tower', ...overrides.player2 },
            player3: { leader: 'sabine-wren#galvanized-revolutionary', base: 'echo-base', ...overrides.player3 },
        });

        describe('"an opponent chooses":', function () {
            it('Power of the Dark Side has the chosen opponent defeat one of their own units', async function () {
                await setup({
                    player1: { hand: ['power-of-the-dark-side'] },
                    player2: { groundArena: ['wampa'] },
                    player3: { groundArena: ['atst', 'pyke-sentinel'] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.powerOfTheDarkSide);
                expect(context.player1).toHavePrompt('Choose an opponent');
                expect(context.player1).toHaveExactPromptButtons(['player2', 'player3', 'Cancel']);
                context.player1.clickPrompt('player3');

                expect(context.player3).toBeAbleToSelectExactly([context.atst, context.pykeSentinel]);
                context.player3.clickCard(context.atst);

                expect(context.atst).toBeInZone('discard', context.player3);
                expect(context.wampa).toBeInZone('groundArena', context.player2);
                expect(context.player2).toBeActivePlayer();
            });

            it('Avenger has the chosen opponent, not the defending player, defeat one of their own non-leader units', async function () {
                await setup({
                    player1: { spaceArena: ['avenger#hunting-star-destroyer'] },
                    player2: { groundArena: ['wampa'] },
                    player3: { groundArena: ['atst', 'pyke-sentinel'], leader: { card: 'sabine-wren#galvanized-revolutionary', deployed: true } },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.avenger);
                context.player1.clickCard(context.p2Base);
                context.player1.clickPrompt('player3');

                expect(context.player3).toBeAbleToSelectExactly([context.atst, context.pykeSentinel]);
                context.player3.clickCard(context.pykeSentinel);

                expect(context.pykeSentinel).toBeInZone('discard', context.player3);
                expect(context.wampa).toBeInZone('groundArena', context.player2);
            });

            it('I Had No Choice has the chosen opponent pick which unit returns to hand', async function () {
                await setup({
                    player1: { hand: ['i-had-no-choice'] },
                    player2: { groundArena: ['wampa'] },
                    player3: { groundArena: ['atst'] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.iHadNoChoice);
                context.player1.clickPrompt('player3');
                context.player1.clickCard(context.wampa);
                context.player1.clickCard(context.atst);
                context.player1.clickDone();

                expect(context.player3).toBeAbleToSelectExactly([context.wampa, context.atst]);
                context.player3.clickCard(context.wampa);

                expect(context.wampa).toBeInZone('hand', context.player2);
                expect(context.atst).toBeInBottomOfDeck(context.player3, 1);
            });

            it('Let the Wookiee Win has the chosen opponent choose the effect', async function () {
                await setup({
                    player1: { hand: ['let-the-wookiee-win'], groundArena: [{ card: 'battlefield-marine', exhausted: true }] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.letTheWookieeWin);
                context.player1.clickPrompt('player3');
                expect(context.player1.exhaustedResourceCount).toBeGreaterThan(0);

                expect(context.player2).not.toHavePrompt('Choose an effect for Let the Wookiee Win');
                expect(context.player3).toHavePrompt('Choose an effect for Let the Wookiee Win');
                context.player3.clickPrompt('Your opponent readies up to 6 resources');

                expect(context.player1.exhaustedResourceCount).toBe(0);
                expect(context.battlefieldMarine.exhausted).toBeTrue();
            });

            it('Cad Bane (leader side) has the chosen opponent pick one of their own units after the leader is exhausted', async function () {
                await setup({
                    player1: { leader: 'cad-bane#he-who-needs-no-introduction', hand: ['pyke-sentinel'] },
                    player2: { groundArena: ['wampa'] },
                    player3: { groundArena: ['atst', 'battlefield-marine'] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.pykeSentinel);
                context.player1.clickPrompt('Trigger');
                expect(context.p1Leader.exhausted).toBeTrue();
                context.player1.clickPrompt('player3');

                expect(context.player3).toBeAbleToSelectExactly([context.atst, context.battlefieldMarine]);
                context.player3.clickCard(context.atst);

                expect(context.atst.damage).toBe(1);
                expect(context.wampa.damage).toBe(0);
            });

            it('Cad Bane (leader unit side) has the chosen opponent pick one of their own units', async function () {
                await setup({
                    player1: { leader: { card: 'cad-bane#he-who-needs-no-introduction', deployed: true }, hand: ['pyke-sentinel'] },
                    player2: { groundArena: ['wampa'] },
                    player3: { groundArena: ['atst', 'battlefield-marine'] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.pykeSentinel);
                context.player1.clickPrompt('Trigger');
                context.player1.clickPrompt('player3');

                expect(context.player3).toBeAbleToSelectExactly([context.atst, context.battlefieldMarine]);
                context.player3.clickCard(context.battlefieldMarine);

                expect(context.battlefieldMarine.damage).toBe(2);
                expect(context.wampa.damage).toBe(0);
            });

            it('Grey Squadron Y-Wing has the chosen opponent pick their own unit or base', async function () {
                await setup({
                    player1: { spaceArena: ['grey-squadron-ywing'] },
                    player2: { groundArena: ['wampa'] },
                    player3: { groundArena: ['atst'] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.greySquadronYwing);
                context.player1.clickCard(context.p2Base);
                context.player1.clickPrompt('player3');

                expect(context.player3).toBeAbleToSelectExactly([context.atst, context.p3Base]);
                context.player3.clickCard(context.atst);

                expect(context.player1).toHavePassAbilityPrompt('Deal 2 damage to AT-ST');
                context.player1.clickPrompt('Trigger');
                expect(context.atst.damage).toBe(2);
                expect(context.wampa.damage).toBe(0);
            });

            it('The Tragedy of Plagueis has the chosen opponent defeat one of their own units', async function () {
                await setup({
                    player1: { hand: ['the-tragedy-of-plagueis'], groundArena: ['battlefield-marine'] },
                    player2: { groundArena: ['wampa'] },
                    player3: { groundArena: ['atst', 'pyke-sentinel'] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.theTragedyOfPlagueis);
                context.player1.clickPrompt('player3');
                expect(context.player1).toBeAbleToSelectExactly([context.battlefieldMarine]);
                context.player1.clickCard(context.battlefieldMarine);

                expect(context.player3).toBeAbleToSelectExactly([context.atst, context.pykeSentinel]);
                context.player3.clickCard(context.atst);

                expect(context.atst).toBeInZone('discard', context.player3);
                expect(context.wampa).toBeInZone('groundArena', context.player2);
            });

            it('Cal Kestis (leader side) has the chosen opponent exhaust one of their own ready units', async function () {
                await setup({
                    player1: { leader: 'cal-kestis#i-cant-keep-hiding', hasForceToken: true },
                    player2: { groundArena: ['wampa'] },
                    player3: { groundArena: ['atst', 'battlefield-marine', { card: 'pyke-sentinel', exhausted: true }] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.p1Leader);
                context.player1.clickPrompt('An opponent chooses a ready unit they control. Exhaust that unit');
                context.player1.clickPrompt('player3');

                expect(context.player3).toBeAbleToSelectExactly([context.atst, context.battlefieldMarine]);
                context.player3.clickCard(context.atst);

                expect(context.atst.exhausted).toBeTrue();
                expect(context.wampa.exhausted).toBeFalse();
            });

            it('Cal Kestis (leader unit side) has the chosen opponent exhaust one of their own ready units', async function () {
                await setup({
                    player1: { leader: { card: 'cal-kestis#i-cant-keep-hiding', deployed: true } },
                    player2: { groundArena: ['wampa'] },
                    player3: { groundArena: ['atst', 'battlefield-marine'] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.p1Leader);
                context.player1.clickCard(context.p2Base);
                context.player1.clickPrompt('player3');

                expect(context.player3).toBeAbleToSelectExactly([context.atst, context.battlefieldMarine]);
                context.player3.clickCard(context.battlefieldMarine);

                expect(context.battlefieldMarine.exhausted).toBeTrue();
                expect(context.wampa.exhausted).toBeFalse();
            });

            it('Watto has the chosen opponent choose the effect', async function () {
                await setup({
                    player1: { groundArena: ['watto#no-money-no-parts-no-deal'], deck: ['atst', 'atst'] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.watto);
                context.player1.clickCard(context.p2Base);
                context.player1.clickPrompt('player3');

                expect(context.player2).not.toHavePrompt('Choose an effect for Watto');
                expect(context.player3).toHavePrompt('Choose an effect for Watto');
                context.player3.clickPrompt('Your opponent draws a card');

                expect(context.player1.handSize).toBe(1);
                expect(context.player3.handSize).toBe(0);
            });

            it('Grand Admiral Thrawn has the chosen opponent decide, and captures only one of their own units', async function () {
                await setup({
                    player1: { hand: ['grand-admiral-thrawn#grand-schemer'], resources: 12 },
                    player2: { groundArena: ['wampa'] },
                    player3: { groundArena: ['atst', 'pyke-sentinel'] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.grandAdmiralThrawn);
                context.player1.clickPrompt('player3');

                expect(context.player3).toHaveExactPromptButtons(['Choose a non-leader unit to be captured', 'Opponent readies Grand Admiral Thrawn']);
                context.player3.clickPrompt('Choose a non-leader unit to be captured');
                expect(context.player3).toBeAbleToSelectExactly([context.atst, context.pykeSentinel]);
                context.player3.clickCard(context.pykeSentinel);

                expect(context.pykeSentinel).toBeCapturedBy(context.grandAdmiralThrawn);
                expect(context.wampa).toBeInZone('groundArena', context.player2);
            });

            it('Jabba\'s Rancor has the chosen opponent pick one of their own ground units', async function () {
                await setup({
                    player1: { groundArena: ['jabbas-rancor#snack-time'] },
                    player2: { groundArena: ['wampa'] },
                    player3: { groundArena: ['atst', 'pyke-sentinel'], spaceArena: ['awing'] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.jabbasRancor);
                context.player1.clickCard(context.p2Base);
                context.player1.clickPrompt('player3');

                expect(context.player3).toBeAbleToSelectExactly([context.atst, context.pykeSentinel]);
                context.player3.clickCard(context.atst);

                context.player1.clickPrompt('Trigger');
                expect(context.atst).toBeInZone('discard', context.player3);
                expect(context.wampa.damage).toBe(0);
            });

            it('Cid Scaleback has the chosen opponent give a Weakness token to one of their own units', async function () {
                await setup({
                    player1: { hand: ['cid-scaleback#cant-be-trusted'] },
                    player2: { groundArena: ['wampa'] },
                    player3: { groundArena: ['atst', 'pyke-sentinel'] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.cidScaleback);
                context.player1.clickPrompt('player3');

                expect(context.player3).toBeAbleToSelectExactly([context.atst, context.pykeSentinel]);
                context.player3.clickCard(context.atst);

                expect(context.atst).toHaveExactUpgradeNames(['weakness']);
                expect(context.wampa).toHaveExactUpgradeNames([]);
            });

            it('Cid Scaleback still works when only the second opponent has a unit', async function () {
                await setup({
                    player1: { hand: ['cid-scaleback#cant-be-trusted'] },
                    player3: { groundArena: ['atst', 'pyke-sentinel'] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.cidScaleback);
                context.player1.clickPrompt('player3');

                expect(context.player3).toBeAbleToSelectExactly([context.atst, context.pykeSentinel]);
                context.player3.clickCard(context.pykeSentinel);

                expect(context.pykeSentinel).toHaveExactUpgradeNames(['weakness']);
            });

            it('Separatist Harbinger has the chosen opponent pick their own unit or base', async function () {
                await setup({
                    player1: { hand: ['separatist-harbinger'], resources: 12 },
                    player2: { groundArena: ['wampa'] },
                    player3: { groundArena: ['atst'] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.separatistHarbinger);
                context.player1.clickPrompt('player3');

                expect(context.player3).toBeAbleToSelectExactly([context.atst, context.p3Base]);
                context.player3.clickCard(context.p3Base);

                context.player1.clickPrompt('Trigger');
                expect(context.p3Base.damage).toBe(2);
                expect(context.p2Base.damage).toBe(0);
            });

            it('Stolen AT-Hauler may be played from the discard pile by the chosen opponent only', async function () {
                await setup({
                    player1: { spaceArena: ['stolen-athauler'], hand: ['takedown'] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.takedown);
                context.player1.clickCard(context.stolenAthauler);
                context.player1.clickPrompt('player3');
                expect(context.stolenAthauler).toBeInZone('discard', context.player1);
                context.game.isInitiativeClaimed = true;
                context.game.isPlanCounterClaimed = true;
                context.game.isBlastCounterClaimed = true;
                context.game.continue();

                expect(context.stolenAthauler).not.toHaveAvailableActionWhenClickedBy(context.player2);
                context.player2.passAction();

                context.player3.clickCard(context.stolenAthauler);
                expect(context.stolenAthauler).toBeInZone('spaceArena', context.player3);
            });

            it('DJ takes a resource from the chosen opponent and returns it to its owner when he leaves play', async function () {
                await setup({
                    player1: {
                        leader: 'han-solo#audacious-smuggler',
                        base: 'chopper-base',
                        resources: ['dj#blatant-thief', ...Array(9).fill('atst')],
                    },
                    player2: { hand: ['vanquish'], resources: 8 },
                    player3: { resources: 5 },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.dj);
                context.player1.clickPrompt('player3');

                // DJ left the resources, Smuggle replaced him with the top card of the deck, and one resource was taken
                expect(context.player1.resources.length).toBe(11);
                expect(context.player2.resources.length).toBe(8);
                expect(context.player3.resources.length).toBe(4);
                const stolenResource = context.player1.resources.find((resource) => resource.owner === context.player3Object);
                expect(stolenResource).toBeTruthy();

                context.player2.clickCard(context.vanquish);
                context.player2.clickCard(context.dj);

                expect(stolenResource.controller).toBe(context.player3Object);
                expect(context.player1.resources.length).toBe(10);
                expect(context.player2.resources.length).toBe(8);
                expect(context.player3.resources.length).toBe(5);
            });
        });

        describe('"its controller":', function () {
            it('I Am Your Father is decided by the controller of the chosen unit', async function () {
                await setup({
                    player1: { hand: ['i-am-your-father'], deck: ['atst', 'atst', 'atst', 'atst'] },
                    player2: { groundArena: ['wampa'] },
                    player3: { groundArena: ['consular-security-force'] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.iAmYourFather);
                expect(context.player1).toBeAbleToSelectExactly([context.wampa, context.consularSecurityForce]);
                context.player1.clickCard(context.consularSecurityForce);

                expect(context.player2).not.toHaveEnabledPromptButton('Draw');
                expect(context.player3).toHaveEnabledPromptButtons(['Damage', 'Draw']);
                context.player3.clickPrompt('Draw');

                expect(context.consularSecurityForce.damage).toBe(0);
                expect(context.player1.handSize).toBe(3);
            });

            it('A Precarious Predicament is decided by the controller of the chosen unit', async function () {
                await setup({
                    player1: { hand: ['a-precarious-predicament'] },
                    player2: { groundArena: ['wampa'] },
                    player3: { groundArena: ['atst'] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.aPrecariousPredicament);
                expect(context.player1).toBeAbleToSelectExactly([context.wampa, context.atst]);
                context.player1.clickCard(context.atst);

                expect(context.player2).not.toHaveEnabledPromptButton('Return');
                expect(context.player3).toHaveEnabledPromptButtons(['Return', 'Play']);
                context.player3.clickPrompt('Return');

                expect(context.atst).toBeInZone('hand', context.player3);
                expect(context.wampa).toBeInZone('groundArena', context.player2);
            });

            it('Display Piece has the controller of the defeated unit resource it', async function () {
                await setup({
                    player1: { hand: ['display-piece'] },
                    player2: { groundArena: ['wampa'], resources: 5 },
                    player3: { groundArena: ['atst'], resources: 5 },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.displayPiece);
                expect(context.player1).toBeAbleToSelectExactly([context.wampa, context.atst]);
                context.player1.clickCard(context.atst);

                expect(context.atst).toBeInZone('resource', context.player3);
                expect(context.player3.resources.length).toBe(6);
                expect(context.player2.resources.length).toBe(5);
            });
        });

        describe('"each player" and "each opponent":', function () {
            it('Merciless Contest has every player defeat one of their own non-leader units', async function () {
                await setup({
                    player1: { hand: ['merciless-contest'], groundArena: ['battlefield-marine', 'death-star-stormtrooper'] },
                    player2: { groundArena: ['wampa', 'pyke-sentinel'] },
                    player3: { groundArena: ['atst', 'consular-security-force'] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.mercilessContest);

                context.player1.clickPrompt('player2');
                expect(context.player2).toBeAbleToSelectExactly([context.wampa, context.pykeSentinel]);
                context.player2.clickCard(context.wampa);
                expect(context.player3).toBeAbleToSelectExactly([context.atst, context.consularSecurityForce]);
                context.player3.clickCard(context.atst);
                expect(context.player1).toBeAbleToSelectExactly([context.battlefieldMarine, context.deathStarStormtrooper]);
                context.player1.clickCard(context.battlefieldMarine);

                expect(context.wampa).toBeInZone('discard', context.player2);
                expect(context.atst).toBeInZone('discard', context.player3);
                expect(context.battlefieldMarine).toBeInZone('discard', context.player1);
                expect(context.pykeSentinel).toBeInZone('groundArena', context.player2);
                expect(context.consularSecurityForce).toBeInZone('groundArena', context.player3);
                expect(context.deathStarStormtrooper).toBeInZone('groundArena', context.player1);
            });

            it('Time of Crisis has every player keep one of their own units and damages all the others', async function () {
                await setup({
                    player1: { hand: ['time-of-crisis'], groundArena: ['battlefield-marine', 'consular-security-force'] },
                    player2: { groundArena: ['wampa', 'atst'] },
                    player3: { groundArena: ['reinforcement-walker', 'pyke-sentinel'] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.timeOfCrisis);

                expect(context.player1).toBeAbleToSelectExactly([context.battlefieldMarine, context.consularSecurityForce]);
                context.player1.clickCard(context.battlefieldMarine);
                context.player1.clickPrompt('player2');
                expect(context.player2).toBeAbleToSelectExactly([context.wampa, context.atst]);
                context.player2.clickCard(context.wampa);
                expect(context.player3).toBeAbleToSelectExactly([context.reinforcementWalker, context.pykeSentinel]);
                context.player3.clickCard(context.pykeSentinel);

                expect(context.battlefieldMarine.damage).toBe(0);
                expect(context.wampa.damage).toBe(0);
                expect(context.pykeSentinel.damage).toBe(0);
                expect(context.consularSecurityForce.damage).toBe(3);
                expect(context.atst.damage).toBe(3);
                expect(context.reinforcementWalker.damage).toBe(3);
                expect(context.player2).toBeActivePlayer();
            });

            it('Time of Crisis still asks a player with a single unit, and skips a player with none', async function () {
                await setup({
                    player1: { hand: ['time-of-crisis'] },
                    player2: { groundArena: ['wampa'] },
                    player3: { groundArena: ['atst', 'pyke-sentinel'] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.timeOfCrisis);

                context.player1.clickPrompt('player2');
                expect(context.player2).toBeAbleToSelectExactly([context.wampa]);
                context.player2.clickCard(context.wampa);
                expect(context.player3).toBeAbleToSelectExactly([context.atst, context.pykeSentinel]);
                context.player3.clickCard(context.pykeSentinel);

                expect(context.wampa.damage).toBe(0);
                expect(context.pykeSentinel.damage).toBe(0);
                expect(context.atst.damage).toBe(3);
            });

            it('Rhydonium Detonation lets every player in turn return a unit before the rest is defeated', async function () {
                await setup({
                    player1: { hand: ['rhydonium-detonation'], groundArena: ['battlefield-marine'], resources: 12 },
                    player2: { groundArena: ['wampa'] },
                    player3: { groundArena: ['atst', 'pyke-sentinel'] },
                });
                const { context } = contextRef;
                const allUnits = [context.battlefieldMarine, context.wampa, context.atst, context.pykeSentinel];

                context.player1.clickCard(context.rhydoniumDetonation);

                expect(context.player1).toBeAbleToSelectExactly(allUnits);
                context.player1.clickCard(context.battlefieldMarine);
                context.player1.clickPrompt('player2');
                expect(context.player2).toBeAbleToSelectExactly(allUnits);
                context.player2.clickPrompt('Choose nothing');
                expect(context.player3).toBeAbleToSelectExactly(allUnits);
                context.player3.clickCard(context.atst);

                expect(context.battlefieldMarine).toBeInZone('hand', context.player1);
                expect(context.atst).toBeInZone('hand', context.player3);
                expect(context.wampa).toBeInZone('discard', context.player2);
                expect(context.pykeSentinel).toBeInZone('discard', context.player3);
            });

            it('Governor\'s Shuttle has every player defeat one of their own units', async function () {
                await setup({
                    player1: { hand: ['governors-shuttle'], groundArena: ['battlefield-marine'], resources: 12 },
                    player2: { groundArena: ['wampa', 'pyke-sentinel'] },
                    player3: { groundArena: ['atst', 'consular-security-force'] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.governorsShuttle);

                context.player1.clickPrompt('player2');
                expect(context.player2).toBeAbleToSelectExactly([context.wampa, context.pykeSentinel]);
                context.player2.clickCard(context.pykeSentinel);
                expect(context.player3).toBeAbleToSelectExactly([context.atst, context.consularSecurityForce]);
                context.player3.clickCard(context.consularSecurityForce);
                expect(context.player1).toBeAbleToSelectExactly([context.battlefieldMarine, context.governorsShuttle]);
                context.player1.clickCard(context.battlefieldMarine);

                expect(context.pykeSentinel).toBeInZone('discard', context.player2);
                expect(context.consularSecurityForce).toBeInZone('discard', context.player3);
                expect(context.battlefieldMarine).toBeInZone('discard', context.player1);
                expect(context.wampa).toBeInZone('groundArena', context.player2);
                expect(context.atst).toBeInZone('groundArena', context.player3);
            });

            it('Wrecker has every player choose one of their own units to take 3 damage', async function () {
                await setup({
                    player1: { hand: ['wrecker#wrecking-the-empire'], groundArena: ['consular-security-force'], resources: 12 },
                    player2: { groundArena: ['wampa'], spaceArena: ['awing'] },
                    player3: { groundArena: ['atst', 'reinforcement-walker'] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.wrecker);

                context.player1.clickPrompt('player2');
                expect(context.player2).toBeAbleToSelectExactly([context.wampa, context.awing]);
                context.player2.clickCard(context.wampa);
                expect(context.player3).toBeAbleToSelectExactly([context.atst, context.reinforcementWalker]);
                context.player3.clickCard(context.atst);
                expect(context.player1).toBeAbleToSelectExactly([context.consularSecurityForce, context.wrecker]);
                context.player1.clickCard(context.consularSecurityForce);

                expect(context.wampa.damage).toBe(3);
                expect(context.atst.damage).toBe(3);
                expect(context.consularSecurityForce.damage).toBe(3);
                expect(context.reinforcementWalker.damage).toBe(0);
                expect(context.wrecker.damage).toBe(0);
            });

            it('Admiral Ozzel lets each opponent in turn ready a unit', async function () {
                await setup({
                    player1: { groundArena: ['admiral-ozzel#overconfident'], hand: ['death-star-stormtrooper'] },
                    player2: { groundArena: [{ card: 'wampa', exhausted: true }] },
                    player3: { groundArena: [{ card: 'atst', exhausted: true }] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.admiralOzzel);
                context.player1.clickPrompt('Play an Imperial unit from your hand. It enters play ready');
                context.player1.clickCard(context.deathStarStormtrooper);

                context.player1.clickPrompt('player2');
                expect(context.player2).toHavePrompt('Ready a unit');
                context.player2.clickCard(context.wampa);
                expect(context.player3).toHavePrompt('Ready a unit');
                context.player3.clickCard(context.atst);

                expect(context.wampa.exhausted).toBeFalse();
                expect(context.atst.exhausted).toBeFalse();
                expect(context.player2).toBeActivePlayer();
            });
        });
    });
});

describe('Cards that have each player choose, in Doubles', function () {
    integration(function (contextRef) {
        it('Merciless Contest has the teammate and both opponents each defeat one of their own units', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                gameMode: 'doubles',
                player1: { leader: 'luke-skywalker#faithful-friend', base: 'kestro-city', resources: 12, hasInitiative: true, hand: ['merciless-contest'], groundArena: ['battlefield-marine'] },
                player2: { leader: 'sabine-wren#galvanized-revolutionary', base: 'echo-base', groundArena: ['pyke-sentinel', 'death-star-stormtrooper'] },
                player3: { leader: 'darth-vader#dark-lord-of-the-sith', base: 'administrators-tower', groundArena: ['wampa'] },
                player4: { leader: 'iden-versio#inferno-squad-commander', base: 'capital-city', groundArena: ['atst'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.mercilessContest);

            context.player1.clickPrompt('player2');
            context.player1.clickPrompt('player3');
            expect(context.player2).toBeAbleToSelectExactly([context.pykeSentinel, context.deathStarStormtrooper]);
            context.player2.clickCard(context.pykeSentinel);
            expect(context.player3).toBeAbleToSelectExactly([context.wampa]);
            context.player3.clickCard(context.wampa);
            expect(context.player4).toBeAbleToSelectExactly([context.atst]);
            context.player4.clickCard(context.atst);
            // a unit they control: not the teammate's, although it is friendly
            expect(context.player1).toBeAbleToSelectExactly([context.battlefieldMarine]);
            context.player1.clickCard(context.battlefieldMarine);

            expect(context.pykeSentinel).toBeInZone('discard', context.player2);
            expect(context.wampa).toBeInZone('discard', context.player3);
            expect(context.atst).toBeInZone('discard', context.player4);
            expect(context.battlefieldMarine).toBeInZone('discard', context.player1);
            expect(context.deathStarStormtrooper).toBeInZone('groundArena', context.player2);
        });
    });
});
