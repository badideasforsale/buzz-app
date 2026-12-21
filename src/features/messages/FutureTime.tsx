import { useState } from "react";
import {
  DateTimePicker,
  type TimeEntry,
} from "../../shared/design-system/ui/DateTimePicker";
import styles from "./FutureTime.module.css";

const nowSeconds = () => Math.floor(Date.now() / 1000);

const STEP_MINUTES = 15;

/** An hour from now, on the next whole `STEP_MINUTES`. */
function defaultTime(now: number) {
  const step = STEP_MINUTES * 60;
  return new Date(Math.ceil((now + 3600) / step) * step * 1000);
}

/** The local time zone's everyday name ("Eastern Time"), or its zone id. */
function zoneName(at: Date) {
  for (const timeZoneName of ["longGeneric", "short"] as const) {
    try {
      const name = new Intl.DateTimeFormat([], { timeZoneName })
        .formatToParts(at)
        .find((part) => part.type === "timeZoneName")?.value;
      if (name) return name;
    } catch {
      // An older engine without this style tries the next one.
    }
  }
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export type FutureTime = Readonly<{
  value: Date;
  change(next: Date): void;
  /** `value` in unix seconds. */
  at: number;
  valid: boolean;
  min: Date;
  max: Date | undefined;
  maxAhead: number | undefined;
}>;

/** A time being chosen, valid while it is ahead and within `maxAhead`
 * seconds. It starts at `initial`, kept to the second, when that is in range,
 * and otherwise an hour out on the next quarter hour. With `keepInitial`, an
 * `initial` that has passed is kept and stays valid until it is changed, so
 * a form can save its other fields without moving an overdue time. */
export function useFutureTime({
  initial,
  maxAhead,
  keepInitial = false,
}: {
  initial?: number | undefined;
  maxAhead?: number | undefined;
  keepInitial?: boolean;
}): FutureTime {
  const [opened] = useState(nowSeconds);
  const inRange = (at: number, now: number) =>
    at > now && (maxAhead === undefined || at <= now + maxAhead);
  const kept =
    initial !== undefined && (keepInitial || inRange(initial, opened))
      ? initial
      : undefined;
  const [value, setValue] = useState(() =>
    kept !== undefined ? new Date(kept * 1000) : defaultTime(opened),
  );
  const at = Math.floor(value.getTime() / 1000);
  return {
    value,
    change: setValue,
    at,
    valid: (keepInitial && at === kept) || inRange(at, nowSeconds()),
    min: new Date((opened + 60) * 1000),
    max:
      maxAhead === undefined ? undefined : new Date((opened + maxAhead) * 1000),
    maxAhead,
  };
}

/** The calendar and time list for a `FutureTime`. */
export function FutureTimePicker({
  time,
  label,
  timeZone,
  entry,
  disabled = false,
  layout = "inline",
  onChange,
}: {
  time: FutureTime;
  /** Names the calendar and time controls. */
  label: string;
  timeZone?: string | undefined;
  entry?: TimeEntry | undefined;
  disabled?: boolean;
  /** Compact opens the calendar from a day button. */
  layout?: "inline" | "compact";
  /** Runs after each change, for example to clear an error. */
  onChange?: () => void;
}) {
  return (
    <DateTimePicker
      entry={entry}
      timeZone={timeZone}
      value={time.value}
      onChange={(next) => {
        time.change(next);
        onChange?.();
      }}
      min={time.min}
      max={time.max}
      step={STEP_MINUTES}
      label={label}
      disabled={disabled}
      layout={layout}
    />
  );
}

/** A line that reads a `FutureTime` back, such as "Sends Fri, Dec 18, 9:00 AM
 * · Eastern Time", or asks for a time it can use. */
export function FutureTimeSummary({
  time,
  verb,
  showOffset = false,
  hourCycle,
}: {
  time: FutureTime;
  /** Leads the line, such as "Sends". */
  verb: string;
  showOffset?: boolean;
  hourCycle?: TimeEntry["hourCycle"];
}) {
  const { value, valid, maxAhead } = time;
  return (
    <p role="status" className={`text-body-sm text-subtle ${styles.summary}`}>
      {valid
        ? `${verb} ${value.toLocaleString([], {
            weekday: "short",
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
            ...(hourCycle ? { hourCycle } : {}),
            ...(showOffset ? { timeZoneName: "shortOffset" } : {}),
          })} · ${zoneName(value)}`
        : maxAhead === undefined
          ? "Choose a time in the future."
          : `Choose a time in the future, within ${Math.floor(maxAhead / 86_400)} days.`}
    </p>
  );
}
