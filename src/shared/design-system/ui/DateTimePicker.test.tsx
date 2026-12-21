// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DateTimePicker } from "./DateTimePicker";

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function Picker({
  initial,
  onChange,
}: {
  initial: Date;
  onChange(value: Date): void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <DateTimePicker
      label="Send"
      step={15}
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

it("opens the time list from the keyboard on the chosen time, so the arrows go on from it", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(
    <Picker initial={new Date(2026, 5, 10, 21, 15)} onChange={onChange} />,
  );
  screen.getByRole("button", { name: "Send time: 9:15 PM" }).focus();
  await user.keyboard("{ArrowDown}");
  await waitFor(() =>
    expect(
      screen.getByRole("menuitemradio", { name: "9:15 PM" }),
    ).toHaveFocus(),
  );
  await user.keyboard("{ArrowDown}{Enter}");
  expect(onChange).toHaveBeenLastCalledWith(new Date(2026, 5, 10, 21, 30));
});

it("lists a time off the step as chosen, between its neighbours", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<Picker initial={new Date(2026, 5, 10, 20, 1)} onChange={onChange} />);
  screen.getByRole("button", { name: "Send time: 8:01 PM" }).focus();
  await user.keyboard("{Enter}");
  const chosen = await screen.findByRole("menuitemradio", { name: "8:01 PM" });
  expect(chosen).toHaveAttribute("aria-checked", "true");
  await waitFor(() => expect(chosen).toHaveFocus());
  await user.keyboard("{ArrowUp}{Enter}");
  expect(onChange).toHaveBeenLastCalledWith(new Date(2026, 5, 10, 20, 0));
});

it("omits the spring gap in the chosen zone", async () => {
  const user = userEvent.setup();
  render(
    <DateTimePicker
      timeZone="America/New_York"
      value={new Date("2027-03-14T06:30Z")}
      onChange={() => {}}
    />,
  );
  await user.click(screen.getByRole("button", { name: /time: 1:30 AM/ }));
  expect(
    await screen.findByRole("menuitemradio", { name: "3:00 AM" }),
  ).toBeVisible();
  expect(screen.queryByRole("menuitemradio", { name: /^2:.*AM/ })).toBeNull();
});

it("offers both instants in the fall overlap with their offsets", async () => {
  const user = userEvent.setup();
  const change = vi.fn();
  render(
    <DateTimePicker
      timeZone="America/New_York"
      value={new Date("2027-11-07T05:30Z")}
      onChange={change}
    />,
  );
  await user.click(screen.getByRole("button", { name: /time: 1:30 AM GMT-4/ }));
  expect(
    await screen.findByRole("menuitemradio", { name: "1:30 AM GMT-4" }),
  ).toHaveAttribute("aria-checked", "true");
  await user.click(
    screen.getByRole("menuitemradio", { name: "1:30 AM GMT-5" }),
  );
  expect(change).toHaveBeenCalledWith(new Date("2027-11-07T06:30Z"));
});

// Los Angeles skips 02:30 that day. Phoenix does not.
it("keeps a valid recipient time when the device skips an hour", async () => {
  vi.stubEnv("TZ", "America/Los_Angeles");
  expect(new Date(2027, 2, 14, 2, 30).getHours()).toBe(3);
  const user = userEvent.setup();
  const change = vi.fn();
  render(
    <DateTimePicker
      timeZone="America/Phoenix"
      value={new Date("2027-03-13T09:30Z")}
      onChange={change}
    />,
  );
  await user.click(screen.getByRole("button", { name: /March 14/ }));
  expect(change).toHaveBeenCalledWith(new Date("2027-03-14T09:30Z"));
});
it("offers both midnight hours on the date Havana repeats them", async () => {
  vi.stubEnv("TZ", "America/Los_Angeles");
  const user = userEvent.setup();
  const change = vi.fn();
  render(
    <DateTimePicker
      timeZone="America/Havana"
      value={new Date("2027-11-07T17:00Z")}
      onChange={change}
    />,
  );
  await user.click(screen.getByRole("button", { name: /time: 12:00 PM/ }));
  expect(await screen.findAllByRole("menuitemradio")).toHaveLength(50);
  await user.click(
    screen.getByRole("menuitemradio", { name: "12:00 AM GMT-4" }),
  );
  expect(change).toHaveBeenCalledWith(new Date("2027-11-07T04:00Z"));
});
it("keeps the second off-step minute on reselect and offers the first", async () => {
  const user = userEvent.setup();
  const change = vi.fn();
  const value = new Date("2027-11-07T06:37:14Z");
  render(
    <DateTimePicker
      timeZone="America/New_York"
      value={value}
      onChange={change}
    />,
  );
  await user.click(screen.getByRole("button", { name: /November 7/ }));
  expect(change).toHaveBeenCalledWith(value);
  await user.click(screen.getByRole("button", { name: /time: 1:37 AM GMT-5/ }));
  await user.click(
    await screen.findByRole("menuitemradio", { name: "1:37 AM GMT-4" }),
  );
  expect(change).toHaveBeenLastCalledWith(new Date("2027-11-07T05:37Z"));
});

it("keeps Santiago’s selected day when Sydney changes clocks", () => {
  vi.stubEnv("TZ", "Australia/Sydney");
  expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(
    "Australia/Sydney",
  );
  render(
    <DateTimePicker
      timeZone="America/Santiago"
      value={new Date("2027-04-04T16:00Z")}
      onChange={() => {}}
    />,
  );
  expect(screen.getByRole("button", { name: /April 3rd,/ })).toBeVisible();
  expect(
    screen.getByRole("button", { name: /April 4th,/ }).closest("td"),
  ).toHaveAttribute("aria-selected", "true");
});

it.each([false, true])(
  "keeps the chosen minute when only the second occurrence is allowed (local: %s)",
  async (local) => {
    vi.stubEnv("TZ", "America/New_York");
    const user = userEvent.setup();
    const change = vi.fn();
    render(
      <DateTimePicker
        timeZone={local ? undefined : "America/New_York"}
        step={15}
        min={new Date("2027-11-07T05:50Z")}
        value={new Date("2027-11-08T06:30Z")}
        onChange={change}
      />,
    );
    await user.click(screen.getByRole("button", { name: /November 7th,/ }));
    expect(change).toHaveBeenCalledWith(new Date("2027-11-07T06:30Z"));
  },
);

it.each([
  ["2027-01-31", /January 31st/, "{PageDown}", /February 28th, 2027/],
  ["2027-03-31", /March 31st/, "{PageUp}", /February 28th, 2027/],
  [
    "2028-02-29",
    /February 29th/,
    "{Shift>}{PageDown}{/Shift}",
    /February 28th, 2029/,
  ],
] as const)(
  "clamps calendar keyboard navigation from %s",
  async (day, from, keys, to) => {
    vi.stubEnv("TZ", "Australia/Sydney");
    const user = userEvent.setup();
    render(
      <DateTimePicker
        timeZone="America/New_York"
        value={new Date(`${day}T17:00Z`)}
        onChange={() => {}}
      />,
    );
    screen.getByRole("button", { name: from }).focus();
    await user.keyboard(keys);
    expect(screen.getByRole("button", { name: to })).toHaveFocus();
  },
);

it("moves an overdue local time into range on reselecting today", async () => {
  const user = userEvent.setup();
  const change = vi.fn();
  render(
    <DateTimePicker
      value={new Date(2027, 0, 18, 8)}
      min={new Date(2027, 0, 18, 9, 5)}
      step={15}
      onChange={change}
    />,
  );
  await user.click(screen.getByRole("button", { name: /January 18th/ }));
  expect(change).toHaveBeenCalledWith(new Date(2027, 0, 18, 9, 15));
});

it("retains native gap adjustment for local-only callers", async () => {
  vi.stubEnv("TZ", "America/New_York");
  const user = userEvent.setup();
  const change = vi.fn();
  render(
    <DateTimePicker value={new Date(2027, 2, 13, 2, 30)} onChange={change} />,
  );
  await user.click(screen.getByRole("button", { name: /March 14/ }));
  expect(change).toHaveBeenCalledWith(new Date(2027, 2, 14, 3, 30));
});
