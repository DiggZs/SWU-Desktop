'use client';
import React from 'react';
import { Typography } from '@mui/material';
import { homeColors } from '@/app/_components/LocalHome/localHomeTheme';
import { IRunForecast, clockTime, formatDuration } from './simulationForecast';

interface IRunForecastLineProps {

    /** The forecast of the run (or gauntlet), when it is still going. */
    forecast: IRunForecast | null | undefined;

    /** When the forecast was worked out. */
    at: number;

    /** Seconds it took, once it has stopped. */
    taken: number | null;
    active: boolean;
}

/**
 * The forecast run time of a simulation or gauntlet: the time left and the clock time it should finish, worked out
 * again every minute; once it has stopped, the time it took.
 */
const RunForecastLine: React.FC<IRunForecastLineProps> = ({ forecast, at, taken, active }) => {
    if (!active) {
        return taken == null ? null : <Typography sx={styles.line}>Took {formatDuration(taken)}.</Typography>;
    }
    if (!forecast) {
        return <Typography sx={styles.line}>Working out the time left...</Typography>;
    }

    const waiting = forecast.secondsToStart != null && forecast.secondsToStart > 0;
    const left = forecast.secondsLeft <= 0 ? 'Finishing now' : `Forecast: ${formatDuration(forecast.secondsLeft)} left`;
    return (
        <Typography sx={styles.line} aria-live="polite">
            <strong style={{ color: homeColors.text }}>
                {waiting ? `Waits ${formatDuration(forecast.secondsToStart!)} for the run ahead, then ` : ''}
                {waiting ? `${formatDuration(forecast.secondsLeft - forecast.secondsToStart!)} to play` : left}
            </strong>
            {forecast.secondsLeft > 0 && ` · finished around ${clockTime(at, forecast.secondsLeft)}`}
            {' · '}
            {forecast.measured ? 'from the pace of the games played so far' : 'from the usual game length, until the first games finish'}
            {`; updated every minute (last at ${clockTime(at)}).`}
        </Typography>
    );
};

export default RunForecastLine;

// ----------------Styles----------------//
const styles = {
    line: { fontSize: '0.82rem', color: homeColors.textDim, marginBottom: '0.9rem' },
};
