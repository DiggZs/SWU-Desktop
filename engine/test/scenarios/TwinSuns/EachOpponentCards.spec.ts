// Cards whose text speaks of "each opponent", "each player" or one particular opponent, played with three players:
// every opponent makes their own choice (CR 11.4.2), and "the defending player" / "its controller" is that player.
describe('Cards that affect each opponent, with three players', function () {
    integration(function (contextRef) {
        const setup = (overrides: Record<string, any> = {}) => contextRef.setupTestAsync({
            phase: 'action',
            format: 'twinSuns',
            player1: { leader: 'luke-skywalker#faithful-friend', base: 'kestro-city', hasInitiative: true, ...overrides.player1 },
            player2: { leader: 'darth-vader#dark-lord-of-the-sith', base: 'administrators-tower', ...overrides.player2 },
            player3: { leader: 'sabine-wren#galvanized-revolutionary', base: 'echo-base', ...overrides.player3 },
        });

        it('a Bounty on a unit its controller defeats is collected by the opponent they choose (CR Bounty 13.f)', async function () {
            await setup({
                player1: { groundArena: ['hylobon-enforcer'], hand: ['takedown'] },
            });
            const { context } = contextRef;
            const player3Hand = context.player3.handSize;

            context.player1.clickCard(context.takedown);
            context.player1.clickCard(context.hylobonEnforcer);

            expect(context.player1).toHaveExactPromptButtons(['player2', 'player3']);
            context.player1.clickPrompt('player3');
            expect(context.player3).toHavePassAbilityPrompt('Collect Bounty: Draw a card');
            context.player3.clickPrompt('Trigger');

            expect(context.player3.handSize).toBe(player3Hand + 1);
            expect(context.player2).toBeActivePlayer();
        });

        it('a Bounty goes to the opponent who defeated the unit, without asking anyone', async function () {
            await setup({
                player2: { groundArena: ['hylobon-enforcer'] },
                player3: { hand: ['takedown'] },
            });
            const { context } = contextRef;
            const player3Hand = context.player3.handSize;
            context.game.isInitiativeClaimed = true;
            context.game.isPlanCounterClaimed = true;
            context.game.isBlastCounterClaimed = true;
            context.game.continue();

            context.player1.passAction();
            context.player2.passAction();
            context.player3.clickCard(context.takedown);
            context.player3.clickCard(context.hylobonEnforcer);

            expect(context.player3).toHavePassAbilityPrompt('Collect Bounty: Draw a card');
            context.player3.clickPrompt('Trigger');
            expect(context.player3.handSize).toBe(player3Hand);
        });

        it('a card revealed to "the opponent" is shown to every opponent', async function () {
            await setup({
                player1: { hand: ['recruit'], deck: ['viper-probe-droid', 'confiscate', 'i-am-your-father', 'surprise-strike', 'vanquish'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.recruit);
            context.player1.clickCardInDisplayCardPrompt(context.viperProbeDroid);

            expect(context.player2).toHaveExactViewableDisplayPromptCards([context.viperProbeDroid]);
            context.player2.clickDone();
            expect(context.player3).toHaveExactViewableDisplayPromptCards([context.viperProbeDroid]);
            context.player3.clickDone();

            expect(context.viperProbeDroid).toBeInZone('hand', context.player1);
            expect(context.player2).toBeActivePlayer();
        });

        it('Wartime Profiteer lets each opponent in turn decide whether to ready a resource', async function () {
            await setup({
                player1: { groundArena: ['wartime-profiteer'], hand: ['takedown'] },
                player2: { resources: { readyCount: 0, exhaustedCount: 3 } },
                player3: { resources: { readyCount: 0, exhaustedCount: 3 } },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.takedown);
            context.player1.clickCard(context.wartimeProfiteer);

            context.player1.clickPrompt('player2');
            expect(context.player2).toHavePassAbilityPrompt('Ready a resource');
            context.player2.clickPrompt('Trigger');
            expect(context.player3).toHavePassAbilityPrompt('Ready a resource');
            context.player3.clickPrompt('Pass');

            expect(context.player2.readyResourceCount).toBe(1);
            expect(context.player3.readyResourceCount).toBe(0);
            expect(context.player2).toBeActivePlayer();
        });

        it('Wartime Profiteer\'s controller chooses which opponent decides first (CR 11.4.3)', async function () {
            await setup({
                player1: { groundArena: ['wartime-profiteer'], hand: ['takedown'] },
                player2: { resources: { readyCount: 0, exhaustedCount: 3 } },
                player3: { resources: { readyCount: 0, exhaustedCount: 3 } },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.takedown);
            context.player1.clickCard(context.wartimeProfiteer);

            expect(context.player1).toHaveExactPromptButtons(['player2', 'player3']);
            context.player1.clickPrompt('player3');
            expect(context.player3).toHavePassAbilityPrompt('Ready a resource');
            context.player3.clickPrompt('Trigger');
            expect(context.player2).toHavePassAbilityPrompt('Ready a resource');
            context.player2.clickPrompt('Pass');

            expect(context.player3.readyResourceCount).toBe(1);
            expect(context.player2.readyResourceCount).toBe(0);
        });

        it('Emissary\'s Sheathipede skips an opponent with nothing to ready', async function () {
            await setup({
                player1: { spaceArena: ['emissarys-sheathipede'], hand: ['takedown'] },
                player2: { resources: { readyCount: 3, exhaustedCount: 0 } },
                player3: { resources: { readyCount: 0, exhaustedCount: 3 } },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.takedown);
            context.player1.clickCard(context.emissarysSheathipede);

            expect(context.player3).toHavePassAbilityPrompt('Ready a resource');
            context.player3.clickPrompt('Trigger');

            expect(context.player3.readyResourceCount).toBe(1);
            expect(context.player2).toBeActivePlayer();
        });

        it('Lom Pyke gives 2 Experience for each opponent that heals', async function () {
            await setup({
                player1: { hand: ['lom-pyke#making-a-withdrawal'], groundArena: ['battlefield-marine'] },
                player2: { base: { card: 'administrators-tower', damage: 10 }, groundArena: ['atst'] },
                player3: { base: { card: 'echo-base', damage: 10 } },
            });
            const { context } = contextRef;
            const healPrompt = 'Heal 5 damage from your base. If you do, your opponent gives 2 Experience tokens to a unit';

            context.player1.clickCard(context.lomPyke);
            context.player1.clickPrompt('player2');
            expect(context.player2).toHavePassAbilityPrompt(healPrompt);
            context.player2.clickPrompt('Trigger');
            expect(context.player3).toHavePassAbilityPrompt(healPrompt);
            context.player3.clickPrompt('Trigger');

            expect(context.p2Base.damage).toBe(5);
            expect(context.p3Base.damage).toBe(5);

            // one unit for each player that healed; the same unit may be chosen twice
            expect(context.player1).toBeAbleToSelectExactly([context.battlefieldMarine, context.lomPyke, context.atst]);
            context.player1.clickCardNonChecking(context.battlefieldMarine);
            expect(context.player1).toBeAbleToSelectExactly([context.battlefieldMarine, context.lomPyke, context.atst]);
            context.player1.clickCardNonChecking(context.lomPyke);

            expect(context.battlefieldMarine).toHaveExactUpgradeNames(['experience', 'experience']);
            expect(context.lomPyke).toHaveExactUpgradeNames(['experience', 'experience']);
            expect(context.player2).toBeActivePlayer();
        });

        it('Lom Pyke gives Experience only for the opponents that healed', async function () {
            await setup({
                player1: { hand: ['lom-pyke#making-a-withdrawal'] },
                player2: { base: { card: 'administrators-tower', damage: 10 } },
                player3: { base: { card: 'echo-base', damage: 10 } },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.lomPyke);
            context.player1.clickPrompt('player2');
            context.player2.clickPrompt('Pass');
            context.player3.clickPrompt('Trigger');

            expect(context.p2Base.damage).toBe(10);
            expect(context.p3Base.damage).toBe(5);
            context.player1.clickCard(context.lomPyke);
            expect(context.lomPyke).toHaveExactUpgradeNames(['experience', 'experience']);
            expect(context.player2).toBeActivePlayer();
        });

        it('Giant Gorax makes each opponent choose one', async function () {
            await setup({
                player1: { groundArena: ['giant-gorax'], base: 'shield-generator-complex' },
                player2: { hand: ['protector'], groundArena: ['atst'], resources: ['yoda#old-master', 'rey#skywalker'] },
                player3: { hand: ['awing'], groundArena: ['wampa'], resources: ['battlefield-marine', 'pyke-sentinel'] },
            });
            const { context } = contextRef;
            const damagePrompt = 'Your opponent deals 3 damage to your base or a unit you control';
            const discardPrompt = 'Discard a card from your hand and defeat a resource you control';

            context.player1.clickCard(context.giantGorax);
            context.player1.clickCard(context.p2Base);

            // player2 takes the damage: player1 picks among player2's unit and base only
            expect(context.player2).toHaveExactPromptButtons([damagePrompt, discardPrompt]);
            context.player2.clickPrompt(damagePrompt);
            expect(context.player1).toBeAbleToSelectExactly([context.atst, context.p2Base]);
            context.player1.clickCard(context.atst);

            // player3 discards and defeats one of their own resources
            expect(context.player3).toHaveExactPromptButtons([damagePrompt, discardPrompt]);
            context.player3.clickPrompt(discardPrompt);
            context.player3.clickCard(context.awing);
            expect(context.player3).toBeAbleToSelectExactly([context.battlefieldMarine, context.pykeSentinel]);
            context.player3.clickCard(context.pykeSentinel);

            expect(context.atst.damage).toBe(3);
            expect(context.awing).toBeInZone('discard', context.player3);
            expect(context.pykeSentinel).toBeInZone('discard', context.player3);
            expect(context.protector).toBeInZone('hand', context.player2);
        });

        it('Guerilla Insurgency makes every player defeat one of their own resources', async function () {
            await setup({
                player1: { hand: ['guerilla-insurgency'], resources: ['wampa', ...Array(11).fill('atst')] },
                player2: { resources: ['yoda#old-master', 'rey#skywalker'] },
                player3: { resources: ['battlefield-marine', 'pyke-sentinel'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.guerillaInsurgency);

            context.player1.clickCard(context.wampa);
            context.player1.clickPrompt('player2');
            expect(context.player2).toBeAbleToSelectExactly([context.yoda, context.rey]);
            context.player2.clickCard(context.yoda);
            expect(context.player3).toBeAbleToSelectExactly([context.battlefieldMarine, context.pykeSentinel]);
            context.player3.clickCard(context.pykeSentinel);

            expect(context.wampa).toBeInZone('discard', context.player1);
            expect(context.yoda).toBeInZone('discard', context.player2);
            expect(context.pykeSentinel).toBeInZone('discard', context.player3);
            expect(context.rey).toBeInZone('resource', context.player2);
            expect(context.battlefieldMarine).toBeInZone('resource', context.player3);
        });

        it('Phee Genoa asks the controller of the deployed leader, whoever that is', async function () {
            await setup({
                player1: { groundArena: ['phee-genoa#liberator-of-ancient-wonders'] },
                player3: { leader: 'boba-fett#collecting-the-bounty', resources: 6 },
            });
            const { context } = contextRef;
            context.game.isInitiativeClaimed = true;
            context.game.isPlanCounterClaimed = true;
            context.game.isBlastCounterClaimed = true;
            context.game.continue();

            context.player1.passAction();
            context.player2.passAction();
            context.player3.clickCard(context.p3Leader);
            context.player3.clickPrompt('Deploy Boba Fett');

            expect(context.player3).toHaveExactPromptButtons(['Exhaust', 'Pay']);
            context.player3.clickPrompt('Pay');
            expect(context.p3Leader.exhausted).toBeFalse();
            expect(context.player3.exhaustedResourceCount).toBe(2);
        });

        it('Cad Bane asks the defending player, whoever that is', async function () {
            await setup({
                player1: { hand: ['cad-bane#hostage-taker'], resources: 12, deck: ['atst', 'atst', 'atst'] },
                player3: { groundArena: ['wampa'] },
            });
            const { context } = contextRef;
            context.game.isInitiativeClaimed = true;
            context.game.isPlanCounterClaimed = true;
            context.game.isBlastCounterClaimed = true;
            context.game.continue();

            // Cad Bane captures a unit of player3, the second opponent in turn order
            context.player1.clickCard(context.cadBane);
            context.player1.clickCard(context.wampa);
            context.player1.clickDone();
            expect(context.wampa).toBeCapturedBy(context.cadBane);

            context.readyCard(context.cadBane);
            context.player2.passAction();
            context.player3.passAction();

            context.player1.clickCard(context.cadBane);
            context.player1.clickCard(context.p3Base);

            expect(context.player3).toHavePassAbilityPrompt('Rescue a card you own captured by Cad Bane and the opponent draws 2 cards');
            context.player3.clickPrompt('Trigger');
            context.player3.clickCard(context.wampa);
            expect(context.wampa).toBeInZone('groundArena', context.player3);
            expect(context.player1.handSize).toBe(2);
        });

        it('Crosshair deals 2 damage to the base of every opponent who draws at the same time', async function () {
            await setup({
                player1: { groundArena: ['crosshair#ive-changed'], hand: ['daring-raid'], deck: ['atst', 'atst'] },
                player2: { deck: ['atst', 'atst'] },
                player3: { deck: ['atst', 'atst'] },
            });
            const { context } = contextRef;

            // Crosshair is dealt damage and survives: each player draws a card
            context.player1.clickCard(context.daringRaid);
            context.player1.clickCard(context.crosshair);
            if (context.player1.currentPrompt().buttons.some((button) => button.text === 'Resolve all (2)')) {
                context.player1.clickPrompt('Resolve all (2)');
            }

            expect(context.player2.handSize).toBe(1);
            expect(context.player3.handSize).toBe(1);
            expect(context.p2Base.damage).toBe(2);
            expect(context.p3Base.damage).toBe(2);
            expect(context.p1Base.damage).toBe(0);
        });

        it('Chio Fain has exactly 2 players draw', async function () {
            await setup({
                player1: { groundArena: ['chio-fain#fourarmed-slicer'], deck: ['atst', 'atst'] },
                player2: { deck: ['atst', 'atst'] },
                player3: { deck: ['atst', 'atst'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.chioFain);
            context.player1.clickCard(context.p2Base);
            context.player1.clickPrompt('Trigger');

            expect(context.player1).toHaveExactPromptButtons(['You and player2', 'You and player3', 'player2 and player3']);
            context.player1.clickPrompt('player2 and player3');

            expect(context.player1.handSize).toBe(0);
            expect(context.player2.handSize).toBe(1);
            expect(context.player3.handSize).toBe(1);
        });

        it('Vermillion lets its controller choose which other player creates the Credit tokens', async function () {
            await setup({
                player1: { spaceArena: ['vermillion#qiras-auction-house'], deck: ['battlefield-marine'] },
                player2: { deck: ['atst'] },
                player3: { deck: ['atst'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.vermillion);
            context.player1.clickCard(context.p2Base);
            context.player1.clickPrompt('Your deck');
            context.player1.clickDone();

            // player3 is chosen to play the revealed card and does
            context.player1.clickPrompt('player3');
            context.player3.clickPrompt('Trigger');
            expect(context.battlefieldMarine).toBeInZone('groundArena', context.player3);

            // the controller of Vermillion, not the player who played the card, picks the different player
            expect(context.player1).toHaveExactPromptButtons(['player1', 'player2']);
            context.player1.clickPrompt('player2');
            expect(context.player2.credits).toBe(2);
            expect(context.player1.credits).toBe(0);
        });

        it('Reveal Intentions reveals every hand to the table before the discards', async function () {
            await setup({
                player1: { hand: ['reveal-intentions', 'battlefield-marine'], deck: ['atst', 'atst'] },
                player2: { hand: ['wampa'], deck: ['atst', 'atst'] },
                player3: { hand: ['pyke-sentinel'], deck: ['atst', 'atst'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.revealIntentions);

            // each player discards from the hand of the player to their right: player1 from player3, player2 from player1, player3 from player2
            expect(context.player1).toHaveExactSelectableDisplayPromptCards([context.pykeSentinel]);
            context.player1.clickCardInDisplayCardPrompt(context.pykeSentinel);
            expect(context.player2).toHaveExactSelectableDisplayPromptCards([context.battlefieldMarine]);
            context.player2.clickCardInDisplayCardPrompt(context.battlefieldMarine);
            expect(context.player3).toHaveExactSelectableDisplayPromptCards([context.wampa]);
            context.player3.clickCardInDisplayCardPrompt(context.wampa);

            const chat = context.getChatLogs(12).join('\n');
            expect(chat).toContain('Battlefield Marine');
            expect(chat).toContain('Wampa');
            expect(chat).toContain('Pyke Sentinel');
            expect(context.player1.handSize).toBe(1);
            expect(context.player2.handSize).toBe(1);
            expect(context.player3.handSize).toBe(1);
        });

        it('Impropriety Among Thieves passes one unit of every player to the player on its controller\'s left', async function () {
            await setup({
                player1: { hand: ['impropriety-among-thieves'], groundArena: ['battlefield-marine'] },
                player2: { groundArena: ['wampa'] },
                player3: { groundArena: ['pyke-sentinel', 'atst'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.improprietyAmongThieves);
            expect(context.player1).toBeAbleToSelectExactly([context.battlefieldMarine]);
            context.player1.clickCard(context.battlefieldMarine);
            expect(context.player1).toBeAbleToSelectExactly([context.wampa]);
            context.player1.clickCard(context.wampa);
            expect(context.player1).toBeAbleToSelectExactly([context.pykeSentinel, context.atst]);
            context.player1.clickCard(context.atst);

            expect(context.battlefieldMarine.controller).toBe(context.player2Object);
            expect(context.wampa.controller).toBe(context.player3Object);
            expect(context.atst.controller).toBe(context.player1Object);
            expect(context.pykeSentinel.controller).toBe(context.player3Object);
        });

        it('Impropriety Among Thieves does nothing when a player has no ready non-leader unit', async function () {
            await setup({
                player1: { hand: ['impropriety-among-thieves'], groundArena: ['battlefield-marine'] },
                player2: { groundArena: ['wampa'] },
                player3: { groundArena: [{ card: 'atst', exhausted: true }] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.improprietyAmongThieves);
            context.player1.clickCard(context.battlefieldMarine);
            context.player1.clickCard(context.wampa);

            expect(context.battlefieldMarine.controller).toBe(context.player1Object);
            expect(context.wampa.controller).toBe(context.player2Object);
            expect(context.player2).toBeActivePlayer();
        });

        it('indirect damage dealt to a chosen player is assigned by that player among their own cards', async function () {
            await setup({
                player1: { hand: ['torpedo-barrage'], resources: 10 },
                player2: { groundArena: ['wampa'] },
                player3: { groundArena: ['atst'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.torpedoBarrage);
            context.player1.clickPrompt('Deal indirect damage to player3');

            expect(context.player3).toHavePrompt('Distribute 5 indirect damage among targets');
            expect(context.player3).toBeAbleToSelectExactly([context.atst, context.p3Base]);
            context.player3.setDistributeIndirectDamagePromptState(new Map([
                [context.p3Base, 3],
                [context.atst, 2],
            ]));

            expect(context.p3Base.damage).toBe(3);
            expect(context.atst.damage).toBe(2);
            expect(context.wampa.damage).toBe(0);
            expect(context.p2Base.damage).toBe(0);
        });

        it('indirect damage dealt to the defending player is assigned by that player among their own cards', async function () {
            await setup({
                player1: { spaceArena: ['red-squadron-ywing'] },
                player2: { groundArena: ['wampa'] },
                player3: { groundArena: ['atst'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.redSquadronYwing);
            context.player1.clickCard(context.p3Base);

            expect(context.player3).toHavePrompt('Distribute 3 indirect damage among targets');
            expect(context.player3).toBeAbleToSelectExactly([context.atst, context.p3Base]);
            context.player3.setDistributeIndirectDamagePromptState(new Map([
                [context.atst, 3],
            ]));

            expect(context.atst.damage).toBe(3);
            expect(context.wampa.damage).toBe(0);
        });

        it('Political Pressure is decided by the opponent that was chosen', async function () {
            await setup({
                player1: { hand: ['political-pressure'] },
                player2: { hand: ['wampa'] },
                player3: { hand: ['atst'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.politicalPressure);
            context.player1.clickPrompt('player3');

            expect(context.player2).not.toHavePrompt('Discard a random card from your hand');
            context.player3.clickPrompt('Trigger');
            expect(context.atst).toBeInZone('discard', context.player3);
            expect(context.wampa).toBeInZone('hand', context.player2);
        });

        it('a player made to discard chooses from their own hand, not from the hand of another opponent', async function () {
            await setup({
                player1: { hand: ['force-throw'] },
                player2: { hand: ['wampa', 'atst'] },
                player3: { hand: ['battlefield-marine', 'pyke-sentinel'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.forceThrow);
            context.player1.clickPrompt('player3 discards');

            expect(context.player3).toBeAbleToSelectExactly([context.battlefieldMarine, context.pykeSentinel]);
            context.player3.clickCard(context.pykeSentinel);
            expect(context.pykeSentinel).toBeInZone('discard', context.player3);
            expect(context.wampa).toBeInZone('hand', context.player2);
            expect(context.atst).toBeInZone('hand', context.player2);
        });
    });
});
