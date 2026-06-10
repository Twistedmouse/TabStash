// ── State ──────────────────────────────────────────────
let pendingTabs = [];
let pendingGroups = {};

// Edge/Chrome both use -1 as the "no group" sentinel.
// Don't rely on chrome.tabGroups.TAB_GROUP_ID_NONE — it can be undefined in popup context.
const NO_GROUP = -1;

// ── On Load ────────────────────────────────────────────
document.addEventListener("DOMContentLoaded", async () => {
  await updateTabCount();
  await renderSessions();
});

// ── Tab Count Badge ─────────────────────────────────────
async function updateTabCount() {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const stashable = tabs.filter(t => !t.active && !t.pinned);
  const badge = document.getElementById("tab-count");
  badge.textContent = stashable.length === 0
    ? "no tabs to stash"
    : `${stashable.length} tab${stashable.length !== 1 ? "s" : ""}`;
}

// ── Collect group info for a set of tabs ────────────────
async function collectGroupInfo(tabs) {
  const groups = {};
  const groupIds = [...new Set(
    tabs.map(t => t.groupId).filter(id => id != null && id !== NO_GROUP)
  )];
  for (const gid of groupIds) {
    try {
      const g = await chrome.tabGroups.get(gid);
      groups[String(gid)] = {
        title: g.title || "",
        color: g.color || "grey",
        collapsed: g.collapsed || false
      };
    } catch (e) {
      console.warn("Could not read group", gid, e);
    }
  }
  return groups;
}

function isGrouped(tab) {
  return tab.groupId != null && tab.groupId !== NO_GROUP;
}

// ── Stash Button Click ───────────────────────────────────
document.getElementById("stash-btn").addEventListener("click", async () => {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  pendingTabs = tabs.filter(t => !t.active && !t.pinned);

  if (pendingTabs.length === 0) {
    showToast("No tabs to stash (pinned & active tabs are kept)");
    return;
  }

  pendingGroups = await collectGroupInfo(pendingTabs);
  console.log("Groups found:", pendingGroups, "Tab groupIds:", pendingTabs.map(t => t.groupId));

  document.getElementById("modal-count").textContent = pendingTabs.length;
  const defaultName = `Session – ${new Date().toLocaleString("en-AU", {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"
  })}`;
  const input = document.getElementById("session-name-input");
  input.value = defaultName;
  document.getElementById("name-modal").classList.add("open");
  setTimeout(() => { input.select(); }, 50);
});

document.getElementById("cancel-stash").addEventListener("click", () => {
  document.getElementById("name-modal").classList.remove("open");
  pendingTabs = [];
  pendingGroups = {};
});

document.getElementById("session-name-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") document.getElementById("confirm-stash").click();
  if (e.key === "Escape") document.getElementById("cancel-stash").click();
});

document.getElementById("confirm-stash").addEventListener("click", async () => {
  const name = document.getElementById("session-name-input").value.trim() ||
    `Session – ${new Date().toLocaleString("en-AU", { month: "short", day: "numeric" })}`;

  const session = {
    id: Date.now().toString(),
    name,
    groups: pendingGroups,
    tabs: pendingTabs.map(t => ({
      url: t.url,
      title: t.title || t.url,
      favicon: t.favIconUrl || "",
      groupId: isGrouped(t) ? String(t.groupId) : null
    })),
    createdAt: Date.now()
  };

  const result = await chrome.storage.local.get("sessions");
  const sessions = result.sessions || [];
  sessions.unshift(session);
  await chrome.storage.local.set({ sessions });

  await chrome.tabs.remove(pendingTabs.map(t => t.id));

  document.getElementById("name-modal").classList.remove("open");
  pendingTabs = [];
  pendingGroups = {};

  await updateTabCount();
  await renderSessions();
  showToast(`✓ Stashed ${session.tabs.length} tabs`);
});

// ── Render Sessions ─────────────────────────────────────
async function renderSessions() {
  const result = await chrome.storage.local.get("sessions");
  const sessions = result.sessions || [];
  const container = document.getElementById("sessions-list");
  const clearBtn = document.getElementById("clear-all-btn");

  clearBtn.style.display = sessions.length > 0 ? "block" : "none";

  if (sessions.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">📭</div>
        <p>No sessions yet.<br>Hit <strong>Stash All Tabs</strong> to save your open tabs and free up memory.</p>
      </div>`;
    return;
  }

  container.innerHTML = "";
  sessions.forEach(session => container.appendChild(buildCard(session)));
}

// ── Group colour map ────────────────────────────────────
const GROUP_COLORS = {
  grey: "#5f6368", blue: "#1a73e8", red: "#d93025", yellow: "#f9ab00",
  green: "#1e8e3e", pink: "#e52592", purple: "#8430ce", cyan: "#007b83",
  orange: "#fa903e"
};
function groupColor(c) { return GROUP_COLORS[c] || "#5f6368"; }

// ── Build session card ───────────────────────────────────
function buildCard(session) {
  const card = document.createElement("div");
  card.className = "session-card";
  card.dataset.id = session.id;

  const age = timeAgo(session.createdAt);
  const tabWord = session.tabs.length === 1 ? "tab" : "tabs";
  const groups = session.groups || {};
  const groupCount = Object.keys(groups).length;

  // Build preview HTML grouping tabs visually
  const grouped = {};
  const ungrouped = [];
  for (const t of session.tabs.slice(0, 40)) {
    if (t.groupId && groups[t.groupId]) {
      if (!grouped[t.groupId]) grouped[t.groupId] = [];
      grouped[t.groupId].push(t);
    } else {
      ungrouped.push(t);
    }
  }

  let previewHTML = "";
  for (const [gid, gtabs] of Object.entries(grouped)) {
    const g = groups[gid];
    const col = groupColor(g.color);
    previewHTML += `
      <div class="group-block">
        <div class="group-label" style="border-left-color:${col};color:${col}">
          <span class="group-dot" style="background:${col}"></span>
          ${escHtml(g.title || "Group")}
          <span class="group-count">${gtabs.length}</span>
        </div>
        ${gtabs.map(tabRowHTML).join("")}
      </div>`;
  }
  ungrouped.forEach(t => { previewHTML += tabRowHTML(t); });

  const moreCount = session.tabs.length > 40 ? session.tabs.length - 40 : 0;
  if (moreCount > 0) previewHTML += `<div class="tab-row"><span class="tab-title" style="color:var(--muted)">+${moreCount} more…</span></div>`;

  const metaExtra = groupCount > 0
    ? `<span class="dot">•</span><span>${groupCount} group${groupCount !== 1 ? "s" : ""}</span>` : "";

  card.innerHTML = `
    <div class="session-top">
      <div class="session-info">
        <div class="session-name">${escHtml(session.name)}</div>
        <div class="session-meta">
          <span>${session.tabs.length} ${tabWord}</span>
          ${metaExtra}
          <span class="dot">•</span>
          <span>${age}</span>
        </div>
      </div>
      <span class="chevron">▼</span>
    </div>
    <div class="tabs-preview">${previewHTML}</div>
    <div class="session-actions">
      <button class="btn-restore" data-id="${session.id}">↩ Restore</button>
      <button class="btn-restore-new" data-id="${session.id}">New Window</button>
      <button class="btn-delete" data-id="${session.id}">Delete</button>
    </div>`;

  card.querySelector(".session-top").addEventListener("click", () => card.classList.toggle("expanded"));
  card.querySelector(".btn-restore").addEventListener("click", async (e) => { e.stopPropagation(); await restoreSession(session.id, false); });
  card.querySelector(".btn-restore-new").addEventListener("click", async (e) => { e.stopPropagation(); await restoreSession(session.id, true); });
  card.querySelector(".btn-delete").addEventListener("click", async (e) => { e.stopPropagation(); await deleteSession(session.id); });

  return card;
}

function tabRowHTML(t) {
  const faviconHTML = t.favicon
    ? `<img class="tab-favicon" src="${escHtml(t.favicon)}" onerror="this.style.display='none'" alt="" />`
    : `<div class="tab-favicon-placeholder">🔗</div>`;
  return `<div class="tab-row">${faviconHTML}<span class="tab-title">${escHtml(t.title)}</span></div>`;
}

// ── Restore ─────────────────────────────────────────────
async function restoreSession(id, newWindow) {
  const result = await chrome.storage.local.get("sessions");
  const sessions = result.sessions || [];
  const session = sessions.find(s => s.id === id);
  if (!session) return;

  const groups = session.groups || {};
  const groupIdMap = {}; // old groupId string -> new chrome groupId number

  let windowId;
  const createdTabs = []; // { tab, originalGroupId }

  if (newWindow) {
    const firstUrl = session.tabs[0]?.url || "about:newtab";
    const win = await chrome.windows.create({ url: firstUrl });
    windowId = win.id;
    // The window creates the first tab automatically; query it
    const winTabs = await chrome.tabs.query({ windowId });
    createdTabs.push({ tab: winTabs[0], originalGroupId: session.tabs[0]?.groupId });
    // Remaining tabs
    for (const t of session.tabs.slice(1)) {
      const newTab = await chrome.tabs.create({ url: t.url, active: false, windowId });
      createdTabs.push({ tab: newTab, originalGroupId: t.groupId });
    }
  } else {
    const [current] = await chrome.tabs.query({ active: true, currentWindow: true });
    windowId = current.windowId;
    for (const t of session.tabs) {
      const newTab = await chrome.tabs.create({ url: t.url, active: false, windowId });
      createdTabs.push({ tab: newTab, originalGroupId: t.groupId });
    }
  }

  // Re-create groups
  for (const { tab, originalGroupId } of createdTabs) {
    if (!originalGroupId || !groups[originalGroupId]) continue;

    if (groupIdMap[originalGroupId] !== undefined) {
      // Add to existing new group
      await chrome.tabs.group({ tabIds: [tab.id], groupId: groupIdMap[originalGroupId] });
    } else {
      // Create a new group
      const newGroupId = await chrome.tabs.group({ tabIds: [tab.id], createProperties: { windowId } });
      groupIdMap[originalGroupId] = newGroupId;
      const g = groups[originalGroupId];
      await chrome.tabGroups.update(newGroupId, {
        title: g.title || "",
        color: g.color || "grey",
        collapsed: g.collapsed || false
      });
    }
  }

  const updated = sessions.filter(s => s.id !== id);
  await chrome.storage.local.set({ sessions: updated });
  await renderSessions();
  showToast(`✓ Restored ${session.tabs.length} tabs`);
}

// ── Delete ──────────────────────────────────────────────
async function deleteSession(id) {
  const result = await chrome.storage.local.get("sessions");
  const sessions = (result.sessions || []).filter(s => s.id !== id);
  await chrome.storage.local.set({ sessions });
  await renderSessions();
  showToast("Session deleted");
}

document.getElementById("clear-all-btn").addEventListener("click", async () => {
  if (!confirm("Delete all saved sessions? This can't be undone.")) return;
  await chrome.storage.local.set({ sessions: [] });
  await renderSessions();
  showToast("All sessions cleared");
});

// ── Toast ─────────────────────────────────────────────
function showToast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 2200);
}

// ── Helpers ──────────────────────────────────────────────
function escHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function timeAgo(ts) {
  const diff = Date.now() - ts;
  const m = Math.floor(diff / 60000);
  const h = Math.floor(diff / 3600000);
  const d = Math.floor(diff / 86400000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  if (h < 24) return `${h}h ago`;
  return `${d}d ago`;
}
