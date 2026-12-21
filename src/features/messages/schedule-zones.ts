import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { profileTimeZone, canonicalTimeZone } from "../profiles/local-time";
import { useProfileGeneration } from "../relay/react";
import type { RelaySession } from "../relay/session";
import type { ChannelSummary } from "../relay/contracts";

export type Conversation = { session: RelaySession; channelId: string };
const noSubscription = () => () => {};
const limit = 20;
const tooMany = "Too many people in this conversation to check all time zones.";
const unknown = "Membership unavailable. Time zones weren’t checked.";

function audience(
  channel: ChannelSummary | undefined,
  viewer: string | undefined,
) {
  if (
    !channel ||
    channel.channelType === "solo" ||
    channel.channelType === "system"
  )
    return;
  const dm = channel.channelType === "dm";
  if (
    !channel.channelType ||
    channel.cached ||
    channel.pending ||
    channel.readOnly
  )
    return unknown;
  // Only the relay roster (or the authorized other DM participants) is exact.
  // Check length before copying even part of a large channel.
  const members = channel.members;
  if (members && members.length > limit + 1) return tooMany;
  if (members && (!viewer || !members.includes(viewer))) return unknown;
  const others = members
    ? members.filter((id) => id !== viewer)
    : dm
      ? channel.participants
      : undefined;
  if (!others) return unknown;
  if (others.length > limit) return tooMany;
  if (!others.length) return;
  if (
    new Set(others).size !== others.length ||
    others.some((id) => !id || id === viewer)
  )
    return unknown;
  return { keys: others, direct: dm && others.length === 1 };
}

export function useScheduleZones(conversation?: Conversation) {
  const session = conversation?.session;
  const channel = useSyncExternalStore(
    session?.channels.subscribeList ?? noSubscription,
    () =>
      session?.channels
        .list()
        .channels.find((item) => item.id === conversation?.channelId),
  );
  // The roster can still contain the previous authority’s members during a
  // handoff. Observe status separately even when the summary stays identical.
  const settled = useSyncExternalStore(
    session?.channels.subscribeList ?? noSubscription,
    () =>
      !session?.channels.membership ||
      (!!channel &&
        session.channels.membership(channel.id)?.status === "settled"),
  );
  const scope =
    (!channel && conversation) || !settled
      ? unknown
      : audience(channel, session?.viewer);
  const roster = typeof scope === "object" ? scope : undefined;
  const profiles = roster ? session?.profiles : undefined;
  const generation = useProfileGeneration(profiles);
  const snapshot = useSyncExternalStore(
    profiles?.subscribe ?? noSubscription,
    () => profiles?.snapshot(),
  );
  const agents = roster ? session?.agentChoices : undefined;
  const inventory = useSyncExternalStore(
    agents?.subscribe ?? noSubscription,
    () => agents?.snapshot(),
  );
  // Group comparisons can use known directory identities, but must not
  // page the owner's entire agent inventory just to open a picker.
  const directAgents = roster?.direct ? agents : undefined;
  useEffect(() => directAgents?.retain(), [directAgents]);
  useEffect(() => {
    if (inventory?.pending) directAgents?.ensure();
  }, [directAgents, inventory]);

  // Track the cost across roster changes, retries and directory resets. Never
  // query a partial batch if the new roster would exhaust this opening's budget.
  const budget = useRef({
    remaining: limit,
    requests: new Map<string, Promise<void>>(),
  });
  const key = roster ? JSON.stringify([...roster.keys].sort()) : undefined;
  const [result, setResult] = useState<{
    key: string;
    generation: number;
    limited: boolean;
  }>();
  useEffect(() => {
    if (!profiles || !key) return;
    const ids: string[] = JSON.parse(key);
    const { requests } = budget.current;
    const tag = (id: string) => `${generation}:${id}`;
    const fresh = ids.filter((id) => !requests.has(tag(id)));
    if (fresh.length > budget.current.remaining) {
      setResult({ key, generation, limited: true });
      return;
    }
    if (fresh.length) {
      budget.current.remaining -= fresh.length;
      const read = profiles.ensure(fresh).then(
        () => {},
        () => {},
      );
      for (const id of fresh) requests.set(tag(id), read);
    }
    let active = true;
    void Promise.all(ids.map((id) => requests.get(tag(id)))).then(() => {
      if (active) setResult({ key, generation, limited: false });
    });
    return () => {
      active = false;
    };
  }, [profiles, key, generation]);

  if (!roster) return { note: typeof scope === "string" ? scope : undefined };
  const done = result?.key === key && result?.generation === generation;
  if (done && result?.limited)
    return {
      note: "Time zone lookup limit reached. Reopen the picker to refresh.",
    };
  const zones: string[] = [];
  let missing = false;
  for (const id of roster.keys) {
    const profile = snapshot?.get(id);
    if (
      profile?.isAgent ||
      profile?.ownerPubkey ||
      inventory?.identities.some((item) => item.pubkey === id)
    )
      continue;
    const zone = profileTimeZone(profile?.tz);
    if (!zone) missing = true;
    else {
      const name = roster.direct ? zone : canonicalTimeZone(zone);
      if (!zones.includes(name)) zones.push(name);
    }
  }
  if (roster.direct && !missing && !zones.length) return {};
  if (roster.direct && (inventory?.pending || (!done && !zones.length)))
    return { loading: true, note: "Checking the recipient’s time zone…" };
  zones.sort();
  const notes: string[] = [];
  if (missing) {
    if (!done) notes.push("Checking shared time zones…");
    else
      notes.push(
        roster.direct
          ? "No shared time zone available."
          : "Some members’ time zones are unavailable.",
      );
  }
  if (inventory?.pending) notes.push("Shared zones may include agents.");
  return { zones, direct: roster.direct, note: notes.join(" ") || undefined };
}
