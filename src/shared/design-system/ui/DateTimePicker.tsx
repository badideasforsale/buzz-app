import { defaultDateLib, TZDate } from "react-day-picker";
import {
  useCallback,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { CaretDownIcon } from "../icons";
import { Input } from "./Input";
import { InputGroup } from "./InputGroup";
import { IconButton } from "./IconButton";
import { Calendar } from "./Calendar";
import { Field } from "./Field";
import { FieldButton } from "./FieldButton";
import {
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRoot,
  MenuTrigger,
} from "./Menu";
import { PopoverPopup, PopoverRoot, PopoverTrigger } from "./Popover";

function inZone(date: Date, zone?: string) {
  return zone ? new TZDate(date.getTime(), zone) : new Date(date);
}

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const minuteOfDay = (date: Date) => date.getHours() * 60 + date.getMinutes();
const slotKey = (date: Date) => String(Math.floor(date.getTime() / MINUTE));
const calendarDate = (day: Date) =>
  Date.UTC(day.getFullYear(), day.getMonth(), day.getDate());

/** Resolve wall minutes using the offsets on either side of the date.
 * Round-tripping each candidate drops gaps and retains both sides of a fold.
 * Never call local setters: the device can skip a time the chosen zone has. */
function slotsOf(
  day: Date,
  step: number,
  zone: string | undefined,
  ownMinute: number,
) {
  const midnight = calendarDate(day);
  const offsets = new Set(
    [-DAY, 0, DAY, 2 * DAY].map((delta) =>
      inZone(new Date(midnight + delta), zone).getTimezoneOffset(),
    ),
  );
  const minutes = new Set([ownMinute]);
  for (let minute = 0; step > 0 && minute < 1440; minute += step)
    minutes.add(minute);
  const slots: Date[] = [];
  for (const offset of offsets) {
    for (const minute of minutes) {
      const slot = inZone(
        new Date(midnight + (minute + offset) * MINUTE),
        zone,
      );
      if (calendarDate(slot) === midnight && minuteOfDay(slot) === minute)
        slots.push(slot);
    }
  }
  return slots.sort((a, b) => a.getTime() - b.getTime());
}

const skippedTime = "This time is skipped on this date. Choose another time.";
const outsideWindow = "Choose a time within the scheduling window.";
const repeatedTime =
  "This time occurs twice. Choose an offset from the time list.";
export type TimeDraft = {
  text: string;
  error?: string;
  day: number;
  zone: string | undefined;
};
export type TimeEntry = {
  onDayFocus?(focused: boolean): void;
  errorId: string;
  draft: TimeDraft | undefined;
  edit(next: TimeDraft | undefined): void;
  hourCycle: "h12" | "h23" | undefined;
};

// Intl may use different spaces in formatted times and day-period parts.
const clockSpaces = (value: string) => value.replace(/[\u00a0\u202f]/g, " ");

// Accept the digits, separator and day periods the device displays alongside
// the portable keyboard forms. Ignore bidi marks inserted by Intl.
function normalizeClock(text: string) {
  let result = clockSpaces(text)
    .replace(/[\u061c\u200e\u200f]/g, "")
    .trim();
  const numbers = new Intl.NumberFormat();
  for (let n = 0; n < 10; n++)
    result = result.replaceAll(numbers.format(n), String(n));
  const localParts = new Intl.DateTimeFormat([], {
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(0);
  const formatter = new Intl.DateTimeFormat([], {
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h12",
    timeZone: "UTC",
  });
  // WebKit uses flexible day periods. Hindi रात can mean 1 AM or 8 PM.
  // Match the period for the two possible readings of this wall time,
  // before touching punctuation that may belong to the period itself.
  let marker = "";
  let parts = localParts;
  const [digits = "", minutes] = result.match(/\d+/g) ?? [];
  // Compact input like “425 p. m.” uses its last two digits for minutes.
  const compact = !minutes && (digits.length === 3 || digits.length === 4);
  const hour = Number(compact ? digits.slice(0, -2) : digits);
  // A period can start with a digit (blo). Only the first two digits
  // after the separator are minutes. The final pattern checks the rest.
  const minute = Number(
    compact ? digits.slice(-2) : (minutes?.slice(0, 2) ?? 0),
  );
  if (hour && hour <= 12 && minute < 60) {
    const original = result;
    for (const offset of [0, 12]) {
      const clock = formatter.formatToParts(
        Date.UTC(2020, 0, 1, (hour % 12) + offset, minute),
      );
      const period = clockSpaces(
        clock.find((part) => part.type === "dayPeriod")?.value ?? "",
      );
      if (
        !period ||
        !(original.endsWith(period) || original.startsWith(period))
      )
        continue;
      if (marker) return ""; // Ambiguous: never guess a half-day.
      result = original.replace(period, "").trim();
      marker = offset === 0 ? " AM" : " PM";
      parts = clock;
    }
  }
  // Match units only at the edges of the time. Even the separator can
  // differ between a locale’s 12- and 24-hour clocks.
  const literal = (index: number) => {
    const part = parts[index];
    return part?.type === "literal" ? clockSpaces(part.value) : "";
  };
  const hourIndex = parts.findIndex((part) => part.type === "hour");
  const prefix = literal(hourIndex - 1).trim();
  const suffix = literal(
    parts.findIndex((part) => part.type === "minute") + 1,
  ).trim();
  if (prefix && result.startsWith(prefix))
    result = result.slice(prefix.length).trim();
  if (suffix && result.endsWith(suffix))
    result = result.slice(0, -suffix.length).trim();
  const separator = literal(hourIndex + 1);
  if (separator && separator !== ":") result = result.replace(separator, ":");
  return result + marker;
}

// Bare digits are a complete 24-hour clock reading only at four digits.
// A suffix explicitly selects the 12-hour clock, regardless of display settings.
function parseMinute(text: string) {
  const pattern =
    /^(?:(\d{2})(\d{2})|(\d{1,2}):(\d{2})|(\d{1,2})(?::?(\d{2}))?\s*([ap])\.?m\.?)$/i;
  // Recognize portable forms before a localized period like Gaelic "m"
  // can consume the last letter of "pm".
  const match = pattern.exec(text.trim()) ?? pattern.exec(normalizeClock(text));
  if (!match) return;
  const hour = Number(match[1] ?? match[3] ?? match[5]);
  const minute = Number(match[2] ?? match[4] ?? match[6] ?? 0);
  if (minute >= 60) return;
  if (match[7]) {
    if (hour < 1 || hour > 12) return;
    return (
      ((hour % 12) + (match[7].toLowerCase() === "p" ? 12 : 0)) * 60 + minute
    );
  }
  if (hour < 24) return hour * 60 + minute;
}

/** `date`, moved inside `[min, max]` onto a whole `step` when it falls out. */
function clamp(
  date: Date,
  step: number,
  min?: Date,
  max?: Date,
  zone?: string,
) {
  if (min && date < min) {
    const next = inZone(min, zone);
    const minutes = next.getHours() * 60 + next.getMinutes();
    const rounded = Math.ceil(
      (minutes + (next.getSeconds() || next.getMilliseconds() ? 1 : 0)) / step,
    );
    // Move by elapsed minutes so rounding in a repeated hour stays in range.
    next.setTime(
      Math.floor(min.getTime() / MINUTE) * MINUTE +
        (rounded * step - minutes) * MINUTE,
    );
    return max && next > max ? new Date(max) : next;
  }
  if (max && date > max) {
    const next = inZone(max, zone);
    const minutes = next.getHours() * 60 + next.getMinutes();
    next.setTime(
      (Math.floor(max.getTime() / MINUTE) - (minutes % step)) * MINUTE,
    );
    return min && next < min ? new Date(min) : next;
  }
  return date;
}

type Range = Readonly<{
  recovery?: Date | undefined;
  onDayFocus?: TimeEntry["onDayFocus"];
  min?: Date | undefined;
  max?: Date | undefined;
  step: number;
  timeZone?: string | undefined;
}>;

// The noon-safe library uses setMonth/setFullYear, which can overflow
// February. Default arithmetic clamps and preserves the focused TZDate.
const calendarNavigation = {
  addMonths: defaultDateLib.addMonths,
  addYears: defaultDateLib.addYears,
};

/** The calendar of days in range, keeping `value`'s time on a new day. */
function DayCalendar({
  value,
  onChange,
  range,
  label,
  disabled,
  autoFocus = false,
}: {
  value: Date;
  onChange(value: Date, selectedDay: Date): void;
  range: Range;
  label: string;
  disabled: boolean;
  autoFocus?: boolean;
}) {
  const { min, max, step, timeZone } = range;
  // A resize or dismiss can unmount a focused day without firing blur.
  const releaseFocus = useEffectEvent(() => range.onDayFocus?.(false));
  useLayoutEffect(() => () => releaseFocus(), []);
  // A late zone can remount the calendar while a month button has
  // automatic focus. Restore that button without postponing the new zone.
  const navIndex = useRef(-1);
  const keepNavigation = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const buttons = () =>
      Array.from(node.querySelectorAll<HTMLButtonElement>("nav button"));
    if (navIndex.current >= 0 && document.activeElement === document.body)
      buttons()[navIndex.current]?.focus();
    return () => {
      const active = document.activeElement;
      navIndex.current =
        active instanceof HTMLButtonElement ? buttons().indexOf(active) : -1;
    };
  }, []);
  const calendar = (
    <Calendar
      onDayFocus={() => range.onDayFocus?.(true)}
      onDayBlur={() => range.onDayFocus?.(false)}
      mode="single"
      timeZone={timeZone}
      // Midnight can repeat or disappear independently of the device clock.
      noonSafe={!!timeZone}
      dateLib={timeZone ? calendarNavigation : undefined}
      required
      autoFocus={autoFocus}
      selected={value}
      defaultMonth={range.recovery ?? value}
      // Always six rows, so the picker keeps its size from month to month.
      fixedWeeks
      aria-label={`${label} date`}
      disabled={[
        ...(disabled ? [() => true] : []),
        ...(min ? [{ before: inZone(min, timeZone) }] : []),
        ...(max ? [{ after: max }] : []),
      ]}
      onSelect={(day) => {
        const target = inZone(day, timeZone);
        if (calendarDate(target) === calendarDate(value)) {
          onChange(clamp(value, step, min, max, timeZone), target);
          return;
        }
        const minute = minuteOfDay(value);
        const choices = slotsOf(target, step, timeZone, minute);
        // The first occurrence can be too early while the second is allowed.
        const allowed = choices.find(
          (slot) =>
            minuteOfDay(slot) === minute &&
            (!min || slot >= min) &&
            (!max || slot <= max),
        );
        if (!timeZone && !allowed) {
          // Local-only callers retain the native clock’s gap adjustment.
          const local = new Date(target);
          local.setHours(value.getHours(), value.getMinutes(), 0, 0);
          onChange(clamp(local, step, min, max), target);
          return;
        }
        // A skipped minute moves to the next available choice on that day.
        const next =
          allowed ??
          choices.find((slot) => minuteOfDay(slot) >= minute) ??
          choices.at(-1);
        if (next) onChange(clamp(next, step, min, max, timeZone), target);
      }}
    />
  );
  return (
    <div
      className="buzz-date-time-calendar"
      key={timeZone}
      ref={keepNavigation}
    >
      {calendar}
    </div>
  );
}

/** A button showing `value`'s day that opens the calendar. */
function DayButton(props: {
  value: Date;
  onChange(value: Date, selectedDay: Date): void;
  range: Range;
  label: string;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const day = props.value.toLocaleDateString([], {
    ...(props.range.timeZone ? ({ weekday: "short" } as const) : {}),
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  return (
    <PopoverRoot open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        disabled={props.disabled}
        render={<FieldButton aria-label={`${props.label} date: ${day}`} />}
      >
        {day}
      </PopoverTrigger>
      <PopoverPopup size="fit" padding="list" sideOffset={4}>
        <DayCalendar
          {...props}
          autoFocus
          onChange={(next, day) => {
            props.onChange(next, day);
            setOpen(false);
          }}
        />
      </PopoverPopup>
    </PopoverRoot>
  );
}

/** A button showing `value`'s time that opens the times in range. */
function TimeButton({
  value,
  onChange,
  range,
  label,
  disabled,
  id,
  entry,
}: {
  value: Date;
  onChange(value: Date, typed?: boolean): void;
  range: Range;
  label: string;
  disabled: boolean;
  id?: string;
  entry?: TimeEntry | undefined;
}) {
  const { min, max, step, timeZone } = range;
  const options = useRef<HTMLDivElement>(null);
  // Set on opening until the first item takes focus or the pointer moves in.
  const landing = useRef(false);
  const current = slotKey(value);
  const selected = entry?.draft?.error ? "" : current;
  const slots = slotsOf(value, step, timeZone, minuteOfDay(value));
  const seen = new Set<number>();
  const repeated = new Set<number>();
  for (const slot of slots) {
    const minute = minuteOfDay(slot);
    if (seen.has(minute)) repeated.add(minute);
    seen.add(minute);
  }
  const clock = {
    hour: "numeric",
    minute: "2-digit",
    ...(entry?.hourCycle ? { hourCycle: entry.hourCycle } : {}),
  } as const;
  const timeLabel = (date: Date) =>
    date.toLocaleTimeString([], {
      ...clock,
      ...(repeated.has(minuteOfDay(date))
        ? { timeZoneName: "shortOffset" }
        : {}),
    });
  const outOfRange = (date: Date) =>
    (!!min && date < min) || (!!max && date > max);
  const menu = (
    <MenuRoot
      onOpenChange={(open) => {
        landing.current = open;
        if (!open) return;
        // Open on the chosen time rather than at midnight.
        requestAnimationFrame(() =>
          options.current
            ?.querySelector("[data-current-time]")
            ?.scrollIntoView?.({ block: "center" }),
        );
      }}
    >
      <MenuTrigger
        disabled={disabled}
        render={
          entry ? (
            <IconButton
              icon={<CaretDownIcon size={16} />}
              aria-label={
                entry.draft?.error
                  ? "Choose time"
                  : `${label} time: ${timeLabel(value)}`
              }
            />
          ) : (
            <FieldButton
              id={id}
              aria-label={`${label} time: ${timeLabel(value)}`}
            />
          )
        }
      >
        {entry ? null : timeLabel(value)}
      </MenuTrigger>
      <MenuPopup align="start">
        <div ref={options} className="buzz-date-time-options">
          <MenuRadioGroup
            value={selected}
            aria-label={`${label} time`}
            onPointerMove={() => {
              landing.current = false;
            }}
            onFocus={(event) => {
              // The menu highlights its first time when opened from the
              // keyboard. Move that to the chosen one, so the arrows go on
              // from it. Focusing an item highlights it.
              if (!landing.current) return;
              landing.current = false;
              const chosen = options.current?.querySelector<HTMLElement>(
                "[data-current-time]:not([data-disabled])",
              );
              if (chosen && chosen !== event.target) chosen.focus();
            }}
            onValueChange={(key: string) => {
              const slot = slots.find((entry) => slotKey(entry) === key);
              if (slot) {
                entry?.edit(undefined);
                onChange(slot);
              }
            }}
          >
            {slots.map((slot) => (
              <MenuRadioItem
                key={slotKey(slot)}
                data-current-time={slotKey(slot) === current ? "" : undefined}
                value={slotKey(slot)}
                disabled={outOfRange(slot)}
                closeOnClick
              >
                {timeLabel(slot)}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </div>
      </MenuPopup>
    </MenuRoot>
  );
  const day = calendarDate(value);
  const draft = entry?.draft;
  const input = useRef<HTMLInputElement>(null);
  const displayedTime =
    entry?.draft?.text ?? value.toLocaleTimeString([], clock);
  useLayoutEffect(() => {
    if (!draft && input.current === document.activeElement)
      input.current?.setSelectionRange(0, displayedTime.length);
  }, [displayedTime, draft]);
  // A draft may survive a remount (compact layout, new zone) without blur.
  // Keep valid instants on zone changes. Reinterpret unresolved wall times.
  useLayoutEffect(() => {
    if (!draft) return;
    if (draft.day === day && draft.zone === timeZone) {
      if (!draft.error && input.current !== document.activeElement)
        entry?.edit(undefined);
      return;
    }
    if (range.recovery) {
      onChange(range.recovery);
      return;
    }
    if (draft.error) typeTime(draft.text, true);
    else entry?.edit(undefined);
  });
  if (!entry) return menu;
  function typeTime(text: string, normalize = false) {
    const next = { text, day, zone: timeZone };
    const minute = parseMinute(text);
    if (minute === undefined)
      return entry?.edit({
        ...next,
        error: "Enter a time like 1620, 16:20 or 4:20 PM.",
      });
    const matches = slotsOf(value, step, timeZone, minute).filter(
      (slot) => minuteOfDay(slot) === minute,
    );
    const first = matches[0];
    if (!first)
      return entry?.edit({
        ...next,
        error: skippedTime,
      });
    const allowed = matches.filter((slot) => !outOfRange(slot));
    if (!allowed[0])
      return entry?.edit({
        ...next,
        error: outsideWindow,
      });
    onChange(allowed[0], true);
    if (allowed.length > 1)
      return entry?.edit({
        ...next,
        error: repeatedTime,
      });
    entry?.edit(normalize ? undefined : next);
  }
  return (
    <InputGroup trailing={menu}>
      <Input
        ref={input}
        id={id}
        aria-label={`${label} time`}
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        aria-invalid={!!entry.draft?.error}
        value={displayedTime}
        onFocus={(event) => event.currentTarget.select()}
        aria-describedby={entry.draft?.error ? entry.errorId : undefined}
        onValueChange={(text) => typeTime(text)}
        onBlur={() => {
          if (!entry.draft?.error) entry.edit(undefined);
        }}
      />
    </InputGroup>
  );
}

/**
 * Choose a day on a calendar and a time from a list, inside `[min, max]`.
 * Days and times out of range can't be chosen, so there is no late error.
 * Inline shows the calendar; compact puts the day and the time side by side
 * as buttons, and the calendar opens from the day. The caller owns presets,
 * confirmation and the summary of what was chosen.
 */
export function DateTimePicker({
  value,
  onChange,
  min,
  max,
  step = 30,
  entry,
  timeZone,
  label = "Date and time",
  disabled = false,
  layout = "inline",
}: {
  value: Date;
  onChange(value: Date): void;
  min?: Date | undefined;
  max?: Date | undefined;
  /** Minutes between the times offered. */
  step?: number;
  entry?: TimeEntry | undefined;
  /** Display instants in this zone. Defaults to the device zone. */
  timeZone?: string | undefined;
  /** Names the calendar and time controls, such as "Send time". */
  label?: string;
  disabled?: boolean;
  layout?: "inline" | "compact";
}) {
  const timeId = useId();
  const zoned = inZone(value, timeZone);
  // A blocked draft has a wall date. Mount the calendar in that month
  // even if the previous valid instant crosses a month boundary.
  const draft = entry?.draft;
  let recovery: Date | undefined;
  if (
    draft?.error &&
    draft.zone !== timeZone &&
    draft.day !== calendarDate(zoned)
  ) {
    const slots = slotsOf(new TZDate(draft.day, "UTC"), step, timeZone, 720);
    recovery =
      slots.find((slot) => (!min || slot >= min) && (!max || slot <= max)) ??
      slots[0];
  }
  const fields = {
    value: zoned,
    onChange: (next: Date) => onChange(new Date(next.getTime())),
    range: {
      min,
      max,
      step,
      timeZone,
      recovery,
      onDayFocus: entry?.onDayFocus,
    },
    label,
    disabled,
  };
  // A typed minute is explicit. If the calendar had to clamp it, validate
  // the requested minute on the new date before enabling confirmation.
  const typed = useRef(false);
  function pickTime(next: Date, fromKeyboard = false) {
    typed.current = fromKeyboard;
    fields.onChange(next);
  }
  function pickDay(next: Date, selectedDay: Date) {
    // Rounding a late minimum can cross midnight. An unresolved draft
    // belongs to the day clicked, even if no list slot is left that day.
    if (
      entry &&
      (typed.current || entry.draft?.error) &&
      calendarDate(next) !== calendarDate(selectedDay)
    )
      next = selectedDay;
    if (
      entry &&
      !entry.draft?.error &&
      calendarDate(next) !== calendarDate(fields.value)
    ) {
      const target = typed.current ? fields.value : next;
      const minute = minuteOfDay(target);
      const matches = slotsOf(next, step, timeZone, minute).filter(
        (slot) => minuteOfDay(slot) === minute,
      );
      const allowed = matches.filter(
        (slot) => (!min || slot >= min) && (!max || slot <= max),
      );
      const error = !matches.length
        ? skippedTime
        : !allowed.length
          ? outsideWindow
          : allowed.length > 1
            ? repeatedTime
            : undefined;
      entry.edit(
        error
          ? {
              day: calendarDate(next),
              zone: timeZone,
              error,
              text: target.toLocaleTimeString([], {
                hour: "numeric",
                minute: "2-digit",
                ...(entry.hourCycle ? { hourCycle: entry.hourCycle } : {}),
              }),
            }
          : undefined,
      );
    }
    fields.onChange(next);
  }
  if (layout === "compact")
    return (
      <div
        className="buzz-date-time-picker"
        data-layout="compact"
        data-buzz-ui=""
      >
        <DayButton {...fields} onChange={pickDay} />
        <TimeButton {...fields} onChange={pickTime} entry={entry} />
      </div>
    );
  return (
    <div className="buzz-date-time-picker" data-buzz-ui="">
      <DayCalendar {...fields} onChange={pickDay} />
      <Field label="Time" controlId={timeId}>
        <TimeButton {...fields} onChange={pickTime} id={timeId} entry={entry} />
      </Field>
    </div>
  );
}
