import express from "express";
import http from "http";
import fs from "fs";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const login = require("al-fca");

const app = express();
const server = http.createServer(app);

app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

// ================= State =================
let isRunning = false;
let currentApi = null;
let stopRequested = false;
let runId = 0;
const logClients = new Set();

function broadcastLog(type, message) {
  const time = new Date().toLocaleTimeString();
  const data = JSON.stringify({ time, type, message });
  console.log(`[${String(type).toUpperCase()}] ${message}`);
  for (const client of logClients) {
    try { client.write(`data: ${data}\n\n`); } catch (e) {}
  }
}

setInterval(() => {
  for (const client of logClients) {
    try { client.write(`: keepalive\n\n`); } catch (e) {}
  }
}, 30000);

const sleep = (seconds) => new Promise((r) => setTimeout(r, seconds * 1000));

// ================= Raw Cookie → AppState =================
function rawCookieToAppState(cookieString) {
  if (Array.isArray(cookieString)) return cookieString;
  return cookieString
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
        key, value,
        domain: ".facebook.com",
        path: "/",
        hostOnly: false,
        creation: new Date().toISOString(),
        lastAccessed: new Date().toISOString(),
      };
    })
    .filter(Boolean);
}

// ================= SSE Logs =================
app.get("/api/logs", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  res.write(`data: ${JSON.stringify({
    time: new Date().toLocaleTimeString(),
    type: "info",
    message: "🔌 Log stream connected",
  })}\n\n`);

  logClients.add(res);
  req.on("close", () => logClients.delete(res));
});

// ================= Dashboard (White + Pink Theme) =================
app.get("/", (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="hi">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>💖 FB Messenger E2EE Bot</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: 'Segoe UI', system-ui, sans-serif; background: linear-gradient(135deg, #fff0f6 0%, #ffe4ef 50%, #fff5fa 100%); color: #4a4a4a; padding: 20px; margin: 0; min-height: 100vh; }
    .container { max-width: 720px; margin: 0 auto; background: #ffffff; padding: 26px; border-radius: 16px; box-shadow: 0 8px 30px rgba(255, 105, 180, 0.18); border: 2px solid #ffd6e8; }
    h2 { text-align: center; color: #e91e63; margin: 0 0 22px 0; font-size: 22px; }
    label { font-weight: 600; margin-top: 16px; display: block; color: #c2185b; font-size: 14px; }
    input, textarea { width: 100%; padding: 10px 12px; margin-top: 6px; border-radius: 8px; border: 1.5px solid #ffd6e8; background: #fff9fc; color: #4a4a4a; font-size: 14px; font-family: inherit; }
    input:focus, textarea:focus { outline: none; border-color: #ff69b4; background: #fff; box-shadow: 0 0 0 3px rgba(255, 105, 180, 0.12); }
    textarea { height: 100px; resize: vertical; }
    .file-upload { display: inline-block; padding: 9px 16px; background: #fff0f6; color: #e91e63; border: 1.5px dashed #ff69b4; border-radius: 8px; cursor: pointer; font-size: 13px; margin-top: 8px; font-weight: 600; }
    .file-upload:hover { background: #ffe4ef; border-color: #e91e63; }
    .file-upload input[type="file"] { display: none; }
    .helper-text { font-size: 11.5px; color: #b090a5; margin-top: 5px; }
    .btn-group { display: flex; gap: 10px; margin-top: 26px; }
    button { flex: 1; padding: 13px; border: none; border-radius: 8px; font-weight: 700; cursor: pointer; font-size: 15px; }
    .btn-start { background: linear-gradient(135deg, #ff69b4, #e91e63); color: white; box-shadow: 0 4px 12px rgba(233, 30, 99, 0.3); }
    .btn-start:hover { transform: translateY(-2px); }
    .btn-stop { background: #ffffff; color: #e91e63; border: 2px solid #e91e63; }
    .btn-stop:hover { background: #fff0f6; }
    .logs-header { display: flex; justify-content: space-between; align-items: center; margin-top: 22px; }
    .connection-status { padding: 3px 10px; border-radius: 12px; font-size: 11px; font-weight: 600; }
    .status-online { background: #dcfce7; color: #16a34a; }
    .status-offline { background: #fee2e2; color: #dc2626; }
    #logBox { margin-top: 10px; background: #fff9fc; padding: 12px 14px; height: 320px; overflow-y: auto; border-radius: 10px; font-family: 'Courier New', monospace; font-size: 12.5px; border: 1.5px solid #ffd6e8; line-height: 1.7; }
    .log-entry { padding: 2px 0; border-bottom: 1px dashed #ffeef5; }
    .log-time { color: #ff9ec4; margin-right: 8px; }
    .log-info { color: #5b8def; }
    .log-success { color: #16a34a; font-weight: 700; }
    .log-error { color: #dc2626; font-weight: 700; }
    .log-warn { color: #d97706; font-weight: 600; }
  </style>
</head>
<body>
  <div class="container">
    <h2>💖 FB Messenger E2EE Bot</h2>
    <form id="botForm" onsubmit="return false;">
      <label>🍪 Raw Cookie String (c_user=...; xs=...;)</label>
      <textarea id="appState" placeholder="Paste raw cookie string here... e.g. c_user=100000000000000; xs=abc123; datr=xyz; sb=..."></textarea>

      <label>🎯 Target ID (DM ya Group Thread ID)</label>
      <input type="text" id="threadId" placeholder="e.g. 850260014837003">

      <label>✨ Message Prefix (Optional)</label>
      <input type="text" id="prefix" placeholder="e.g. [DevilX] ">

      <label>💌 Messages</label>
      <textarea id="messages" placeholder="Har line par 1 message...">MY PYARI WIFE MY JAAN LOVE YOU MY BACCHA UMMAH UMMMAH💋😊😊💗</textarea>
      <div class="helper-text">Har line = ek message. Ya file upload karein 👇</div>

      <label class="file-upload">📁 Upload Messages File (.txt)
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
    <div id="logBox"></div>
  </div>

  <script>
    const logBox = document.getElementById('logBox');
    let hasLog = false;
    function escapeHtml(text) { const d = document.createElement('div'); d.textContent = text; return d.innerHTML; }
    function appendLog(type, message, time) {
      if (!hasLog) { logBox.innerHTML = ''; hasLog = true; }
      const entry = document.createElement('div');
      entry.className = 'log-entry';
      entry.innerHTML = '<span class="log-time">[' + (time || new Date().toLocaleTimeString()) + ']</span><span class="log-' + type + '">' + escapeHtml(message) + '</span>';
      logBox.appendChild(entry);
      logBox.scrollTop = logBox.scrollHeight;
    }

    const connStatus = document.getElementById('connStatus');
    let eventSource;
    function connectSSE() {
      eventSource = new EventSource('/api/logs');
      eventSource.onopen = () => { connStatus.textContent = '● online'; connStatus.className = 'connection-status status-online'; };
      eventSource.onmessage = (e) => { try { const data = JSON.parse(e.data); appendLog(data.type, data.message, data.time); } catch (err) {} };
      eventSource.onerror = () => { connStatus.textContent = 'reconnecting...'; connStatus.className = 'connection-status status-offline'; eventSource.close(); setTimeout(connectSSE, 3000); };
    }
    connectSSE();

    function loadFile(event) {
      const file = event.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (e) => { document.getElementById('messages').value = e.target.result; appendLog('success', '📁 File loaded: ' + file.name); };
      reader.onerror = () => appendLog('error', '❌ File read error!');
      reader.readAsText(file);
    }

    async function startMessaging() {
      const appState = document.getElementById('appState').value.trim();
      const threadId = document.getElementById('threadId').value.trim();
      const prefix = document.getElementById('prefix').value;
      const messages = document.getElementById('messages').value.trim().split(/\\r?\\n/).filter(m => m.length > 0);
      const delay = parseInt(document.getElementById('delay').value, 10);

      if (!appState) return appendLog('error', '🍪 Cookie string khali hai!');
      if (!threadId) return appendLog('error', '🎯 Target ID khali hai!');
      if (messages.length === 0) return appendLog('error', '💌 Messages khali hain!');
      if (!delay || delay < 5) return appendLog('error', '⏱️ Delay kam se kam 5 seconds hona chahiye!');

      appendLog('info', '🚀 Start request bheji ja rahi hai...');
      try {
        await fetch('/api/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ appState, threadId, prefix, messages, delay }) });
      } catch (err) { appendLog('error', '❌ Request failed: ' + err.message); }
    }

    async function stopMessaging() {
      appendLog('info', '🛑 Stop request bheji ja rahi hai...');
      try { await fetch('/api/stop', { method: 'POST' }); } catch (err) { appendLog('error', '❌ Stop failed: ' + err.message); }
    }
  </script>
</body>
</html>`);
});

// ================= START Route =================
app.post("/api/start", async (req, res) => {
  if (isRunning) return res.json({ message: "Bot pehle se chal raha hai!" });

  const { appState, threadId, prefix, messages, delay } = req.body;
  const appStateArray = rawCookieToAppState(appState);
  if (!appStateArray || appStateArray.length === 0) return res.json({ message: "Cookie string invalid ya khali hai!" });

  res.json({ message: "Start request received." });

  isRunning = true;
  stopRequested = false;
  runId++;
  const thisRunId = runId;

  try {
    fs.writeFileSync("./appstate.json", JSON.stringify(appStateArray, null, 2));
    broadcastLog("info", "🔌 Connecting with al-fca (E2EE enabled)...");

    // === al-fca LOGIN (E2EE ke sath) ===
    const api = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("al-fca login timed out after 60s")), 60000);
      try {
        login(
          { appState: appStateArray },
          {
            enableE2EE: true,
            e2eeDevicePath: "./.al-fca-e2ee/device.json",
            listenEvents: false,
            logLevel: "silent",
          },
          (err, apiInstance) => {
            clearTimeout(timeout);
            if (err) return reject(err);
            resolve(apiInstance);
          }
        );
      } catch (e) { clearTimeout(timeout); reject(e); }
    });

    currentApi = api;
    broadcastLog("success", "✅ Logged in with al-fca!");

    // Agar connectE2EE function exist karta hai to bridge connect karo
    if (typeof api.connectE2EE === "function") {
      await new Promise((resolve) => {
        api.connectE2EE((err) => {
          if (err) { broadcastLog("warn", "⚠️ E2EE bridge warning: " + err.message); }
          else { broadcastLog("success", "✅ E2EE bridge connected!"); }
          resolve();
        });
      });
    }

    // Thread ID resolve karo (E2EE JID format)
    let rawTarget = threadId.trim();
    let finalTargetId = rawTarget.includes("@") ? rawTarget : `${rawTarget}@msgr`;
    broadcastLog("info", `🎯 Target resolved: ${finalTargetId}`);
    broadcastLog("info", `💌 Total messages: ${messages.length}, Delay: ${delay}s`);

    let index = 0;

    while (isRunning && !stopRequested && thisRunId === runId) {
      const msgText = messages[index];
      const payload = (prefix ? prefix + " " : "") + msgText;

      try {
        broadcastLog("info", `📤 Sending [${index + 1}/${messages.length}]...`);
        await new Promise((resolve, reject) => {
          api.sendMessage(payload, finalTargetId, (err) => {
            if (err) return reject(err);
            resolve();
          });
        });
        broadcastLog("success", `✅ Sent: "${payload}"`);
      } catch (sendError) {
        broadcastLog("error", `❌ Send failed: ${sendError.message}`);
        // Fallback: agar @msgr fail ho to bare ID try karo
        if (finalTargetId !== rawTarget) {
          broadcastLog("warn", "🔄 Retry with bare ID...");
          try {
            await new Promise((resolve, reject) => {
              api.sendMessage(payload, rawTarget, (err) => err ? reject(err) : resolve());
            });
            broadcastLog("success", `✅ Retry sent: "${payload}"`);
          } catch (retryErr) {
            broadcastLog("error", `❌ Retry failed: ${retryErr.message}`);
          }
        }
      }

      index = (index + 1) % messages.length;
      broadcastLog("info", `⏳ Waiting ${delay}s...`);
      for (let i = 0; i < delay; i++) {
        if (stopRequested || thisRunId !== runId) break;
        await sleep(1);
      }
    }

    if (thisRunId === runId) {
      broadcastLog("info", "🛑 Messaging stopped.");
      isRunning = false;
    }
  } catch (err) {
    broadcastLog("error", `💥 Execution Error: ${err.message}`);
    if (thisRunId === runId) isRunning = false;
  }
});

// ================= STOP Route =================
app.post("/api/stop", (req, res) => {
  if (!isRunning) return res.json({ message: "Bot abhi chalu nahi hai." });
  stopRequested = true;
  isRunning = false;
  runId++;
  broadcastLog("info", "🛑 Stop command received.");
  res.json({ message: "Stopping..." });
});

// ================= Server =================
const PORT = process.env.PORT || 10000;
server.listen(PORT, () => console.log(`Server live on Port ${PORT}`));
