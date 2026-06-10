const NO_GROUP = -1;

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "stash-all") return;

  const tabs = await chrome.tabs.query({ currentWindow: true });
  const toStash = tabs.filter(t => !t.active && !t.pinned);
  if (toStash.length === 0) return;

  const groups = {};
  const groupIds = [...new Set(
    toStash.map(t => t.groupId).filter(id => id != null && id !== NO_GROUP)
  )];
  for (const gid of groupIds) {
    try {
      const g = await chrome.tabGroups.get(gid);
      groups[String(gid)] = { title: g.title || "", color: g.color || "grey", collapsed: g.collapsed || false };
    } catch (e) {}
  }

  const session = {
    id: Date.now().toString(),
    name: `Session – ${new Date().toLocaleString("en-AU", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`,
    groups,
    tabs: toStash.map(t => ({
      url: t.url,
      title: t.title,
      favicon: t.favIconUrl || "",
      groupId: (t.groupId != null && t.groupId !== NO_GROUP) ? String(t.groupId) : null
    })),
    createdAt: Date.now()
  };

  const result = await chrome.storage.local.get("sessions");
  const sessions = result.sessions || [];
  sessions.unshift(session);
  await chrome.storage.local.set({ sessions });
  await chrome.tabs.remove(toStash.map(t => t.id));
});
