import { BotBrain, BotDifficulty } from '../../../server/gamenode/ai/BotBrain';

// The AI player in a Doubles (2v2) game. player1 + player2 are one team, player3 + player4 the other.
describe('Doubles AI player', function () {
    integration(function (contextRef) {
        /** Has `brain` answer the prompts of `player` until it is no longer their turn to choose, as the lobby does. */
        const playTurn = (context: any, brain: BotBrain, player: any, maxCommands = 12) => {
            const commands: string[][] = [];
            for (let i = 0; i < maxCommands && context.game.getActivePlayer?.() === player; i++) {
                const actionNumber = context.game.actionNumber;
                const command = brain.chooseCommand(context.game, player) as string[] | null;
                if (!command) {
                    break;
                }
                commands.push(command);
                const [name, ...args] = command;
                context.game[name](player.id, ...args);
                context.game.continue();
                if (context.game.actionNumber !== actionNumber) {
                    break;
                }
            }
            return commands;
        };

        const setup = (overrides: Record<string, any> = {}) => ({
            phase: 'action',
            gameMode: 'doubles',
            player1: {
                leader: 'luke-skywalker#faithful-friend',
                base: 'kestro-city',
                groundArena: ['wampa', 'atst'],
                resources: 2,
                hasInitiative: true,
                ...overrides.player1,
            },
            player2: {
                leader: 'sabine-wren#galvanized-revolutionary',
                base: 'echo-base',
                resources: 2,
                ...overrides.player2,
            },
            player3: {
                leader: 'darth-vader#dark-lord-of-the-sith',
                base: { card: 'administrators-tower', damage: 28 },
                groundArena: ['death-star-stormtrooper'],
                resources: 2,
                ...overrides.player3,
            },
            player4: {
                leader: 'iden-versio#inferno-squad-commander',
                base: 'capital-city',
                resources: 2,
                ...overrides.player4,
            },
        });

        for (const difficulty of [BotDifficulty.Normal, BotDifficulty.Hard]) {
            it(`(${difficulty}) does not attack a base that has no HP left`, async function () {
                await contextRef.setupTestAsync(setup({ player3: { base: { card: 'administrators-tower', damage: 28 }, groundArena: [], resources: 2 } }));
                const { context } = contextRef;

                context.player1.clickCard(context.wampa);
                context.player1.clickCard(context.p3Base);
                expect(context.p3Base.damage).toBe(30);
                expect(context.game.isEnded).toBeFalse();

                context.player3.clickPrompt('Teammate Acts');
                context.player4.clickPrompt('Claim Initiative');

                // the AT-AT's only targets are the two enemy bases, one of them already defeated
                expect(context.player1).toBeActivePlayer();
                playTurn(context, new BotBrain(difficulty, () => 0.99), context.player1Object);

                expect(context.p3Base.damage).toBe(30);
                expect(context.p4Base.damage).toBe(6);
                expect(context.atst.exhausted).toBeTrue();
            });
        }

        it('leaves the action to a human teammate rather than end the round for them', async function () {
            await contextRef.setupTestAsync(setup({
                player1: { groundArena: [], resources: 0, hasInitiative: true },
                player2: { leader: { card: 'sabine-wren#galvanized-revolutionary', exhausted: true }, resources: 0 },
            }));
            const { context } = contextRef;

            // player1 hands the action to their AI teammate, who has nothing to do and hands it straight back
            context.player1.clickPrompt('Teammate Acts');
            expect(context.player2).toBeActivePlayer();
            playTurn(context, new BotBrain(BotDifficulty.Hard), context.player2Object);

            expect(context.player1).toBeActivePlayer();
            expect(context.player2Object.passedActionPhase).toBeFalse();
            expect(context.player1).not.toHaveEnabledPromptButton('Teammate Acts');
            context.player1.clickPrompt('Claim Initiative');
            context.ignoreUnresolvedActionPhasePrompts = true;
        });

        describe('telling a human teammate what it would do with the team action', function () {
            it('names the attack it would make', async function () {
                await contextRef.setupTestAsync(setup({
                    player1: { groundArena: [], hasInitiative: true },
                    player2: { leader: { card: 'sabine-wren#galvanized-revolutionary', exhausted: true }, groundArena: ['wampa'], resources: 0 },
                }));
                const { context } = contextRef;

                expect(context.player1).toBeActivePlayer();
                const suggestion = new BotBrain(BotDifficulty.Hard).suggestTeamAction(context.game, context.player2Object);
                expect(suggestion).not.toBeNull();
                expect(suggestion.text).toMatch(/^attack .+ with Wampa$/);

                // asking changes nothing: the action is still the human player's
                expect(context.player1).toBeActivePlayer();
                expect(context.player1).toHaveEnabledPromptButton('Teammate Acts');
                context.ignoreUnresolvedActionPhasePrompts = true;
            });

            it('names the card it would play', async function () {
                await contextRef.setupTestAsync(setup({
                    player1: { groundArena: [], hasInitiative: true },
                    player2: { leader: { card: 'sabine-wren#galvanized-revolutionary', exhausted: true }, hand: ['battlefield-marine'], resources: 2 },
                }));
                const { context } = contextRef;

                const suggestion = new BotBrain(BotDifficulty.Normal).suggestTeamAction(context.game, context.player2Object);
                expect(suggestion?.text).toBe('play Battlefield Marine');
                context.ignoreUnresolvedActionPhasePrompts = true;
            });

            it('says nothing when it has nothing to do', async function () {
                await contextRef.setupTestAsync(setup({
                    player1: { groundArena: [], hasInitiative: true },
                    player2: { leader: { card: 'sabine-wren#galvanized-revolutionary', exhausted: true }, hand: [], resources: 0 },
                }));
                const { context } = contextRef;

                expect(new BotBrain(BotDifficulty.Hard).suggestTeamAction(context.game, context.player2Object)).toBeNull();
                context.ignoreUnresolvedActionPhasePrompts = true;
            });

            // What it says is what it does: its look-ahead may like another action better, but a teammate who leaves it
            // the action because of what it said gets the action it named, at the defender it named.
            for (const difficulty of [BotDifficulty.Normal, BotDifficulty.Hard]) {
                it(`(${difficulty}) makes the attack it named when it is left the action`, async function () {
                    await contextRef.setupTestAsync(setup({
                        player1: { groundArena: [], hasInitiative: true },
                        player2: { leader: { card: 'sabine-wren#galvanized-revolutionary', exhausted: true }, groundArena: ['wampa'], resources: 0 },
                        player3: { base: 'administrators-tower', groundArena: ['death-star-stormtrooper', 'battlefield-marine'], resources: 2 },
                        player4: { groundArena: ['consular-security-force'] },
                    }));
                    const { context } = contextRef;
                    // eslint-disable-next-line @typescript-eslint/no-require-imports
                    const builder = new (require('../../helpers/GameStateBuilder.js'))();
                    const tools = { builder, cardDataGetter: builder.cardDataGetter };

                    const brain = new BotBrain(difficulty);
                    const suggestion = brain.suggestTeamAction(context.game, context.player2Object);
                    const named = (/^attack (.+) with Wampa$/).exec(suggestion?.text ?? '');
                    expect(named).not.toBeNull();

                    // every card the attack could be aimed at, by the name the bot gives it
                    const enemies = [context.player3Object, context.player4Object];
                    const targets = new Map<string, any>();
                    for (const enemy of enemies) {
                        targets.set(`${enemy.name}'s base`, enemy.base);
                        for (const unit of enemy.getArenaUnits()) {
                            targets.set(unit.title, unit);
                        }
                    }
                    const target = targets.get(named[1]);
                    expect(target).toBeDefined();
                    const others = [...targets.values()].filter((card) => card !== target && !card.isBase());

                    context.player1.clickPrompt('Teammate Acts');
                    const actionNumber = context.game.actionNumber;
                    for (let i = 0; i < 12 && context.game.actionNumber === actionNumber; i++) {
                        const command = await brain.chooseCommandAsync(context.game, context.player2Object, tools) as string[] | null;
                        if (!command) {
                            break;
                        }
                        const [name, ...args] = command;
                        context.game[name](context.player2Object.id, ...args);
                        context.game.continue();
                    }

                    expect(brain.lastSearchSummary).toBe('what it told its teammate it would do');
                    expect(context.wampa.exhausted).toBeTrue();
                    // the card it named took the attack (a unit that was defeated has left play), and no other unit did
                    expect(target.isBase() ? target.damage : (target.zoneName === 'discard' ? 1 : target.damage)).toBeGreaterThan(0);
                    for (const other of others) {
                        expect(other.damage).withContext(other.title)
                            .toBe(0);
                    }
                    context.ignoreUnresolvedActionPhasePrompts = true;
                });
            }

            it('looks ahead as usual when the board has changed since it spoke', async function () {
                await contextRef.setupTestAsync(setup({
                    player1: { groundArena: ['atst'], hasInitiative: true },
                    player2: { leader: { card: 'sabine-wren#galvanized-revolutionary', exhausted: true }, groundArena: ['wampa'], resources: 0 },
                    player3: { base: 'administrators-tower', groundArena: ['death-star-stormtrooper'], resources: 2 },
                }));
                const { context } = contextRef;
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                const builder = new (require('../../helpers/GameStateBuilder.js'))();
                const tools = { builder, cardDataGetter: builder.cardDataGetter };

                const brain = new BotBrain(BotDifficulty.Normal);
                expect(brain.suggestTeamAction(context.game, context.player2Object)).not.toBeNull();

                // the human acts instead; the other team answers; only then is the action left to the bot
                context.player1.clickCard(context.atst);
                context.player1.clickCard(context.deathStarStormtrooper);
                context.player3.clickPrompt('Claim Initiative');
                context.player1.clickPrompt('Teammate Acts');
                await brain.chooseCommandAsync(context.game, context.player2Object, tools);

                expect(brain.lastSearchSummary).not.toBe('what it told its teammate it would do');
                context.ignoreUnresolvedActionPhasePrompts = true;
            });
        });
    });
});
