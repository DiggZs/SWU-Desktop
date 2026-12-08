'use client';
import React from 'react';
import { Box, ButtonBase, Checkbox, CircularProgress, Typography } from '@mui/material';
import { AiDifficulty, AiDifficultyDescriptions, AiDifficultyLabels } from '@/app/_constants/constants';
import { homeColors } from '@/app/_components/LocalHome/localHomeTheme';
import { homeStyles } from '@/app/_components/LocalHome/localHomeStyles';
import { ISimulationOpponent } from './simulatorTypes';

interface ISavedDeckOption {
    deckID: string;
    name: string;
}

interface IGauntletPickerProps {

    /** The published lists for the format, or null while they load. */
    opponents: ISimulationOpponent[] | null;
    chosen: Set<string>;
    onChosenChange: (chosen: Set<string>) => void;
    savedDecks: ISavedDeckOption[];
    chosenSaved: Set<string>;
    onChosenSavedChange: (chosen: Set<string>) => void;
    difficulty: AiDifficulty;
    onDifficultyChange: (difficulty: AiDifficulty) => void;
}

const toggled = (set: Set<string>, id: string) => {
    const next = new Set(set);
    if (next.has(id)) {
        next.delete(id);
    } else {
        next.add(id);
    }
    return next;
};

/**
 * The opponents of a gauntlet: published competitive lists for the format (grouped by who published them; lists that
 * a set rotation has made illegal cannot be chosen) and any of the user's own decks, all played by one AI level.
 */
const GauntletPicker: React.FC<IGauntletPickerProps> = ({
    opponents, chosen, onChosenChange, savedDecks, chosenSaved, onChosenSavedChange, difficulty, onDifficultyChange,
}) => {
    const legal = (opponents ?? []).filter((opponent) => opponent.legal);
    const teams = [...new Set((opponents ?? []).map((opponent) => opponent.team))];
    const setAll = (ids: string[], on: boolean) => {
        const next = new Set(chosen);
        ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
        onChosenChange(next);
    };
    const count = chosen.size + chosenSaved.size;

    return (
        <Box>
            <Box sx={styles.headerRow}>
                <Typography sx={styles.count}>{count} opponent{count === 1 ? '' : 's'} chosen</Typography>
                <ButtonBase sx={styles.link} onClick={() => setAll(legal.map((opponent) => opponent.id), true)}>All lists</ButtonBase>
                <ButtonBase sx={styles.link} onClick={() => { onChosenChange(new Set()); onChosenSavedChange(new Set()); }}>None</ButtonBase>
            </Box>
            <Box sx={styles.list} role="group" aria-label="Gauntlet opponents">
                {opponents == null ? (
                    <CircularProgress size={20} sx={{ color: homeColors.select, margin: '0.5rem' }} />
                ) : opponents.length === 0 ? (
                    <Typography sx={styles.dim}>No published lists for this format.</Typography>
                ) : teams.map((team) => {
                    const ofTeam = opponents.filter((opponent) => opponent.team === team);
                    const legalIds = ofTeam.filter((opponent) => opponent.legal).map((opponent) => opponent.id);
                    const allOn = legalIds.length > 0 && legalIds.every((id) => chosen.has(id));
                    return (
                        <Box key={team} sx={{ marginBottom: '0.4rem' }}>
                            <Box sx={styles.teamRow}>
                                <Typography sx={styles.team}>{team || 'Other lists'}</Typography>
                                {legalIds.length > 0 && (
                                    <ButtonBase sx={styles.link} onClick={() => setAll(legalIds, !allOn)}>{allOn ? 'None' : 'All'}</ButtonBase>
                                )}
                            </Box>
                            {ofTeam.map((opponent) => (
                                <Box component="label" key={opponent.id} sx={styles.row(opponent.legal)} title={opponent.legal ? undefined : 'Not legal in this format now'}>
                                    <Checkbox
                                        size="small"
                                        checked={chosen.has(opponent.id)}
                                        disabled={!opponent.legal}
                                        onChange={() => onChosenChange(toggled(chosen, opponent.id))}
                                        sx={styles.checkbox}
                                        inputProps={{ 'aria-label': opponent.name }}
                                    />
                                    <Box sx={{ minWidth: 0, flex: 1 }}>
                                        <Typography sx={styles.name}>{opponent.name}</Typography>
                                        <Typography sx={{ ...styles.dim, ...styles.oneLine }}>
                                            {opponent.leader}{opponent.base ? ` · ${opponent.base}` : ''}{opponent.legal ? '' : ' · not legal now'}
                                        </Typography>
                                    </Box>
                                </Box>
                            ))}
                        </Box>
                    );
                })}
                {savedDecks.length > 0 && (
                    <Box>
                        <Box sx={styles.teamRow}>
                            <Typography sx={styles.team}>My decks</Typography>
                        </Box>
                        {savedDecks.map((deck) => (
                            <Box component="label" key={deck.deckID} sx={styles.row(true)}>
                                <Checkbox
                                    size="small"
                                    checked={chosenSaved.has(deck.deckID)}
                                    onChange={() => onChosenSavedChange(toggled(chosenSaved, deck.deckID))}
                                    sx={styles.checkbox}
                                    inputProps={{ 'aria-label': deck.name }}
                                />
                                <Typography sx={styles.name}>{deck.name}</Typography>
                            </Box>
                        ))}
                    </Box>
                )}
            </Box>
            <Box sx={styles.levelRow}>
                <Typography sx={styles.fieldLabel}>Played by</Typography>
                <Box sx={homeStyles.toggleRow} role="group" aria-label="Gauntlet opponents' AI level">
                    {[AiDifficulty.Normal, AiDifficulty.Hard].map((level) => (
                        <ButtonBase key={level} sx={homeStyles.toggle(difficulty === level)} onClick={() => onDifficultyChange(level)} aria-pressed={difficulty === level} title={AiDifficultyDescriptions[level]}>
                            {AiDifficultyLabels[level]} AI
                        </ButtonBase>
                    ))}
                </Box>
            </Box>
        </Box>
    );
};

export default GauntletPicker;

// ----------------Styles----------------//
const styles = {
    headerRow: { display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.35rem' },
    count: { fontSize: '0.85rem', fontWeight: 600, flex: 1 },
    link: {
        fontFamily: 'inherit',
        fontSize: '0.8rem',
        color: homeColors.select,
        '&:hover': { textDecoration: 'underline' },
    },
    list: {
        maxHeight: '16rem',
        overflowY: 'auto',
        border: `1px solid ${homeColors.line}`,
        borderRadius: '8px',
        padding: '0.35rem 0.5rem',
    },
    teamRow: { display: 'flex', alignItems: 'center', gap: '0.6rem', margin: '0.3rem 0 0.1rem' },
    team: { fontSize: '0.78rem', fontWeight: 700, color: homeColors.textDim, textTransform: 'uppercase', letterSpacing: '0.04em' },
    row: (enabled: boolean) => ({
        display: 'flex',
        alignItems: 'flex-start',
        gap: '0.2rem',
        padding: '0.15rem 0',
        cursor: enabled ? 'pointer' : 'default',
        opacity: enabled ? 1 : 0.5,
        borderRadius: '6px',
        '&:hover': enabled ? { backgroundColor: 'rgba(255,255,255,0.04)' } : {},
    }),
    checkbox: { padding: '0.1rem 0.25rem 0 0', color: homeColors.textDim, '&.Mui-checked': { color: homeColors.select } },
    name: { fontSize: '0.85rem', lineHeight: 1.25, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
    dim: { fontSize: '0.75rem', color: homeColors.textDim, lineHeight: 1.25 },
    oneLine: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
    levelRow: { display: 'flex', alignItems: 'center', gap: '0.75rem', marginTop: '0.6rem', flexWrap: 'wrap' },
    fieldLabel: { fontSize: '0.85rem', color: homeColors.textDim },
};
