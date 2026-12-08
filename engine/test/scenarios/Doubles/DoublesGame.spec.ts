// Doubles (2v2), FFG "Game Mode Overview: Doubles". player1 + player2 are one team, player3 + player4 the other.
describe('Doubles', function () {
    integration(function (contextRef) {
        const doublesSetup = (overrides: Record<string, any> = {}) => ({
            phase: 'action',
            gameMode: 'doubles',
            player1: {
                leader: 'luke-skywalker#faithful-friend',
                base: 'kestro-city',
                hand: ['asteroid-sanctuary', 'surprise-strike'],
                groundArena: ['wampa', 'general-dodonna#massassi-group-commander'],
                resources: 6,
                hasInitiative: true,
                ...overrides.player1,
            },
            player2: {
                leader: 'sabine-wren#galvanized-revolutionary',
                base: 'echo-base',
                hand: ['moment-of-peace'],
                groundArena: ['battlefield-marine'],
                resources: 2,
                ...overrides.player2,
            },
            player3: {
                leader: 'darth-vader#dark-lord-of-the-sith',
                base: 'administrators-tower',
                hand: ['vanquish'],
                groundArena: ['atst'],
                resources: 6,
                ...overrides.player3,
            },
            player4: {
                leader: 'iden-versio#inferno-squad-commander',
                base: 'capital-city',
                hand: ['daring-raid'],
                groundArena: ['echo-base-defender'],
                resources: 2,
                ...overrides.player4,
            },
        });

        describe('teams', function () {
            beforeEach(function () {
                return contextRef.setupTestAsync(doublesSetup());
            });

            it('pairs the seats into two teams whose players are not opponents of each other', function () {
                const { context } = contextRef;

                expect(context.game.isDoubles).toBeTrue();
                expect(context.player1Object.teammate).toBe(context.player2Object);
                expect(context.player4Object.teammate).toBe(context.player3Object);
                expect(context.player1Object.opponents).toEqual([context.player3Object, context.player4Object]);
                expect(context.player3Object.opponents).toEqual([context.player1Object, context.player2Object]);
                expect(context.player1Object.isOpponentOf(context.player2Object)).toBeFalse();
            });

            it('shares the initiative between teammates', function () {
                const { context } = contextRef;

                expect(context.player1Object.hasInitiative()).toBeTrue();
                expect(context.player2Object.hasInitiative()).toBeTrue();
                expect(context.player3Object.hasInitiative()).toBeFalse();
                expect(context.player4Object.hasInitiative()).toBeFalse();
            });

            it('lets teammates see each other\'s hand but not the other team\'s', function () {
                const { context } = contextRef;
                const momentOfPeace = context.player2.findCardByName('moment-of-peace');

                expect(momentOfPeace.getSummary(context.player1Object).name).toBe('Moment of Peace');
                expect(momentOfPeace.getSummary(context.player3Object).name).toBeUndefined();
            });
        });

        describe('shared turns', function () {
            beforeEach(function () {
                return contextRef.setupTestAsync(doublesSetup());
            });

            it('alternates the action between the teams, one action per team turn', function () {
                const { context } = contextRef;

                expect(context.player1).toBeActivePlayer();
                context.player1.clickCard(context.wampa);
                context.player1.clickCard(context.echoBaseDefender);

                // the other team acts next, not player1's teammate
                expect(context.player3).toBeActivePlayer();
                context.player3.clickCard(context.atst);
                context.player3.clickCard(context.p2Base);
                expect(context.p2Base.damage).toBe(6);

                // and then it is the first team's turn again
                expect(context.player1).toBeActivePlayer();
            });

            it('lets either teammate take the team\'s action', function () {
                const { context } = contextRef;

                expect(context.player1).toHaveEnabledPromptButton('Teammate Acts');
                context.player1.clickPrompt('Teammate Acts');

                expect(context.player2).toBeActivePlayer();
                context.player2.clickCard(context.battlefieldMarine);
                context.player2.clickCard(context.echoBaseDefender);

                // 3 power, +1 from the teammate's General Dodonna: enough to defeat the 3 HP defender
                expect(context.echoBaseDefender).toBeInZone('discard');
                expect(context.player3).toBeActivePlayer();
            });

            it('returns the team turn to the teammate who took its last action', function () {
                const { context } = contextRef;

                context.player1.clickPrompt('Teammate Acts');
                context.player2.clickCard(context.battlefieldMarine);
                context.player2.clickCard(context.echoBaseDefender);

                context.player3.clickCard(context.atst);
                context.player3.clickCard(context.p2Base);

                // player2 acted last for the team, so the next team turn starts with them
                expect(context.player2).toBeActivePlayer();
            });

            it('stops a team from handing its action back and forth forever', function () {
                const { context } = contextRef;

                context.player1.clickPrompt('Teammate Acts');
                expect(context.player2).toBeActivePlayer();
                context.player2.clickPrompt('Teammate Acts');
                expect(context.player1).toBeActivePlayer();
                expect(context.player1).not.toHaveEnabledPromptButton('Teammate Acts');
            });

            it('does not allow passing while the initiative can still be taken', function () {
                const { context } = contextRef;

                expect(context.player1).toHaveDisabledPromptButton('Pass');
                expect(context.player1).toHaveEnabledPromptButton('Claim Initiative');
            });

            it('takes the whole team out of the round when one teammate takes the initiative', function () {
                const { context } = contextRef;

                context.player1.clickPrompt('Teammate Acts');
                context.player2.clickPrompt('Claim Initiative');

                expect(context.player1Object.passedActionPhase).toBeTrue();
                expect(context.player2Object.passedActionPhase).toBeTrue();
                expect(context.game.initiativePlayer).toBe(context.player2Object);

                // the other team keeps acting until it passes, which ends the phase
                expect(context.player3).toBeActivePlayer();
                context.player3.clickCard(context.atst);
                context.player3.clickCard(context.p1Base);
                expect(context.player3).toBeActivePlayer();
                expect(context.player3).toHaveEnabledPromptButton('Pass');
                context.player3.clickPrompt('Teammate Acts');
                expect(context.player4).toBeActivePlayer();
                context.player4.passAction();

                expect(context.game.currentPhase).toBe('regroup');
            });
        });

        describe('friendly cards', function () {
            beforeEach(function () {
                return contextRef.setupTestAsync(doublesSetup());
            });

            it('applies "friendly" constant abilities to a teammate\'s units', function () {
                const { context } = contextRef;

                // General Dodonna: other friendly Rebel units get +1/+1
                expect(context.battlefieldMarine.getPower()).toBe(4);
                expect(context.battlefieldMarine.getHp()).toBe(4);
            });

            it('lets a "friendly unit" effect choose a teammate\'s unit and an "enemy unit" effect only the other team\'s', function () {
                const { context } = contextRef;

                // Asteroid Sanctuary: exhaust an enemy unit, give a Shield token to a friendly unit that costs 3 or less
                context.player1.clickCard(context.asteroidSanctuary);
                expect(context.player1).toBeAbleToSelectExactly([context.atst, context.echoBaseDefender]);
                context.player1.clickCard(context.atst);
                expect(context.player1).toBeAbleToSelectExactly([context.battlefieldMarine]);
                context.player1.clickCard(context.battlefieldMarine);

                expect(context.atst.exhausted).toBeTrue();
                expect(context.battlefieldMarine).toHaveExactUpgradeNames(['shield']);
            });

            it('does not let a player attack with a teammate\'s unit', function () {
                const { context } = contextRef;

                // Surprise Strike: attack with a unit
                context.player1.clickCard(context.surpriseStrike);
                expect(context.player1).toBeAbleToSelectExactly([context.wampa, context.generalDodonna]);
                context.player1.clickCard(context.wampa);
                context.player1.clickCard(context.echoBaseDefender);
            });

            it('does not let a unit attack its teammate\'s units or base', function () {
                const { context } = contextRef;

                context.player1.clickPrompt('Teammate Acts');
                context.player2.clickCard(context.battlefieldMarine);

                // the other team has a Sentinel, so it is the only legal target
                expect(context.player2).toBeAbleToSelectExactly([context.echoBaseDefender]);
                context.player2.clickCard(context.echoBaseDefender);
            });
        });

        describe('unique cards', function () {
            it('are counted for each player: teammates may each have a copy, and a player chooses among their own', async function () {
                const dodonna = 'general-dodonna#massassi-group-commander';
                await contextRef.setupTestAsync(doublesSetup({
                    player1: { hand: [dodonna], groundArena: ['wampa', dodonna] },
                    player2: { groundArena: [dodonna] },
                }));
                const { context } = contextRef;

                const inHand = context.player1.findCardByName(dodonna, 'hand');
                const inPlay = context.player1.findCardByName(dodonna, 'groundArena');
                const teammates = context.player2.findCardByName(dodonna, 'groundArena');

                // the teammate's copy did not set off the rule when the game began
                expect(inPlay).toBeInZone('groundArena');
                expect(teammates).toBeInZone('groundArena');

                context.player1.clickCard(inHand);
                expect(context.player1).toBeAbleToSelectExactly([inHand, inPlay]);
                context.player1.clickCard(inPlay);

                expect(inPlay).toBeInZone('discard');
                expect(inHand).toBeInZone('groundArena');
                expect(teammates).toBeInZone('groundArena');
            });
        });

        describe('shared Sentinels', function () {
            it('make an attacker choose the Sentinel when it attacks the Sentinel\'s teammate', async function () {
                await contextRef.setupTestAsync(doublesSetup({ player1: { hand: [], groundArena: ['wampa'], resources: 6, hasInitiative: true } }));
                const { context } = contextRef;

                // player4's Echo Base Defender protects player3's AT-ST and base as well
                context.player1.clickCard(context.wampa);
                expect(context.player1).toBeAbleToSelectExactly([context.echoBaseDefender]);
                context.player1.clickCard(context.echoBaseDefender);
            });

            it('leave every enemy unit and both enemy bases open when there is none', async function () {
                await contextRef.setupTestAsync(doublesSetup({ player4: { groundArena: ['death-star-stormtrooper'], resources: 2 } }));
                const { context } = contextRef;

                context.player1.clickCard(context.wampa);
                expect(context.player1).toBeAbleToSelectExactly([context.atst, context.deathStarStormtrooper, context.p3Base, context.p4Base]);
                context.player1.clickCard(context.p4Base);
                expect(context.p4Base.damage).toBe(4);
            });
        });

        describe('victory', function () {
            it('keeps a player with no base HP left in the game until their teammate\'s base falls too', async function () {
                await contextRef.setupTestAsync(doublesSetup({
                    player3: { groundArena: ['atst'], resources: 6, base: { card: 'administrators-tower', damage: 28 } },
                    player4: { groundArena: ['death-star-stormtrooper'], resources: 2, base: { card: 'capital-city', damage: 28 } },
                }));
                const { context } = contextRef;

                context.player1.clickCard(context.wampa);
                context.player1.clickCard(context.p3Base);

                expect(context.p3Base.damage).toBe(30);
                expect(context.game.isEnded).toBeFalse();
                expect(context.player3Object.eliminated).toBeFalse();

                // the player whose base fell still takes actions
                expect(context.player3).toBeActivePlayer();
                context.player3.clickCard(context.atst);
                context.player3.clickCard(context.p1Base);
                expect(context.p1Base.damage).toBe(6);

                context.player1.clickCard(context.generalDodonna);
                context.player1.clickCard(context.p4Base);

                expect(context.game.isEnded).toBeTrue();
                expect(context.game.winnerNames).toEqual(['player1', 'player2']);
                context.ignoreUnresolvedActionPhasePrompts = true;
            });

            it('ends the game for the whole team when a player concedes', async function () {
                await contextRef.setupTestAsync(doublesSetup());
                const { context } = contextRef;

                context.game.concede(context.player3Object.id);

                expect(context.game.isEnded).toBeTrue();
                expect(context.game.winnerNames).toEqual(['player1', 'player2']);
                context.ignoreUnresolvedActionPhasePrompts = true;
            });
        });
    });
});
