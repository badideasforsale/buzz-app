// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  setClockPreference,
  clockPreference,
} from "../../shared/clock-preference";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type {
  ScheduledSend,
  ScheduledSends,
  ScheduledSendsState,
} from "../relay/scheduled-sends";
import { ScheduledMessages } from "./ScheduledMessages";
import type { RelaySession } from "../relay/session";
import { ComposerScopeProvider, useComposerDockRef } from "./composer-overlay";
import {
  ComposerScheduledBar,
  requestScheduledEdit,
  ScheduledList,
  ScheduleSend,
  useScheduledEditRequest,
  type ScheduledNotify,
} from "./ScheduleSend";

type Props = Partial<Parameters<typeof ScheduleSend>[0]> & {
  scheduled: ScheduledSends;
  notify?: ScheduledNotify;
};
const noop = () => () => {};
const noChannels = { channels: [] };
const noProfiles = new Map();
// Only what the rendered list reads: no channels, profiles or agents.
const session = {
  channels: {
    ensureList: noop,
    subscribeList: noop,
    list: () => noChannels,
  },
  profiles: {
    subscribe: noop,
    snapshot: () => noProfiles,
    ensure: async () => {},
  },
  media: () => undefined,
} as unknown as RelaySession;
const Schedule = ({ notify = () => {}, ...props }: Props) => (
  <>
    <ComposerScheduledBar
      session={session}
      channelId={props.channelId ?? "c1"}
      {...(props.rootId ? { rootId: props.rootId } : {})}
      scheduled={props.scheduled}
      notify={notify}
    />
    <ScheduleSend
      channelId="c1"
      disabled={false}
      onSchedule={() => {}}
      {...props}
    />
  </>
);

async function openList(
  user: ReturnType<typeof userEvent.setup>,
  summary: RegExp,
) {
  await user.click(screen.getByRole("button", { name: summary }));
  await screen.findByRole("dialog", { name: "Scheduled messages" });
}

async function rowAction(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
  index = 0,
) {
  const trigger = screen.getAllByRole("button", { name: "Message actions" })[
    index
  ];
  if (!trigger) throw new Error("Expected a Message actions button");
  await user.click(trigger);
  await user.click(await screen.findByRole("menuitem", { name }));
}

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
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const NOW = Math.floor(Date.now() / 1000);
const limits = {
  accepting: true,
  maxAhead: 120 * 86_400,
  maxPending: 100,
  window: 900,
  textRetention: 604_800,
  statusRetention: 2_592_000,
  maxContentLen: 393_216,
  maxLimit: 200,
  relaySelf: "a".repeat(64),
};

function scheduler(
  schedules: ScheduledSend[] = [],
  overrides: Partial<ScheduledSends> = {},
) {
  const state: ScheduledSendsState = { status: "ready", schedules };
  return {
    limits,
    snapshot: () => state,
    subscribe: () => () => {},
    refresh: vi.fn(async () => {}),
    reconnected: vi.fn(),
    schedule: vi.fn(async () => "d"),
    edit: vi.fn(async () => {}),
    reschedule: vi.fn(async () => {}),
    sendNow: vi.fn(async () => {}),
    cancel: vi.fn(async () => {}),
    scheduleAgain: vi.fn(async () => "d2"),
    dismiss: vi.fn(),
    restore: vi.fn(),
    ...overrides,
  } satisfies ScheduledSends;
}

const row = (partial: Partial<ScheduledSend>): ScheduledSend => ({
  id: "a".repeat(32),
  eventId: "e",
  createdAt: NOW,
  generation: 1,
  state: "pending",
  sendAt: NOW + 3600,
  channelId: "c1",
  message: {
    id: "m",
    pubkey: "p",
    created_at: NOW + 3600,
    kind: 9,
    tags: [["h", "c1"]],
    content: "see you Monday",
  },
  ...partial,
});

/** A Wednesday morning in June, local time, so the calendar and the
 * suggestions read the same whenever the test runs. */
const WEDNESDAY = new Date(2026, 5, 10, 10, 0, 0);

function atWednesday() {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(WEDNESDAY);
  return userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
}

it("opens the scheduled list inside the composer dock on the first click", async () => {
  const user = userEvent.setup();
  const rect = new DOMRect(0, 0, 100, 20);
  const rects = Object.assign([rect], {
    item: (index: number) => (index === 0 ? rect : null),
  });
  let dock: HTMLElement | null = null;
  function Dock() {
    const attach = useComposerDockRef();
    return (
      <div
        ref={(element) => {
          if (element) element.getClientRects = () => rects;
          dock = element;
          return attach(element);
        }}
      >
        <form data-message-composer="" />
      </div>
    );
  }
  render(
    <ComposerScopeProvider>
      <Schedule scheduled={scheduler([row({})])} />
      <Dock />
    </ComposerScopeProvider>,
  );
  await user.click(screen.getByRole("button", { name: /^1 scheduled/ }));
  const sheet = await screen.findByRole("dialog", {
    name: "Scheduled messages",
  });
  expect(dock).toContainElement(sheet);
});

it("schedules a day and time picked beside the button", async () => {
  const user = atWednesday();
  const onSchedule = vi.fn();
  // The composer is a form: the picker's own submit mustn't send the draft.
  const send = vi.fn((event: { preventDefault(): void }) =>
    event.preventDefault(),
  );
  render(
    <form onSubmit={send}>
      <Schedule scheduled={scheduler()} onSchedule={onSchedule} />
    </form>,
  );
  screen.getByRole("button", { name: "Schedule send" }).focus();
  await user.keyboard("{Enter}");
  await user.click(
    await screen.findByRole("menuitem", { name: "Pick date & time…" }),
  );
  const picker = await screen.findByRole("dialog", { name: "Schedule send" });
  await user.click(within(picker).getByRole("button", { name: /June 12/ }));
  await user.click(
    within(picker).getByRole("button", { name: /^Send time: / }),
  );
  await user.click(
    await screen.findByRole("menuitemradio", { name: "9:30 AM" }),
  );
  expect(picker).toHaveTextContent(/Sends Fri, Jun 12.*9:30/);
  await user.click(within(picker).getByRole("button", { name: "Schedule" }));
  expect(onSchedule).toHaveBeenCalledWith(
    new Date(2026, 5, 12, 9, 30).getTime() / 1000,
  );
  expect(send).not.toHaveBeenCalled();
});

it("offers suggestions and no day or time past the community's limit", async () => {
  const user = atWednesday();
  const onSchedule = vi.fn();
  const s = scheduler([], { limits: { ...limits, maxAhead: 2 * 86_400 } });
  render(<Schedule scheduled={s} onSchedule={onSchedule} />);
  await user.click(screen.getByRole("button", { name: "Schedule send" }));
  // A week is past the limit, so only an hour and a day ahead are offered.
  const suggestions = await screen.findAllByRole("menuitem");
  expect(suggestions.map((item) => item.textContent)).toEqual([
    expect.stringMatching(/^In 1 hour11:00/),
    expect.stringMatching(/^TomorrowThu 10:00/),
    "Pick date & time…",
  ]);
  await user.click(suggestions[1] as HTMLElement);
  expect(onSchedule).toHaveBeenCalledWith(
    new Date(2026, 5, 11, 10).getTime() / 1000,
  );
  // An idle draft's suggestions count from when the menu opens again.
  vi.setSystemTime(new Date(2026, 5, 10, 12, 30));
  await user.click(screen.getByRole("button", { name: "Schedule send" }));
  const later = await screen.findByRole("menuitem", { name: /^In 1 hour/ });
  expect(later).toHaveTextContent(/1:30/);
  await user.click(later);
  expect(onSchedule).toHaveBeenLastCalledWith(
    new Date(2026, 5, 10, 13, 30).getTime() / 1000,
  );
  await user.click(screen.getByRole("button", { name: "Schedule send" }));
  await user.click(
    await screen.findByRole("menuitem", { name: "Pick date & time…" }),
  );
  const picker = await screen.findByRole("dialog", { name: "Schedule send" });
  expect(within(picker).getByRole("button", { name: /June 12/ })).toBeEnabled();
  expect(
    within(picker).getByRole("button", { name: /June 13/ }),
  ).toBeDisabled();
  expect(within(picker).getByRole("button", { name: /June 9/ })).toBeDisabled();
});

it("is unavailable while the community is not accepting schedules, while cancel stays available", async () => {
  const user = userEvent.setup();
  const s = scheduler([row({})], { limits: { ...limits, accepting: false } });
  render(<Schedule scheduled={s} />);
  expect(screen.getByRole("button", { name: "Schedule send" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await openList(user, /^1 scheduled/);
  expect(
    screen.queryByRole("button", { name: "Send now" }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Message actions" }));
  await screen.findByRole("menuitem", { name: "Cancel scheduled message" });
  expect(
    screen.queryByRole("menuitem", { name: "Edit" }),
  ).not.toBeInTheDocument();
  await user.click(
    screen.getByRole("menuitem", { name: "Cancel scheduled message" }),
  );
  expect(s.cancel).toHaveBeenCalledWith("a".repeat(32));
});

it("hides cancel when the relay stops serving the send-later descriptor while keeping copy available", async () => {
  const user = userEvent.setup();
  const unavailableState: ScheduledSendsState = {
    status: "ready",
    unavailable: true,
    schedules: [row({ state: "unknown" })],
  };
  const s = scheduler([], {
    limits: { ...limits, accepting: false },
    snapshot: () => unavailableState,
  });
  render(<Schedule scheduled={s} />);
  await openList(user, /^1 not sent/);
  expect(
    screen.getByText("Status unknown. Check the conversation."),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Message actions" }));
  expect(
    await screen.findByRole("menuitem", { name: "Copy text" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("menuitem", { name: "Cancel scheduled message" }),
  ).not.toBeInTheDocument();
});

function EditListener({ start }: { start: (item: ScheduledSend) => void }) {
  useScheduledEditRequest("c1", undefined, start);
  return null;
}

it("copies, recovers failed rows, and hands edits to the composer from their actions menus", async () => {
  const user = userEvent.setup();
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
  const pendingRow = row({ id: "a".repeat(32) });
  const failedRow = row({
    id: "b".repeat(32),
    state: "failed",
    reason: "archived",
    message: {
      id: "m2",
      pubkey: "p",
      created_at: NOW - 60,
      kind: 9,
      tags: [["h", "c1"]],
      content: "archived note",
    },
  });
  const s = scheduler([pendingRow, failedRow]);
  const notify = vi.fn();
  const start = vi.fn();
  render(
    <>
      <Schedule scheduled={s} notify={notify} />
      <EditListener start={start} />
    </>,
  );

  await openList(user, /^1 not sent · 1 scheduled · Review/);
  // What didn't send comes first, with why.
  expect(
    screen.getByText("The conversation was archived."),
  ).toBeInTheDocument();

  // Here it has nothing to open or edit, so the row isn't a control.
  expect(
    screen.getByRole("button", { name: /^Scheduled message: archived note/ }),
  ).toBeDisabled();
  await rowAction(user, "Copy text", 0);
  await waitFor(() => expect(writeText).toHaveBeenCalledWith("archived note"));
  expect(notify).toHaveBeenCalledWith("Copied", "success");

  // One that can't send is dismissed, with a way back; a waiting one isn't.
  await user.click(
    screen.getAllByRole("button", {
      name: "Message actions",
    })[1] as HTMLElement,
  );
  expect(
    await screen.findByRole("menuitem", { name: "Copy text" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("menuitem", { name: "Dismiss" }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("menuitem", { name: "Copy text" }));
  await rowAction(user, "Dismiss", 0);
  expect(s.dismiss).toHaveBeenCalledWith("b".repeat(32));
  const dismissed = notify.mock.calls.find(
    ([text]) => text === "Message dismissed",
  );
  dismissed?.[2]?.onClick();
  expect(s.restore).toHaveBeenCalledWith("b".repeat(32));

  // Send now on the failed row schedules it again for now.
  const [sendFailed] = screen.getAllByRole("button", { name: "Send now" });
  await user.click(sendFailed as HTMLElement);
  await waitFor(() =>
    expect(s.scheduleAgain).toHaveBeenCalledWith(
      "b".repeat(32),
      expect.any(Number),
    ),
  );

  // Choosing the waiting message closes the list and gives it to this
  // conversation's composer.
  await user.click(
    screen.getByRole("button", {
      name: /^Edit scheduled message: see you Monday/,
    }),
  );
  expect(start).toHaveBeenCalledWith(pendingRow);
  await waitFor(() =>
    expect(screen.queryByText("see you Monday")).not.toBeInTheDocument(),
  );
});

it("opens a message's conversation from a list spanning conversations, and edits it from its menu", async () => {
  const user = userEvent.setup();
  const pending = row({});
  const open = vi.fn();
  const edit = vi.fn();
  render(
    <ScheduledList
      items={[pending]}
      scheduled={scheduler([pending])}
      unavailable={false}
      loading={false}
      empty="Nothing yet"
      notify={() => {}}
      identity={() => ({ avatar: null, title: "#design", where: "#design" })}
      line={(item) => item.message?.content ?? ""}
      open={open}
      edit={edit}
    />,
  );
  await user.click(screen.getByRole("button", { name: /^Open #design: / }));
  expect(open).toHaveBeenCalledWith(pending);
  expect(edit).not.toHaveBeenCalled();
  await rowAction(user, "Edit");
  expect(edit).toHaveBeenCalledWith(pending);
});

it("cancels with an Undo that puts back the same message at the same time", async () => {
  const user = userEvent.setup();
  const pending = row({});
  const s = scheduler([pending]);
  const notify = vi.fn();
  render(<Schedule scheduled={s} notify={notify} />);
  await openList(user, /^1 scheduled/);
  await rowAction(user, "Cancel scheduled message");
  await waitFor(() => expect(s.cancel).toHaveBeenCalledWith(pending.id));
  await waitFor(() =>
    expect(notify).toHaveBeenCalledWith(
      "Scheduled message cancelled",
      "success",
      expect.objectContaining({ label: "Undo" }),
    ),
  );
  act(() => notify.mock.calls[0]?.[2].onClick());
  expect(s.schedule).toHaveBeenCalledWith(
    { kind: 9, content: "see you Monday", tags: [["h", "c1"]] },
    pending.sendAt,
  );
});

it("hands an edit to the composer of its thread, or drops it when none takes it", () => {
  vi.useFakeTimers();
  const reply = row({ rootId: "r".repeat(64) });
  const start = vi.fn();
  function ThreadListener() {
    useScheduledEditRequest("c1", reply.rootId, start);
    return null;
  }
  const { unmount } = render(<ThreadListener />);
  act(() => requestScheduledEdit(reply));
  expect(start).toHaveBeenCalledWith(reply);
  unmount();

  // No composer for its conversation: the request expires, so a composer
  // opened later is not taken over.
  start.mockClear();
  act(() => requestScheduledEdit(reply));
  act(() => {
    vi.advanceTimersByTime(5_000);
  });
  render(<ThreadListener />);
  expect(start).not.toHaveBeenCalled();
});

it("refreshes through the release window without re-renders postponing the timer", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_800_000_000_000);
  const due = 1_800_000_000 + 30;
  const s = scheduler([row({ sendAt: due })]);
  const { rerender } = render(<Schedule scheduled={s} />);
  expect(s.refresh).toHaveBeenCalledTimes(1);

  await act(async () => {
    vi.advanceTimersByTime(50_000);
  });
  rerender(<Schedule scheduled={s} />);
  await act(async () => {
    vi.advanceTimersByTime(45_000);
  });
  expect(s.refresh).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: /^1 scheduled/ }));
  expect(s.refresh).toHaveBeenCalledTimes(3);
});

it("labels past-due pending rows as sending now", async () => {
  const user = userEvent.setup();
  const pastDue = row({
    id: "c".repeat(32),
    sendAt: Math.floor(Date.now() / 1000) - 90,
  });
  const s = scheduler([pastDue]);
  render(<Schedule scheduled={s} />);

  await openList(user, /^1 scheduled/);
  expect(screen.getByText("Sending…")).toBeInTheDocument();
});

it("re-checks limits on channel switch and window focus only while not accepting", () => {
  const paused = scheduler([], { limits: { ...limits, accepting: false } });
  const { rerender } = render(<Schedule scheduled={paused} channelId="c1" />);
  expect(paused.refresh).toHaveBeenCalledTimes(1);

  rerender(<Schedule scheduled={paused} channelId="c2" />);
  expect(paused.refresh).toHaveBeenCalledTimes(2);

  fireEvent(window, new Event("focus"));
  expect(paused.refresh).toHaveBeenCalledTimes(3);

  const active = scheduler([], { limits: { ...limits, accepting: true } });
  const activeView = render(<Schedule scheduled={active} channelId="c1" />);
  expect(active.refresh).toHaveBeenCalledTimes(1);
  activeView.rerender(<Schedule scheduled={active} channelId="c2" />);
  fireEvent(window, new Event("focus"));
  expect(active.refresh).toHaveBeenCalledTimes(1);
});

it("keeps the exact send time when a change of time leaves the fields untouched", async () => {
  const user = userEvent.setup();
  const initial = Math.floor((NOW + 3600) / 60) * 60 + 37;
  const pending = row({ sendAt: initial });
  const s = scheduler([pending]);
  render(<Schedule scheduled={s} />);
  await openList(user, /^1 scheduled/);
  await rowAction(user, "Change time…");
  const picker = await screen.findByRole("dialog", { name: "Change time" });
  await user.click(within(picker).getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(s.reschedule).toHaveBeenCalledWith(pending.id, initial),
  );
});

it("lists only what still needs attention: not sent, cancelled, dismissed or scheduled again", async () => {
  const user = userEvent.setup();
  const pending = row({});
  const sent = row({
    id: "s".repeat(32),
    state: "sent",
    message: {
      id: "m2",
      pubkey: "p",
      created_at: NOW,
      kind: 9,
      tags: [["h", "c1"]],
      content: "already out",
    },
  });
  const cancelled = row({
    id: "c".repeat(32),
    state: "cancelled",
    message: {
      id: "m4",
      pubkey: "p",
      created_at: NOW - 30,
      kind: 9,
      tags: [["h", "c1"]],
      content: "cancelled note",
    },
  });
  const failed = (content: string, recovered?: true) =>
    row({
      id: content.slice(0, 1).repeat(32),
      state: "failed",
      reason: "archived",
      ...(recovered ? { recovered } : {}),
      message: {
        id: content,
        pubkey: "p",
        created_at: NOW,
        kind: 9,
        tags: [["h", "c1"]],
        content,
      },
    });
  // Dismissing or scheduling again marks the row recovered.
  let state: ScheduledSendsState = {
    status: "ready",
    schedules: [
      pending,
      sent,
      cancelled,
      failed("handled", true),
      failed("never went"),
    ],
  };
  const listeners = new Set<() => void>();
  const s = scheduler([], {
    snapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dismiss: vi.fn((id: string) => {
      state = {
        ...state,
        schedules: state.schedules.map((item) =>
          item.id === id ? { ...item, recovered: true } : item,
        ),
      };
      for (const listener of listeners) listener();
    }),
  });
  render(<Schedule scheduled={s} />);

  await openList(user, /^1 not sent · 1 scheduled · Review/);
  expect(screen.getByText("see you Monday")).toBeInTheDocument();
  expect(screen.getByText("never went")).toBeInTheDocument();
  expect(screen.queryByText("handled")).not.toBeInTheDocument();
  expect(screen.queryByText("already out")).not.toBeInTheDocument();
  expect(screen.queryByText("cancelled note")).not.toBeInTheDocument();

  await rowAction(user, "Dismiss", 0);
  await waitFor(() =>
    expect(screen.queryByText("never went")).not.toBeInTheDocument(),
  );
  expect(screen.getByText("see you Monday")).toBeInTheDocument();
});

it("says so when scheduling again fails after its row has left the list", async () => {
  const user = userEvent.setup();
  const failedRow = row({
    id: "b".repeat(32),
    state: "failed",
    reason: "archived",
  });
  let state: ScheduledSendsState = { status: "ready", schedules: [failedRow] };
  const listeners = new Set<() => void>();
  const set = (recovered: boolean) => {
    state = {
      ...state,
      schedules: [{ ...failedRow, ...(recovered ? { recovered } : {}) }],
    };
    for (const listener of listeners) listener();
  };
  // As the store does: marked handled while it saves, lifted on failure.
  const s = scheduler([], {
    snapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    scheduleAgain: vi.fn(async () => {
      act(() => set(true));
      await Promise.resolve();
      act(() => set(false));
      throw new Error("The community refused it.");
    }),
  });
  const notify = vi.fn();
  render(<Schedule scheduled={s} notify={notify} />);

  await openList(user, /^1 not sent · Review/);
  await user.click(screen.getByRole("button", { name: "Send now" }));
  await waitFor(() =>
    expect(notify).toHaveBeenCalledWith("The community refused it.", "error"),
  );
  expect(screen.getByText("see you Monday")).toBeInTheDocument();

  notify.mockClear();
  await rowAction(user, "Schedule again…");
  const picker = await screen.findByRole("dialog", { name: "Schedule again" });
  await user.click(within(picker).getByRole("button", { name: "Schedule" }));
  await waitFor(() =>
    expect(notify).toHaveBeenCalledWith("The community refused it.", "error"),
  );
  expect(screen.getByText("see you Monday")).toBeInTheDocument();
});

function dmSession(tz?: string, isAgent = false, participants = ["peer"]) {
  const roster = { channels: [{ id: "c1", channelType: "dm", participants }] };
  const profiles = new Map([["peer", { name: "Alex", tz, isAgent }]]);
  return {
    ...session,
    channels: { ...session.channels, list: () => roster },
    profiles: { ...session.profiles, snapshot: () => profiles },
  } as unknown as RelaySession;
}

it("schedules a DM on the recipient's day and shows the equivalent weekday here", async () => {
  const user = atWednesday();
  const onSchedule = vi.fn();
  render(
    <Schedule
      scheduled={scheduler()}
      session={dmSession("Pacific/Auckland")}
      onSchedule={onSchedule}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Schedule send" }));
  await user.click(await screen.findByRole("menuitem", { name: /Pick date/ }));
  const picker = await screen.findByRole("dialog", { name: "Schedule send" });
  expect(
    within(picker).getByRole("combobox", { name: "Time zone" }),
  ).toHaveTextContent("Pacific/Auckland");
  await user.click(within(picker).getByRole("button", { name: /June 12/ }));
  await user.click(within(picker).getByRole("button", { name: /^Send time:/ }));
  await user.click(
    await screen.findByRole("menuitemradio", { name: "12:30 AM" }),
  );
  const instant = new Date("2026-06-11T12:30Z");
  expect(picker).toHaveTextContent(
    instant.toLocaleString([], {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "shortOffset",
    }),
  );
  await user.click(within(picker).getByRole("button", { name: "Schedule" }));
  expect(onSchedule).toHaveBeenCalledWith(instant.getTime() / 1000);
});

it("allows a manual zone without a shared zone and leaves a reschedule instant intact", async () => {
  const user = userEvent.setup();
  const initial = NOW + 7200;
  const pending = row({ sendAt: initial });
  const s = scheduler([pending]);
  const dm = dmSession();
  render(
    <ComposerScheduledBar
      session={dm}
      channelId="c1"
      scheduled={s}
      notify={() => {}}
    />,
  );
  await openList(user, /^1 scheduled/);
  await rowAction(user, "Change time…");
  const picker = await screen.findByRole("dialog", { name: "Change time" });
  expect(picker).toHaveTextContent("Selected zone");
  const zone = within(picker).getByRole("combobox", { name: "Time zone" });
  expect(zone).toHaveTextContent(
    Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll("_", " "),
  );
  await user.click(zone);
  await user.type(
    await screen.findByRole("combobox", { name: "Search" }),
    "Kathmandu",
  );
  await user.click(
    await screen.findByRole("option", { name: /Asia\/Kath?mandu/ }),
  );
  expect(zone).toHaveTextContent(/Kath?mandu/);
  await user.click(within(picker).getByRole("button", { name: "Save" }));
  expect(s.reschedule).toHaveBeenCalledWith(pending.id, initial);
});

const directoryAgent = { identities: [{ pubkey: "peer" }] };
it.each([
  [
    "directory agent",
    {
      ...dmSession("Asia/Tokyo"),
      agentChoices: {
        subscribe: noop,
        retain: noop,
        snapshot: () => directoryAgent,
      },
    } as unknown as RelaySession,
  ],
  ["agent", dmSession("Asia/Tokyo", true)],
  ["self", dmSession("Asia/Tokyo", false, [])],
] as const)("keeps the local picker in a %s DM", async (_, dm) => {
  const user = atWednesday();
  render(<Schedule scheduled={scheduler()} session={dm} />);
  await user.click(screen.getByRole("button", { name: "Schedule send" }));
  await user.click(await screen.findByRole("menuitem", { name: /Pick date/ }));
  const picker = await screen.findByRole("dialog", { name: "Schedule send" });
  expect(within(picker).queryByRole("combobox")).toBeNull();
});

it.each([
  "untouched",
  "chosen",
  "navigated",
  "no profile",
  "resize",
  "month",
] as const)(
  "loads metadata for a verified-only DM profile (%s)",
  async (scenario) => {
    const user = atWednesday();
    const listeners = new Set<() => void>();
    let compact = false;
    const media = {
      get matches() {
        return compact;
      },
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    };
    if (scenario === "resize") vi.stubGlobal("matchMedia", () => media);
    const profiles = new Map();
    profiles.set("peer", { name: "Alex", verified: { name: "Alex" } });
    let resolve!: () => void;
    const loaded = new Promise<void>((done) => {
      resolve = done;
    });
    const dm = dmSession();
    const delayed = {
      ...dm,
      profiles: {
        ...dm.profiles,
        subscribe: (listener: () => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        snapshot: () => profiles,
        ensure: async () => {
          await loaded;
          if (scenario !== "no profile")
            profiles.set("peer", { name: "Alex", tz: "Pacific/Auckland" });
          for (const listener of listeners) listener();
        },
      },
    } as unknown as RelaySession;
    render(<Schedule scheduled={scheduler()} session={delayed} />);
    await user.click(screen.getByRole("button", { name: "Schedule send" }));
    await user.click(
      await screen.findByRole("menuitem", { name: /Pick date/ }),
    );
    const picker = await screen.findByRole("dialog", { name: "Schedule send" });
    const nextMonth = () =>
      within(picker).getByRole("button", { name: /next month/i });
    if (scenario === "month") act(() => nextMonth().focus());
    if (scenario === "untouched" || scenario === "resize")
      within(picker)
        .getByRole("button", { name: /June 12/ })
        .focus();
    if (scenario === "navigated") {
      within(picker)
        .getByRole("button", { name: /June 12/ })
        .focus();
      await user.keyboard("{PageDown}");
      expect(
        within(picker).getByRole("button", { name: /July 12/ }),
      ).toHaveFocus();
    }
    if (scenario === "chosen")
      await user.click(within(picker).getByRole("button", { name: /June 12/ }));
    await act(async () => {
      resolve();
      await loaded;
    });
    if (scenario === "month") {
      expect(nextMonth()).toHaveFocus();
      expect(within(picker).getByRole("combobox")).toHaveTextContent(
        "Pacific/Auckland",
      );
      return;
    }
    if (scenario === "resize") {
      compact = true;
      act(() => {
        for (const notify of listeners) notify();
      });
    }
    if (scenario === "untouched") {
      expect(
        within(picker).getByRole("button", { name: /June 12/ }),
      ).toHaveFocus();
      await user.tab();
      const time = within(picker).getByRole("textbox", { name: /time/i });
      time.focus();
      await user.tab({ shift: true });
      const selected = new Date(
        WEDNESDAY.getTime() + 3600000,
      ).toLocaleDateString("en-US", {
        timeZone: "Pacific/Auckland",
        day: "numeric",
      });
      expect(
        within(picker).getByRole("button", {
          name: new RegExp(`June ${selected}th`),
        }),
      ).toHaveFocus();
    }
    if (scenario === "navigated")
      expect(
        within(picker).getByRole("button", { name: /July 12/ }),
      ).toHaveFocus();
    expect(within(picker).getByRole("combobox")).toHaveTextContent(
      scenario !== "untouched" && scenario !== "resize"
        ? Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll("_", " ")
        : "Pacific/Auckland",
    );
  },
);

it("offers manual selection after a failed read and reloads after a directory clear", async () => {
  const user = atWednesday();
  let generation = 0;
  const listeners = new Set<() => void>();
  const profiles = new Map();
  const publish = () => {
    for (const listener of listeners) listener();
  };
  const dm = dmSession();
  const directory = {
    ...dm,
    profiles: {
      ...dm.profiles,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      snapshot: () => profiles,
      generation: () => generation,
      unnamed: () => new Set(generation === 1 ? ["peer"] : []),
      ensure: async () => {
        if (!generation) throw new Error("offline");
        if (generation > 1)
          profiles.set("peer", { name: "Alex", tz: "Europe/Paris" });
        publish();
      },
    },
  } as unknown as RelaySession;
  render(<Schedule scheduled={scheduler()} session={directory} />);
  await user.click(screen.getByRole("button", { name: "Schedule send" }));
  await user.click(await screen.findByRole("menuitem", { name: /Pick date/ }));
  const picker = await screen.findByRole("dialog", { name: "Schedule send" });
  expect(await within(picker).findByRole("combobox")).toHaveTextContent(
    Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll("_", " "),
  );
  act(() => {
    generation++;
    publish();
  });
  expect(await within(picker).findByRole("combobox")).toHaveTextContent(
    Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll("_", " "),
  );
  act(() => {
    generation++;
    publish();
  });
  expect(await within(picker).findByRole("combobox")).toHaveTextContent(
    "Europe/Paris",
  );
});

it.each([false, true])(
  "keeps focused time entry usable when inventory resolves (agent: %s)",
  async (agent) => {
    if (agent)
      vi.stubGlobal("matchMedia", () => ({
        matches: true,
        addEventListener: noop,
        removeEventListener: noop,
      }));
    const user = atWednesday();
    const listeners = new Set<() => void>();
    let snapshot = {
      status: "loading",
      pending: true,
      identities: [] as { pubkey: string }[],
    };
    function publish(status: string) {
      snapshot = {
        ...snapshot,
        status,
        pending: status !== "ready",
        identities: agent && status === "ready" ? [{ pubkey: "peer" }] : [],
      };
      for (const listener of listeners) listener();
    }
    const dm = {
      ...dmSession("Asia/Tokyo"),
      agentChoices: {
        subscribe: (listener: () => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        retain: noop,
        snapshot: () => snapshot,
        ensure: () => {
          if (snapshot.status === "idle") publish("ready");
        },
      },
    } as unknown as RelaySession;
    render(<Schedule scheduled={scheduler()} session={dm} />);
    await user.click(screen.getByRole("button", { name: "Schedule send" }));
    await user.click(
      await screen.findByRole("menuitem", { name: /Pick date/ }),
    );
    const picker = await screen.findByRole("dialog", { name: "Schedule send" });
    expect(within(picker).queryByRole("combobox")).toBeNull();
    if (!agent) {
      within(picker)
        .getByRole("button", { name: /June 12/ })
        .focus();
      await user.tab();
    }
    const field = within(picker).getByRole("textbox", { name: /time/i });
    field.focus();
    act(() => publish("idle"));
    expect(field).toHaveFocus();
    await user.keyboard("1620");
    expect(field).toHaveValue("1620");
    if (agent) {
      expect(within(picker).queryByRole("combobox")).toBeNull();
      return;
    }
    expect(await within(picker).findByRole("combobox")).toHaveTextContent(
      "Asia/Tokyo",
    );
  },
);

async function typedPicker(now: string, day: RegExp) {
  const user = atWednesday();
  vi.setSystemTime(new Date(now));
  const onSchedule = vi.fn();
  render(
    <Schedule
      scheduled={scheduler()}
      session={dmSession("America/New_York")}
      onSchedule={onSchedule}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Schedule send" }));
  await user.click(await screen.findByRole("menuitem", { name: /Pick date/ }));
  const picker = await screen.findByRole("dialog", { name: "Schedule send" });
  await user.click(within(picker).getByRole("button", { name: day }));
  const input = within(picker).getByRole("textbox", { name: /time/i });
  const submit = within(picker).getByRole("button", { name: "Schedule" });
  return { user, input, submit, picker, onSchedule };
}

it.each([
  ["1620", "h23", "16:20"],
  ["16:20", "h12", "4:20 PM"],
  ["4:20 pm", "h23", "16:20"],
] as const)(
  "schedules typed %s in the recipient zone using %s",
  async (text, hourCycle, display) => {
    const before = clockPreference();
    try {
      setClockPreference({ hourCycle });
      const { user, input, submit, picker, onSchedule } = await typedPicker(
        "2026-06-10T12:00Z",
        /June 12/,
      );
      await user.click(input);
      await user.keyboard(text);
      await user.tab();
      expect(input).toHaveValue(display);
      const instant = new Date("2026-06-12T20:20Z");
      for (const [label, timeZone] of [
        ["Recipient", "America/New_York"],
        ["Your time", Intl.DateTimeFormat().resolvedOptions().timeZone],
      ] as const) {
        expect(
          within(picker).getByText(label).nextElementSibling,
        ).toHaveTextContent(
          instant.toLocaleString([], {
            hourCycle,
            timeZone,
            month: "short",
            weekday: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
            timeZoneName: "shortOffset",
          }),
        );
      }
      await user.click(submit);
      expect(onSchedule).toHaveBeenCalledWith(instant.getTime() / 1000);
    } finally {
      cleanup();
      setClockPreference(before);
    }
  },
);

it("blocks partial, invalid and skipped times even after a valid edit", async () => {
  const { input, submit, onSchedule } = await typedPicker(
    "2027-03-10T12:00Z",
    /March 14/,
  );
  fireEvent.change(input, { target: { value: "1620" } });
  expect(submit).toBeEnabled();
  for (const value of [
    "",
    "162",
    "16:2",
    "2400",
    "1260",
    "13:20 pm",
    "4:20 p",
    "0220",
  ]) {
    fireEvent.change(input, { target: { value } });
    fireEvent.blur(input);
    expect(submit).toBeDisabled();
    const form = submit.closest("form");
    if (!form) throw new Error("Missing schedule form");
    fireEvent.submit(form);
    expect(onSchedule).not.toHaveBeenCalled();
  }
});

it("requires an explicit offset for a repeated typed minute", async () => {
  const { user, input, submit, onSchedule } = await typedPicker(
    "2027-11-03T12:00Z",
    /November 7/,
  );
  fireEvent.change(input, { target: { value: "0120" } });
  expect(submit).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Choose time" }));
  const options = await screen.findAllByRole("menuitemradio", { name: /1:20/ });
  expect(options).toHaveLength(2);
  await user.click(screen.getByRole("menuitemradio", { name: /1:20.*GMT-5/ }));
  await user.click(submit);
  expect(onSchedule).toHaveBeenCalledWith(
    Date.parse("2027-11-07T06:20Z") / 1000,
  );
});

it("rechecks a skipped minute when the date changes", async () => {
  const { user, input, picker, submit, onSchedule } = await typedPicker(
    "2027-03-10T12:00Z",
    /March 14/,
  );
  fireEvent.change(input, { target: { value: "0220" } });
  expect(input).toHaveAccessibleDescription(/skipped/);
  await user.click(within(picker).getByRole("button", { name: /March 15/ }));
  await user.click(submit);
  expect(onSchedule).toHaveBeenCalledWith(
    Date.parse("2027-03-15T06:20Z") / 1000,
  );
});

it("keeps the draft day when changing zones across midnight after a skipped time", async () => {
  const { user, input, picker, submit, onSchedule } = await typedPicker(
    "2027-03-10T12:00Z",
    /March 14/,
  );
  fireEvent.change(input, { target: { value: "2320" } });
  fireEvent.change(input, { target: { value: "0220" } });
  expect(submit).toBeDisabled();
  await user.click(within(picker).getByRole("combobox"));
  await user.type(
    await screen.findByRole("combobox", { name: "Search" }),
    "Tokyo",
  );
  await user.click(await screen.findByRole("option", { name: /Asia\/Tokyo/ }));
  await user.click(submit);
  expect(onSchedule).toHaveBeenCalledWith(
    Date.parse("2027-03-13T17:20Z") / 1000,
  );
});

it("shows the draft month when changing zones across a month boundary", async () => {
  const { user, input, picker, submit, onSchedule } = await typedPicker(
    "2027-07-25T12:00Z",
    /July 31/,
  );
  fireEvent.change(input, { target: { value: "2320" } });
  fireEvent.change(input, { target: { value: "02:" } });
  await user.click(within(picker).getByRole("combobox"));
  await user.type(
    await screen.findByRole("combobox", { name: "Search" }),
    "Tokyo",
  );
  await user.click(await screen.findByRole("option", { name: /Asia\/Tokyo/ }));
  expect(submit).toBeDisabled();
  expect(within(picker).getByText("July 2027")).toBeVisible();
  fireEvent.change(input, { target: { value: "0220" } });
  await user.click(submit);
  expect(onSchedule).toHaveBeenCalledWith(
    Date.parse("2027-07-30T17:20Z") / 1000,
  );
});

it("resolves a repeated minute after a zone change", async () => {
  const { user, input, picker, submit, onSchedule } = await typedPicker(
    "2027-11-03T12:00Z",
    /November 7/,
  );
  fireEvent.change(input, { target: { value: "0120" } });
  await user.click(within(picker).getByRole("combobox"));
  await user.type(
    await screen.findByRole("combobox", { name: "Search" }),
    "Tokyo",
  );
  await user.click(await screen.findByRole("option", { name: /Asia\/Tokyo/ }));
  await user.click(submit);
  expect(onSchedule).toHaveBeenCalledWith(
    Date.parse("2027-11-06T16:20Z") / 1000,
  );
});

it.each([2, 18, 19, 20, 21, undefined])(
  "bounds channel profile reads for %s other members",
  async (count) => {
    const user = atWednesday();
    const peers = Array.from({ length: count ?? 0 }, (_, i) => `member${i}`);
    const channel = {
      id: "c1",
      channelType: "stream",
      members: count ? ["me", ...peers] : undefined,
    };
    const profiles = new Map(
      peers.slice(0, -1).map((id, i) => [
        id,
        {
          name: id,
          tz:
            i === 0
              ? "America/New_York"
              : i === 1
                ? "US/Eastern"
                : i === 3
                  ? "Europe/Paris"
                  : "Asia/Tokyo",
        },
      ]),
    );
    const reads: string[] = [];
    let inventory = { identities: [{ pubkey: "member3" }], pending: true };
    let settled = true;
    const rosterChanges = new Set<() => void>();
    const changes = new Set<() => void>();
    const channelSession = {
      ...session,
      agentChoices: {
        snapshot: () => inventory,
        retain: noop,
        subscribe: (f: () => void) => {
          changes.add(f);
          return () => changes.delete(f);
        },
      },
      viewer: "me",
      channels: {
        ...session.channels,
        list: () => ({ channels: [channel] }),
        membership: () => ({ status: settled ? "settled" : "transition" }),
        subscribeList: (notify: () => void) => {
          rosterChanges.add(notify);
          return () => rosterChanges.delete(notify);
        },
      },
      profiles: {
        ...session.profiles,
        snapshot: () => profiles,
        ensure: async (keys: string[]) => {
          reads.push(...keys);
        },
      },
    } as unknown as RelaySession;
    render(<Schedule scheduled={scheduler()} session={channelSession} />);
    await user.click(screen.getByRole("button", { name: "Schedule send" }));
    await user.click(
      await screen.findByRole("menuitem", { name: /Pick date/ }),
    );
    const picker = await screen.findByRole("dialog", { name: "Schedule send" });
    if (count === 18 || count === 19) {
      expect(picker).toHaveTextContent(/may include agents/i);
      const focused =
        count === 18
          ? within(picker).getByRole("combobox")
          : within(picker).getByRole("region", { name: "Local times" });
      act(() => focused.focus());
      act(() => {
        settled = false;
        for (const notify of rosterChanges) notify();
      });
      if (count === 18) expect(focused).toHaveFocus();
      else
        expect(
          within(picker).getByRole("status", { name: "Send times" }),
        ).toHaveFocus();
      expect(reads).toHaveLength(count);
      return;
    }
    await user.click(within(picker).getByRole("button", { name: /June 12/ }));
    const input = within(picker).getByRole("textbox", { name: /time/i });
    fireEvent.change(input, { target: { value: "1620" } });
    if (!count || count > 20) {
      expect(picker).toHaveTextContent(
        count ? /too many/i : /membership unavailable/i,
      );
      expect(reads).toHaveLength(0);
      return;
    }
    expect(picker).toHaveTextContent(/some.*unavailable/i);
    expect(reads).toHaveLength(count);
    if (count === 2) {
      expect(within(picker).getByRole("combobox")).toHaveTextContent(
        Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll("_", " "),
      );
      expect(picker).toHaveTextContent("America/New York");
      expect(
        within(picker).queryByRole("region", { name: "Local times" }),
      ).toBeNull();
      return;
    }
    const panel = within(picker).getByRole("region", { name: "Local times" });
    for (const zone of ["America/New_York", "Asia/Tokyo"]) {
      const stamp = new Date(2026, 5, 12, 16, 20);
      expect(
        within(panel).getByText(zone.replaceAll("_", " ")).nextElementSibling,
      ).toHaveTextContent(
        stamp.toLocaleString([], {
          timeZone: zone,
          weekday: "short",
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
          timeZoneName: "shortOffset",
        }),
      );
    }
    panel.focus();
    act(() => {
      inventory = {
        identities: peers.slice(2).map((pubkey) => ({ pubkey })),
        pending: false,
      };
      for (const notify of changes) notify();
    });
    await waitFor(() =>
      expect(
        within(picker).getByRole("status", { name: "Send times" }),
      ).toHaveFocus(),
    );
    expect(
      within(picker).queryByRole("region", { name: "Local times" }),
    ).toBeNull();
    expect(picker).toHaveTextContent("America/New York");
    expect(reads).toHaveLength(count);
  },
);

it("shows channel zones when rescheduling from the Scheduled page", async () => {
  const user = userEvent.setup();
  const pending = row({});
  const channels = {
    channels: [
      {
        id: "c1",
        name: "design",
        channelType: "stream",
        members: ["me", "a", "b"],
      },
    ],
  };
  const people = new Map([
    ["a", { name: "A", tz: "America/New_York" }],
    ["b", { name: "B", tz: "Europe/Paris" }],
  ]);
  const community = {
    ...session,
    viewer: "me",
    channels: { ...session.channels, list: () => channels },
    profiles: { ...session.profiles, snapshot: () => people },
  } as unknown as RelaySession;
  render(
    <ScheduledMessages
      session={community}
      showPlace
      items={[pending]}
      scheduled={scheduler([pending])}
      unavailable={false}
      loading={false}
      empty="Nothing yet"
      notify={() => {}}
      edit={() => {}}
    />,
  );
  await rowAction(user, "Change time…");
  const times = await screen.findByRole("region", { name: "Local times" });
  expect(within(times).getByText("America/New York")).toBeVisible();
  expect(within(times).getByText("Europe/Paris")).toBeVisible();
});

it("does not use a prior roster or reinterpret a skipped minute after a directory reset", async () => {
  const user = atWednesday();
  vi.setSystemTime(new Date("2027-03-10T12:00Z"));
  const peers = Array.from({ length: 11 }, (_, i) => `member${i}`);
  const profiles = new Map(
    peers.map((id) => [id, { name: id, tz: "America/New_York" }]),
  );
  let channel = {
    id: "c1",
    channelType: "stream",
    members: ["me", ...peers],
    cached: false,
  };
  let status = "transition";
  let generation = 0;
  const listeners = new Set<() => void>();
  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }
  const publish = () =>
    act(() => {
      for (const notify of listeners) notify();
    });
  const reads: string[] = [];
  const community = {
    ...session,
    viewer: "me",
    channels: {
      ...session.channels,
      subscribeList: subscribe,
      list: () => ({ channels: [channel] }),
      membership: () => ({ status }),
    },
    profiles: {
      ...session.profiles,
      subscribe,
      generation: () => generation,
      snapshot: () => profiles,
      ensure: async (ids: string[]) => {
        reads.push(...ids);
      },
    },
  } as unknown as RelaySession;
  render(<Schedule scheduled={scheduler()} session={community} />);
  await user.click(screen.getByRole("button", { name: "Schedule send" }));
  await user.click(await screen.findByRole("menuitem", { name: /Pick date/ }));
  const picker = await screen.findByRole("dialog", { name: "Schedule send" });
  expect(reads).toHaveLength(0);
  expect(within(picker).queryByRole("combobox")).toBeNull();
  status = "settled";
  channel = { ...channel, cached: true };
  publish();
  expect(reads).toHaveLength(0);
  channel = { ...channel, cached: false };
  publish();
  expect(reads).toHaveLength(11);
  status = "unknown";
  publish();
  expect(within(picker).queryByRole("combobox")).toBeNull();
  status = "settled";
  publish();
  const zone = await within(picker).findByRole("combobox");
  await user.click(zone);
  await user.type(
    await screen.findByRole("combobox", { name: "Search" }),
    "New York",
  );
  await user.click(
    await screen.findByRole("option", { name: /America\/New York/ }),
  );
  await user.click(within(picker).getByRole("button", { name: /March 14/ }));
  const input = within(picker).getByRole("textbox", { name: /time/i });
  fireEvent.change(input, { target: { value: "0220" } });
  const submit = within(picker).getByRole("button", { name: "Schedule" });
  expect(submit).toBeDisabled();
  generation++;
  publish();
  expect(reads).toHaveLength(11);
  expect(submit).toBeDisabled();
  expect(within(picker).getByRole("combobox")).toHaveTextContent(
    "America/New York",
  );
  expect(picker).toHaveTextContent(/limit/i);
});

it("keeps a typed minute blocked when a new day skips it", async () => {
  const { user, input, submit, picker } = await typedPicker(
    "2027-03-10T12:00Z",
    /March 13/,
  );
  await user.click(input);
  await user.keyboard("0220");
  await user.click(within(picker).getByRole("button", { name: /March 14/ }));
  expect(submit).toBeDisabled();
  expect(input).toHaveAccessibleDescription(/skipped/);
  await user.click(within(picker).getByRole("button", { name: /March 15/ }));
  expect(submit).toBeEnabled();
});

async function dmRosterPicker(settled: boolean) {
  const user = atWednesday();
  const dm = dmSession("Pacific/Honolulu");
  const listeners = new Set<() => void>();
  const community = {
    ...dm,
    channels: {
      ...dm.channels,
      subscribeList: (notify: () => void) => {
        listeners.add(notify);
        return () => listeners.delete(notify);
      },
      membership: () => ({ status: settled ? "settled" : "transition" }),
    },
  } as unknown as RelaySession;
  render(<Schedule scheduled={scheduler()} session={community} />);
  await user.click(screen.getByRole("button", { name: "Schedule send" }));
  await user.click(await screen.findByRole("menuitem", { name: /Pick date/ }));
  const picker = await screen.findByRole("dialog", { name: "Schedule send" });
  const update = (next: boolean) =>
    act(() => {
      settled = next;
      for (const notify of listeners) notify();
    });
  return { user, picker, update };
}

it("keeps a DM zone search open across a membership handoff", async () => {
  const { user, picker, update } = await dmRosterPicker(true);
  const zone = await within(picker).findByRole("combobox");
  zone.focus();
  await user.keyboard("{Enter}");
  const search = await screen.findByRole("combobox", { name: "Search" });
  await user.type(search, "Tokyo");
  for (const settled of [false, true]) {
    update(settled);
    expect(search).toHaveFocus();
    expect(search).toHaveValue("Tokyo");
    expect(zone).toHaveTextContent("Pacific/Honolulu");
  }
  await user.keyboard("{Enter}");
  expect(zone).toHaveTextContent("Asia/Tokyo");
});

it("keeps a local draft in the device zone as a DM roster settles", async () => {
  const { user, picker, update } = await dmRosterPicker(false);
  await user.click(within(picker).getByRole("button", { name: /June 10/ }));
  const input = within(picker).getByRole("textbox", { name: /time/i });
  fireEvent.change(input, { target: { value: "0920" } });
  const submit = within(picker).getByRole("button", { name: "Schedule" });
  expect(submit).toBeDisabled();
  update(true);
  expect(await within(picker).findByRole("combobox")).toHaveTextContent(
    Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll("_", " "),
  );
  expect(submit).toBeDisabled();
});

it("does not move a typed time to tomorrow when today has no quarter-hour left", async () => {
  const { user, input, picker, submit } = await typedPicker(
    "2027-03-11T04:52Z",
    /March 11/,
  );
  await user.click(input);
  await user.keyboard("1220");
  await user.click(within(picker).getByRole("button", { name: /March 10/ }));
  expect(submit).toBeDisabled();
  expect(input).toHaveAccessibleDescription(/window/);
  await user.click(within(picker).getByRole("button", { name: /March 11/ }));
  expect(submit).toBeEnabled();
});
