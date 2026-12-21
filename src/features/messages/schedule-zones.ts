import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { profileTimeZone, sameTimeZone } from "../profiles/local-time";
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
  const scope =
    !channel && conversation ? unknown : audience(channel, session?.viewer);
  const roster = typeof scope === "object" ? scope : undefined;
  const profiles = roster ? session?.profiles : undefined;
  const generation = useProfileGeneration(profiles);
  const snapshot = useSyncExternalStore(
    profiles?.subscribe ?? noSubscription,
    () => profiles?.snapshot(),
  );
  const agents = roster?.direct ? session?.agentChoices : undefined;
  const inventory = useSyncExternalStore(
    agents?.subscribe ?? noSubscription,
    () => agents?.snapshot(),
  );
  useEffect(() => agents?.retain(), [agents]);
  useEffect(() => {
    if (inventory?.pending) agents?.ensure();
  }, [agents, inventory]);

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
  if (done && result?.limited) return { note: tooMany };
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
    else if (!zones.some((other) => sameTimeZone(other, zone)))
      zones.push(zone);
  }
  if (roster.direct) {
    const id = roster.keys[0];
    const profile = id ? snapshot?.get(id) : undefined;
    if (
      profile?.isAgent ||
      profile?.ownerPubkey ||
      inventory?.identities.some((item) => item.pubkey === id)
    )
      return {};
    if (inventory?.pending || (!done && !zones.length))
      return { loading: true };
  }
  return {
    zones,
    direct: roster.direct,
    note:
      !roster.direct && missing
        ? "Some members’ time zones are unavailable."
        : undefined,
  };
}
