import { BotSandbox } from '../../../server/gamenode/ai/BotSandbox';
import type { ISimulationTools } from '../../../server/gamenode/ai/BotSandbox';
import { AbilityRestriction, EffectName, KeywordName } from '../../../server/game/core/Constants';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const GameStateBuilder = require('../../helpers/GameStateBuilder.js');

// The copy of the game an AI player plans on is built from a description of the board, which says nothing of what an
// ability has set up for the rest of the phase or the round: a keyword a unit gained, a change to its stats, a
// discount on the next card, a unit to be defeated when the phase ends. The copy has to hold all of it, or the AI
// player plans moves the real game does not allow (an attack on the base past a unit that gained Sentinel).
describe('AI player\'s copy of the game keeps what abilities set up for the phase or the round', function () {
    integration(function (contextRef) {
        let tools: ISimulationTools;

        beforeAll(function () {
            const builder = new GameStateBuilder();
            tools = { builder, cardDataGetter: builder.cardDataGetter };
        });

        const copyFor = async (playerObject: any) => {
            const { context } = contextRef;
            const sandbox = await BotSandbox.createAsync(tools, context.game, playerObject, Math.random);
            expect(sandbox).not.toBeNull();
            return sandbox;
        };

        const copyOf = (sandbox: BotSandbox, liveCard: any) =>
            (sandbox.game.allCards as any[]).find((card) => card.uuid === sandbox.simUuidOf(liveCard.uuid));

        /** Has `playerObject` pass in the copy, as the AI player's look ahead would have them do. */
        const passIn = (sandbox: BotSandbox, playerObject: any) => {
            const player = sandbox.game.getPlayerById(playerObject.id);
            return sandbox.apply(player.id, ['menuButton', 'pass', player.promptState.promptUuid] as any);
        };

        const playCostOf = (card: any) => {
            const actions = card.getPlayCardActions();
            return actions[0].getAdjustedCost(actions[0].createContext(card.controller));
        };

        it('has the Sentinel an opponent\'s unit gained for the phase by attacking (Gozanti Assault Carrier)', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { spaceArena: ['gozanti-assault-carrier'] },
                player2: { spaceArena: ['surveillance-cruiser'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.gozantiAssaultCarrier);
            context.player1.clickCard(context.p2Base);
            expect(context.gozantiAssaultCarrier.hasSomeKeyword(KeywordName.Sentinel)).toBeTrue();
            expect(context.player2).toBeActivePlayer();

            const sandbox = await copyFor(context.player2Object);
            const gozanti = copyOf(sandbox, context.gozantiAssaultCarrier);
            expect(gozanti.hasSomeKeyword(KeywordName.Sentinel)).toBeTrue();

            // and still has it after a line of play was tried and taken back
            const mark = sandbox.mark();
            passIn(sandbox, context.player2Object);
            expect(sandbox.rewind(mark)).toBeTrue();
            expect(copyOf(sandbox, context.gozantiAssaultCarrier).hasSomeKeyword(KeywordName.Sentinel)).toBeTrue();
        });

        // Game 382208b7, position 569: Gozanti Assault Carrier was played and Devastator attacked through its Support,
        // with the carrier's On Attack for that one attack. The copy let a Corsair attack the base past Devastator, and
        // the look-ahead scored that as a win (+100000).
        it('has the Sentinel a unit gained for the phase from an ability it only had for one attack (Support)', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { hand: ['gozanti-assault-carrier'], groundArena: ['wampa'] },
                player2: { groundArena: ['battlefield-marine'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.gozantiAssaultCarrier);
            context.player1.clickCard(context.wampa);
            context.player1.clickCard(context.p2Base);
            expect(context.wampa.hasSomeKeyword(KeywordName.Sentinel)).toBeTrue();
            expect(context.player2).toBeActivePlayer();

            const sandbox = await copyFor(context.player2Object);
            expect(copyOf(sandbox, context.wampa).hasSomeKeyword(KeywordName.Sentinel)).toBeTrue();
            expect(copyOf(sandbox, context.gozantiAssaultCarrier).hasSomeKeyword(KeywordName.Sentinel)).toBeFalse();
        });

        it('has the Sentinel its own unit gained for the phase', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { spaceArena: ['gozanti-assault-carrier'] },
                player2: { spaceArena: ['surveillance-cruiser'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.gozantiAssaultCarrier);
            context.player1.clickCard(context.p2Base);
            context.player2.passAction();

            const sandbox = await copyFor(context.player1Object);
            expect(copyOf(sandbox, context.gozantiAssaultCarrier).hasSomeKeyword(KeywordName.Sentinel)).toBeTrue();
        });

        it('has the discount on the next unit that a player\'s attack earned them (GNK Power Droid)', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { groundArena: ['gnk-power-droid'], hand: ['wampa'] },
                player2: { groundArena: ['gnk-power-droid'], hand: ['atst'] },
            });
            const { context } = contextRef;
            const [gnk1] = context.player1.findCardsByName('gnk-power-droid');
            const [gnk2] = context.player2.findCardsByName('gnk-power-droid');

            context.player1.clickCard(gnk1);
            context.player1.clickCard(context.p2Base);
            context.player2.clickCard(gnk2);
            context.player2.clickCard(context.p1Base);
            expect(context.player1Object.getCostAdjusters().length).toBe(1);

            // the AI player's own discount: its unit in hand costs 1 less in the copy
            const own = await copyFor(context.player1Object);
            expect(playCostOf(copyOf(own, context.wampa))).toBe(3);

            // the opponent's discount is there too, for whatever unit they play next
            expect(own.game.getPlayerById(context.player2Object.id).getCostAdjusters().length).toBe(1);
        });

        it('does not bring back a discount that has been used', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { groundArena: ['gnk-power-droid'], hand: ['wampa', 'battlefield-marine'] },
                player2: { hand: ['atst'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.gnkPowerDroid);
            context.player1.clickCard(context.p2Base);
            context.player2.passAction();
            expect(playCostOf(context.wampa)).toBe(3);
            context.player1.clickCard(context.battlefieldMarine);
            expect(playCostOf(context.wampa)).toBe(4);
            context.player2.passAction();

            const sandbox = await copyFor(context.player1Object);
            expect(playCostOf(copyOf(sandbox, context.wampa))).toBe(4);
        });

        it('has the stats an event gave a unit for the phase (Tactical Advantage)', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { hand: ['tactical-advantage'], groundArena: ['wampa'] },
                player2: { groundArena: ['atst'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.tacticalAdvantage);
            context.player1.clickCard(context.wampa);
            expect(context.wampa.getPower()).toBe(6);

            const sandbox = await copyFor(context.player2Object);
            const wampa = copyOf(sandbox, context.wampa);
            expect(wampa.getPower()).toBe(6);
            expect(wampa.getHp()).toBe(7);
        });

        it('has a restriction that lasts for the round (No Good to Me Dead)', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { hand: ['no-good-to-me-dead'] },
                player2: { groundArena: ['atst'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.noGoodToMeDead);
            context.player1.clickCard(context.atst);
            expect(context.atst.hasRestriction(AbilityRestriction.Ready)).toBeTrue();

            const sandbox = await copyFor(context.player2Object);
            const atst = copyOf(sandbox, context.atst);
            expect(atst.exhausted).toBeTrue();
            expect(atst.hasRestriction(AbilityRestriction.Ready)).toBeTrue();
        });

        it('has what is set to happen later to a unit (Sneak Attack: defeated at the start of the regroup phase)', async function () {
            await contextRef.setupTestAsync({
                phase: 'action',
                player1: { hand: ['sneak-attack', 'atst'], leader: 'sabine-wren#galvanized-revolutionary' },
                player2: { groundArena: ['wampa'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.sneakAttack);
            context.player1.clickCard(context.atst);
            expect(context.atst).toBeInZone('groundArena');

            const sandbox = await copyFor(context.player2Object);
            const atst = copyOf(sandbox, context.atst);
            const delayed = (sandbox.game.ongoingEffectEngine.effects as any[]).filter((effect) => effect.type === EffectName.DelayedEffect && effect.matchTarget === atst);
            expect(delayed.length).toBe(1);

            // the copy's regroup phase defeats it, as the real one will
            passIn(sandbox, context.player2Object);
            passIn(sandbox, context.player1Object);
            expect(copyOf(sandbox, context.atst).zoneName).toBe('discard');
        });
    });
});
