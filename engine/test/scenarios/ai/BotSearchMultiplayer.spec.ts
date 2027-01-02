import { BotBrain, BotDifficulty } from '../../../server/gamenode/ai/BotBrain';
import { BotMemory } from '../../../server/gamenode/ai/BotMemory';
import { BotSandbox } from '../../../server/gamenode/ai/BotSandbox';
import type { ISimulationTools } from '../../../server/gamenode/ai/BotSandbox';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const GameStateBuilder = require('../../helpers/GameStateBuilder.js');

// The AI player's look-ahead with more than two players: Twin Suns (every player for themself, and the game ends with
// the phase in which the first player is eliminated) and Doubles (two teams of two that share their turns).
describe('AI player look-ahead with more than two players', function () {
    integration(function (contextRef) {
        let tools: ISimulationTools;
        let savedBudget: string | undefined;

        beforeAll(function () {
            const builder = new GameStateBuilder();
            tools = { builder, cardDataGetter: builder.cardDataGetter };

            // the search stops at its depth long before this; a tight budget would make the specs depend on the machine
            savedBudget = process.env.BOT_SEARCH_STEPS;
            process.env.BOT_SEARCH_STEPS = '10000';
        });

        afterAll(function () {
            if (savedBudget === undefined) {
                delete process.env.BOT_SEARCH_STEPS;
            } else {
                process.env.BOT_SEARCH_STEPS = savedBudget;
            }
        });

        /** Has `brain` play `player`'s whole action, as the lobby does, and returns what it clicked. */
        const playActionAsync = async (context: any, brain: BotBrain, player: any, maxCommands = 12) => {
            const clicked: string[] = [];
            const actionNumber = context.game.actionNumber;
            for (let i = 0; i < maxCommands && context.game.actionNumber === actionNumber && !context.game.isEnded; i++) {
                if (!BotBrain.needsToAct(context.game, player)) {
                    break;
                }
                const command = await brain.chooseCommandAsync(context.game, player, tools) as string[] | null;
                if (!command) {
                    break;
                }
                const [name, ...args] = command;
                if (name === 'cardClicked') {
                    clicked.push(context.game.allCards.find((card: any) => card.uuid === args[0])?.internalName ?? args[0]);
                } else {
                    clicked.push(`[${args[0]}]`);
                }
                context.game[name](player.id, ...args);
                context.game.continue();
            }
            return clicked;
        };

        const names = (cards: readonly { internalName: string }[]) => cards.map((card) => card.internalName).sort();
        const hiddenCardsOf = (player: any) => [...player.handZone.cards, ...player.resourceZone.cards, ...player.deckZone.cards];
        const remainingHp = (player: any) => player.base.getHp() - player.base.damage;

        describe('Twin Suns', function () {
            const twinSunsSetup = (overrides: Record<string, any> = {}) => ({
                phase: 'action',
                format: 'twinSuns',
                player1: {
                    leader: 'luke-skywalker#faithful-friend',
                    secondLeader: 'saw-gerrera#bring-down-the-empire',
                    base: 'kestro-city',
                    hand: [],
                    resources: 0,
                    deck: ['pyke-sentinel', 'daring-raid', 'echo-base-defender', 'moment-of-peace'],
                    hasInitiative: true,
                    ...overrides.player1,
                },
                player2: {
                    leader: 'darth-vader#dark-lord-of-the-sith',
                    secondLeader: 'grand-inquisitor#hunting-the-jedi',
                    base: 'administrators-tower',
                    hand: ['vanquish', 'daring-raid'],
                    resources: 3,
                    deck: ['consular-security-force', 'superlaser-technician', 'tie-advanced'],
                    ...overrides.player2,
                },
                player3: {
                    leader: 'sabine-wren#galvanized-revolutionary',
                    secondLeader: 'hera-syndulla#spectre-two',
                    base: 'echo-base',
                    hand: ['surprise-strike'],
                    resources: 3,
                    deck: ['alliance-xwing', 'cartel-spacer', 'waylay'],
                    ...overrides.player3,
                },
                player4: {
                    leader: 'iden-versio#inferno-squad-commander',
                    secondLeader: 'grand-moff-tarkin#oversector-governor',
                    base: 'capital-city',
                    hand: ['open-fire'],
                    resources: 3,
                    deck: ['tieln-fighter', 'first-legion-snowtrooper', 'maximum-firepower'],
                    ...overrides.player4,
                },
            });

            it('copies all four seats, with the counters already taken and nothing of the cards it cannot see', async function () {
                await contextRef.setupTestAsync(twinSunsSetup({
                    player2: { groundArena: ['wampa'], discard: ['cartel-spacer'] },
                    player3: { groundArena: ['death-star-stormtrooper'] },
                }));
                const { context } = contextRef;

                // player1 takes the Blast counter: 1 damage to each of the three other bases, and their round is over
                context.player1.clickPrompt('Claim Blast');
                expect(context.player2).toBeActivePlayer();

                const sandbox = await BotSandbox.createAsync(tools, context.game, context.player2Object, Math.random);
                expect(sandbox).not.toBeNull();
                const sim = sandbox.game;
                const me = sandbox.me;

                expect(sim.getPlayers().length).toBe(4);
                expect(sim.getActivePlayer()).toBe(me);
                expect(sim.isBlastCounterClaimed).toBeTrue();
                expect(sim.blastCounterClaimedByPlayer.id).toBe(context.player1Object.id);
                expect(sim.isPlanCounterClaimed).toBeFalse();
                expect(sim.getPlayerById(context.player1Object.id).passedActionPhase).toBeTrue();
                expect(context.game.getPlayers().slice(1)
                    .map((player) => player.base.damage)).toEqual([1, 1, 1]);
                expect(sim.getPlayers().map((player) => player.base.damage)).toEqual(context.game.getPlayers().map((player) => player.base.damage));

                const buttons = me.promptState.buttons.filter((button) => !button.disabled).map((button) => button.text);
                expect(buttons).toContain('Claim Plan');
                expect(buttons).toContain('Claim Initiative');
                expect(buttons).not.toContain('Claim Blast');
                expect(buttons).not.toContain('Pass');

                // its own cards are its own; every other player's hand, deck and resources are stand-ins
                expect(names(me.handZone.cards)).toEqual(['daring-raid', 'vanquish']);
                expect(names(me.getArenaUnits())).toEqual(['wampa']);
                for (const other of me.opponents) {
                    const real = context.game.getPlayerById(other.id);
                    expect(other.handZone.cards.length).toBe(real.handZone.cards.length);
                    expect(other.resourceZone.cards.length).toBe(real.resourceZone.cards.length);
                    expect(other.deckZone.cards.length).toBe(real.deckZone.cards.length);
                    for (const card of hiddenCardsOf(other)) {
                        expect(card.internalName).toBe('battlefield-marine');
                        expect(sandbox.isUnknown(card.uuid)).toBeTrue();
                    }
                }
                expect(names(sim.getPlayerById(context.player3Object.id).getArenaUnits())).toEqual(['death-star-stormtrooper']);
            });

            it('with a memory, expects no further copies of a card: a Twin Suns deck holds one of each', async function () {
                await contextRef.setupTestAsync(twinSunsSetup({
                    player2: { groundArena: ['wampa'], discard: ['cartel-spacer'] },
                }));
                const { context } = contextRef;

                const memory = new BotMemory();
                memory.observe(context.game, context.player1Object);
                expect(memory.hasSeen(context.wampa)).toBeTrue();
                expect(memory.likelyUnseenCopies(context.player2Object)).toEqual([]);
            });

            for (const difficulty of [BotDifficulty.Normal, BotDifficulty.Hard]) {
                it(`(${difficulty}) eliminates a player when that leaves it with the most HP`, async function () {
                    // player2 has 3 HP left. Eliminating them heals player1 for 5 and ends the game with the phase:
                    // player1 would have 30 HP left against 20 and 20
                    await contextRef.setupTestAsync(twinSunsSetup({
                        player1: { groundArena: ['wampa'], base: { card: 'kestro-city', damage: 5 } },
                        player2: { base: { card: 'administrators-tower', damage: 27 }, hand: [], resources: 0 },
                        player3: { base: { card: 'echo-base', damage: 10 }, hand: [], resources: 0 },
                        player4: { base: { card: 'capital-city', damage: 10 }, hand: [], resources: 0 },
                    }));
                    const { context } = contextRef;

                    const clicked = await playActionAsync(context, new BotBrain(difficulty, () => 0.5), context.player1Object);

                    expect(clicked).toEqual(['wampa', 'administrators-tower']);
                    expect(context.player2Object.eliminated).toBeTrue();
                    expect(remainingHp(context.player1Object)).toBe(30);
                    expect(context.game.endsAtEndOfPhase).toBeTrue();
                });

                it(`(${difficulty}) does not eliminate a player when that would hand the game to another`, async function () {
                    // player2 has 3 HP left again, but player3 has 28: with player2 out the game would end with the phase and
                    // player3 would win it. The player to go after is the one in the lead.
                    await contextRef.setupTestAsync(twinSunsSetup({
                        player1: { groundArena: ['wampa'], base: { card: 'kestro-city', damage: 20 } },
                        player2: { base: { card: 'administrators-tower', damage: 27 }, hand: [], resources: 0 },
                        player3: { base: { card: 'echo-base', damage: 2 }, hand: [], resources: 0 },
                        player4: { base: { card: 'capital-city', damage: 10 }, hand: [], resources: 0 },
                    }));
                    const { context } = contextRef;

                    const clicked = await playActionAsync(context, new BotBrain(difficulty, () => 0.5), context.player1Object);

                    expect(context.player2Object.eliminated).toBeFalse();
                    expect(context.game.endsAtEndOfPhase).toBeFalse();
                    expect(clicked).toContain('wampa');
                    expect(clicked[clicked.length - 1]).toBe('echo-base');
                    expect(context.p3Base.damage).toBeGreaterThanOrEqual(6);
                    expect(context.p2Base.damage).toBe(27);
                    expect(context.p4Base.damage).toBe(10);
                });
            }

            it('takes the Blast counter when its damage ends the game in its favour', async function () {
                // nothing to play and nothing to attack with: the action is to take a counter. Blast's 1 damage is the last
                // HP of player2's base.
                await contextRef.setupTestAsync(twinSunsSetup({
                    player1: { base: { card: 'kestro-city', damage: 5 } },
                    player2: { base: { card: 'administrators-tower', damage: 29 }, hand: [], resources: 0 },
                    player3: { base: { card: 'echo-base', damage: 10 }, hand: [], resources: 0 },
                    player4: { base: { card: 'capital-city', damage: 10 }, hand: [], resources: 0 },
                }));
                const { context } = contextRef;

                const clicked = await playActionAsync(context, new BotBrain(BotDifficulty.Normal, () => 0.5), context.player1Object);

                expect(clicked).toEqual(['[claimBlast]']);
                expect(context.player2Object.eliminated).toBeTrue();
                expect(remainingHp(context.player1Object)).toBe(30);
            });

            it('copies a game that a player has been eliminated from', async function () {
                await contextRef.setupTestAsync(twinSunsSetup({
                    player1: { groundArena: ['wampa', 'atst'], base: { card: 'kestro-city', damage: 5 } },
                    player2: { base: { card: 'administrators-tower', damage: 27 }, groundArena: ['death-star-stormtrooper'] },
                }));
                const { context } = contextRef;

                context.player1.clickCard(context.wampa);
                context.player1.clickCard(context.p2Base);
                expect(context.player2Object.eliminated).toBeTrue();
                expect(context.player3).toBeActivePlayer();

                const sandbox = await BotSandbox.createAsync(tools, context.game, context.player3Object, Math.random);
                expect(sandbox).not.toBeNull();
                const sim = sandbox.game;
                expect(sim.getPlayerById(context.player2Object.id).eliminated).toBeTrue();
                expect(sim.endsAtEndOfPhase).toBeTrue();
                expect(sim.getActivePlayer()).toBe(sandbox.me);
                expect(sandbox.me.opponents.map((player) => player.id).sort()).toEqual([context.player1Object.id, context.player4Object.id].sort());
                expect(names(sim.getPlayerById(context.player1Object.id).getArenaUnits())).toEqual(['atst', 'wampa']);
            });
        });

        describe('Doubles', function () {
            // player1 + player2 are one team, player3 + player4 the other
            const doublesSetup = (overrides: Record<string, any> = {}) => ({
                phase: 'action',
                gameMode: 'doubles',
                player1: {
                    leader: 'luke-skywalker#faithful-friend',
                    base: 'kestro-city',
                    hand: [],
                    resources: 0,
                    deck: ['pyke-sentinel', 'daring-raid', 'echo-base-defender', 'moment-of-peace'],
                    hasInitiative: true,
                    ...overrides.player1,
                },
                player2: {
                    leader: 'sabine-wren#galvanized-revolutionary',
                    base: 'echo-base',
                    hand: ['vanquish', 'waylay'],
                    resources: 2,
                    deck: ['alliance-xwing', 'cartel-spacer', 'surprise-strike'],
                    ...overrides.player2,
                },
                player3: {
                    leader: 'darth-vader#dark-lord-of-the-sith',
                    base: 'administrators-tower',
                    hand: ['daring-raid', 'open-fire'],
                    resources: 2,
                    deck: ['consular-security-force', 'superlaser-technician', 'tie-advanced'],
                    ...overrides.player3,
                },
                player4: {
                    leader: 'iden-versio#inferno-squad-commander',
                    base: 'capital-city',
                    hand: ['maximum-firepower'],
                    resources: 2,
                    deck: ['tieln-fighter', 'first-legion-snowtrooper', 'cell-block-guard'],
                    ...overrides.player4,
                },
            });

            /** Makes AI players of the given seats, as the lobby's AI users are. */
            const makeBots = (...players: any[]) => {
                for (const player of players) {
                    player.user.isBot = true;
                }
            };

            it('copies the teammate\'s hand and resources as they are, and nothing of what the opponents hold', async function () {
                await contextRef.setupTestAsync(doublesSetup({ player1: { hand: ['battlefield-marine'], resources: 2 } }));
                const { context } = contextRef;

                const sandbox = await BotSandbox.createAsync(tools, context.game, context.player1Object, Math.random);
                expect(sandbox).not.toBeNull();
                const me = sandbox.me;
                const teammate = me.teammate;

                expect(sandbox.game.isDoubles).toBeTrue();
                expect(teammate.id).toBe(context.player2Object.id);
                expect(names(teammate.handZone.cards)).toEqual(['vanquish', 'waylay']);
                expect(names(teammate.resourceZone.cards)).toEqual(names(context.player2Object.resourceZone.cards));
                expect(names(teammate.deckZone.cards)).toEqual(names(context.player2Object.deckZone.cards));
                expect(hiddenCardsOf(teammate).some((card) => sandbox.isUnknown(card.uuid))).toBeFalse();

                expect(me.opponents.length).toBe(2);
                for (const other of me.opponents) {
                    const real = context.game.getPlayerById(other.id);
                    expect(other.handZone.cards.length).toBe(real.handZone.cards.length);
                    for (const card of hiddenCardsOf(other)) {
                        expect(sandbox.isUnknown(card.uuid)).toBeTrue();
                    }
                }
            });

            it('leaves the action to an AI teammate who has the better one, and the teammate plays the line it was given', async function () {
                // player1 has nothing to do but take the initiative, which would end the round for both. Player2 has an AT-ST.
                await contextRef.setupTestAsync(doublesSetup({
                    player2: { leader: { card: 'sabine-wren#galvanized-revolutionary', exhausted: true }, groundArena: ['atst'], hand: [], resources: 0 },
                    player3: { base: { card: 'administrators-tower', damage: 28 }, hand: [], resources: 0 },
                    player4: { base: { card: 'capital-city', damage: 20 }, hand: [], resources: 0, groundArena: ['death-star-stormtrooper'] },
                }));
                const { context } = contextRef;
                makeBots(context.player1Object, context.player2Object);
                expect(context.player1).toBeActivePlayer();

                const lead = new BotBrain(BotDifficulty.Normal, () => 0.5);
                const clicked = await playActionAsync(context, lead, context.player1Object, 1);
                expect(clicked).toEqual(['[teammateActs]']);
                expect(context.player2).toBeActivePlayer();

                const teammate = new BotBrain(BotDifficulty.Normal, () => 0.5);
                const played = await playActionAsync(context, teammate, context.player2Object);
                expect(played[0]).toBe('atst');
                expect(teammate.lastSearchSummary).toBe('the line its teammate found');
                expect(context.atst.exhausted).toBeTrue();
            });

            it('wins the game through its teammate when both enemy bases can be brought down', async function () {
                await contextRef.setupTestAsync(doublesSetup({
                    player2: { groundArena: ['atst'], hand: [], resources: 0 },
                    player3: { base: { card: 'administrators-tower', damage: 28 }, hand: [], resources: 0 },
                    player4: { base: { card: 'capital-city', damage: 28 }, hand: [], resources: 0 },
                }));
                const { context } = contextRef;

                // player1 brings player4's base down first; a base with no HP left stays in the game
                context.player1.clickPrompt('Teammate Acts');
                context.player2.clickCard(context.atst);
                context.player2.clickCard(context.p4Base);
                expect(context.p4Base.damage).toBe(30);
                expect(context.game.isEnded).toBeFalse();
                context.atst.exhausted = false;
                context.player3.clickPrompt('Claim Initiative');

                makeBots(context.player1Object, context.player2Object);
                const active = context.game.getActivePlayer();
                const brains = new Map([[context.player1Object, new BotBrain(BotDifficulty.Normal, () => 0.5)], [context.player2Object, new BotBrain(BotDifficulty.Normal, () => 0.5)]]);
                await playActionAsync(context, brains.get(active), active);
                if (!context.game.isEnded) {
                    const next = context.game.getActivePlayer();
                    await playActionAsync(context, brains.get(next), next);
                }

                expect(context.game.isEnded).toBeTrue();
                expect(context.game.winnerNames.slice().sort()).toEqual([context.player1Object.name, context.player2Object.name].sort());
                context.ignoreUnresolvedActionPhasePrompts = true;
            });

            it('given the action by a human teammate, takes an action rather than end the round for both', async function () {
                await contextRef.setupTestAsync(doublesSetup({
                    player2: { groundArena: ['wampa'], hand: [], resources: 0 },
                    player3: { groundArena: ['death-star-stormtrooper'] },
                }));
                const { context } = contextRef;
                makeBots(context.player2Object);

                context.player1.clickPrompt('Teammate Acts');
                expect(context.player2).toBeActivePlayer();

                const clicked = await playActionAsync(context, new BotBrain(BotDifficulty.Hard, () => 0.5), context.player2Object);
                expect(clicked[0]).toBe('wampa');
                expect(context.wampa.exhausted).toBeTrue();
                expect(context.player1Object.passedActionPhase).toBeFalse();
                expect(context.game.isInitiativeClaimed).toBeFalse();
            });
        });

        describe('Doubles, ending the round', function () {
            const setup = (overrides: Record<string, any> = {}) => ({
                phase: 'action',
                gameMode: 'doubles',
                player1: { leader: 'luke-skywalker#faithful-friend', base: 'kestro-city', hand: [], resources: 0, hasInitiative: true, ...overrides.player1 },
                player2: { leader: 'sabine-wren#galvanized-revolutionary', base: 'echo-base', hand: [], resources: 0, ...overrides.player2 },
                player3: { leader: 'darth-vader#dark-lord-of-the-sith', base: 'administrators-tower', hand: [], resources: 0 },
                player4: { leader: 'iden-versio#inferno-squad-commander', base: 'capital-city', hand: [], resources: 0 },
            });

            /** Whether taking the initiative or passing is among the lines the AI player compares for its action. */
            const mayEndRound = (context: any, player: any) => {
                // eslint-disable-next-line @typescript-eslint/dot-notation
                const settings = new BotBrain(BotDifficulty.Normal, () => 0.5)['searchSettings'](context.game, player);
                return settings.rootMayEndRound !== false;
            };

            it('is not something an AI player does to an AI teammate who still has a play', async function () {
                await contextRef.setupTestAsync(setup({ player2: { hand: ['wampa'], resources: 4 } }));
                const { context } = contextRef;
                for (const player of context.game.getPlayers()) {
                    player.user.isBot = true;
                }

                // player1 has nothing itself, but can leave the action to player2, who can play a unit
                expect(mayEndRound(context, context.player1Object)).toBeFalse();

                // holding the action after that, player2 has its own play to make; ending the round stays with player1
                context.player1.clickPrompt('Teammate Acts');
                expect(mayEndRound(context, context.player2Object)).toBeFalse();
            });

            it('is left to the AI player who gave the action away: a teammate with nothing to do hands it back', async function () {
                await contextRef.setupTestAsync(setup({ player1: { hand: ['wampa'], resources: 4 }, player2: { leader: { card: 'sabine-wren#galvanized-revolutionary', exhausted: true } } }));
                const { context } = contextRef;
                for (const player of context.game.getPlayers()) {
                    player.user.isBot = true;
                }

                // player2 has nothing to do, so player1 may end the round whenever that is best
                expect(mayEndRound(context, context.player1Object)).toBeTrue();

                // given the action, player2 has nothing worth doing with it: it goes back, and player1 makes its play
                context.player1.clickPrompt('Teammate Acts');
                expect(mayEndRound(context, context.player2Object)).toBeFalse();
                expect(await playActionAsync(context, new BotBrain(BotDifficulty.Normal, () => 0.5), context.player2Object)).toEqual(['[teammateActs]']);
                expect(context.player1).toBeActivePlayer();

                // the action cannot change hands a third time, so whatever player1 does now is its own call
                expect(context.game.canHandActionToTeammate(context.player1Object)).toBeFalse();
                const clicked = await playActionAsync(context, new BotBrain(BotDifficulty.Normal, () => 0.5), context.player1Object);
                expect(clicked).toContain('wampa');
            });

            it('is not something an AI player does while it has a play of its own and its AI teammate has one too', async function () {
                await contextRef.setupTestAsync(setup({ player1: { hand: ['wampa'], resources: 4 }, player2: { hand: ['battlefield-marine'], resources: 2 } }));
                const { context } = contextRef;
                for (const player of context.game.getPlayers()) {
                    player.user.isBot = true;
                }

                context.player1.clickPrompt('Teammate Acts');
                expect(context.player2).toBeActivePlayer();
                expect(mayEndRound(context, context.player2Object)).toBeFalse();
            });
        });

        describe('boards that are awkward to copy', function () {
            it('copies captured units at a table of four, each held by its captor and owned by its owner', async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    format: 'twinSuns',
                    player1: {
                        leader: 'luke-skywalker#faithful-friend',
                        secondLeader: 'saw-gerrera#bring-down-the-empire',
                        base: 'kestro-city',
                        hand: [],
                        hasInitiative: true,
                        groundArena: ['pyke-sentinel'],
                    },
                    player2: {
                        leader: 'darth-vader#dark-lord-of-the-sith',
                        secondLeader: 'grand-inquisitor#hunting-the-jedi',
                        base: 'administrators-tower',
                        groundArena: [{ card: 'wampa', capturedUnits: [{ card: 'echo-base-defender', owner: 'player3' }, { card: 'atst', owner: 'player4' }] }],
                    },
                    player3: {
                        leader: 'sabine-wren#galvanized-revolutionary',
                        secondLeader: 'hera-syndulla#spectre-two',
                        base: { card: 'echo-base', capturedUnits: [{ card: 'consular-security-force', owner: 'player1' }] },
                    },
                    player4: {
                        leader: 'iden-versio#inferno-squad-commander',
                        secondLeader: 'grand-moff-tarkin#oversector-governor',
                        base: 'capital-city',
                        spaceArena: [{ card: 'tieln-fighter', capturedUnits: [{ card: 'alliance-xwing', owner: 'player4' }] }],
                    },
                });
                const { context } = contextRef;

                const capturedIn = (game: any) => game.getPlayers().flatMap((player: any, seat: number) =>
                    [player.base, ...player.getArenaUnits()].flatMap((captor: any) => captor.capturedUnits.map((captured: any) =>
                        `seat ${seat + 1} ${captor.internalName} holds ${captured.internalName} of seat ${game.getPlayers().indexOf(captured.owner) + 1}`)))
                    .sort();
                const expected = [
                    'seat 2 wampa holds atst of seat 4',
                    'seat 2 wampa holds echo-base-defender of seat 3',
                    'seat 3 echo-base holds consular-security-force of seat 1',
                    'seat 4 tieln-fighter holds alliance-xwing of seat 4',
                ];
                expect(capturedIn(context.game)).toEqual(expected);

                const sandbox = await BotSandbox.createAsync(tools, context.game, context.player1Object, Math.random);
                expect(sandbox).withContext(String(BotSandbox.lastFailure)).not.toBeNull();
                expect(capturedIn(sandbox.game)).toEqual(expected);
            });

            it('copies a unit that a player has captured from their own side', async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    player1: { groundArena: [{ card: 'wampa', capturedUnits: [{ card: 'atst', owner: 'player1' }] }] },
                    player2: { groundArena: [{ card: 'discerning-veteran', capturedUnits: ['pyke-sentinel'] }] },
                });
                const { context } = contextRef;

                const sandbox = await BotSandbox.createAsync(tools, context.game, context.player1Object, Math.random);
                expect(sandbox).withContext(String(BotSandbox.lastFailure)).not.toBeNull();
                const [wampa] = sandbox.me.getArenaUnits() as any[];
                expect(wampa.capturedUnits.map((card: any) => card.owner)).toEqual([sandbox.me]);
                const [veteran] = sandbox.me.opponent.getArenaUnits() as any[];
                expect(veteran.capturedUnits.map((card: any) => [card.internalName, card.owner === sandbox.me])).toEqual([['pyke-sentinel', true]]);
            });

            it('copies a deployed leader with token upgrades on it', async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    player1: {
                        leader: { card: 'luke-skywalker#faithful-friend', deployed: true, upgrades: ['experience', 'shield'] },
                        groundArena: ['battlefield-marine'],
                    },
                    player2: {
                        leader: { card: 'darth-vader#dark-lord-of-the-sith', deployed: true, upgrades: ['experience'] },
                        groundArena: ['wampa'],
                    },
                });
                const { context } = contextRef;

                const sandbox = await BotSandbox.createAsync(tools, context.game, context.player1Object, Math.random);
                expect(sandbox).not.toBeNull();
                const upgradesOf = (player: any) => player.getAllDeckLeaders()[0].upgrades.map((upgrade: any) => upgrade.internalName).sort();
                expect(upgradesOf(sandbox.me)).toEqual(['experience', 'shield']);
                expect(upgradesOf(sandbox.me.opponent)).toEqual(['experience']);
            });

            it('copies a leader that is in play as the Pilot of a vehicle', async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    player1: {
                        leader: 'kazuda-xiono#best-pilot-in-the-galaxy',
                        groundArena: ['contracted-hunter'],
                        spaceArena: ['fireball#an-explosion-with-wings', 'alliance-xwing'],
                        resources: 6,
                    },
                    player2: { groundArena: ['wampa'] },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.kazudaXiono);
                context.player1.clickPrompt('Deploy Kazuda Xiono as a pilot');
                context.player1.clickCard(context.fireball);
                expect(context.fireball).toHaveExactUpgradeNames(['kazuda-xiono#best-pilot-in-the-galaxy']);
                context.player2.passAction();

                const sandbox = await BotSandbox.createAsync(tools, context.game, context.player1Object, Math.random);
                expect(sandbox).not.toBeNull();
                const me = sandbox.me;
                const fireball = me.getArenaUnits().find((unit) => unit.internalName === 'fireball#an-explosion-with-wings') as any;
                expect(fireball.upgrades.map((upgrade) => upgrade.internalName)).toEqual(['kazuda-xiono#best-pilot-in-the-galaxy']);
                expect(fireball.getPower()).toBe(context.fireball.getPower());
                expect((me.getAllDeckLeaders()[0] as any).deployed).toBeTrue();

                // and the leader cannot be deployed a second time in the copy
                expect(me.promptState.selectableCards.map((card) => card.internalName)).not.toContain('kazuda-xiono#best-pilot-in-the-galaxy');
            });

            it('copies a Clone as the unit it is a copy of, and can plan an attack with it', async function () {
                await contextRef.setupTestAsync({
                    phase: 'action',
                    format: 'twinSuns',
                    player1: {
                        leader: 'luke-skywalker#faithful-friend',
                        secondLeader: 'saw-gerrera#bring-down-the-empire',
                        base: 'kestro-city',
                        hand: ['clone'],
                        groundArena: [{ card: 'wampa', exhausted: true }],
                        resources: 7,
                        hasInitiative: true,
                    },
                    player2: { leader: 'darth-vader#dark-lord-of-the-sith', secondLeader: 'grand-inquisitor#hunting-the-jedi', base: 'administrators-tower', hand: [], resources: 0 },
                    player3: { leader: 'sabine-wren#galvanized-revolutionary', secondLeader: 'hera-syndulla#spectre-two', base: 'echo-base', hand: [], resources: 0 },
                    player4: { leader: 'iden-versio#inferno-squad-commander', secondLeader: 'grand-moff-tarkin#oversector-governor', base: 'capital-city', hand: [], resources: 0 },
                });
                const { context } = contextRef;

                context.player1.clickCard(context.clone);
                context.player1.clickCard(context.wampa);
                expect(context.clone).toBeInZone('groundArena');
                expect(context.clone.getPower()).toBe(4);
                context.clone.exhausted = false;

                // the three others have nothing to do but end their round
                context.player2.clickPrompt('Claim Initiative');
                context.player3.clickPrompt('Claim Plan');
                context.player3.clickCard(context.player3.hand[0]);
                context.player4.clickPrompt('Claim Blast');
                expect(context.player1).toBeActivePlayer();

                const sandbox = await BotSandbox.createAsync(tools, context.game, context.player1Object, Math.random);
                expect(sandbox).not.toBeNull();
                expect(names(sandbox.me.getArenaUnits())).toEqual(['wampa', 'wampa']);
                expect(sandbox.liveUuidOf(sandbox.simUuidOf(context.clone.uuid))).toBe(context.clone.uuid);

                // it has the rest of the round to itself: among its actions is an attack with the Clone, which its plan
                // names by the real game's card
                context.player1Object.user.isBot = true;
                const brain = new BotBrain(BotDifficulty.Normal, () => 0.5);
                const clicked: string[] = [];
                for (let action = 0; action < 5 && !context.clone.exhausted && context.game.getActivePlayer() === context.player1Object; action++) {
                    clicked.push(...await playActionAsync(context, brain, context.player1Object));
                }
                expect(clicked).toContain('clone');
                expect(context.clone.exhausted).toBeTrue();
                context.ignoreUnresolvedActionPhasePrompts = true;
            });
        });
    });
});
