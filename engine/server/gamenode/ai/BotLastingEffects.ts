import type { Game } from '../../game/core/Game';
import type { Player } from '../../game/core/Player';
import type { Card } from '../../game/core/card/Card';
import { Duration, EffectName, WildcardZoneName } from '../../game/core/Constants';
import { AbilityContext } from '../../game/core/ability/AbilityContext';
import { GameSystem } from '../../game/core/gameSystem/GameSystem';
import type { OngoingEffect } from '../../game/core/ongoingEffect/OngoingEffect';
import { OngoingAllCardsForPlayerEffect } from '../../game/core/ongoingEffect/OngoingAllCardsForPlayerEffect';
import { OngoingPlayerEffect } from '../../game/core/ongoingEffect/OngoingPlayerEffect';
import { StaticOngoingEffectImplBase } from '../../game/core/ongoingEffect/effectImpl/StaticOngoingEffectImpl';
import { AllCardsForPlayerLastingEffectSystem } from '../../game/gameSystems/AllCardsForPlayerLastingEffectSystem';
import { CardLastingEffectSystem } from '../../game/gameSystems/CardLastingEffectSystem';
import { DelayedEffectSystem } from '../../game/gameSystems/DelayedEffectSystem';
import { PlayerLastingEffectSystem } from '../../game/gameSystems/PlayerLastingEffectSystem';
import OngoingEffectLibrary from '../../game/ongoingEffects/OngoingEffectLibrary';

/** What a lasting effect is put on, and whether it does something now or waits for something to happen. */
enum EffectKind {
    Card = 'card',
    Player = 'player',
    AllCardsOfPlayer = 'allCardsOfPlayer',
    DelayedOnCard = 'delayedOnCard',
    DelayedOnPlayer = 'delayedOnPlayer',
}

/** A part of a card's definition that makes lasting effects, with the ability it belongs to. */
interface IEffectMaker {
    system: GameSystem;
    context: AbilityContext;
}

/** What is read of the parts of the game that make lasting effects, which keep it to themselves. */
interface ILastingEffectMaker {
    getEffectFactoriesAndProperties: (target: unknown, context: AbilityContext) => {
        effectFactories: ((game: Game, source: Card, props: unknown) => OngoingEffect)[];
        effectProperties: unknown;
    };
}

interface IDelayedEffectMaker {
    addPropertiesToEvent: (event: Record<string, unknown>, target: unknown, context: AbilityContext) => void;
}

/** The steps of an ability that follow its first, which a definition may give as a function of what came before. */
const laterStepKeys = new Set(['then', 'ifYouDo', 'ifYouDoNot', 'choices']);

/** How far into a card's definition the parts that make lasting effects are looked for. */
const maxDefinitionDepth = 12;

/** The effects the last copy could not be given, for the development trace. */
let lastLeftOut: string[] = [];

/**
 * Makes every lasting effect of `live` again in `sim`. `simCardOf` gives the copy's card for a card of the real
 * game, if the copy has it. True when the copy was given any.
 */
function copy(live: Game, sim: Game, simCardOf: (card: Card) => Card | undefined): boolean {
    lastLeftOut = [];

    // the effects one use of an ability put on one card or player share their properties
    const groups = new Map<unknown, OngoingEffect[]>();
    for (const effect of live.ongoingEffectEngine.effects) {
        if (isCarriedOver(effect)) {
            const key = effect.ongoingEffect ?? effect;
            groups.set(key, [...(groups.get(key) ?? []), effect]);
        }
    }

    let copied = false;
    for (const effects of groups.values()) {
        let made: OngoingEffect[] | null = null;
        try {
            made = makeAgain(sim, effects, simCardOf);
        } catch {
            made = null;
        }
        if (!made) {
            lastLeftOut.push(`${effects[0].source?.internalName}: ${effects.map((effect) => effect.type).join(', ')}`);
            continue;
        }
        made.forEach((effect, index) => {
            // one that is used up (the discount on a card that has since been played) stays out
            if (!isUsedUp(effects[index])) {
                sim.ongoingEffectEngine.add(effect);
                copied = true;
            }
        });
    }
    return copied;
}

/**
 * Whether `effect` is one an ability set up to last, and that still stands at the start of an action. The effects
 * of constant abilities are not: the copy's cards have those of their own. An effect for the length of an attack
 * has ended. A permission to play a card from a discard pile is copied on its own (see BotSandbox).
 */
function isCarriedOver(effect: OngoingEffect): boolean {
    if (effect.duration === Duration.UntilEndOfAttack || effect.type === EffectName.GainPlayPermission) {
        return false;
    }
    if (effect.type === EffectName.DelayedEffect) {
        return effect.isEffectActive();
    }
    return effect.ongoingEffect?.isLastingEffect === true;
}

/** A discount (or other change to a cost) whose every use has been made. */
function isUsedUp(effect: OngoingEffect): boolean {
    try {
        const applied = (effect.impl.valueWrapper as unknown as { targetStates?: ReadonlyMap<string, unknown> }).targetStates;
        if (!applied || applied.size === 0) {
            return false;
        }
        return [...applied.values()].every((state) => typeof (state as { isExpired?: unknown })?.isExpired === 'function' && (state as { isExpired: () => boolean }).isExpired());
    } catch {
        return false;
    }
}

function kindOf(effect: OngoingEffect): EffectKind {
    const onPlayer = effect instanceof OngoingPlayerEffect;
    if (effect.type === EffectName.DelayedEffect) {
        return onPlayer ? EffectKind.DelayedOnPlayer : EffectKind.DelayedOnCard;
    }
    if (effect instanceof OngoingAllCardsForPlayerEffect) {
        return EffectKind.AllCardsOfPlayer;
    }
    return onPlayer ? EffectKind.Player : EffectKind.Card;
}

/**
 * The effects of `sim` that stand for `effects` (one use of an ability on one card or player), in their order.
 * Null when the copy lacks the card they come from or the card they are on, or nothing in the copy makes them.
 */
function makeAgain(sim: Game, effects: OngoingEffect[], simCardOf: (card: Card) => Card | undefined): OngoingEffect[] | null {
    const [first] = effects;
    const kind = kindOf(first);
    const source = first.source ? simCardOf(first.source) : undefined;
    if (!source) {
        return null;
    }

    const props = first.ongoingEffect as unknown as { createdByPlayer?: Player; targetPlayer?: Player; condition?: unknown; until?: Record<string, unknown> };
    const playerIn = (player: Player | null | undefined) => (player ? sim.getPlayerById(player.id) ?? null : null);
    const player = playerIn(props.createdByPlayer) ?? source.controller;

    // what the effects are on: a card, a player, or (set to happen later, to nobody in particular) nothing
    let target: Card | Player | null = null;
    const liveTarget = typeof first.matchTarget === 'function' ? null : first.matchTarget as unknown as Card | Player;
    if (kind === EffectKind.AllCardsOfPlayer) {
        target = playerIn(props.targetPlayer);
    } else if (kind === EffectKind.Card || kind === EffectKind.DelayedOnCard) {
        target = liveTarget ? simCardOf(liveTarget as Card) ?? null : null;
    } else {
        target = playerIn(liveTarget as Player | null);
    }
    if (!target && kind !== EffectKind.DelayedOnPlayer) {
        return null;
    }

    const fromValues = kind === EffectKind.Card ? madeFromValues(sim, effects, source, target as Card, player) : null;
    if (fromValues) {
        return fromValues;
    }

    const wanted = effects.map((effect) => markOf(effect));
    for (const maker of makersOf(sim, source, player, target)) {
        let made: OngoingEffect[];
        try {
            made = makeWith(sim, maker, kind, source, target);
        } catch {
            continue;
        }
        if (made.length === wanted.length && made.every((effect, index) => kindOf(effect) === kind && markOf(effect) === wanted[index])) {
            return made;
        }
    }
    return null;
}

/**
 * A change of stats or a gain of a keyword with a set value and no condition is made again from that value: it is
 * the same whatever the ability worked it out from ("+1/+0 for each damage on it", counted when it was used).
 */
function madeFromValues(sim: Game, effects: OngoingEffect[], source: Card, target: Card, player: Player): OngoingEffect[] | null {
    const [first] = effects;
    const props = first.ongoingEffect as unknown as { condition?: unknown; until?: Record<string, unknown> };
    if (props.condition != null || Object.keys(props.until ?? {}).length > 0 || first.duration === Duration.Custom || first.duration === Duration.Persistent) {
        return null;
    }

    const made: OngoingEffect[] = [];
    for (const effect of effects) {
        const value = setValueOf(effect);
        if (value == null || (effect.type !== EffectName.ModifyStats && effect.type !== EffectName.GainKeyword)) {
            return null;
        }
        const factory = effect.type === EffectName.ModifyStats
            ? OngoingEffectLibrary.modifyStats(JSON.parse(value))
            : OngoingEffectLibrary.gainKeyword(JSON.parse(value));
        made.push(factory(sim, source, {
            matchTarget: target,
            sourceZoneFilter: WildcardZoneName.Any,
            isLastingEffect: true,
            createdByPlayer: player,
            duration: effect.duration,
        }));
    }
    return made;
}

/** The value of an effect that has one value for as long as it lasts, written out; null for any other. */
function setValueOf(effect: OngoingEffect): string | null {
    if (!(effect.impl instanceof StaticOngoingEffectImplBase)) {
        return null;
    }
    try {
        const isPlain = (value: unknown, depth: number): boolean => {
            if (value == null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
                return true;
            }
            if (typeof value !== 'object' || depth > 4) {
                return false;
            }
            if (Array.isArray(value)) {
                return value.every((item) => isPlain(item, depth + 1));
            }
            const proto = Object.getPrototypeOf(value);
            return (proto === Object.prototype || proto === null) && Object.values(value).every((item) => isPlain(item, depth + 1));
        };
        const value = effect.impl.getValue(undefined);
        return isPlain(value, 0) ? JSON.stringify(value) : null;
    } catch {
        return null;
    }
}

/** What two effects must share for one to stand for the other. */
function markOf(effect: OngoingEffect): string {
    let detail = '';
    if (effect.type === EffectName.DelayedEffect) {
        try {
            detail = String((effect.impl.getValue(undefined) as { title?: unknown })?.title ?? '');
        } catch {
            detail = '';
        }
    } else {
        detail = setValueOf(effect) ?? '';
    }
    return `${effect.type}|${effect.duration}|${detail}`;
}

/** The effects that `maker` puts on `target`. */
function makeWith(sim: Game, maker: IEffectMaker, kind: EffectKind, source: Card, target: Card | Player | null): OngoingEffect[] {
    if (kind === EffectKind.DelayedOnCard || kind === EffectKind.DelayedOnPlayer) {
        if (!(maker.system instanceof DelayedEffectSystem)) {
            return [];
        }
        const event: Record<string, unknown> = {};
        (maker.system as unknown as IDelayedEffectMaker).addPropertiesToEvent(event, target ?? [], maker.context);
        const { ongoingEffect, ...properties } = Object.assign({ duration: Duration.Persistent, zoneFilter: WildcardZoneName.Any }, event.effectProperties) as unknown as
            { ongoingEffect: (game: Game, source: Card, props: unknown) => OngoingEffect };
        return [ongoingEffect(sim, source, properties)];
    }

    const isOfKind = kind === EffectKind.Card ? maker.system instanceof CardLastingEffectSystem
        : kind === EffectKind.Player ? maker.system instanceof PlayerLastingEffectSystem
            : maker.system instanceof AllCardsForPlayerLastingEffectSystem;
    if (!isOfKind) {
        return [];
    }
    const { effectFactories, effectProperties } = (maker.system as unknown as ILastingEffectMaker).getEffectFactoriesAndProperties(target, maker.context);
    return effectFactories.map((factory) => factory(sim, source, effectProperties));
}

/**
 * Every part of the definition of `source` that makes lasting effects. A definition gives some of its parts as
 * functions of what the ability was used on: those are asked with `target` as that, which is what the effect of
 * the real game is on.
 */
function makersOf(sim: Game, source: Card, player: Player, target: Card | Player | null): IEffectMaker[] {
    const makers: IEffectMaker[] = [];
    for (const ability of abilitiesOf(source)) {
        const context = new AbilityContext({ game: sim, source, player, ability: ability as never });
        const about = target ?? source;
        const event = { card: about, player, context };
        context.target = about;
        context.targets = { target: about };
        context.events = [event];
        (context as unknown as { event: unknown }).event = event;

        const seen = new Set<object>();
        const visit = (node: unknown, depth: number): void => {
            if (node == null || typeof node !== 'object' || depth > maxDefinitionDepth || seen.has(node)) {
                return;
            }
            seen.add(node);

            if (node instanceof GameSystem) {
                if (node instanceof CardLastingEffectSystem || node instanceof PlayerLastingEffectSystem ||
                  node instanceof AllCardsForPlayerLastingEffectSystem || node instanceof DelayedEffectSystem) {
                    makers.push({ system: node, context });
                }
                const system = node as unknown as { properties?: unknown; propertyFactory?: (context: AbilityContext) => unknown };
                visit(system.properties, depth + 1);
                if (typeof system.propertyFactory === 'function') {
                    try {
                        visit(system.propertyFactory(context), depth + 1);
                    } catch {
                        // a part that needs more of the use of the ability than is known here
                    }
                }
                return;
            }
            if (Array.isArray(node)) {
                node.forEach((item) => visit(item, depth + 1));
                return;
            }

            // a card, a player or a limit named by the definition is no part of it
            const proto = Object.getPrototypeOf(node);
            if (proto !== Object.prototype && proto !== null) {
                return;
            }
            for (const [key, value] of Object.entries(node)) {
                if (typeof value !== 'function') {
                    visit(value, depth + 1);
                } else if (laterStepKeys.has(key)) {
                    try {
                        visit((value as (context: AbilityContext) => unknown)(context), depth + 1);
                    } catch {
                        // as above
                    }
                }
            }
        };
        visit((ability as { properties?: unknown }).properties, 0);
    }
    return makers;
}

/** The abilities of `card` that may make a lasting effect when used: its actions, its triggered abilities, an event's own. */
function abilitiesOf(card: Card): object[] {
    const abilities = new Set<object>();
    const getters = ['getActionAbilities', 'getPrintedActionAbilities', 'getTriggeredAbilities', 'getPrintedTriggeredAbilities', 'getEventAbility'];
    for (const getter of getters) {
        try {
            const got = (card as unknown as Record<string, (() => unknown) | undefined>)[getter]?.call(card);
            for (const ability of Array.isArray(got) ? got : [got]) {
                if (ability != null && typeof ability === 'object') {
                    abilities.add(ability);
                }
            }
        } catch {
            // a card without abilities of this kind
        }
    }
    return [...abilities];
}

/**
 * Brings what abilities have set up for the rest of the phase or the round over to an AI player's copy of the game:
 * a keyword a unit gained "for this phase", a change to its stats, a restriction "for this round", a discount on the
 * next card a player plays, something set to happen later ("at the start of the regroup phase, defeat it").
 * A description of the board says nothing of these, and a copy without them plans moves the real game does not
 * allow, such as an attack on the base past a unit that has gained Sentinel.
 *
 * An effect of the real game cannot be handed to the copy as it is: it holds the real game's cards and players, and
 * one that acts later would act on the real game. Each effect is made again in the copy, by the copy's own card:
 * a plain change of stats or gain of a keyword from its value, anything else by the part of the card's definition
 * that makes an effect of the same kind.
 */
export const BotLastingEffects = {
    get lastLeftOut() {
        return lastLeftOut;
    },

    copy,
};
