'use client';
import React from 'react';
import { Box, ButtonBase, Typography } from '@mui/material';
import { visuallyHidden } from '@mui/utils';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { useRouter } from 'next/navigation';
import { homeColors } from './localHomeTheme';
import { homeStyles } from './localHomeStyles';

interface IPlayStepsProps {

    /** The step being shown: 1 = the game (/), 2 = the decks (/play). */
    current: 1 | 2;
}

const steps = [
    { number: 1, label: 'Game', title: 'New game', href: '/' },
    { number: 2, label: 'Decks', title: 'Deck selection', href: '/play' },
];

/**
 * The title row of the two screens on the way into a game, with where you are in it. The deck screen also has a Back
 * button before its title, to the game screen (its first step, which can be clicked too).
 */
const PlaySteps: React.FC<IPlayStepsProps> = ({ current }) => {
    const router = useRouter();
    return (
        <Box sx={homeStyles.pageHead}>
            {current > 1 && (
                <ButtonBase sx={styles.back} onClick={() => router.push(steps[current - 2].href)}>
                    <ArrowBackIcon fontSize="small" />
                    Back
                </ButtonBase>
            )}
            {/* the deck screen is named by its step, so its title is for screen readers only */}
            <Typography component="h1" sx={current > 1 ? visuallyHidden : homeStyles.pageTitle}>{steps[current - 1].title}</Typography>
            <Box component="ol" sx={styles.steps} aria-label="Steps into a game">
                {steps.map((step, index) => {
                    const isCurrent = step.number === current;
                    const isDone = step.number < current;
                    const content = (
                        <>
                            <Box component="span" sx={styles.number(isCurrent, isDone)}>{isDone ? '✓' : step.number}</Box>
                            {step.label}
                        </>
                    );
                    return (
                        <React.Fragment key={step.number}>
                            {index > 0 && <Box component="li" sx={styles.line} aria-hidden="true" />}
                            <Box component="li" sx={{ listStyle: 'none' }} aria-current={isCurrent ? 'step' : undefined}>
                                {isDone
                                    ? <ButtonBase sx={styles.step(false, true)} onClick={() => router.push(step.href)} title={`Back to ${step.label.toLowerCase()}`}>{content}</ButtonBase>
                                    : <Box sx={styles.step(isCurrent, false)}>{content}</Box>}
                            </Box>
                        </React.Fragment>
                    );
                })}
            </Box>
        </Box>
    );
};

// ----------------Styles----------------//
const styles = {
    back: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '0.4rem',
        padding: '0.4rem 0.9rem 0.4rem 0.7rem',
        borderRadius: '20px',
        border: `1px solid ${homeColors.lineStrong}`,
        backgroundColor: homeColors.panel,
        fontFamily: 'inherit',
        fontSize: '1rem',
        fontWeight: 700,
        color: homeColors.text,
        '&:hover': { backgroundColor: homeColors.toggleHover, borderColor: homeColors.select },
        '&:focus-visible': { outline: `2px solid ${homeColors.select}` },
    },
    steps: {
        display: 'flex',
        alignItems: 'center',
        gap: '0.5rem',
        margin: 0,
        padding: 0,
    },
    step: (current: boolean, link: boolean) => ({
        display: 'inline-flex',
        alignItems: 'center',
        gap: '0.5rem',
        padding: '0.3rem 0.7rem 0.3rem 0.3rem',
        borderRadius: '20px',
        fontFamily: 'inherit',
        fontSize: '1rem',
        fontWeight: 700,
        color: current || link ? homeColors.text : homeColors.textDim,
        ...(link ? {
            '&:hover': { backgroundColor: homeColors.toggleHover },
            '&:focus-visible': { outline: `2px solid ${homeColors.select}` },
        } : {}),
    }),
    number: (current: boolean, done: boolean) => ({
        width: '1.7rem',
        height: '1.7rem',
        borderRadius: '50%',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: '0.9rem',
        fontWeight: 700,
        color: homeColors.text,
        border: `2px solid ${current || done ? homeColors.select : homeColors.lineStrong}`,
        backgroundColor: current ? homeColors.select : done ? homeColors.panelRaised : 'transparent',
    }),
    line: {
        listStyle: 'none',
        width: '2.5rem',
        height: '2px',
        backgroundColor: homeColors.lineStrong,
    },
};

export default PlaySteps;
