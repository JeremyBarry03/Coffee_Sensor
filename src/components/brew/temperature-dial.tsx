import { StyleSheet, View } from 'react-native';
import Svg, { Line } from 'react-native-svg';

import { ThemedText } from '~/components/themed-text';
import { Spacing } from '~/constants/theme';
import { formatTemperatureValue, TEMPERATURE_MEASUREMENT, toFahrenheit } from '~/features/brews/presentation';
import { useTheme } from '~/hooks/use-theme';

const DIAL_SIZE = 256;
const TICK_COUNT = 48;
const OUTER_RADIUS = 125;
const CENTER = DIAL_SIZE / 2;

const TICKS = Array.from({ length: TICK_COUNT }, (_, index) => {
  const angle = (index * 2 * Math.PI) / TICK_COUNT;
  const major = index % (TICK_COUNT / 4) === 0;
  const radius = OUTER_RADIUS - (major ? 18 : 10);
  return {
    x1: CENTER + radius * Math.cos(angle),
    y1: CENTER + radius * Math.sin(angle),
    x2: CENTER + OUTER_RADIUS * Math.cos(angle),
    y2: CENTER + OUTER_RADIUS * Math.sin(angle),
    strokeWidth: major ? 1.65 : 1.15,
  };
});

interface TemperatureDialProps {
  temperatureC: number | null;
  label?: string;
}

export function TemperatureDial({ temperatureC, label = 'Temperature' }: TemperatureDialProps) {
  const theme = useTheme();
  const value = temperatureC === null ? '—' : formatTemperatureValue(toFahrenheit(temperatureC));
  const spoken = temperatureC === null ? 'Unavailable' : `${value} degrees Fahrenheit`;

  return (
    <View style={styles.frame}>
      <View accessible accessibilityLabel={`${label}, ${spoken}`} style={styles.dial}>
        <Svg
          width="100%"
          height="100%"
          viewBox={`0 0 ${DIAL_SIZE} ${DIAL_SIZE}`}
          style={StyleSheet.absoluteFill}>
          {TICKS.map((tick) => <Line key={tick.x1 + ':' + tick.y1} {...tick} stroke={theme.text} />)}
        </Svg>
        <View style={styles.readout}>
          <ThemedText
            type="temperature"
            adjustsFontSizeToFit
            minimumFontScale={0.6}
            numberOfLines={1}
            style={styles.value}>
            {value}
            {temperatureC !== null ? <ThemedText type="section" style={styles.unit}> {TEMPERATURE_MEASUREMENT.unit}</ThemedText> : null}
          </ThemedText>
          <ThemedText style={styles.value}>{label}</ThemedText>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: '80%',
    maxWidth: DIAL_SIZE,
    alignSelf: 'center',
  },
  dial: { width: '100%', aspectRatio: 1, justifyContent: 'center' },
  readout: { paddingHorizontal: Spacing.xl },
  value: { textAlign: 'center' },
  unit: { fontSize: 29, lineHeight: 36 },
});
