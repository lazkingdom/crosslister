const $ = (id) => document.getElementById(id);

async function load() {
  const cfg = await chrome.storage.local.get({ appUrl: "https://crosslister-production-f1126be0.up.railway.app", token: "", enabled: true, vintedDomain: "www.vinted.com", logs: [] });
  $("appUrl").value = cfg.appUrl;
  $("token").value = cfg.token;
  $("enabled").checked = cfg.enabled;
  $("vintedDomain").value = cfg.vintedDomain;
  $("logs").textContent = cfg.logs.join("\n") || "No activity yet.";
  await test();
}

async function test() {
  const { appUrl, token } = await chrome.storage.local.get(["appUrl", "token"]);
  if (!token) {
    $("badge").textContent = "not set up";
    $("status").textContent = "Paste a token from Crosslister → Connections.";
    return;
  }
  try {
    const res = await fetch(`${appUrl.replace(/\/$/, "")}/api/extension/me`, { headers: { Authorization: `Bearer ${token}` } });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || res.status);
    $("badge").textContent = "connected";
    $("status").textContent = `Signed in as ${json.email}. ${json.pendingTasks} task(s) waiting.`;
  } catch (e) {
    $("badge").textContent = "error";
    $("status").textContent = `Can't reach Crosslister: ${e.message}`;
  }
}

$("save").onclick = async () => {
  await chrome.storage.local.set({
    appUrl: $("appUrl").value.trim().replace(/\/$/, ""),
    token: $("token").value.trim(),
    enabled: $("enabled").checked,
    vintedDomain: $("vintedDomain").value,
  });
  await test();
};

$("poll").onclick = async () => {
  await chrome.runtime.sendMessage({ kind: "cl-poll-now" });
  setTimeout(load, 1500);
};

load();
