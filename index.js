import express from "express";
import http from "http";
import fs from "fs";
import { FBClient } from "fb-messenger-e2ee";
import fcaPkg from "@vangbanlanhat/fca-unofficial";

const app = express();
const server = http.createServer(app);

app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

// ================= State =================
let isRunning = false;
let currentClient = null;
let stopRequested = false;
let runId = 0;

// ================= Live Log (SSE) =================
const logClients = new Set();

function broadcastLog(type, message) {
  const time = new Date().toLocaleTimeString();
  const data = JSON.stringify({ time, type, message });
  console.log(`[${String(type).toUpperCase()}] ${message}`);
  for (const client of logClients) {
    try {
      client.write(`data: ${data}\n\n`);
    } catch (_) {}
  }
}

setInterval(() => {
  for (const client of logClients) {
    try {
      client.write(`: keepalive\n\n`);
    } catch (_) {}
  }
}, 30000);

// ================= Helpers =================
const sleep = (seconds) => new Promise((r) => setTimeout(r, seconds * 1000));

function closeClientSafe(client) {
  if (!client) return;
  try {
    if (typeof client.close === "function") client.close();
    else if (typeof client.disconnect === "function") client.disconnect();
  } catch (_) {}
}

function rawCookieToAppState(cookieInput) {
  if (Array.isArray(cookieInput)) return cookieInput;
  const raw = String(cookieInput || "").trim();
  if (!raw) return [];

  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && Array.isArray(parsed.appState)) return parsed.appState;
  } catch (_) {}

  return raw
    .split(";")
    .map((c) => c.trim())
    .filter(Boolean)
    .map((pair) => {
      const idx = pair.indexOf("=");
      if (idx === -1) return null;
      const key = pair.slice(0, idx).trim();
      const value = pair.slice(idx + 1).trim();
      if (!key) return null;
      return {
        key,
        value,
        domain: ".facebook.com",
        path: "/",
        hostOnly: false,
        secure: true,
        httpOnly: key !== "c_user",
        sameSite: "none",
        creation: new Date().toISOString(),
        lastAccessed: new Date().toISOString(),
      };
    })
    .filter(Boolean);
}

// ================= FCA Bootstrap =================
const fcaLoginFn =
  typeof fcaPkg === "function" ? fcaPkg : fcaPkg.login || fcaPkg.default;

function loginFca(appStateArg) {
  return new Promise((resolve, reject) => {
    if (typeof fcaLoginFn !== "function") {
      return reject(
        new Error("FCA login function not found in @vangbanlanhat/fca-unofficial")
      );
    }

    let appState = appStateArg;
    if (!appState) {
      try {
        appState = JSON.parse(fs.readFileSync("./appstate.json", "utf-8"));
      } catch (_) {
        return reject(new Error("appState missing and appstate.json not readable"));
      }
    }

    const timeout = setTimeout(
      () => reject(new Error("FCA login timed out after 60s")),
      60000
    );

    try {
      fcaLoginFn({ appState }, {}, (err, api) => {
        clearTimeout(timeout);
        if (err) return reject(err);
        resolve(api);
      });
    } catch (e) {
      clearTimeout(timeout);
      reject(e);
    }
  });
}

// ================= SSE Log Endpoint =================
app.get("/api/logs", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  res.write(
    `data: ${JSON.stringify({
      time: new Date().toLocaleTimeString(),
      type: "info",
      message: "🔌 Log stream connected",
    })}\n\n`
  );

  logClients.add(res);
  req.on("close", () => logClients.delete(res));
});

// ================= Dashboard =================
app.get("/", (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="hi">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>💖 FB Messenger E2EE Bot</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: 'Segoe UI', system-ui, sans-serif;
      background: linear-gradient(135deg, #fff0f6 0%, #ffe4ef 50%, #fff5fa 100%);
      color: #4a4a4a;
      padding: 20px;
      margin: 0;
      min-height: 100vh;
    }
    .container {
      max-width: 720px;
      margin: 0 auto;
      background: #ffffff;
      padding: 26px;
      border-radius: 16px;
      box-shadow: 0 8px 30px rgba(255, 105, 180, 0.18);
      border: 2px solid #ffd6e8;
    }
    h2 {
      text-align: center;
      color: #e91e63;
      margin: 0 0 22px 0;
      font-size: 22px;
      letter-spacing: 0.3px;
    }
    label {
      font-weight: 600;
      margin-top: 16px;
      display: block;
      color: #c2185b;
      font-size: 14px;
    }
    input, textarea {
      width: 100%;
      padding: 10px 12px;
      margin-top: 6px;
      border-radius: 8px;
      border: 1.5px solid #ffd6e8;
      background: #fff9fc;
      color: #4a4a4a;
      font-size: 14px;
      transition: all 0.2s;
      font-family: inherit;
    }
    input:focus, textarea:focus {
      outline: none;
      border-color: #ff69b4;
      background: #fff;
      box-shadow: 0 0 0 3px rgba(255, 105, 180, 0.12);
    }
    textarea { height: 100px; resize: vertical; }
    .file-upload {
      display: inline-block;
      padding: 9px 16px;
      background: #fff0f6;
      color: #e91e63;
      border: 1.5px dashed #ff69b4;
      border-radius: 8px;
      cursor: pointer;
      font-size: 13px;
      margin-top: 8px;
      transition: all 0.2s;
      font-weight: 600;
    }
    .file-upload:hover { background: #ffe4ef; border-color: #e91e63; }
    .file-upload input[type="file"] { display: none; }
    .helper-text { font-size: 11.5px; color: #b090a5; margin-top: 5px; }
    .btn-group { display: flex; gap: 10px; margin-top: 26px; }
    button {
      flex: 1;
      padding: 13px;
      border: none;
      border-radius: 8px;
      font-weight: 700;
      cursor: pointer;
      font-size: 15px;
      transition: all 0.2s;
      letter-spacing: 0.3px;
    }
    .btn-start {
      background: linear-gradient(135deg, #ff69b4, #e91e63);
      color: white;
      box-shadow: 0 4px 12px rgba(233, 30, 99, 0.3);
    }
    .btn-start:hover { transform: translateY(-2px); box-shadow: 0 6px 16px rgba(233, 30, 99, 0.4); }
    .btn-stop { background: #ffffff; color: #e91e63; border: 2px solid #e91e63; }
    .btn-stop:hover { background: #fff0f6; }
    .logs-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-top: 22px;
    }
    .connection-status {
      padding: 3px 10px;
      border-radius: 12px;
      font-size: 11px;
      font-weight: 600;
    }
    .status-online { background: #dcfce7; color: #16a34a; }
    .status-offline { background: #fee2e2; color: #dc2626; }
    #logBox {
      margin-top: 10px;
      background: #fff9fc;
      padding: 12px 14px;
      height: 320px;
      overflow-y: auto;
      border-radius: 10px;
      font-family: 'Courier New', monospace;
      font-size: 12.5px;
      border: 1.5px solid #ffd6e8;
      line-height: 1.7;
    }
    .log-entry { padding: 2px 0; border-bottom: 1px dashed #ffeef5; }
    .log-time { color: #ff9ec4; margin-right: 8px; }
    .log-info { color: #5b8def; }
    .log-success { color: #16a34a; font-weight: 700; }
    .log-error { color: #dc2626; font-weight: 700; }
    .log-warn { color: #d97706; font-weight: 600; }
    .log-empty { color: #c4b5c0; font-style: italic; }
  </style>
</head>
<body>
  <div class="container">
    <h2>💖 FB Messenger E2EE Bot</h2>

    <form id="botForm" onsubmit="return false;">
      <label>🍪 Raw Cookie String ya AppState JSON</label>
      <textarea id="appState" placeholder="Paste raw cookie string (c_user=...; xs=...;) ya appstate.json array..."></textarea>

      <label>🎯 Target ID (DM UID ya Group Thread ID)</label>
      <input type="text" id="threadId" placeholder="e.g. 1000123456789 ya 850260014837003">

      <label>✨ Message Prefix (Optional)</label>
      <input type="text" id="prefix" placeholder="e.g. [DevilX] ">

      <label>💌 Messages</label>
      <textarea id="messages" placeholder="Har line par 1 message...">Hello!</textarea>
      <div class="helper-text">Har line = ek message. Ya file upload karein 👇</div>

      <label class="file-upload">
        📁 Upload Messages File (.txt)
        <input type="file" id="msgFile" accept=".txt" onchange="loadFile(event)">
      </label>

      <label>⏱️ Delay (Seconds)</label>
      <input type="number" id="delay" value="30" min="5">

      <div class="btn-group">
        <button type="button" class="btn-start" onclick="startMessaging()">🚀 START MESSAGING</button>
        <button type="button" class="btn-stop" onclick="stopMessaging()">🛑 STOP</button>
      </div>
    </form>

    <div class="logs-header">
      <label style="margin:0;">📊 Live Logs</label>
      <span id="connStatus" class="connection-status status-offline">connecting...</span>
    </div>
    <div id="logBox">
      <div class="log-entry log-empty">Waiting for logs...</div>
    </div>
  </div>

  <script>
    const logBox = document.getElementById('logBox');
    let hasLog = false;

    function escapeHtml(text) {
      const div = document.createElement('div');
      div.textContent = text;
      return div.innerHTML;
    }

    function appendLog(type, message, time) {
      if (!hasLog) { logBox.innerHTML = ''; hasLog = true; }
      const entry = document.createElement('div');
      entry.className = 'log-entry';
      entry.innerHTML =
        '<span class="log-time">[' + (time || new Date().toLocaleTimeString()) + ']</span>' +
        '<span class="log-' + type + '">' + escapeHtml(message) + '</span>';
      logBox.appendChild(entry);
      logBox.scrollTop = logBox.scrollHeight;
    }

    const connStatus = document.getElementById('connStatus');
    let eventSource;

    function connectSSE() {
      eventSource = new EventSource('/api/logs');
      eventSource.onopen = () => {
        connStatus.textContent = '● online';
        connStatus.className = 'connection-status status-online';
      };
      eventSource.onmessage = (e) => {
        try {
          const data = JSON.parse(e.data);
          appendLog(data.type, data.message, data.time);
        } catch (err) {}
      };
      eventSource.onerror = () => {
        connStatus.textContent = 'reconnecting...';
        connStatus.className = 'connection-status status-offline';
        eventSource.close();
        setTimeout(connectSSE, 3000);
      };
    }
    connectSSE();

    function loadFile(event) {
      const file = event.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function (e) {
        document.getElementById('messages').value = e.target.result;
        appendLog('success', '📁 File loaded: ' + file.name);
      };
      reader.onerror = function () {
        appendLog('error', '❌ File read error!');
      };
      reader.readAsText(file);
    }

    async function startMessaging() {
      const appState = document.getElementById('appState').value.trim();
      const threadId = document.getElementById('threadId').value.trim();
      const prefix = document.getElementById('prefix').value;
      const messages = document.getElementById('messages').value
        .trim().split(/\\r?\\n/).filter(m => m.length > 0);
      const delay = parseInt(document.getElementById('delay').value, 10);

      if (!appState) return appendLog('error', '🍪 Cookie string khali hai!');
      if (!threadId) return appendLog('error', '🎯 Target ID khali hai!');
      if (messages.length === 0) return appendLog('error', '💌 Messages khali hain!');
      if (!delay || delay < 5) return appendLog('error', '⏱️ Delay kam se kam 5 seconds hona chahiye!');

      appendLog('info', '🚀 Start request bheji ja rahi hai...');

      try {
        await fetch('/api/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ appState, threadId, prefix, messages, delay })
        });
      } catch (err) {
        appendLog('error', '❌ Request failed: ' + err.message);
      }
    }

    async function stopMessaging() {
      appendLog('info', '🛑 Stop request bheji ja rahi hai...');
      try {
        await fetch('/api/stop', { method: 'POST' });
      } catch (err) {
        appendLog('error', '❌ Stop failed: ' + err.message);
      }
    }
  </script>
</body>
</html>`);
});

// ================= Start Route =================
app.post("/api/start", async (req, res) => {
  if (isRunning) {
    return res.json({ message: "Bot pehle se chal raha hai!" });
  }

  const { appState, threadId, prefix, messages, delay } = req.body;
  const msgList = Array.isArray(messages) ? messages.filter(Boolean) : [];
  const appStateArray = rawCookieToAppState(appState);

  if (!appStateArray.length) {
    return res.json({ message: "Cookie string invalid ya khali hai!" });
  }
  if (!threadId || !String(threadId).trim()) {
    return res.json({ message: "Target ID required!" });
  }
  if (!msgList.length) {
    return res.json({ message: "Messages required!" });
  }

  res.json({ message: "Start request received." });

  closeClientSafe(currentClient);
  currentClient = null;

  isRunning = true;
  stopRequested = false;
  runId++;
  const thisRunId = runId;

  try {
    fs.writeFileSync("./appstate.json", JSON.stringify(appStateArray, null, 2));
    if (!fs.existsSync("./session.json")) fs.writeFileSync("./session.json", "{}");

    broadcastLog("info", "🔌 Connecting FB Client (FCA bootstrap)...");

    const client = new FBClient({
      appStatePath: "./appstate.json",
      sessionStorePath: "./session.json",
      platform: "facebook",
      loginFca,
    });
    currentClient = client;

    if (typeof client.on === "function") {
      client.on("error", (e) => broadcastLog("error", `Client error: ${e?.message || e}`));
      client.on("e2ee_error", (e) => broadcastLog("error", `Session error: ${e?.message || e}`));
      client.on("e2ee_connected", () => broadcastLog("info", "Session ready."));
    }

    const { userId } = await client.connect();
    broadcastLog("success", `✅ Connected | User ID: ${userId}`);

    await client.connectE2EE("./device-store.json", userId);
    broadcastLog("success", "✅ E2EE session initialized!");

    const rawTarget = String(threadId).trim();
    const candidates = rawTarget.includes("@")
      ? [rawTarget]
      : [rawTarget, `${rawTarget}@msgr`, `${rawTarget}@g.us`];

    let activeTarget = candidates[0];
    let index = 0;

    broadcastLog("info", `🎯 Target candidates: ${candidates.join(" -> ")}`);
    broadcastLog("info", `💌 Total messages: ${msgList.length}, Delay: ${delay}s`);

    while (isRunning && !stopRequested && thisRunId === runId) {
      const msgText = msgList[index];
      const payload = (prefix ? prefix + " " : "") + msgText;

      let sentOk = false;
      let lastErr = null;

      const tryOrder = [activeTarget, ...candidates.filter((t) => t !== activeTarget)];
      for (const target of tryOrder) {
        try {
          broadcastLog("info", `📤 Sending [${index + 1}/${msgList.length}] -> ${target}...`);
          await client.sendMessage({ threadId: target, text: payload });
          activeTarget = target;
          sentOk = true;
          broadcastLog("success", `✅ Sent (${target}): "${payload}"`);
          break;
        } catch (err) {
          lastErr = err;
          broadcastLog("warn", `⚠️ Failed (${target}): ${err?.message || err}`);
        }
      }

      if (!sentOk) {
        broadcastLog("error", `❌ All target formats failed: ${lastErr?.message || "unknown error"}`);
      }

      index = (index + 1) % msgList.length;

      const waitSec = Math.max(5, parseInt(delay, 10) || 30);
      broadcastLog("info", `⏳ Waiting ${waitSec}s for next message...`);
      for (let i = 0; i < waitSec; i++) {
        if (stopRequested || thisRunId !== runId) break;
        await sleep(1);
      }
    }

    if (thisRunId === runId) {
      broadcastLog("info", "🛑 Messaging stopped.");
      closeClientSafe(currentClient);
      currentClient = null;
      isRunning = false;
    }
  } catch (err) {
    broadcastLog("error", `💥 Execution Error: ${err?.message || err}`);
    closeClientSafe(currentClient);
    currentClient = null;
    if (thisRunId === runId) isRunning = false;
  }
});

// ================= Stop Route =================
app.post("/api/stop", (req, res) => {
  if (!isRunning) {
    return res.json({ message: "Bot abhi chalu nahi hai." });
  }
  stopRequested = true;
  isRunning = false;
  runId++;
  closeClientSafe(currentClient);
  currentClient = null;
  broadcastLog("info", "🛑 Stop command received.");
  res.json({ message: "Stopping..." });
});

// ================= Server =================
const PORT = process.env.SERVER_PORT || process.env.PORT || 10000;
const HOST = process.env.HOST || "0.0.0.0";
server.listen(PORT, HOST, () => {
  console.log(`Server live on ${HOST}:${PORT}`);
});
