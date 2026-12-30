import { render } from "jsr:@nick/resvg@0.1.0-rc.1";
import { RpcProvider } from "starknet";
import { createLeaseManager } from "./lease.ts";
import { formatLiquidityUsd, formatTokenPrice } from "./market-data.ts";

const BOT_TOKEN = Deno.env.get("BUYBOT_TELEGRAM_BOT_TOKEN");
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "");
const SUPABASE_KEY =
  Deno.env.get("SUPABASE_SECRET_KEY") ||
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

const RPC_URL =
  Deno.env.get("STARKNET_RPC_URL") ||
  "https://api.zan.top/public/starknet-mainnet/rpc/v0_10";

const ADAPTER_ID = "starknet:ekubo:swapped:v1";
const DELIVERY_BATCH = 20;
const MAX_ATTEMPTS = 5;

if (!BOT_TOKEN || !SUPABASE_URL || !SUPABASE_KEY) {
  throw new Error("Missing BuyBot Telegram or Supabase environment variables.");
}

const provider = new RpcProvider({ nodeUrl: RPC_URL });

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);
}

function normalizeAddress(value) {
  try {
    const number = BigInt(value);
    if (number <= 0n || number >= 2n ** 251n) return "";
    return `0x${number.toString(16)}`;
  } catch {
    return "";
  }
}

function formatRawAmount(raw, decimals) {
  try {
    const value = BigInt(raw);
    if (value < 0n || !Number.isInteger(Number(decimals)) || Number(decimals) < 0 || Number(decimals) > 36) return "N/A";
    const scale = 10n ** BigInt(decimals);
    const roundedCents = (value * 100n + scale / 2n) / scale;
    const whole = (roundedCents / 100n).toLocaleString("en-US");
    const fraction = (roundedCents % 100n).toString().padStart(2, "0");
    return `${whole}.${fraction}`;
  } catch {
    return "N/A";
  }
}

function formatUnits(raw, decimals = 18) {
  return formatRawAmount(raw, decimals);
}


const formattingRegressionCases = [
  { raw: "1581015313675617933400595", decimals: 18, expected: "1,581,015.31" },
  { raw: "7653332998313822765509823", decimals: 18, expected: "7,653,333.00" },
  { raw: "1234567", decimals: 6, expected: "1.23" },
];
for (const testCase of formattingRegressionCases) {
  const actual = formatRawAmount(testCase.raw, testCase.decimals);
  if (actual !== testCase.expected) throw new Error(`BuyBot formatter regression: expected ${testCase.expected}, received ${actual}`);
}

function formatUsd(value) {
  if (value === null || value === undefined || value === "") return "N/A";

  const amount = Number(value);
  return Number.isFinite(amount)
    ? `$${amount.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`
    : "N/A";
}


function formatDisplayAmount(value) {
  const input = String(value ?? "").trim().replace(/,/g, "");
  if (!/^\d+(?:\.\d+)?$/.test(input)) return "N/A";
  const [wholePart, fractionPart = ""] = input.split(".");
  let cents = BigInt((fractionPart + "00").slice(0, 2));
  if (Number(fractionPart[2] || "0") >= 5) cents += 1n;
  const totalCents = BigInt(wholePart) * 100n + cents;
  return `${(totalCents / 100n).toLocaleString("en-US")}.${(totalCents % 100n).toString().padStart(2, "0")}`;
}


function formatHoldingPercent(value) {
  if (value === null || value === undefined || value === "") return null;
  const input = String(value).trim();
  const normalized = input.endsWith("%") ? input.slice(0, -1).trim() : input;
  const amount = Number(normalized);
  return Number.isFinite(amount) && amount >= 0 ? `${amount.toFixed(6)}%` : null;
}

const holdingFormattingRegressionCases = [
  { value: "1.330149%", expected: "1.330149%" },
  { value: "0.185100%", expected: "0.185100%" },
  { value: 0.5, expected: "0.500000%" },
  { value: null, expected: null },
];
for (const testCase of holdingFormattingRegressionCases) {
  const actual = formatHoldingPercent(testCase.value);
  if (actual !== testCase.expected) {
    throw new Error(`BuyBot holding formatter regression: expected ${testCase.expected}, received ${actual}`);
  }
}

const ALERT_LOGO_URL =
  "https://raw.githubusercontent.com/vukagba/KUBO.FUN/5725bfb/kubofun-telegram-640x360.png";
let cachedLogoDataUri: string | null = null;

function escapeXml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&apos;",
  })[char]);
}

async function getAlertLogoDataUri() {
  if (cachedLogoDataUri) return cachedLogoDataUri;
  const response = await fetch(ALERT_LOGO_URL, {
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) {
    throw new Error(`Could not load Kubofun alert logo: HTTP ${response.status}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  cachedLogoDataUri = `data:image/png;base64,${btoa(binary)}`;
  return cachedLogoDataUri;
}

async function renderBuyAlertImage(buyAmountUsd, tokenSymbol) {
  const logo = await getAlertLogoDataUri();
  const amount = escapeXml(formatUsd(buyAmountUsd));
  const symbol = escapeXml(tokenSymbol || "TOKEN");
  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#080b12"/>
        <stop offset="100%" stop-color="#171b25"/>
      </linearGradient>
      <linearGradient id="gold" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#e4b83e"/>
        <stop offset="100%" stop-color="#ffe28a"/>
      </linearGradient>
    </defs>
    <rect width="640" height="360" fill="url(#bg)"/>
    <circle cx="585" cy="30" r="150" fill="#d9a92e" opacity="0.07"/>
    <circle cx="28" cy="350" r="155" fill="#d9a92e" opacity="0.05"/>
    <rect x="22" y="22" width="596" height="316" rx="28" fill="#10151f" stroke="#343b48" stroke-width="2"/>
    <text x="58" y="76" fill="#ffffff" font-family="Inter, sans-serif" font-size="25" font-weight="700" letter-spacing="2">KUBOFUN</text>
    <rect x="58" y="105" width="222" height="39" rx="19" fill="#342b16" stroke="#a9852e" stroke-width="1"/>
    <circle cx="80" cy="124.5" r="5" fill="#f3ca5b"/>
    <text x="169" y="132" text-anchor="middle" fill="#ffe28a" font-family="Inter, sans-serif" font-size="17" font-weight="700" letter-spacing="1">NEW BUY ALERT</text>
    <text x="58" y="226" fill="url(#gold)" font-family="Inter, sans-serif" font-size="76" font-weight="800">${amount}</text>
    <text x="62" y="265" fill="#f4f5f7" font-family="Inter, sans-serif" font-size="19" font-weight="700" letter-spacing="1">PURCHASE VALUE · ${symbol}</text>
    <text x="62" y="307" fill="#929baa" font-family="Inter, sans-serif" font-size="14" font-weight="500" letter-spacing="2">STARKNET BUY ACTIVITY</text>
    <rect x="488" y="220" width="112" height="112" rx="20" fill="#ffffff"/>
    <svg x="493" y="225" width="102" height="102" viewBox="220 70 210 210">
      <image href="${logo}" x="0" y="0" width="640" height="360"/>
    </svg>
  </svg>`;
  return render(svg);
}

async function telegramPhoto(chatId, pngBytes, caption) {
  const form = new FormData();
  form.set("chat_id", String(chatId));
  form.set("caption", caption);
  form.set("parse_mode", "HTML");
  form.set("photo", new Blob([pngBytes], { type: "image/png" }), "kubofun-new-buy-alert.png");
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendPhoto`, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(30000),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) {
        throw new TelegramRequestError(
          `Telegram sendPhoto failed: ${data.description || response.status}`,
          response.status === 429 || response.status >= 500
        );
      }
      return data.result;
    } catch (error) {
      lastError = error;
      if (error instanceof TelegramRequestError && !error.retryable) throw error;
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
    }
  }
  throw new Error(`Telegram sendPhoto failed after 3 attempts: ${lastError?.message || "unknown error"}`);
}

async function db(path: string, options: RequestInit = {}) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...options,
    cache: "no-store",
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });

  const body = await response.text();
  if (!response.ok) {
    throw new Error(`Supabase ${response.status}: ${body.slice(0, 400)}`);
  }

  return body ? JSON.parse(body) : null;
}

const DELIVERY_ADAPTER = "starknet:telegram:delivery:v1";
const deliveryLease = createLeaseManager({
  db,
  adapterId: DELIVERY_ADAPTER,
  owner: crypto.randomUUID(),
  ttlMs: 90000,
  renewMs: 20000,
});

class TelegramRequestError extends Error {
  retryable: boolean;
  constructor(message: string, retryable: boolean) {
    super(message);
    this.retryable = retryable;
  }
}

async function telegram(method: string, payload: Record<string, unknown> = {}) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(30000),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) {
        throw new TelegramRequestError(
          `Telegram ${method} failed: ${data.description || response.status}`,
          response.status === 429 || response.status >= 500
        );
      }
      return data.result;
    } catch (error) {
      lastError = error;
      if (error instanceof TelegramRequestError && !error.retryable) throw error;
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
    }
  }
  throw new Error(`Telegram ${method} failed after 3 attempts: ${lastError?.message || "unknown error"}`);
}

async function reply(chatId, message) {
  return telegram("sendMessage", {
    chat_id: chatId,
    text: message,
    parse_mode: "HTML",
    disable_web_page_preview: true,
  });
}

async function isGroupAdmin(chatId, userId) {
  if (!userId) return false;

  const member = await telegram("getChatMember", {
    chat_id: chatId,
    user_id: userId,
  });

  return ["creator", "administrator"].includes(member.status);
}

async function getGroup(chatId) {
  const rows = await db(
    `buybot_groups?select=*&telegram_chat_id=eq.${encodeURIComponent(String(chatId))}&limit=1`
  );
  return rows[0] || null;
}

async function registerGroup(message, botId) {
  const chat = message.chat;

  if (!["group", "supergroup"].includes(chat.type)) {
    await reply(chat.id, "Use /groups here to manage your registered groups.");
    return;
  }

  if (!(await isGroupAdmin(chat.id, message.from?.id))) {
    await reply(chat.id, "A group administrator must register Kubofun BuyBot.");
    return;
  }

  const botMember = await telegram("getChatMember", {
    chat_id: chat.id,
    user_id: botId,
  });

  if (botMember.status !== "administrator") {
    await reply(
      chat.id,
      "Please make Kubofun BuyBot a group administrator, then run /start again."
    );
    return;
  }

  await db("buybot_groups?on_conflict=telegram_chat_id", {
    method: "POST",
    headers: {
      Prefer: "resolution=merge-duplicates,return=minimal",
    },
    body: JSON.stringify({
      telegram_chat_id: chat.id,
      telegram_chat_type: chat.type,
      telegram_chat_title: chat.title || null,
      telegram_chat_username: chat.username || null,
      created_by_telegram_user_id: message.from?.id || null,
      enabled: true,
    }),
  });

  await reply(
    chat.id,
    "🚀 <b>Kubofun BuyBot registered.</b>\n\n" +
    "This group will receive BUY alerts only.\n" +
    "Manage settings privately by opening a DM with Kubofun BuyBot and using /groups."
  );
}

async function listGroups(chatId, userId) {
  const groups = await db(
    "buybot_groups?select=telegram_chat_id,telegram_chat_title,telegram_chat_username,enabled&order=created_at.asc"
  );

  const accessible = [];

  for (const group of groups) {
    try {
      if (await isGroupAdmin(group.telegram_chat_id, userId)) {
        accessible.push(group);
      }
    } catch {
      // Ignore groups where the bot can no longer verify membership.
    }
  }

  if (!accessible.length) {
    await reply(
      chatId,
      "I could not find a registered group where you are a verified administrator.\n\n" +
      "Add the bot as a group administrator and run /start in that group first."
    );
    return;
  }

  const lines = accessible.map((group) => {
    const title = escapeHtml(group.telegram_chat_title || "Telegram group");
    const status = group.enabled ? "Enabled" : "Paused";
    return `<b>${title}</b> — ${status}\n<code>${group.telegram_chat_id}</code>`;
  });

  await reply(
    chatId,
    "<b>Your manageable Kubofun groups</b>\n\n" +
    lines.join("\n\n") +
    "\n\nUse the group chat ID shown above as the first argument of management commands."
  );
}

async function resolveManagedGroup(chatId, groupId, userId) {
  if (!groupId || !/^-?\d+$/.test(String(groupId))) {
    await reply(chatId, "Please provide a valid group chat ID. Use /groups to find it.");
    return null;
  }

  const group = await getGroup(groupId);

  if (!group) {
    await reply(chatId, "That group is not registered. Run /start in the group first.");
    return null;
  }

  if (!(await isGroupAdmin(group.telegram_chat_id, userId))) {
    await reply(chatId, "Only an administrator of that Telegram group can manage it.");
    return null;
  }

  return group;
}


function decodeShortString(value) {
  try {
    let hex = BigInt(value).toString(16);
    if (hex.length % 2) hex = `0${hex}`;
    const bytes = new Uint8Array(hex.match(/.{2}/g)?.map((byte) => Number.parseInt(byte, 16)) || []);
    return new TextDecoder().decode(bytes).replace(/\0/g, "").trim();
  } catch {
    return "";
  }
}

async function readTokenString(address, entrypoint) {
  const result = await provider.callContract({
    contractAddress: address,
    entrypoint,
    calldata: [],
  });

  return decodeShortString(result?.[0]);
}

async function readTokenDecimals(address) {
  const result = await provider.callContract({
    contractAddress: address,
    entrypoint: "decimals",
    calldata: [],
  });

  const decimals = Number(BigInt(result[0]));
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
    throw new Error("The token returned invalid decimals.");
  }

  return decimals;
}

async function readTokenSupply(address) {
  const result = await provider.callContract({
    contractAddress: address,
    entrypoint: "total_supply",
    calldata: [],
  });

  if (!Array.isArray(result) || result.length < 2) return null;

  return (BigInt(result[0]) + (BigInt(result[1]) << 128n)).toString();
}

async function getFactoryLaunch(address) {
  const launches = await db(
    "kubo_factory_launches?select=*&limit=10000"
  );

  return launches.find(
    (launch) => normalizeAddress(launch.token_address) === address
  ) || null;
}

async function getTokenMetadata(address, launch) {
  const [nameResult, symbolResult, decimalsResult, supplyResult] =
    await Promise.allSettled([
      readTokenString(address, "name"),
      readTokenString(address, "symbol"),
      readTokenDecimals(address),
      readTokenSupply(address),
    ]);

  const nameFromChain =
    nameResult.status === "fulfilled" ? nameResult.value : "";

  const symbolFromChain =
    symbolResult.status === "fulfilled" ? symbolResult.value : "";

  const decimalsFromChain =
    decimalsResult.status === "fulfilled" ? decimalsResult.value : null;

  const name =
    nameFromChain ||
    launch.token_name ||
    launch.name ||
    launch.name_text ||
    null;

  const symbol =
    symbolFromChain ||
    launch.token_symbol ||
    launch.symbol ||
    null;

  const launchDecimals =
    launch.token_decimals ?? launch.decimals ?? null;

  const decimals = decimalsFromChain ?? (
    launchDecimals === null ? null : Number(launchDecimals)
  );

  if (
    decimals === null ||
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 36
  ) {
    throw new Error("Could not verify this token's decimals from Starknet or the Kubofun launch registry.");
  }

  return {
    name: name || "Unknown token",
    symbol: symbol || "UNKNOWN",
    decimals,
    supply: supplyResult.status === "fulfilled" ? supplyResult.value : null,
  };
}

async function addToken(chatId, group, args, userId) {
  const address = normalizeAddress(args[0] || "");

  if (!address) {
    await reply(chatId, "Usage: /addtoken GROUP_CHAT_ID TOKEN_ADDRESS");
    return;
  }

  const launch = await getFactoryLaunch(address);

  if (!launch) {
    await reply(
      chatId,
      "That address was not found in the Kubofun factory launch registry.\n\n" +
      "Only tokens launched through Kubofun can be monitored."
    );
    return;
  }

  const metadata = await getTokenMetadata(address, launch);

  await db(
    "buybot_monitored_tokens?on_conflict=group_id,chain,dex,token_address",
    {
      method: "POST",
      headers: {
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify({
        group_id: group.id,
        chain: "starknet",
        dex: "ekubo",
        token_address: address,
        token_name: metadata.name,
        token_symbol: metadata.symbol,
        token_decimals: metadata.decimals,
        enabled: true,
        added_by_telegram_user_id: userId,
      }),
    }
  );

  await reply(
    chatId,
    "✅ <b>Kubofun token added.</b>\n\n" +
    `<b>Name:</b> ${escapeHtml(metadata.name)}\n` +
    `<b>Symbol:</b> ${escapeHtml(metadata.symbol)}\n` +
    `<b>Decimals:</b> ${metadata.decimals}\n` +
    `<b>Total supply:</b> ${metadata.supply ? escapeHtml(formatUnits(metadata.supply, metadata.decimals)) : "Not available"}\n` +
    `<b>Address:</b> <code>${escapeHtml(address)}</code>\n\n` +
    "Monitoring Ekubo BUY events only."
  );
}

async function removeToken(chatId, group, args) {
  const address = normalizeAddress(args[0] || "");

  if (!address) {
    await reply(chatId, "Usage: /removetoken GROUP_CHAT_ID TOKEN_ADDRESS");
    return;
  }

  await db(
    `buybot_monitored_tokens?group_id=eq.${group.id}&chain=eq.starknet&dex=eq.ekubo&token_address=eq.${encodeURIComponent(address)}`,
    { method: "DELETE" }
  );

  await reply(chatId, "✅ Token removed from this group's monitoring list.");
}

async function setMinimum(chatId, group, args) {
  const amount = Number(args[0]);

  if (!args[0] || !Number.isFinite(amount) || amount < 0 || amount > 1000000000) {
    await reply(chatId, "Usage: /minbuy GROUP_CHAT_ID USD_AMOUNT\n\nUse 0 to accept every BUY with a verifiable USD value.");
    return;
  }

  await db(`buybot_groups?id=eq.${group.id}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ min_buy_usd: amount }),
  });

  await reply(chatId, `✅ Minimum BUY amount set to <b>${formatUsd(amount)}</b>.`);
}

async function showSettings(chatId, group) {
  const tokens = await db(
    `buybot_monitored_tokens?select=token_address,token_name,token_symbol,enabled&group_id=eq.${group.id}&chain=eq.starknet&dex=eq.ekubo&order=created_at.asc`
  );

  const tokenLines = tokens.length
    ? tokens.map((token) =>
        `• ${escapeHtml(token.token_symbol || token.token_name || token.token_address)} — ${token.enabled ? "enabled" : "disabled"}`
      ).join("\n")
    : "No tokens added yet.";

  await reply(
    chatId,
    "<b>Kubofun BuyBot Settings</b>\n\n" +
    `<b>Group:</b> ${escapeHtml(group.telegram_chat_title || group.telegram_chat_id)}\n` +
    `<b>Status:</b> ${group.enabled ? "Enabled" : "Paused"}\n` +
    `<b>Minimum BUY:</b> ${formatUsd(group.min_buy_usd)}\n` +
    `<b>New-holder alerts:</b> ${group.alert_new_holders ? "On" : "Off"}\n\n` +
    `<b>Monitored Ekubo tokens (${tokens.length}):</b>\n${tokenLines}`
  );
}

async function showStatus(chatId, group) {
  const tokens = await db(
    `buybot_monitored_tokens?select=id&group_id=eq.${group.id}&enabled=eq.true`
  );

  const state = await db(
    `buybot_monitor_state?select=last_scanned_block,last_success_at,last_error&adapter_id=eq.${encodeURIComponent(ADAPTER_ID)}&limit=1`
  );

  const monitor = state[0];

  await reply(
    chatId,
    "<b>Kubofun BuyBot Status</b>\n\n" +
    `<b>Group:</b> ${group.enabled ? "Enabled" : "Paused"}\n` +
    `<b>Enabled monitored tokens:</b> ${tokens.length}\n` +
    "<b>Adapter:</b> Ekubo\n" +
    `<b>Last scanned block:</b> ${monitor?.last_scanned_block ?? "Not started"}\n` +
    `<b>Last successful scan:</b> ${escapeHtml(monitor?.last_success_at || "Not available")}\n` +
    `<b>Last scanner error:</b> ${escapeHtml(monitor?.last_error || "None recorded")}\n\n` +
    "Scanner status reflects the shared Ekubo worker."
  );
}

async function showTokens(chatId, group) {
  const tokens = await db(
    `buybot_monitored_tokens?select=token_address,token_name,token_symbol,enabled&group_id=eq.${group.id}&chain=eq.starknet&dex=eq.ekubo&order=created_at.asc`
  );

  const lines = tokens.length
    ? tokens.map((token) =>
        `${token.enabled ? "🟢" : "⚪"} ${escapeHtml(token.token_symbol || token.token_name || "TOKEN")}\n<code>${escapeHtml(token.token_address)}</code>`
      ).join("\n\n")
    : "No tokens are configured for this group.";

  await reply(chatId, `<b>Monitored tokens (${tokens.length})</b>\n\n${lines}`);
}

async function setAlertName(chatId, group, name) {
  const heading = name.trim();

  if (!heading || heading.length > 60) {
    await reply(chatId, "Usage: /setname GROUP_CHAT_ID Your alert heading\n\nMaximum 60 characters.");
    return;
  }

  await db(`buybot_groups?id=eq.${group.id}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ alert_name: heading }),
  });

  await reply(chatId, `✅ Alert heading set to: <b>${escapeHtml(heading)}</b>`);
}

async function setGroupEnabled(chatId, group, enabled) {
  await db(`buybot_groups?id=eq.${group.id}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ enabled }),
  });

  await reply(
    chatId,
    enabled
      ? "▶️ BuyBot monitoring has resumed for this group."
      : "⏸ BuyBot monitoring is paused for this group."
  );
}

async function showHelp(chatId) {
  await reply(
    chatId,
    "<b>Kubofun BuyBot — Private Management</b>\n\n" +
    "/groups — List groups you administer\n" +
    "/addtoken GROUP_ID ADDRESS — Add a Kubofun token\n" +
    "/removetoken GROUP_ID ADDRESS — Remove a token\n" +
    "/minbuy GROUP_ID USD — Set minimum BUY value\n" +
    "/settings GROUP_ID — View group settings\n" +
    "/status GROUP_ID — View scanner status\n" +
    "/tokens GROUP_ID — List monitored tokens\n" +
    "/setname GROUP_ID NAME — Set alert heading\n" +
    "/pause GROUP_ID — Pause group alerts\n" +
    "/resume GROUP_ID — Resume group alerts\n" +
    "/help — Show this help\n\n" +
    "Run /groups first to find your group's chat ID.\n" +
    "Only verified administrators of a group can manage it."
  );
}

async function handleMessage(message, botId) {
  if (!message?.text || !message.chat || !message.from) return;

  const chatId = message.chat.id;
  const isPrivate = message.chat.type === "private";
  const parts = message.text.trim().split(/\s+/);
  const command = (parts.shift() || "").split("@")[0].toLowerCase();

  // Groups are for registration and BUY alerts only.
  if (!isPrivate) {
    if (command === "/start") {
      await registerGroup(message, botId);
    }
    return;
  }

  if (command === "/start" || command === "/help") {
    await showHelp(chatId);
    return;
  }

  if (command === "/groups") {
    await listGroups(chatId, message.from.id);
    return;
  }

  const commands = [
    "/addtoken", "/removetoken", "/minbuy", "/settings",
    "/status", "/pause", "/resume", "/tokens", "/setname",
  ];

  if (!commands.includes(command)) return;

  try {
    const groupChatId = parts.shift();
    const group = await resolveManagedGroup(chatId, groupChatId, message.from.id);

    if (!group) return;

    switch (command) {
      case "/addtoken":
        await addToken(chatId, group, parts, message.from.id);
        break;
      case "/removetoken":
        await removeToken(chatId, group, parts);
        break;
      case "/minbuy":
        await setMinimum(chatId, group, parts);
        break;
      case "/settings":
        await showSettings(chatId, group);
        break;
      case "/status":
        await showStatus(chatId, group);
        break;
      case "/pause":
        await setGroupEnabled(chatId, group, false);
        break;
      case "/resume":
        await setGroupEnabled(chatId, group, true);
        break;
      case "/tokens":
        await showTokens(chatId, group);
        break;
      case "/setname":
        await setAlertName(chatId, group, parts.join(" "));
        break;
    }
  } catch (error) {
    console.error(`Private command ${command} failed:`, error);
    await reply(chatId, "Sorry, that command failed. Please try again.");
  }
}

async function getTokenDecimals(groupId, tokenAddress, payloadDecimals) {
  const validDecimals = (value) => Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) <= 36;
  if (payloadDecimals !== null && payloadDecimals !== undefined && validDecimals(payloadDecimals)) {
    return Number(payloadDecimals);
  }
  const rows = await db(
    `buybot_monitored_tokens?select=token_decimals&group_id=eq.${groupId}&token_address=eq.${encodeURIComponent(tokenAddress)}&limit=1`
  );
  if (!rows.length || !validDecimals(rows[0].token_decimals)) {
    throw new Error(`Token decimals are not verified for ${tokenAddress}; refusing to send an incorrectly scaled amount.`);
  }
  return Number(rows[0].token_decimals);
}

async function deliverPendingAlertsUnlocked() {
  const retryTime = encodeURIComponent(new Date().toISOString());

  const alerts = await db(
    `buybot_alerts?select=*&or=(and(delivery_status.eq.pending,next_attempt_at.is.null),and(delivery_status.eq.failed,next_attempt_at.lte.${retryTime}))&order=created_at.asc&limit=${DELIVERY_BATCH}`
  );

  for (const alert of alerts) {
    await deliveryLease.assertOwned();
    try {
      const groups = await db(
        `buybot_groups?select=telegram_chat_id,enabled,alert_name&id=eq.${alert.group_id}&limit=1`
      );

      const group = groups[0];
      if (!group || !group.enabled) continue;

      const decimals = await getTokenDecimals(alert.group_id, alert.token_address, alert.payload?.token_decimals);
      const tokenAmount = formatRawAmount(alert.token_amount, decimals);
      if (tokenAmount === "N/A") throw new Error("Received token amount failed validation; alert was not sent.");
      const symbol = escapeHtml(alert.token_symbol || alert.token_name || "TOKEN");
      const name = escapeHtml(alert.token_name || alert.token_symbol || "Starknet token");
      const buyUsd = formatUsd(alert.buy_amount_usd);
      const price = formatTokenPrice(alert.token_price_usd);
      const priceLabel = alert.payload?.token_price_source === "trade_execution" ? "Execution price" : "Token price";
      const liquidity = formatLiquidityUsd(alert.payload?.liquidity_usd_raw ?? alert.liquidity_usd);
      const liquidityLabel = alert.payload?.liquidity_source === "ekubo" ? "Liquidity (Ekubo TVL)" : "Liquidity";
      const marketCapValue = alert.market_cap_usd ?? alert.payload?.market_cap_usd;
      const marketCap = marketCapValue !== null && marketCapValue !== undefined && marketCapValue !== ""
        ? formatUsd(marketCapValue)
        : "Not available";
      const marketCapLabel = alert.payload?.market_cap_source === "factory_total_supply_estimate" ? "FDV estimate" : "Market cap";

      const holderBalance = alert.payload?.holder_balance !== null &&
        alert.payload?.holder_balance !== undefined &&
        alert.payload?.holder_balance !== ""
        ? formatDisplayAmount(alert.payload.holder_balance)
        : "Not verified";

      const holderPercentage = formatHoldingPercent(alert.payload?.holder_percentage);
      const previousHolderPercentage = formatHoldingPercent(alert.payload?.holder_previous_percentage);
      const addedHolderPercentage = formatHoldingPercent(alert.payload?.holder_added_percentage);
      const holdingSummary = holderPercentage
        ? previousHolderPercentage && addedHolderPercentage
          ? `${holderPercentage} (was ${previousHolderPercentage}, +${addedHolderPercentage})`
          : holderPercentage
        : "Not verified";

      const buyer = alert.buyer_address
        ? `<a href="https://voyager.online/contract/${encodeURIComponent(alert.buyer_address)}">...${escapeHtml(String(alert.buyer_address).slice(-6))}</a>`
        : "Not verified";

      const tradeUrl = `https://kubofun.app/token/${encodeURIComponent(alert.token_address)}`;
      const chartUrl = `https://dexscreener.com/starknet/${encodeURIComponent(alert.token_address)}`;
      const heading = escapeHtml(group.alert_name || "KUBOFUN BUY!");

      const message =
        `🚀 <b>${heading}</b> · Starknet\n\n` +
        `<b>${name} (${symbol})</b>\n` +
        `💵 Purchase: <b>${buyUsd}</b>\n` +
        `🪙 Received: <b>${escapeHtml(tokenAmount)} ${symbol}</b>\n` +
        `📈 ${priceLabel}: ${price}\n` +
        `🏷 ${marketCapLabel}: ${marketCap}\n` +
        `💧 ${liquidityLabel}: ${liquidity}\n\n` +
        `👤 Buyer wallet: ${buyer}\n` +
        `💼 Buyer balance: ${holderBalance} ${symbol}\n` +
        `📊 Holding: ${holdingSummary}\n\n` +
        `🔄 <a href="${tradeUrl}">Trade on Kubofun</a>\n` +
        `📊 <a href="${chartUrl}">Chart on DexScreener</a>`;

      let sent;
      try {
        const imageBytes = await renderBuyAlertImage(
          alert.buy_amount_usd,
          alert.token_symbol || alert.token_name
        );
        sent = await telegramPhoto(group.telegram_chat_id, imageBytes, message);
      } catch (photoError) {
        // Never send the old logo-only image if dynamic rendering fails.
        console.warn(
          `Dynamic BUY image unavailable; sending text fallback: ${photoError.message}`
        );
        sent = await telegram("sendMessage", {
          chat_id: group.telegram_chat_id,
          text: message,
          parse_mode: "HTML",
          disable_web_page_preview: true,
        });
      }

      if (!sent?.message_id) {
        throw new Error("Telegram did not return a message ID.");
      }

      await db(`buybot_alerts?id=eq.${alert.id}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          delivery_status: "sent",
          telegram_message_id: sent.message_id,
          sent_at: new Date().toISOString(),
          attempts: Number(alert.attempts || 0) + 1,
          last_error: null,
        }),
      });

      console.log(`Delivered BUY alert ${alert.id}`);
    } catch (error) {
      const attempts = Number(alert.attempts || 0) + 1;
      const errorMessage = String(error?.message || error).slice(0, 500);

      console.error(`Alert ${alert.id} delivery failed:`, errorMessage);

      await db(`buybot_alerts?id=eq.${alert.id}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          attempts,
          last_error: errorMessage,
          delivery_status: "failed",
          next_attempt_at: attempts < MAX_ATTEMPTS
            ? new Date(Date.now() + Math.min(3600000, 15000 * (2 ** (attempts - 1)))).toISOString()
            : null,
        }),
      });
    }
  }
}

 
async function deliverPendingAlerts() {
  await db("buybot_monitor_state?on_conflict=adapter_id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      adapter_id: DELIVERY_ADAPTER,
      chain: "starknet",
      last_scanned_block: 0,
      updated_at: new Date().toISOString(),
    }),
  });

  const acquired = await deliveryLease.acquire();
  if (!acquired) {
    console.log("Another BuyBot delivery invocation owns the delivery lease.");
    return;
  }

  deliveryLease.startHeartbeat();
  try {
    await deliverPendingAlertsUnlocked();
  } finally {
    await deliveryLease.release();
  }
}


const WEBHOOK_SECRET = Deno.env.get("BUYBOT_TELEGRAM_WEBHOOK_SECRET");
const INTERNAL_SECRET = Deno.env.get("BUYBOT_INTERNAL_SECRET");

function constantTimeEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const internalHeader = req.headers.get("x-buybot-internal-secret") || "";
  if (constantTimeEqual(internalHeader, INTERNAL_SECRET)) {
    try {
      await deliverPendingAlerts();
      return Response.json({ ok: true, action: "delivery" });
    } catch (error) {
      console.error("Internal BuyBot action failed:", error);
      return Response.json({ ok: false, error: "Internal action failed" }, { status: 500 });
    }
  }

  const webhookHeader = req.headers.get("x-telegram-bot-api-secret-token") || "";
  if (!constantTimeEqual(webhookHeader, WEBHOOK_SECRET)) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const update = await req.json();
    const bot = await telegram("getMe");
    await handleMessage(update?.message, bot.id);
    await deliverPendingAlerts();
    return Response.json({ ok: true });
  } catch (error) {
    console.error("Telegram webhook failed:", error);
    // Return 200 for malformed/unsupported updates to avoid Telegram retry storms.
    return Response.json({ ok: false, error: "Update processing failed" }, { status: 200 });
  }
});
