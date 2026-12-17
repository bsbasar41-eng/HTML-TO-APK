const API_URL_DEFAULT = "https://app-creator-x.ueu.workers.dev/api/v1/build";
const MAX_HTML = 10 * 1024 * 1024;
const MAX_ICON = 6 * 1024 * 1024;
const MAX_TOTAL = 16 * 1024 * 1024;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" }
  });
}
function b64(bytes) {
  let out = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(out);
}
function fromB64(value) {
  const raw = atob(value);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
function safeHtml(value) {
  return String(value ?? "").replace(/[&<>"]/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"
  })[c]);
}
async function tg(env, method, payload) {
  const response = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  const result = await response.json();
  if (!result.ok) throw new Error(result.description || `Telegram ${method} failed`);
  return result.result;
}
async function send(env, chatId, text, replyMarkup) {
  return tg(env, "sendMessage", {
    chat_id: chatId, text, parse_mode: "HTML",
    ...(replyMarkup ? { reply_markup: replyMarkup } : {})
  });
}
function mainKeyboard() {
  return { inline_keyboard: [
    [{ text: "🚀 Create APK", callback_data: "new", style: "success" }],
    [
      { text: "📘 How it works", callback_data: "help", style: "primary" },
      { text: "ℹ️ About", callback_data: "about", style: "primary" }
    ],
    [{ text: "📚 How to Sign & Rename APK", callback_data: "sign_guide", style: "primary" }]
  ] };
}
function cancelKeyboard() {
  return { inline_keyboard: [[{ text: "🔴 Cancel", callback_data: "cancel", style: "danger" }]] };
}
function confirmKeyboard() {
  return { inline_keyboard: [
    [
      { text: "🟢 Build APK", callback_data: "build", style: "success" },
      { text: "🔵 Rename", callback_data: "rename", style: "primary" }
    ],
    [{ text: "🔴 Cancel", callback_data: "cancel" }]
  ] };
}
async function getSession(env, chatId) {
  return await env.SESSIONS.get(`session:${chatId}`, "json");
}
async function putSession(env, chatId, session) {
  await env.SESSIONS.put(`session:${chatId}`, JSON.stringify(session), {
    expirationTtl: 3600
  });
}
async function clearSession(env, chatId) {
  await env.SESSIONS.delete(`session:${chatId}`);
}
async function downloadTelegramFile(env, fileId) {
  const info = await tg(env, "getFile", { file_id: fileId });
  const response = await fetch(`https://api.telegram.org/file/bot${env.BOT_TOKEN}/${info.file_path}`);
  if (!response.ok) throw new Error("Telegram file download failed");
  return new Uint8Array(await response.arrayBuffer());
}
function validAppName(name) {
  if (!name || !name.trim()) return "Please send a non-empty app name.";
  if ([...name].length > 80 || new TextEncoder().encode(name).length > 120) {
    return "App name is too long. Maximum is 80 characters / 120 UTF-8 bytes.";
  }
  if (/[\u0000-\u001f\u007f-\u009f]/.test(name)) return "Control characters are not allowed.";
  return null;
}
function iconMime(bytes) {
  if (bytes.length >= 8 &&
      bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71 &&
      bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  return null;
}
async function handleMessage(message, env) {
  const chatId = message.chat.id;
  const text = message.text || "";
  if (/^\/(start|menu)(\s|$)/.test(text)) {
    await clearSession(env, chatId);
    await send(env, chatId,
      "<b>APK Converter Studio</b>\n━━━━━━━━━━━━━━━━━━\n🌐 Website → 📱 Android APK\n\nConvert an HTML website or ZIP project into a test APK.",
      mainKeyboard());
    return;
  }
  if (/^\/help(\s|$)/.test(text)) {
    await send(env, chatId, "<b>📘 How to Use</b>\n\n<b>1. Create your app</b>\n• Tap <b>🚀 Create APK</b>\n• Send your app name\n• Upload your website as an <code>.html</code>, <code>.htm</code>, or <code>.zip</code> file\n• Upload a PNG/JPEG app icon\n\n<b>2. Build</b>\n• Review your app details\n• Tap <b>✅ Build APK</b>\n• Wait for the build service to finish\n• Your APK will be sent here\n\n<b>3. Sign & Install</b>\n• Open the generated APK in APK Tool M\n• Use <b>Quick Sign</b>\n• Install the signed APK on your Android device\n\n<b>Important:</b> This version accepts HTML/ZIP uploads. Website URL import and Fullscreen/Splash Screen customization are not available yet. Builds use a temporary signing key and are for testing.", mainKeyboard());
    return;
  }
  if (/^\/cancel(\s|$)/.test(text)) {
    await clearSession(env, chatId);
    await send(env, chatId, "✖️ <b>Cancelled</b>", mainKeyboard());
    return;
  }

  let session = await getSession(env, chatId);
  if (!session) {
    await send(env, chatId, "Choose an option below:", mainKeyboard());
    return;
  }
  if (session.step === "name") {
    const error = validAppName(text);
    if (error) {
      await send(env, chatId, `⚠️ ${safeHtml(error)}\n\nSend the app name again:`, cancelKeyboard());
      return;
    }
    session.appName = text.trim();
    session.step = "website";
    await putSession(env, chatId, session);
    await send(env, chatId, "✅ Name saved: <b>" + safeHtml(session.appName) +
      "</b>\n\n📄 Upload your website as an <code>.html</code>, <code>.htm</code>, or <code>.zip</code> document.",
      cancelKeyboard());
    return;
  }

  if (session.step === "website") {
    const doc = message.document;
    if (!doc) {
      await send(env, chatId, "Please upload the website as a document file.", cancelKeyboard());
      return;
    }
    const filename = doc.file_name || "index.html";
    const ext = filename.split(".").pop().toLowerCase();
    if (!["html", "htm", "zip"].includes(ext)) {
      await send(env, chatId, "Only .html, .htm, or .zip files are supported.", cancelKeyboard());
      return;
    }
    const limit = ext === "zip" ? MAX_HTML : MAX_HTML;
    if (doc.file_size && doc.file_size > limit) {
      await send(env, chatId, "Website file is too large. Maximum is 10 MiB.", cancelKeyboard());
      return;
    }
    const bytes = await downloadTelegramFile(env, doc.file_id);
    if (bytes.length > MAX_HTML) {
      await send(env, chatId, "Website file is too large. Maximum is 10 MiB.", cancelKeyboard());
      return;
    }
    session.htmlName = filename;
    session.htmlData = b64(bytes);
    session.step = "icon";
    await putSession(env, chatId, session);
    await send(env, chatId, `✅ Website received: <code>${safeHtml(filename)}</code>\n\n🖼️ Upload a PNG or JPEG app icon (maximum 6 MiB).`,
      cancelKeyboard());
    return;
  }

  if (session.step === "icon") {
    let fileId = null;
    let filename = "icon.jpg";
    if (message.document) {
      fileId = message.document.file_id;
      filename = message.document.file_name || "icon.png";
      if (message.document.file_size && message.document.file_size > MAX_ICON) {
        await send(env, chatId, "Icon is too large. Maximum is 6 MiB.", cancelKeyboard());
        return;
      }
    } else if (message.photo?.length) {
      fileId = message.photo[message.photo.length - 1].file_id;
      filename = "icon.jpg";
    }
    if (!fileId) {
      await send(env, chatId, "Please send a PNG or JPEG icon.", cancelKeyboard());
      return;
    }
    const bytes = await downloadTelegramFile(env, fileId);
    if (bytes.length > MAX_ICON) {
      await send(env, chatId, "Icon is too large. Maximum is 6 MiB.", cancelKeyboard());
      return;
    }
    const mime = iconMime(bytes);
    if (!mime) {
      await send(env, chatId, "Invalid image. Please send a PNG or JPEG icon.", cancelKeyboard());
      return;
    }
    const htmlBytes = fromB64(session.htmlData);
    if (htmlBytes.length + bytes.length > MAX_TOTAL) {
      await clearSession(env, chatId);
      await send(env, chatId, "Website and icon are too large together. Start again with smaller files.", mainKeyboard());
      return;
    }
    session.iconName = filename;
    session.iconMime = mime;
    session.iconData = b64(bytes);
    session.step = "review";
    await putSession(env, chatId, session);
    await send(env, chatId,
      "<b>📋 Ready to build</b>\n\n" +
      "📛 <b>Name:</b> " + safeHtml(session.appName) + "\n" +
      "📄 <b>Website:</b> <code>" + safeHtml(session.htmlName) + "</code>\n" +
      "🖼️ <b>Icon:</b> <code>" + safeHtml(filename) + "</code>\n\nEverything looks good. Start the build?",
      confirmKeyboard());
  }
}
async function handleCallback(callback, env) {
  const chatId = callback.message.chat.id;
  await tg(env, "answerCallbackQuery", { callback_query_id: callback.id });
  if (callback.data === "home" || callback.data === "cancel") {
    await clearSession(env, chatId);
    await send(env, chatId, "Choose an option below:", mainKeyboard());
  } else if (callback.data === "help") {
    await send(env, chatId, "<b>📘 How to Use</b>\n\n<b>1. Create your app</b>\n• Tap <b>🚀 Create APK</b>\n• Send your app name\n• Upload your website as an <code>.html</code>, <code>.htm</code>, or <code>.zip</code> file\n• Upload a PNG/JPEG app icon\n\n<b>2. Build</b>\n• Review your app details\n• Tap <b>✅ Build APK</b>\n• Wait for the build service to finish\n• Your APK will be sent here\n\n<b>3. Sign & Install</b>\n• Open the generated APK in APK Tool M\n• Use <b>Quick Sign</b>\n• Install the signed APK on your Android device\n\n<b>Important:</b> This version accepts HTML/ZIP uploads. Website URL import and Fullscreen/Splash Screen customization are not available yet. Builds use a temporary signing key and are for testing.", mainKeyboard());
  } else if (callback.data === "sign_guide") {
    await send(env, chatId, "<b>📚 How to Sign & Rename APK</b>\n\n<b>Sign the APK</b>\n1. Download the APK sent by this bot.\n2. Open APK Tool M on your Android device.\n3. Choose the generated APK.\n4. Select <b>Quick Sign</b>.\n5. After signing finishes, install the signed APK.\n\n<b>Rename the app or change its icon</b>\n• In APK Tool M, open <b>Common Edit</b> for the APK.\n• Change the app name or icon if those options are available.\n• Save the edited APK, sign it again if required, then install it.\n\nOnly edit APKs you own or have permission to modify. Keep the original APK as a backup.", mainKeyboard());
  } else if (callback.data === "about") {
    await send(env, chatId, "<b>ℹ️ APK Converter Studio</b>\nHTML/HTM/ZIP to Android test APK using the configured build service.", mainKeyboard());
  } else if (callback.data === "new") {
    await putSession(env, chatId, { step: "name" });
    await send(env, chatId, "📛 <b>What should your app be called?</b>\n\nSend a name from 1–80 characters.", cancelKeyboard());
  } else if (callback.data === "rename") {
    const session = await getSession(env, chatId);
    if (!session || session.step !== "review") {
      await send(env, chatId, "Session expired. Start again.", mainKeyboard());
      return;
    }
    session.step = "name";
    await putSession(env, chatId, session);
    await send(env, chatId, "Send the new app name:", cancelKeyboard());
  } else if (callback.data === "build") {
    const session = await getSession(env, chatId);
    if (!session || session.step !== "review") {
      await send(env, chatId, "Session expired. Start again.", mainKeyboard());
      return;
    }
    session.step = "queued";
    await putSession(env, chatId, session);
    await env.BUILD_QUEUE.send({ chatId, sessionKey: `session:${chatId}` });
    await send(env, chatId, "⏳ <b>Build queued</b>\n\nYour APK will be sent here when the build service finishes.", mainKeyboard());
  }
}
async function processUpdate(update, env) {
  if (update.message) return handleMessage(update.message, env);
  if (update.callback_query) return handleCallback(update.callback_query, env);
}
async function processBuild(job, env) {
  const session = await env.SESSIONS.get(job.sessionKey, "json");
  if (!session || session.step !== "queued") {
    await tg(env, "sendMessage", { chat_id: job.chatId, text: "Build session expired. Please start again." });
    return;
  }
  const htmlBytes = fromB64(session.htmlData);
  const iconBytes = fromB64(session.iconData);
  const form = new FormData();
  form.append("app_name", session.appName);
  form.append("html", new Blob([htmlBytes], { type: session.htmlName.toLowerCase().endsWith(".zip") ? "application/zip" : "text/html" }), session.htmlName);
  form.append("icon", new Blob([iconBytes], { type: session.iconMime }), session.iconName);
  const response = await fetch(env.BUILD_API_URL || API_URL_DEFAULT, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(120000)
  });
  const type = response.headers.get("content-type") || "";
  if (!response.ok || !type.includes("application/vnd.android.package-archive")) {
    const detail = (await response.text()).slice(0, 2500);
    await tg(env, "sendMessage", {
      chat_id: job.chatId,
      text: `❌ <b>Build failed</b> (HTTP ${response.status})\n<pre>${safeHtml(detail)}</pre>`,
      parse_mode: "HTML",
      reply_markup: mainKeyboard()
    });
    return;
  }
  const apk = await response.arrayBuffer();
  const disposition = response.headers.get("content-disposition") || "";
  const match = disposition.match(/filename\*?=(?:UTF-8''|")?([^";]+)/i);
  let filename = match ? decodeURIComponent(match[1].replace(/"/g, "")) : `${session.appName}.apk`;
  filename = filename.replace(/[\\/\r\n"]/g, "_");
  if (!filename.toLowerCase().endsWith(".apk")) filename += ".apk";
  const upload = new FormData();
  upload.append("chat_id", String(job.chatId));
  upload.append("caption", `🎉 <b>Build complete!</b>\n\n<code>${safeHtml(filename)}</code> is ready.\n\n⚠️ Test build only; it uses a temporary signing key.`);
  upload.append("parse_mode", "HTML");
  upload.append("document", new Blob([apk], { type: "application/vnd.android.package-archive" }), filename);
  const sent = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendDocument`, {
    method: "POST",
    body: upload
  });
  const sentResult = await sent.json();
  if (!sentResult.ok) throw new Error(sentResult.description || "Telegram could not send the APK");
  await env.SESSIONS.delete(job.sessionKey);
}
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return json({ status: "healthy", service: "apk-converter-bot-worker" });
    }
    if (request.method === "POST" && url.pathname === "/telegram") {
      if (!env.BOT_TOKEN || !env.WEBHOOK_SECRET || !env.SESSIONS || !env.BUILD_QUEUE) {
        return json({ error: "Worker bindings or secrets are not configured" }, 500);
      }
      if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
        return json({ error: "Unauthorized" }, 401);
      }
      const update = await request.json();
      ctx.waitUntil(processUpdate(update, env).catch(err => {
        console.error("Telegram update failed", err);
      }));
      return json({ ok: true });
    }
    return json({ error: "Not found" }, 404);
  },
  async queue(batch, env) {
    for (const message of batch.messages) {
      try {
        await processBuild(message.body, env);
        message.ack();
      } catch (err) {
        console.error("APK build job failed", err);
        message.retry();
      }
    }
  }
};
