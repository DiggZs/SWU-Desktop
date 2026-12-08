import type { ITargetResult } from './TargetResolver';
import { TargetResolver } from './TargetResolver';
import type { IPlayerTargetResolver } from '../../../TargetInterfaces';
import type { AbilityContext } from '../AbilityContext';
import type { Player } from '../../Player';
import type { Game } from '../../Game';
import type { PlayerOrCardAbility } from '../PlayerOrCardAbility';
import { EventName } from '../../Constants';
import { MetaEventName } from '../../Constants';
import { RelativePlayer, TargetMode, WildcardRelativePlayer } from '../../Constants';
import { Contract } from '../../utils/Contract';
import { EnumHelpers } from '../../utils/EnumHelpers';
import { Helpers } from '../../utils/Helpers';
import { isArray } from 'underscore';
import { AggregateSystem } from '../../gameSystem/AggregateSystem';
import type { GameSystem } from '../../gameSystem/GameSystem';
import type { IPassAbilityHandler } from '../../gameSteps/AbilityResolver';

// This currently assumes that every player will always be a legal target for any effect it's given.
// TODO: Make a PlayerSelector class(see the use of property "selector" in CardTargetResolver) to help determine target legality. Use it to replace placeholder override functions below.
export class PlayerTargetResolver extends TargetResolver<IPlayerTargetResolver<AbilityContext>> {
    public constructor(name: string, properties: IPlayerTargetResolver<AbilityContext>, ability: PlayerOrCardAbility) {
        super(name, properties, ability);

        if (this.properties.immediateEffect) {
            this.properties.immediateEffect.setDefaultTargetFn((context) => context.targets[name]);
        }
    }

    public override hasLegalTarget(context: any): boolean {
        // Placeholder.
        return true;
    }

    protected override hasTargetsChosenByPlayerInternal(context: AbilityContext, player: Player = context.player) {
        const candidates = context.game.getPlayersInSeatOrderFrom(context.player).filter((candidate) => !candidate.eliminated);
        return candidates.some((candidate) => {
            const contextCopy = this.getContextCopy(candidate, context);
            if (this.properties.immediateEffect && this.properties.immediateEffect.hasTargetsChosenByPlayer(contextCopy, player)) {
                return true;
            }
            if (this.dependentTarget) {
                return this.dependentTarget.hasTargetsChosenByPlayerInternal(contextCopy, player);
            }
            return false;
        });
    }

    private getContextCopy(player: Player, context: AbilityContext) {
        const contextCopy = context.copy();
        contextCopy.targets[this.name] = player;
        if (this.name === 'target') {
            contextCopy.target = player;
        }
        return contextCopy;
    }

    public override checkTarget(context: AbilityContext): boolean {
        if (!context.targets[this.name]) {
            return false;
        }
        const players = context.game.getSurvivingPlayers();
        if (isArray(context.targets[this.name])) {
            return context.targets[this.name].every((target) => players.includes(target));
        }
        return players.includes(context.targets[this.name]);
    }

    protected override setTargetResult(context: AbilityContext, target) {
        super.setTargetResult(context, target);

        // a single opponent picked here is "the opponent" for the rest of the ability (CR 11.4.2)
        if (target && !isArray(target) && context.player.isOpponentOf(target)) {
            context.chosenOpponent = target;
        }
    }

    /** The players the choosing player may pick from, in seat order starting with themself, after {@link IPlayerTargetResolver.playerFilter} */
    private getCandidatePlayers(choosingPlayer: Player, game: Game): Player[] {
        switch (this.properties.playerFilter) {
            case RelativePlayer.Self:
                return [choosingPlayer];
            case RelativePlayer.Opponent:
                return choosingPlayer.opponents;
            case WildcardRelativePlayer.Any:
            case undefined:
            case null:
                // "a player" is anyone still in the game, a Doubles teammate included
                return game.getPlayersInSeatOrderFrom(choosingPlayer).filter((candidate) => !candidate.eliminated);
            default:
                Contract.fail(`Unknown player filter: ${this.properties.playerFilter}`);
        }
    }

    protected override resolveInternal(player: Player, context: AbilityContext, targetResults: ITargetResult, passPrompt?: IPassAbilityHandler) {
        const promptProperties = this.getDefaultProperties(context);

        // the opponent choice may already have been made for this resolution, when that opponent decides whether it resolves at all
        if (this === context.ability?.opponentChoiceResolver && context.targets[this.name] && context.chosenOpponent === context.targets[this.name]) {
            return;
        }

        const players = this.getCandidatePlayers(player, context.game);
        Contract.assertTrue(players.length > 0, `No player can be chosen for target '${this.name}' of ${context.ability}`);

        // a single candidate (e.g. "an opponent" with one opponent) is chosen without a prompt
        if (this.properties.mode === TargetMode.Player && players.length === 1) {
            this.setTargetResult(context, players[0]);
            return;
        }

        let effectChoices: IPlayerTargetResolver<AbilityContext>['effectChoices'] = ((relativePlayer: RelativePlayer) => (relativePlayer === RelativePlayer.Self ? 'You' : 'Opponent'));
        if (this.properties.effectChoices) {
            effectChoices = this.properties.effectChoices;
        } else {
            const immediateEffectName = this.getImmediateEffectEventName(context);
            if (immediateEffectName === EventName.OnIndirectDamageDealtToPlayer) {
                effectChoices = (relativePlayer: RelativePlayer) => (relativePlayer === RelativePlayer.Self ? 'Deal indirect damage to yourself' : 'Deal indirect damage to opponent');
            } else if (immediateEffectName === EventName.OnCardsDiscardedFromHand) {
                effectChoices = (relativePlayer: RelativePlayer) => (relativePlayer === RelativePlayer.Self ? 'You discard' : 'Opponent discards');
            } else if (immediateEffectName === EventName.OnDiscardFromDeck) {
                effectChoices = (relativePlayer: RelativePlayer) => (relativePlayer === RelativePlayer.Self ? 'Your deck' : 'Opponent\'s deck');
            }
        }

        // with several opponents each choice names its player, replacing "opponent" in the label where it appears
        const labelFor = (candidate: Player) => {
            const label = effectChoices(EnumHelpers.asRelativePlayer(player, candidate), context);
            if (candidate === player || !context.game.isMultiplayer) {
                return label;
            }
            return (/opponent/i).test(label) ? label.replace(/opponent/i, candidate.name) : `${label} (${candidate.name})`;
        };
        const choices: string[] = players.map(labelFor);

        if (this.properties.mode === TargetMode.MultiplePlayers) { // Uses a HandlerMenuMultipleSelectionPrompt: handler takes an array of chosen items
            const activePromptTitle = typeof this.properties.activePromptTitle === 'function'
                ? this.properties.activePromptTitle(context)
                : this.properties.activePromptTitle || this.getDefaultPromptTitle(context, true);

            const multiSelect = true;
            const handler = (chosen: string[]) => {
                const chosenPlayers = chosen.map((choiceTitle) => {
                    const index = choices.indexOf(choiceTitle);
                    Contract.assertTrue(index >= 0, `Choice '${choiceTitle}' not found in choices: ${choices.join(', ')}`);
                    return players[index];
                });
                this.setTargetResult(context, chosenPlayers);
                return true;
            };

            Object.assign(promptProperties, { activePromptTitle, choices, multiSelect, handler });
        } else { // Uses a HandlerMenuPrompt: each choice gets its own handler, called right away when that choice is clicked
            const activePromptTitle = typeof this.properties.activePromptTitle === 'function'
                ? this.properties.activePromptTitle(context)
                : this.properties.activePromptTitle || this.getDefaultPromptTitle(context, false);
            const handlers = players.map(
                (chosenPlayer) => {
                    return () => {
                        this.setTargetResult(context, chosenPlayer);
                    };
                }
            );

            // For optional abilities, the Pass button is shown alongside the player choices
            if (passPrompt) {
                choices.push(passPrompt.buttonText);
                handlers.push(passPrompt.handler);
                passPrompt.hasBeenShown = true;
            }

            if (targetResults.canCancel) {
                choices.push('Cancel');
                handlers.push(() => {
                    targetResults.cancelled = true;
                    return true;
                });
            }

            Object.assign(promptProperties, { activePromptTitle, choices, handlers });
        }
        context.game.promptWithHandlerMenu(player, promptProperties);
    }

    private getDefaultPromptTitle(context: AbilityContext, isMultiSelect = false) {
        const abilityTitleStr = context.ability?.getTitle(context) ? ` for ability '${context.ability.getTitle(context)}'` : '';

        return isMultiSelect ? `Choose any number of players to target${abilityTitleStr}` : `Choose a player to target${abilityTitleStr}`;
    }

    private getImmediateEffectEventName?(context: AbilityContext): EventName | MetaEventName {
        const gameSystems = Helpers.asArray(this.getGameSystems(context));
        if (gameSystems.length === 0) {
            return undefined;
        }

        const eventNames = new Set<EventName | MetaEventName>(
            gameSystems
                .flatMap((system) => this.flattenInnerSystems(system, context))
                .map((system) => system.eventName)
                .filter((eventName) => eventName !== MetaEventName.NoAction)
        );

        if (eventNames.size !== 1) {
            return undefined;
        }

        const [eventName] = eventNames;
        return eventName;
    }

    private flattenInnerSystems(system: GameSystem, context: AbilityContext): GameSystem[] {
        if (system instanceof AggregateSystem) {
            return system.getInnerSystems(system.generatePropertiesFromContext(context)).flatMap((innerSystem) => this.flattenInnerSystems(innerSystem, context));
        }
        return [system];
    }
}
