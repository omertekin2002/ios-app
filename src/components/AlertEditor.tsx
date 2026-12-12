import { useTheme } from '../nav';
import { memo, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import { ALERT_DIRECTIONS, type AlertDirection } from '../data/market/alerts.ts';
import { useAlerts } from '../hooks/useAlerts.tsx';
import { NOTIFY_DENIED, NOTIFY_LABEL, NOTIFY_NOTE } from '../lib/alert-notifications.ts';
import {
  ALERT_HEADING,
  ALERT_NOTE,
  alertStatusLines,
  conditionText,
  DIRECTION_ACCESSIBILITY_LABELS,
  DIRECTION_LABELS,
  parseThreshold,
  SPOT_DIRECTION_ACCESSIBILITY_LABELS,
  thresholdExample,
  thresholdInputText,
} from '../lib/alerts.ts';
import { numberSeparators } from '../lib/separators.ts';
import { NEGATIVE } from './colors.ts';
import { SectionHeader } from './SectionHeader.tsx';
import { SegmentedControl } from './SegmentedControl.tsx';

const PLACEHOLDER = '#8E8E93';

/** What the alert is set on: a contract's annual yield, or a market's spot price. */
export type AlertTarget =
  | {
      kind: 'contract';
      /** The market key, e.g. `USDTRY`. */
      market: string;
      /** The contract's published symbol, e.g. `USDTRYZ2026`. */
      symbol: string;
    }
  | {
      kind: 'spot';
      /** The market key, e.g. `USDTRY`. */
      market: string;
      /** The market's pair, e.g. `USD/TRY` (its key when the file no longer lists it). */
      pair: string;
      /** The market's `price_digits`, or `null` when the file no longer lists it. */
      priceDigits: number | null;
    };

type Props = {
  target: AlertTarget;
  /** The current snapshot's `generated_at`: times on its date are written without the date. */
  reference: string;
  /**
   * `false` on the "no longer listed" screen: the saved alert shows with its status and can be
   * removed, but not edited.
   */
  editable?: boolean;
};

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The "Alert" section of a contract's screen (below its History chart, on the annual yield) or of a
 * market's spot screen (on the spot price): an Above/Below control, a threshold field (the decimal
 * keypad, the device's decimal separator) and explicit Save and Remove buttons, then the saved alert's
 * status (what Vade last saw and when) and a fixed note on what it can't see, then the app-wide
 * "Notify me" switch (the same on every contract and spot screen). Invalid input isn't saved; the
 * reason shows under the field. On a "no longer listed" screen it shows only the saved
 * alert, its status and Remove (and nothing when there is no alert).
 */
export const AlertEditor = memo(function AlertEditor({ target, reference, editable = true }: Props) {
  const { colors } = useTheme();
  const { alertFor, spotAlertFor, loaded, setAlert, removeAlert, setSpotAlert, removeSpotAlert, notify } = useAlerts();
  const { market } = target;
  const spot = target.kind === 'spot';
  const alert = spot ? spotAlertFor(market) : alertFor(market, target.symbol);
  const priceDigits = spot ? target.priceDigits : null;
  const unit = spot ? 'price' : 'yield';
  // What the Save and Remove buttons name: "the alert on USDTRYZ2026", "the spot alert on USD/TRY".
  const named = spot ? `the spot alert on ${target.pair}` : `the alert on ${target.symbol}`;
  const [direction, setDirection] = useState<AlertDirection>(alert?.direction ?? 'above');
  const [text, setText] = useState(alert === null ? '' : thresholdInputText(alert.threshold));
  const [error, setError] = useState<string | null>(null);

  // The field shows the saved alert: once the alerts are read, after a save, and after a removal.
  const savedDirection = alert?.direction;
  const savedThreshold = alert?.threshold;
  useEffect(() => {
    if (!loaded) return;
    if (savedDirection !== undefined) setDirection(savedDirection);
    setText(savedThreshold === undefined ? '' : thresholdInputText(savedThreshold));
    setError(null);
  }, [loaded, savedDirection, savedThreshold]);

  if (!editable && alert === null) return null;

  const save = () => {
    const parsed = parseThreshold(text, numberSeparators(), unit);
    if (!parsed.ok) {
      setError(parsed.reason);
      return;
    }
    setError(null);
    if (target.kind === 'spot') setSpotAlert({ market, direction, threshold: parsed.value });
    else setAlert({ market, symbol: target.symbol, direction, threshold: parsed.value });
  };

  const remove = () => {
    setError(null);
    if (target.kind === 'spot') removeSpotAlert(market);
    else removeAlert(market, target.symbol);
  };

  const removeButton = (
    <Pressable
      onPress={remove}
      accessibilityRole="button"
      accessibilityLabel={`Remove ${named}`}
      style={({ pressed }) => [styles.button, { borderColor: colors.border }, pressed && styles.pressed]}
      testID="alert-remove">
      <Text style={[styles.buttonText, { color: NEGATIVE }]}>Remove</Text>
    </Pressable>
  );

  return (
    <View testID="alert-section">
      <SectionHeader title={ALERT_HEADING} spaced testID="alert-heading" />
      {editable ? (
        <>
          <SegmentedControl
            options={ALERT_DIRECTIONS}
            selected={direction}
            onSelect={setDirection}
            labels={DIRECTION_LABELS}
            accessibilityLabels={spot ? SPOT_DIRECTION_ACCESSIBILITY_LABELS : DIRECTION_ACCESSIBILITY_LABELS}
            accessibilityLabel="Alert direction"
            testIDPrefix="alert-direction"
          />
          <View style={[styles.field, { borderColor: colors.border, backgroundColor: colors.card }]}>
            <TextInput
              value={text}
              onChangeText={(next) => {
                setText(next);
                setError(null);
              }}
              keyboardType="decimal-pad"
              inputMode="decimal"
              placeholder={`e.g. ${thresholdExample(unit)}`}
              placeholderTextColor={PLACEHOLDER}
              accessibilityLabel={spot ? 'Alert threshold, spot price' : 'Alert threshold, annual yield in percent'}
              autoCorrect={false}
              spellCheck={false}
              style={[styles.input, { color: colors.text }]}
              testID="alert-threshold"
            />
            {spot ? null : (
              <Text style={[styles.unit, { color: colors.text }]} importantForAccessibility="no" aria-hidden>
                %
              </Text>
            )}
          </View>
          {error === null ? null : (
            <Text
              style={[styles.error, { color: NEGATIVE }]}
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              aria-live="polite"
              testID="alert-error">
              {error}
            </Text>
          )}
          <View style={styles.buttons}>
            <Pressable
              onPress={save}
              accessibilityRole="button"
              accessibilityLabel={`Save ${named}`}
              style={({ pressed }) => [
                styles.button,
                { backgroundColor: colors.primary, borderColor: colors.primary },
                pressed && styles.pressed,
              ]}
              testID="alert-save">
              <Text style={[styles.buttonText, styles.primaryText]}>Save</Text>
            </Pressable>
            {alert === null ? null : removeButton}
          </View>
        </>
      ) : (
        alert !== null && (
          <>
            <Text style={[styles.condition, { color: colors.text }]} testID="alert-condition">
              {capitalized(conditionText(alert, priceDigits))}
            </Text>
            <View style={styles.buttons}>{removeButton}</View>
          </>
        )
      )}
      {alert === null ? null : (
        <View accessibilityLiveRegion="polite" aria-live="polite" testID="alert-status">
          {alertStatusLines(alert, reference, priceDigits).map((line) => (
            <Text key={line} style={[styles.status, { color: colors.text }]} testID="alert-status-line">
              {line}
            </Text>
          ))}
        </View>
      )}
      <Text style={[styles.note, { color: colors.text }]} testID="alert-note">
        {ALERT_NOTE}
      </Text>
      {editable && notify.available ? (
        <View testID="alert-notify">
          <View style={styles.notifyRow}>
            <Text style={[styles.notifyLabel, { color: colors.text }]} importantForAccessibility="no" aria-hidden>
              {NOTIFY_LABEL}
            </Text>
            <Switch
              value={notify.on}
              onValueChange={notify.setOn}
              accessibilityLabel={NOTIFY_LABEL}
              accessibilityHint={NOTIFY_NOTE}
              testID="alert-notify-switch"
            />
          </View>
          {notify.denied ? (
            <Text
              style={[styles.status, { color: colors.text }]}
              accessibilityLiveRegion="polite"
              aria-live="polite"
              testID="alert-notify-denied">
              {NOTIFY_DENIED}
            </Text>
          ) : null}
          <Text style={[styles.note, { color: colors.text }]} testID="alert-notify-note">
            {NOTIFY_NOTE}
          </Text>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 20,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  input: { flex: 1, fontSize: 17, minHeight: 40, paddingVertical: 6 },
  unit: { fontSize: 17, opacity: 0.6, marginLeft: 6 },
  error: { fontSize: 13, paddingHorizontal: 20, paddingTop: 6 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingHorizontal: 20, paddingTop: 10 },
  button: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 36,
    minWidth: 88,
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
  },
  buttonText: { fontSize: 15, fontWeight: '600' },
  primaryText: { color: '#FFFFFF' },
  pressed: { opacity: 0.6 },
  condition: { fontSize: 17, fontWeight: '600', paddingHorizontal: 20 },
  status: { fontSize: 15, paddingHorizontal: 20, paddingTop: 8 },
  note: { fontSize: 12, opacity: 0.6, paddingHorizontal: 20, paddingTop: 8 },
  notifyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 20,
    paddingTop: 16,
  },
  notifyLabel: { flexShrink: 1, fontSize: 17 },
});
