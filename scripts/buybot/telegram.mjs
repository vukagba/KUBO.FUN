import https from "node:https";
import { RpcProvider } from "starknet";

const BOT_TOKEN = process.env.BUYBOT_TELEGRAM_BOT_TOKEN;
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
const SUPABASE_KEY =
  process.env.SUPABASE_SECRET_KEY ||
  process.env.SUPABASE_SERVICE_ROLE_KEY;

const RPC_URL =
  process.env.STARKNET_RPC_URL ||
  "https://api.zan.top/public/starknet-mainnet/rpc/v0_10";

const ADAPTER_ID = "starknet:ekubo:swapped:v1";
const POLL_SECONDS = 20;
const DELIVERY_BATCH = 20;
const MAX_ATTEMPTS = 5;

if (!BOT_TOKEN || !SUPABASE_URL || !SUPABASE_KEY) {
  throw new Error("Missing BuyBot Telegram or Supabase environment variables.");
}

const provider = new RpcProvider({ nodeUrl: RPC_URL });
let updateOffset = 0;
let botUserId = null;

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

function formatUnits(raw, decimals = 18) {
  try {
    const value = BigInt(raw);
    const scale = 10n ** BigInt(decimals);
    const whole = value / scale;
    const fraction = (value % scale)
      .toString()
      .padStart(decimals, "0")
      .replace(/0+$/, "");

    return fraction
      ? `${whole.toLocaleString("en-US")}.${fraction}`
      : whole.toLocaleString("en-US");
  } catch {
    return "N/A";
  }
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

async function db(path, options = {}) {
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

async function telegram(method, payload = {}) {
  const requestOnFamily = (family) =>
    new Promise((resolve, reject) => {
      const request = https.request(
        {
          hostname: "api.telegram.org",
          path: `/bot${BOT_TOKEN}/${method}`,
          method: "POST",
          family,
          headers: { "Content-Type": "application/json" },
          timeout: 35000,
        },
        (response) => {
          let body = "";
          response.setEncoding("utf8");
          response.on("data", (chunk) => body += chunk);
          response.on("end", () => {
            let data;
            try {
              data = JSON.parse(body);
            } catch {
              const error = new Error(
                `Telegram ${method} returned invalid JSON.`
              );
              error.retryable = true;
              reject(error);
              return;
            }

            if (
              response.statusCode < 200 ||
              response.statusCode >= 300 ||
              !data.ok
            ) {
              const error = new Error(
                `Telegram ${method} failed: ${
                  data.description || response.statusCode
                }`
              );
              error.retryable =
                response.statusCode === 429 ||
                response.statusCode >= 500;
              reject(error);
              return;
            }

            resolve(data.result);
          });
        }
      );

      request.on("timeout", () =>
        request.destroy(new Error(`Telegram ${method} timed out on IPv${family}.`))
      );
      request.on("error", reject);
      request.write(JSON.stringify(payload));
      request.end();
    });

  const families = [4, 6];
  let lastError;

  for (let attempt = 1; attempt <= 3; attempt++) {
    for (const family of families) {
      try {
        return await requestOnFamily(family);
      } catch (error) {
        lastError = error;
        console.error(
          `Telegram ${method}: IPv${family} attempt ${attempt} failed: ${error.message}`
        );

        if (error.retryable === false) {
          throw error;
        }
      }
    }

    if (attempt < 3) {
      await new Promise((resolve) =>
        setTimeout(resolve, attempt * 2000)
      );
    }
  }

  throw new Error(
    `Telegram ${method} failed on IPv4 and IPv6 after 3 attempts each. Last error: ${
      lastError?.message || "Unknown connection error"
    }`
  );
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

async function registerGroup(message) {
  const chat = message.chat;

  if (!["group", "supergroup"].includes(chat.type)) {
    await reply(chat.id, "Use /groups here to manage your registered groups.");
    return;
  }

  if (!(await isGroupAdmin(chat.id, message.from?.id))) {
    await reply(chat.id, "A group administrator must register Kubofun BuyBot.");
    return;
  }

  if (!botUserId) throw new Error("Bot identity is not ready.");

  const botMember = await telegram("getChatMember", {
    chat_id: chat.id,
    user_id: botUserId,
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

async function resolveManagedGroup(chatId, groupId) {
  if (!groupId || !/^-?\d+$/.test(String(groupId))) {
    await reply(chatId, "Please provide a valid group chat ID. Use /groups to find it.");
    return null;
  }

  const group = await getGroup(groupId);

  if (!group) {
    await reply(chatId, "That group is not registered. Run /start in the group first.");
    return null;
  }

  if (!(await isGroupAdmin(group.telegram_chat_id, chatId === undefined ? null : currentUserId))) {
    await reply(chatId, "Only an administrator of that Telegram group can manage it.");
    return null;
  }

  return group;
}

let currentUserId = null;

function decodeShortString(value) {
  try {
    let hex = BigInt(value).toString(16);
    if (hex.length % 2) hex = `0${hex}`;
    return Buffer.from(hex, "hex").toString("utf8").replace(/\0/g, "").trim();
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

async function addToken(chatId, group, args) {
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
        added_by_telegram_user_id: currentUserId,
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

async function handleMessage(message) {
  if (!message?.text || !message.chat || !message.from) return;

  const chatId = message.chat.id;
  const isPrivate = message.chat.type === "private";
  const parts = message.text.trim().split(/\s+/);
  const command = (parts.shift() || "").split("@")[0].toLowerCase();

  // Groups are for registration and BUY alerts only.
  if (!isPrivate) {
    if (command === "/start") {
      await registerGroup(message);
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

  currentUserId = message.from.id;

  try {
    const groupChatId = parts.shift();
    const group = await resolveManagedGroup(chatId, groupChatId);

    if (!group) return;

    switch (command) {
      case "/addtoken":
        await addToken(chatId, group, parts);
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
  } finally {
    currentUserId = null;
  }
}

async function getTokenDecimals(groupId, tokenAddress) {
  const rows = await db(
    `buybot_monitored_tokens?select=token_decimals&group_id=eq.${groupId}&token_address=eq.${encodeURIComponent(tokenAddress)}&limit=1`
  );

  return Number(rows[0]?.token_decimals ?? 18);
}

async function deliverPendingAlerts() {
  const retryTime = encodeURIComponent(new Date().toISOString());

  const alerts = await db(
    `buybot_alerts?select=*&or=(and(delivery_status.eq.pending,next_attempt_at.is.null),and(delivery_status.eq.failed,next_attempt_at.lte.${retryTime}))&order=created_at.asc&limit=${DELIVERY_BATCH}`
  );

  for (const alert of alerts) {
    try {
      const groups = await db(
        `buybot_groups?select=telegram_chat_id,enabled,alert_name&id=eq.${alert.group_id}&limit=1`
      );

      const group = groups[0];
      if (!group || !group.enabled) continue;

      const decimals = await getTokenDecimals(alert.group_id, alert.token_address);
      const tokenAmount = formatUnits(alert.token_amount, decimals);
      const symbol = escapeHtml(alert.token_symbol || alert.token_name || "TOKEN");
      const name = escapeHtml(alert.token_name || alert.token_symbol || "Starknet token");
      const tokenAddress = escapeHtml(alert.token_address);
      const buyUsd = formatUsd(alert.buy_amount_usd);
      const price = formatUsd(alert.token_price_usd);
      const priceLabel = alert.payload?.token_price_source === "buy_execution"
        ? "Buy price"
        : "Token price";
      const liquidity = formatUsd(alert.liquidity_usd);
      const marketCapValue = alert.market_cap_usd ?? alert.payload?.market_cap_usd;
      const marketCap = marketCapValue !== null && marketCapValue !== undefined && marketCapValue !== ""
        ? formatUsd(marketCapValue)
        : "Not available";
      const marketCapLabel = alert.payload?.token_price_source === "buy_execution"
        ? "Implied market cap"
        : "Market cap";

      const holderBalance = alert.payload?.holder_balance !== null &&
        alert.payload?.holder_balance !== undefined &&
        alert.payload?.holder_balance !== ""
        ? escapeHtml(alert.payload.holder_balance)
        : "Not verified";

      const holderPercentage = alert.payload?.holder_percentage !== null &&
        alert.payload?.holder_percentage !== undefined &&
        alert.payload?.holder_percentage !== ""
        ? escapeHtml(alert.payload.holder_percentage)
        : "Not verified";

      const holderStatus = alert.is_new_holder
        ? "New holder (block-level)"
        : alert.payload?.holder_status_note ||
          (alert.buyer_address
            ? "Existing / not verified as new"
            : "Not verified");

      const buyer = alert.buyer_address
        ? `<a href="https://voyager.online/contract/${encodeURIComponent(alert.buyer_address)}">${escapeHtml(alert.buyer_address)}</a>`
        : "Not verified";

      const tradeUrl = `https://kubo-fun.vercel.app/token/${encodeURIComponent(alert.token_address)}`;
      const chartUrl = `https://dexscreener.com/starknet/${encodeURIComponent(alert.token_address)}`;
      const txUrl = `https://voyager.online/tx/${encodeURIComponent(alert.transaction_hash)}`;
      const heading = escapeHtml(group.alert_name || "KUBOFUN BUY!");

      const message =
        `🚀 <b>${heading}</b> · Starknet\n\n` +
        `<b>${name} (${symbol})</b>\n` +
        `💵 Purchase: <b>${buyUsd}</b>\n` +
        `🪙 Received: <b>${escapeHtml(tokenAmount)} ${symbol}</b>\n` +
        `📈 ${priceLabel}: ${price}\n` +
        `🏷 ${marketCapLabel}: ${marketCap}\n` +
        `💧 Liquidity: ${liquidity}\n\n` +
        `👤 Buyer wallet: ${buyer}\n` +
        `🆕 Holder status: ${holderStatus}\n` +
        `💼 Buyer balance: ${holderBalance} (${holderPercentage})\n\n` +
        `🔄 <a href="${tradeUrl}">Trade on Kubofun</a>\n` +
        `📊 <a href="${chartUrl}">Chart on DexScreener</a>\n` +
        `📄 <a href="${txUrl}">Transaction on Voyager</a>\n\n` +
        `<code>${tokenAddress}</code>`;

      const alertImage =
        "https://raw.githubusercontent.com/vukagba/KUBO.FUN/5725bfb/kubofun-telegram-640x360.png";

      let sent;
      try {
        sent = await telegram("sendPhoto", {
          chat_id: group.telegram_chat_id,
          photo: alertImage,
          caption: message,
          parse_mode: "HTML",
        });
      } catch (photoError) {
        // Keep alerts flowing if Telegram cannot retrieve the hosted image.
        console.warn(
          `Branded BUY image unavailable; sending text fallback: ${photoError.message}`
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

async function pollUpdates() {
  const updates = await telegram("getUpdates", {
    offset: updateOffset,
    timeout: POLL_SECONDS,
    allowed_updates: ["message"],
  });

  for (const update of updates) {
    updateOffset = Math.max(updateOffset, update.update_id + 1);

    try {
      await handleMessage(update.message);
    } catch (error) {
      console.error("Telegram update failed:", error);
    }

    await db("buybot_bot_state?on_conflict=state_key", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({
        state_key: "telegram_update_offset",
        state_value: updateOffset,
        updated_at: new Date().toISOString(),
      }),
    });
  }
}

async function main() {
  const bot = await telegram("getMe");
  botUserId = bot.id;

  console.log(`Kubofun BuyBot Telegram connected as @${bot.username}.`);

  const savedOffset = await db(
    "buybot_bot_state?select=state_value&state_key=eq.telegram_update_offset&limit=1"
  );

  updateOffset = Number(savedOffset[0]?.state_value || 0);

  console.log("Private group management and BUY-only group delivery are active.");

  while (true) {
    try {
      await deliverPendingAlerts();
      await pollUpdates();
    } catch (error) {
      console.error("Telegram bot loop failed:", error);
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
