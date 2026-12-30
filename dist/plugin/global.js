"use strict";

// shared/constants.ts
var CLIENT_NAME = "IINA Emby Plugin";
var DEVICE_NAME = "IINA";
var CLIENT_VERSION = true ? "0.8.12" : "0.1.0";
var WINDOW_DIMENSIONS = {
  DEFAULT_WIDTH: 960,
  DEFAULT_HEIGHT: 680,
  MIN_WIDTH: 320,
  MIN_HEIGHT: 400
};
var WINDOW_PREF_KEYS = {
  WIDTH: "standalone_window_width",
  HEIGHT: "standalone_window_height"
};

// shared/utils/auth.ts
function buildAuthorizationHeader(identity, token) {
  const parts = [
    `Client="${identity?.clientName || CLIENT_NAME}"`,
    `Device="${identity?.deviceName || DEVICE_NAME}"`,
    `DeviceId="${identity?.deviceId || "iina-emby"}"`,
    `Version="${identity?.version || CLIENT_VERSION}"`
  ];
  if (token) {
    parts.push(`Token="${token}"`);
  }
  return `MediaBrowser ${parts.join(", ")}`;
}
function buildEmbyHeaders(identity, token, extraHeaders) {
  const auth = buildAuthorizationHeader(identity, token);
  const headers = {
    Authorization: auth,
    Accept: "application/json",
    ...extraHeaders || {}
  };
  return headers;
}

// shared/utils/time.ts
var TICKS_PER_SECOND = 1e7;
function ticksToSeconds(ticks) {
  if (!ticks || typeof ticks !== "number" || ticks < 0) {
    return 0;
  }
  return Math.floor(ticks / TICKS_PER_SECOND);
}
function secondsToTicks(seconds) {
  if (!seconds || typeof seconds !== "number" || seconds < 0) {
    return 0;
  }
  return Math.floor(seconds * TICKS_PER_SECOND);
}

// shared/utils/url.ts
function cleanServerUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  let cleaned = rawUrl.trim();
  if (!cleaned.startsWith("http://") && !cleaned.startsWith("https://")) {
    cleaned = `http://${cleaned}`;
  }
  try {
    const parsed = new URL(cleaned);
    parsed.username = "";
    parsed.password = "";
    cleaned = parsed.origin + (parsed.pathname === "/" ? "" : parsed.pathname);
  } catch {
    cleaned = cleaned.replace(/^(https?:\/\/)[^/@]+@/i, "$1");
  }
  return cleaned.replace(/\/web(?:\/.*)?$/i, "").replace(/\/$/, "");
}
function sanitizeStreamUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return rawUrl;
  let cleaned = rawUrl.trim();
  try {
    const parsed = new URL(cleaned);
    parsed.username = "";
    parsed.password = "";
    cleaned = parsed.toString();
  } catch {
    cleaned = cleaned.replace(/^(https?:\/\/)[^/@]+@/i, "$1");
  }
  cleaned = cleaned.replace(/([?&])ApiKey=/i, "$1api_key=");
  return cleaned;
}

// shared/utils/webp-decoder.ts
var decodeQueue = Promise.resolve();

// plugin/src/lib/webview-bridge.ts
function createBridgeDeps({
  preferences: preferences2,
  utils: utils2,
  log,
  getClientIdentity: getClientIdentity2,
  serverStore,
  onPlayMedia,
  onPlayMediaList,
  core
}) {
  return {
    core,
    preferences: preferences2,
    utils: utils2,
    log,
    getClientIdentity: getClientIdentity2,
    getStoredEmbySession: serverStore.getStoredEmbySession,
    clearEmbySession: serverStore.clearEmbySession,
    loadStoredServers: serverStore.loadStoredServers,
    getActiveServerId: serverStore.getActiveServerId,
    setActiveServerId: serverStore.setActiveServerId,
    addOrUpdateServer: serverStore.addOrUpdateServer,
    removeServer: serverStore.removeServer,
    switchActiveServer: serverStore.switchActiveServer,
    onPlayMedia,
    onPlayMediaList
  };
}
function buildPreferencesPayload(preferences2) {
  if (!preferences2) return {};
  return {
    auto_open_on_launch: preferences2.get("auto_open_on_launch") !== false,
    open_in_new_window: Boolean(preferences2.get("open_in_new_window")),
    sync_playback_progress: preferences2.get("sync_playback_progress") !== false,
    reopen_browser_on_playback_end: preferences2.get("reopen_browser_on_playback_end") !== false,
    autoplay_next_episode: preferences2.get("autoplay_next_episode") !== false,
    auto_skip_intro: preferences2.get("auto_skip_intro") !== false,
    auto_skip_outro: preferences2.get("auto_skip_outro") !== false,
    auto_download_enabled: preferences2.get("auto_download_enabled") !== false,
    debug_logging: Boolean(preferences2.get("debug_logging")),
    remember_track_selections: preferences2.get("remember_track_selections") !== false,
    preferred_audio_language: preferences2.get("preferred_audio_language") || "zh,chi,ja,jpn,en,eng",
    preferred_audio_channel: preferences2.get("preferred_audio_channel") || "auto",
    preferred_subtitle_language: preferences2.get("preferred_subtitle_language") || "zh,chi,chs,sc,cht,tc,en",
    auto_select_subtitles: preferences2.get("auto_select_subtitles") !== false,
    performance_mode: Boolean(preferences2.get("performance_mode")),
    emby_track_preferences: preferences2.get("emby_track_preferences"),
    emby_series_track_preferences: preferences2.get("emby_series_track_preferences")
  };
}
function registerBridgeHandlers(view, deps, options) {
  view.onMessage("get-preferences", () => {
    view.postMessage("preferences-data", buildPreferencesPayload(deps.preferences));
  });
  view.onMessage("set-preference", (data) => {
    if (deps.preferences && data?.key) {
      deps.log(`Setting preference: ${data.key} = ${data.value}`);
      deps.preferences.set(data.key, data.value);
      view.postMessage("preferences-data", buildPreferencesPayload(deps.preferences));
    }
  });
  view.onMessage("get-window-context", () => {
    view.postMessage("window-context", { isStandalone: Boolean(options?.isStandalone) });
  });
  view.onMessage("get-client-identity", () => {
    view.postMessage("client-identity", deps.getClientIdentity());
  });
  view.onMessage("get-session", () => {
    view.postMessage("session-data", deps.getStoredEmbySession());
  });
  view.onMessage("clear-session", () => {
    deps.clearEmbySession();
  });
  view.onMessage("store-session", (data) => {
    if (data?.serverUrl && data?.accessToken) {
      const server = deps.addOrUpdateServer({
        id: data.id,
        serverUrl: data.serverUrl,
        accessToken: data.accessToken,
        serverName: data.serverName || "",
        userId: data.userId || "",
        username: data.username || "",
        password: data.password,
        user: data.user
      });
      if (server) {
        deps.setActiveServerId(server.id);
        view.postMessage("servers-updated", {
          servers: deps.loadStoredServers(),
          activeServerId: server.id
        });
      }
    }
  });
  view.onMessage("get-servers", () => {
    const servers = deps.loadStoredServers();
    const activeServerId = deps.getActiveServerId();
    view.postMessage("servers-list", { servers, activeServerId });
  });
  view.onMessage("remove-server", (data) => {
    if (data?.serverId) {
      deps.removeServer(data.serverId);
    }
  });
  view.onMessage("switch-server", (data) => {
    if (data?.serverId) {
      deps.switchActiveServer(data.serverId);
    }
  });
  view.onMessage("open-external-url", (data) => {
    if (data?.url) {
      deps.log(`Opening external URL: ${data.url}`);
      try {
        const success = deps.utils.open(data.url);
        if (success) {
          deps.log("Successfully opened URL in browser");
          if (data.title) {
            deps.core?.osd(`Opened ${data.title} in browser`);
          } else {
            deps.core?.osd("Opened Emby page in browser");
          }
        } else {
          throw new Error("utils.open returned false");
        }
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : String(error);
        deps.log.error(`Failed to open external URL: ${errorMsg}`);
        deps.core?.osd("Failed to open Emby page in browser");
        deps.log.error(`URL that failed to open: ${data.url}`);
      }
    } else {
      deps.log("Invalid open-external-url message - missing URL");
    }
  });
  view.onMessage("play-media", (data) => {
    deps.onPlayMedia(data);
    if (options?.closeOnPlay && typeof view.close === "function") {
      view.close();
    }
  });
  view.onMessage("play-media-list", (data) => {
    deps.onPlayMediaList(data);
    if (options?.closeOnPlay && typeof view.close === "function") {
      view.close();
    }
  });
}
function sendInitialBridgeState(view, deps) {
  view.postMessage("client-identity", deps.getClientIdentity());
  const servers = deps.loadStoredServers();
  const activeServerId = deps.getActiveServerId();
  if (servers.length > 0) {
    view.postMessage("servers-list", { servers, activeServerId });
  }
  const sessionData = deps.getStoredEmbySession();
  if (sessionData) {
    view.postMessage("session-available", sessionData);
  }
  if (deps.preferences) {
    view.postMessage("preferences-data", buildPreferencesPayload(deps.preferences));
  }
}

// plugin/src/lib/browser-window.ts
function createBrowserWindowManager({ core, sidebar, standaloneWindow: standaloneWindow2, preferences: preferences2, bridgeDeps: bridgeDeps2, log }) {
  let standaloneInitialized = false;
  function openEmbyStandaloneWindow2() {
    try {
      log("Opening standalone Emby browser window");
      if (!standaloneInitialized) {
        standaloneInitialized = true;
        standaloneWindow2.loadFile("dist/client/index.html");
        let windowX = preferences2.get("window_x") ?? 120;
        let windowY = preferences2.get("window_y") ?? 145;
        const savedWidth = preferences2.get(WINDOW_PREF_KEYS.WIDTH);
        const savedHeight = preferences2.get(WINDOW_PREF_KEYS.HEIGHT);
        const width = typeof savedWidth === "number" && savedWidth >= WINDOW_DIMENSIONS.MIN_WIDTH ? savedWidth : WINDOW_DIMENSIONS.DEFAULT_WIDTH;
        const height = typeof savedHeight === "number" && savedHeight >= WINDOW_DIMENSIONS.MIN_HEIGHT ? savedHeight : WINDOW_DIMENSIONS.DEFAULT_HEIGHT;
        standaloneWindow2.setFrame(width, height, Math.round(windowX), Math.round(windowY));
        const saWithProps = standaloneWindow2;
        if (typeof saWithProps.setProperty === "function") {
          saWithProps.setProperty({
            title: "Emby Browser",
            resizable: true,
            hideTitleBar: true,
            fullSizeContentView: true,
            enableWebInspector: true
          });
        }
        let persistPosTimer = null;
        const schedulePersistWindowPosition = () => {
          if (persistPosTimer) {
            clearTimeout(persistPosTimer);
          }
          persistPosTimer = setTimeout(() => {
            persistPosTimer = null;
            preferences2.set("window_x", Math.round(windowX));
            preferences2.set("window_y", Math.round(windowY));
            preferences2.sync();
          }, 300);
        };
        standaloneWindow2.onMessage("move-window", (data) => {
          if (typeof data?.dx === "number" && typeof data?.dy === "number") {
            windowX += data.dx;
            windowY -= data.dy;
            standaloneWindow2.setFrame(null, null, Math.round(windowX), Math.round(windowY));
            schedulePersistWindowPosition();
          } else if (typeof data?.x === "number" && typeof data?.y === "number") {
            windowX = data.x;
            windowY = data.y;
            standaloneWindow2.setFrame(null, null, Math.round(windowX), Math.round(windowY));
            schedulePersistWindowPosition();
          }
        });
        standaloneWindow2.onMessage("save-window-size", (data) => {
          if (data?.width && data?.height && data.width >= WINDOW_DIMENSIONS.MIN_WIDTH && data.height >= WINDOW_DIMENSIONS.MIN_HEIGHT) {
            const w = Math.round(data.width);
            const h = Math.round(data.height);
            preferences2.set(WINDOW_PREF_KEYS.WIDTH, w);
            preferences2.set(WINDOW_PREF_KEYS.HEIGHT, h);
            preferences2.sync();
            log(`Saved standalone window size: ${w}x${h}`);
          }
        });
        registerBridgeHandlers(standaloneWindow2, bridgeDeps2, { closeOnPlay: false, isStandalone: true });
      }
      standaloneWindow2.open();
      standaloneWindow2.postMessage("window-context", { isStandalone: true });
      standaloneWindow2.postMessage("window-reopened", { timestamp: Date.now() });
      sendInitialBridgeState(standaloneWindow2, bridgeDeps2);
      log("Standalone Emby browser window opened successfully");
      const sessionData = bridgeDeps2.getStoredEmbySession();
      if (core) {
        if (sessionData) {
          core.osd(`Emby Browser opened in standalone window
Server: ${sessionData.serverUrl.replace(/^https?:\/\//, "")}`);
        } else {
          core.osd("Emby Browser opened in standalone window\nPlease login to access your media");
        }
      }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      log.error(`Failed to create standalone window: ${errorMsg}`);
    }
  }
  function showEmbyBrowser2() {
    log("Attempting to show Emby browser");
    let windowAvailable = false;
    if (core) {
      try {
        windowAvailable = Boolean(core.window?.loaded && core.window.visible);
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : String(error);
        log(`Could not read window state: ${errorMsg}`);
      }
    }
    if (windowAvailable && sidebar && typeof sidebar.show === "function") {
      try {
        initSidebar();
        sidebar.show();
        sidebar.postMessage("window-reopened", { timestamp: Date.now() });
        log("Sidebar shown successfully");
        return;
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : String(error);
        log(`Direct sidebar.show() failed: ${errorMsg}`);
      }
    } else {
      log(`No visible player window (windowAvailable=${windowAvailable}), using standalone`);
    }
    openEmbyStandaloneWindow2();
  }
  let sidebarInitialized = false;
  function initSidebar() {
    if (!sidebar || sidebarInitialized) return;
    sidebarInitialized = true;
    sidebar.loadFile("dist/client/index.html");
    registerBridgeHandlers(sidebar, bridgeDeps2, { closeOnPlay: false, isStandalone: false });
    sidebar.postMessage("window-context", { isStandalone: false });
  }
  return {
    openEmbyStandaloneWindow: openEmbyStandaloneWindow2,
    showEmbyBrowser: showEmbyBrowser2,
    initSidebar
  };
}

// plugin/src/lib/debug-log.ts
var MAX_LOG_LENGTH = 600;
var MAX_KEYS = 8;
var SECRET_QUERY_PARAM = /([?&](?:api_key|apikey|api-key|x-emby-token)=)[^&\s"']+/gi;
var SECRET_TOKEN_FIELD = /((?:token|accesstoken|api_key)"?\s*[:=]\s*"?)[A-Za-z0-9._-]{8,}/gi;
function redactSecrets(value) {
  return String(value).replace(SECRET_QUERY_PARAM, "$1[redacted]").replace(SECRET_TOKEN_FIELD, "$1[redacted]");
}
function truncateText(value, maxLength = MAX_LOG_LENGTH) {
  if (value.length <= maxLength) {
    return value;
  }
  return `${value.slice(0, maxLength)}\u2026[truncated ${value.length - maxLength} chars]`;
}
function serializeObject(value) {
  if (!value || typeof value !== "object") {
    return String(value);
  }
  if (value instanceof Error) {
    return `${value.name}: ${value.message}${value.stack ? `
${value.stack}` : ""}`;
  }
  if (Array.isArray(value)) {
    return `[Array(${value.length})]`;
  }
  const obj = value;
  const keys = Object.keys(obj);
  const picked = keys.slice(0, MAX_KEYS).reduce((acc, key) => {
    const item = obj[key];
    if (item === null || item === void 0 || typeof item === "number" || typeof item === "boolean") {
      acc[key] = item;
    } else if (typeof item === "string") {
      acc[key] = truncateText(item, 120);
    } else if (Array.isArray(item)) {
      acc[key] = `[Array(${item.length})]`;
    } else if (typeof item === "object") {
      acc[key] = "[Object]";
    } else {
      acc[key] = String(item);
    }
    return acc;
  }, {});
  if (keys.length > MAX_KEYS) {
    picked.__extraKeys = keys.length - MAX_KEYS;
  }
  return JSON.stringify(picked);
}
function serializeArg(arg) {
  if (arg === null || arg === void 0) {
    return String(arg);
  }
  if (typeof arg === "string") {
    return truncateText(arg);
  }
  if (typeof arg === "number" || typeof arg === "boolean" || typeof arg === "bigint") {
    return String(arg);
  }
  return truncateText(serializeObject(arg));
}
function formatMessage(prefix, parts) {
  const text = redactSecrets(parts.map(serializeArg).join(" | "));
  return `[iina-emby] ${prefix}: ${text}`;
}
var LOG_FILE_PATH = "/tmp/iina-emby.log";
function appendToFile(fileApi, text) {
  if (!fileApi) return;
  try {
    const timestamp = (/* @__PURE__ */ new Date()).toISOString().split("T")[1].slice(0, 8);
    const line = `[${timestamp}] ${text}
`;
    if (typeof fileApi.handle === "function") {
      const h = fileApi.handle(LOG_FILE_PATH, "write");
      if (h) {
        h.seekToEnd();
        h.write(line);
        if (typeof h.close === "function") {
          h.close();
        }
      }
    }
  } catch {
  }
}
function createDebugLogger(preferences2, loggerConsole, fileApi) {
  const isDebugEnabled = () => Boolean(preferences2?.get?.("debug_logging"));
  const debug = (...parts) => {
    if (isDebugEnabled()) {
      const msg = formatMessage("DEBUG", parts);
      appendToFile(fileApi, msg);
      loggerConsole.log(msg);
    }
  };
  const error = (...parts) => {
    const msg = formatMessage("ERROR", parts);
    if (isDebugEnabled()) {
      appendToFile(fileApi, msg);
    }
    if (typeof loggerConsole.error === "function") {
      loggerConsole.error(msg);
    } else {
      loggerConsole.log(msg);
    }
  };
  const warn = (...parts) => {
    const msg = formatMessage("WARN", parts);
    if (isDebugEnabled()) {
      appendToFile(fileApi, msg);
    }
    if (typeof loggerConsole.warn === "function") {
      loggerConsole.warn(msg);
    } else {
      loggerConsole.log(msg);
    }
  };
  const logger = (...parts) => {
    debug(...parts);
  };
  logger.debug = debug;
  logger.error = error;
  logger.warn = warn;
  return logger;
}

// plugin/src/lib/emby-api.ts
function createEmbyApi({ http: http2, preferences: preferences2, log }) {
  function getDeviceId() {
    let deviceId = preferences2.get("emby_device_id");
    if (!deviceId) {
      deviceId = `iina-emby-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
      preferences2.set("emby_device_id", deviceId);
      preferences2.sync();
    }
    return deviceId;
  }
  function getClientIdentity2() {
    return {
      clientName: CLIENT_NAME,
      deviceName: DEVICE_NAME,
      deviceId: getDeviceId(),
      version: CLIENT_VERSION
    };
  }
  function buildAuthorizationHeader2(apiKey) {
    return buildAuthorizationHeader(getClientIdentity2(), apiKey);
  }
  function buildEmbyHeaders2(apiKey, extraHeaders) {
    return buildEmbyHeaders(getClientIdentity2(), apiKey, extraHeaders);
  }
  function parseEmbyUrl(url) {
    try {
      log(`Attempting to parse URL: "${url}"`);
      if (!url) {
        log("URL is null or undefined");
        return null;
      }
      const protocolMatch = url.match(/^(https?):\/\/([^/]+)/);
      if (!protocolMatch) {
        log("Invalid URL format - no protocol/host found");
        return null;
      }
      const protocol = protocolMatch[1];
      const host = protocolMatch[2];
      const urlParts = url.split("?");
      const queryString = urlParts[1] || "";
      const baseMatch = urlParts[0].match(/^(https?:\/\/[^/]+.*?(?:\/emby)?)\/(?:Items|Videos|Audio)\//i);
      const serverBase = baseMatch ? baseMatch[1] : `${protocol}://${host}`;
      const pathname = urlParts[0].slice(serverBase.length);
      log(`Extracted serverBase: ${serverBase}`);
      log(`Extracted pathname: ${pathname}`);
      const pathMatch = pathname.match(/\/(?:Items|Videos|Audio)\/([^/]+)/);
      log(`Path match result: ${pathMatch ? pathMatch[0] : "no match"}`);
      if (!pathMatch) {
        log(`No item id found in pathname: ${pathname}`);
        return null;
      }
      const itemId = pathMatch[1];
      let apiKey = null;
      if (queryString) {
        const apiKeyMatch = queryString.match(/(?:^|&)(?:api_key|apikey|api-key|x-emby-token)=([^&]+)/i);
        if (apiKeyMatch) {
          apiKey = decodeURIComponent(apiKeyMatch[1]);
        }
      }
      log(`Extracted - itemId: ${itemId}, apiKey: ${apiKey ? "present" : "missing"}, serverBase: ${serverBase}`);
      if (!apiKey) {
        log("No API key found in URL parameters");
        return null;
      }
      return {
        serverBase,
        itemId,
        apiKey
      };
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      log(`Error parsing Emby URL: ${errorMsg}`);
      log(`Failed URL was: "${url}"`);
      return null;
    }
  }
  function isEmbyUrl(url) {
    if (!url || !/^https?:\/\//i.test(url)) {
      return false;
    }
    return url.includes("/Items/") && /[?&](?:api_key|apikey|api-key|x-emby-token)=/i.test(url) || url.toLowerCase().includes("emby") || /[?&](?:x-emby-token)=/i.test(url) || url.includes("/Audio/") || url.includes("/Videos/");
  }
  async function fetchPlaybackInfo(serverBase, itemId, apiKey, userId) {
    try {
      const userParam = userId ? `&UserId=${encodeURIComponent(userId)}` : "";
      const playbackUrl = `${serverBase}/Items/${itemId}/PlaybackInfo?api_key=${apiKey}${userParam}`;
      log(`Fetching playback info from: ${playbackUrl}`);
      const response = await http2.get(playbackUrl, {
        headers: buildEmbyHeaders2(apiKey, {
          Accept: "application/json"
        })
      });
      log("Response received");
      if (!response.data) {
        throw new Error("No data received from Emby API");
      }
      if (typeof response.data === "object" && response.data !== null) {
        const info = response.data;
        log("Response data is already parsed object");
        log(`MediaSources found: ${info.MediaSources ? info.MediaSources.length : "none"}`);
        return info;
      }
      log("Response data is string, parsing manually");
      const text = typeof response.data === "string" ? response.data : response.text;
      log(`Response.data preview: ${text.substring(0, 200)}`);
      return JSON.parse(text);
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      log(`Error fetching playback info: ${errorMsg}`);
      throw error;
    }
  }
  async function fetchItemMetadata(serverBase, itemId, apiKey, userId) {
    try {
      const query = [`api_key=${apiKey}`, "Fields=Chapters"].join("&");
      const metadataUrl = userId ? `${serverBase}/Users/${encodeURIComponent(userId)}/Items/${encodeURIComponent(itemId)}?${query}` : `${serverBase}/Items/${encodeURIComponent(itemId)}?${query}`;
      log(`Fetching item metadata from: ${metadataUrl}`);
      const response = await http2.get(metadataUrl, {
        headers: buildEmbyHeaders2(apiKey, {
          Accept: "application/json"
        })
      });
      log("Metadata response received");
      if (!response.data) {
        throw new Error("No metadata received from Emby API");
      }
      if (typeof response.data === "object" && response.data !== null) {
        const meta = response.data;
        log("Metadata is already parsed object");
        log(`Item name: ${meta.Name}`);
        log(`Item type: ${meta.Type}`);
        return meta;
      }
      log("Metadata is string, parsing manually");
      const text = typeof response.data === "string" ? response.data : response.text;
      log(`Metadata preview: ${text.substring(0, 200)}`);
      return JSON.parse(text);
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      log(`Error fetching item metadata: ${errorMsg}`);
      throw error;
    }
  }
  return {
    getClientIdentity: getClientIdentity2,
    buildAuthorizationHeader: buildAuthorizationHeader2,
    buildEmbyHeaders: buildEmbyHeaders2,
    parseEmbyUrl,
    isEmbyUrl,
    fetchPlaybackInfo,
    fetchItemMetadata,
    secondsToTicks,
    ticksToSeconds
  };
}

// plugin/src/lib/safe-http.ts
function createSafeHttp(utils2, log, iinaHttp) {
  async function request(method, url, options) {
    let finalUrl = url;
    if (options?.params) {
      const q = Object.entries(options.params).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
      if (q) {
        finalUrl += (finalUrl.includes("?") ? "&" : "?") + q;
      }
    }
    const methodLower = method.toLowerCase();
    if (iinaHttp && typeof iinaHttp[methodLower] === "function") {
      if (log) {
        log(`[safeHttp:native] ${method} ${finalUrl}`);
      }
      try {
        const reqOpts = {};
        if (options?.headers) {
          reqOpts.headers = options.headers;
        }
        if (options?.data !== void 0 && options?.data !== null) {
          reqOpts.data = options.data;
        }
        const fn = iinaHttp[methodLower].bind(iinaHttp);
        const res2 = await fn(finalUrl, reqOpts);
        let data2 = res2?.data;
        if (typeof data2 === "string") {
          try {
            data2 = JSON.parse(data2);
          } catch {
          }
        }
        const status = typeof res2?.status === "number" ? res2.status : 200;
        const text = typeof res2?.data === "string" ? res2.data : typeof res2?.text === "string" ? res2.text : JSON.stringify(res2?.data ?? "");
        return {
          status,
          statusCode: status,
          data: data2,
          text
        };
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        if (log) log.error(`[safeHttp:native] ${method} failed: ${errMsg}`);
        throw err;
      }
    }
    const timeout = options?.timeoutSeconds ?? 15;
    const args = ["-s", "-S", "-L", "--max-time", String(timeout), "-X", method];
    if (options?.headers) {
      for (const [k, v] of Object.entries(options.headers)) {
        args.push("-H", `${k}: ${v}`);
      }
    }
    if (options?.data !== void 0 && options?.data !== null) {
      const payload = typeof options.data === "string" ? options.data : JSON.stringify(options.data);
      args.push("-d", payload);
    }
    args.push("-w", "\n%{http_code}");
    args.push(finalUrl);
    if (log) {
      log(`[safeHttp:curl] ${method} ${finalUrl}`);
    }
    const res = await utils2.exec("/usr/bin/curl", args);
    if (res.status !== 0 && !res.stdout) {
      const errMsg = `curl ${method} failed with exit code ${res.status}: ${res.stderr || "unknown error"}`;
      if (log) log.error(`[safeHttp:curl] ${errMsg}`);
      throw new Error(errMsg);
    }
    const stdout = res.stdout || "";
    const lastNl = stdout.lastIndexOf("\n");
    let body = stdout;
    let statusCode = 200;
    if (lastNl !== -1) {
      body = stdout.substring(0, lastNl);
      const codeStr = stdout.substring(lastNl + 1).trim();
      const parsed = parseInt(codeStr, 10);
      if (!isNaN(parsed) && parsed > 0) {
        statusCode = parsed;
      }
    }
    let data = body;
    if (body) {
      try {
        data = JSON.parse(body);
      } catch {
      }
    }
    return {
      status: statusCode,
      statusCode,
      data,
      text: body
    };
  }
  async function download(url, destPath, timeoutSeconds = 30) {
    const resolved = typeof utils2.resolvePath === "function" ? utils2.resolvePath(destPath) : destPath;
    if (iinaHttp && typeof iinaHttp.download === "function") {
      if (log) {
        log(`[safeHttp:native] Download ${url} -> ${resolved}`);
      }
      try {
        await iinaHttp.download(url, resolved);
        return;
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        if (log) log.error(`[safeHttp:native] Download failed: ${errMsg}`);
        throw err;
      }
    }
    if (log) {
      log(`[safeHttp:curl] Download ${url} -> ${resolved}`);
    }
    if (resolved && resolved.includes("/")) {
      const dir = resolved.substring(0, resolved.lastIndexOf("/"));
      try {
        await utils2.exec("/bin/mkdir", ["-p", dir]);
      } catch {
      }
    }
    const args = ["-s", "-S", "-f", "-L", "--max-time", String(timeoutSeconds), "-o", resolved, url];
    const res = await utils2.exec("/usr/bin/curl", args);
    if (res.status !== 0) {
      const errMsg = `curl download failed with exit code ${res.status}: ${res.stderr || "unknown error"}`;
      if (log) log.error(`[safeHttp:curl] ${errMsg}`);
      throw new Error(errMsg);
    }
  }
  return {
    get: (url, opts) => request("GET", url, opts),
    post: (url, opts) => request("POST", url, opts),
    put: (url, opts) => request("PUT", url, opts),
    delete: (url, opts) => request("DELETE", url, opts),
    download
  };
}

// plugin/src/lib/server-session-store.ts
function createServerSessionStore({ preferences: preferences2, sidebar, standaloneWindow: standaloneWindow2, log }) {
  function notifyViews(name, data) {
    for (const view of [sidebar, standaloneWindow2]) {
      if (view && typeof view.postMessage === "function") {
        view.postMessage(name, data);
      }
    }
  }
  function loadStoredServers() {
    try {
      const serversJson = preferences2.get("emby_servers");
      if (!serversJson) return [];
      const servers = typeof serversJson === "string" ? JSON.parse(serversJson) : serversJson;
      if (!Array.isArray(servers)) return [];
      const usableServers = servers.filter((server) => server?.serverUrl && server.accessToken).map((server) => ({
        ...server,
        serverUrl: cleanServerUrl(server.serverUrl)
      }));
      const signedInUrls = new Set(usableServers.filter((server) => server.userId).map((server) => server.serverUrl));
      const validServers = usableServers.filter((server) => server.userId || !signedInUrls.has(server.serverUrl));
      if (validServers.length !== servers.length) {
        log(`Cleaned ${servers.length - validServers.length} redundant server entries`);
        saveStoredServers(validServers);
      }
      return validServers;
    } catch {
      log("Error loading stored servers, returning empty array");
      return [];
    }
  }
  function saveStoredServers(servers) {
    try {
      preferences2.set("emby_servers", JSON.stringify(servers));
      preferences2.sync();
      log(`Saved ${servers.length} server(s) to preferences`);
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      log.error(`Error saving servers: ${errorMsg}`);
    }
  }
  function getActiveServerId() {
    const id = preferences2.get("emby_active_server_id");
    return id || null;
  }
  function setActiveServerId(serverId) {
    preferences2.set("emby_active_server_id", serverId || "");
    preferences2.sync();
  }
  function addOrUpdateServer(serverData) {
    try {
      const servers = loadStoredServers();
      const normalizedUrl = cleanServerUrl(serverData.serverUrl);
      const isSameUrl = (server) => server.serverUrl.replace(/\/$/, "") === normalizedUrl;
      let existingIndex = -1;
      if (serverData.id) {
        existingIndex = servers.findIndex((server) => server.id === serverData.id);
      }
      if (existingIndex < 0 && serverData.userId) {
        existingIndex = servers.findIndex((server) => isSameUrl(server) && server.userId === serverData.userId);
      }
      if (existingIndex < 0) {
        existingIndex = servers.findIndex((server) => isSameUrl(server) && !server.userId);
      }
      const serverEntry = {
        id: existingIndex >= 0 ? servers[existingIndex].id : serverData.id || `srv-${Date.now()}`,
        serverUrl: normalizedUrl,
        serverName: serverData.serverName || normalizedUrl,
        accessToken: serverData.accessToken,
        userId: serverData.userId || "",
        username: serverData.username || "",
        password: serverData.password !== void 0 ? serverData.password : existingIndex >= 0 ? servers[existingIndex].password : void 0,
        user: serverData.user || (existingIndex >= 0 ? servers[existingIndex].user : void 0),
        addedAt: existingIndex >= 0 ? servers[existingIndex].addedAt : Date.now(),
        updatedAt: Date.now()
      };
      if (existingIndex >= 0) {
        servers[existingIndex] = serverEntry;
        log(`Updated existing server: ${serverEntry.serverName}`);
      } else {
        servers.push(serverEntry);
        log(`Added new server: ${serverEntry.serverName}`);
      }
      saveStoredServers(servers);
      if (servers.length === 1 || !getActiveServerId()) {
        setActiveServerId(serverEntry.id);
      }
      return serverEntry;
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      log.error(`Error adding/updating server: ${errorMsg}`);
      return null;
    }
  }
  function removeServer(serverId) {
    try {
      let servers = loadStoredServers();
      servers = servers.filter((server) => server.id !== serverId);
      saveStoredServers(servers);
      if (getActiveServerId() === serverId) {
        setActiveServerId(servers.length > 0 ? servers[0].id : null);
      }
      log(`Removed server: ${serverId}`);
      notifyViews("servers-updated", { servers, activeServerId: getActiveServerId() });
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      log.error(`Error removing server: ${errorMsg}`);
    }
  }
  function getActiveServer() {
    try {
      const servers = loadStoredServers();
      const activeId = getActiveServerId();
      if (activeId) {
        const activeServer = servers.find((server) => server.id === activeId);
        if (activeServer) return activeServer;
      }
      return servers.length > 0 ? servers[0] : null;
    } catch {
      return null;
    }
  }
  function switchActiveServer(serverId) {
    const servers = loadStoredServers();
    const server = servers.find((item) => item.id === serverId);
    if (server) {
      setActiveServerId(serverId);
      log(`Switched active server to: ${server.serverName}`);
      notifyViews("server-switched", { server, servers, activeServerId: serverId });
    }
  }
  function storeEmbySession(serverBase, apiKey) {
    try {
      const normalizedUrl = String(serverBase || "").replace(/\/$/, "");
      const signedIn = loadStoredServers().find((server2) => server2.userId && server2.serverUrl.replace(/\/$/, "") === normalizedUrl);
      if (signedIn) {
        log(`Server ${normalizedUrl} is already signed in as ${signedIn.username || signedIn.userId}`);
        notifyViews("session-available", {
          serverUrl: signedIn.serverUrl,
          accessToken: signedIn.accessToken,
          serverId: signedIn.id
        });
        return;
      }
      log(`Storing Emby session data for: ${serverBase}`);
      const server = addOrUpdateServer({
        serverUrl: serverBase,
        accessToken: apiKey
      });
      if (server) {
        notifyViews("session-available", {
          serverUrl: server.serverUrl,
          accessToken: server.accessToken,
          serverId: server.id
        });
      }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      log.error(`Error storing Emby session: ${errorMsg}`);
    }
  }
  function clearEmbySession() {
    try {
      log("Clearing all Emby session data");
      saveStoredServers([]);
      setActiveServerId(null);
      notifyViews("session-cleared", {});
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      log.error(`Error clearing Emby session: ${errorMsg}`);
    }
  }
  function getStoredEmbySession() {
    try {
      const server = getActiveServer();
      if (!server) {
        log("No stored server found");
        return null;
      }
      log(`Retrieved active server: ${server.serverName} (${server.serverUrl})`);
      return {
        serverUrl: server.serverUrl,
        accessToken: server.accessToken,
        serverId: server.id,
        serverName: server.serverName,
        userId: server.userId,
        username: server.username,
        password: server.password
      };
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      log.error(`Error retrieving Emby session: ${errorMsg}`);
      return null;
    }
  }
  return {
    loadStoredServers,
    saveStoredServers,
    getActiveServerId,
    setActiveServerId,
    addOrUpdateServer,
    removeServer,
    getActiveServer,
    switchActiveServer,
    storeEmbySession,
    clearEmbySession,
    getStoredEmbySession
  };
}

// plugin/src/global.ts
var { global, console, preferences, standaloneWindow, utils, http, menu, file } = iina;
var debugLog = createDebugLogger(preferences, console, file);
debugLog("Emby Plugin Global Entry loaded");
console.log("[iina-emby] Global Entry initialized");
var safeHttp = createSafeHttp(utils, debugLog, http);
var { getClientIdentity } = createEmbyApi({
  http: safeHttp,
  preferences,
  log: debugLog
});
var serverSessionStore = createServerSessionStore({
  preferences,
  standaloneWindow,
  log: debugLog
});
var activePlayerTarget = null;
var activePlayerLabel = null;
var latestPendingPlayData = null;
var latestPendingPlayListData = null;
function extractItemIdFromPlayData(data) {
  if (!data) return null;
  if (typeof data.itemId === "string" && data.itemId.trim()) {
    return data.itemId.trim().toLowerCase();
  }
  const url = data.streamUrl || data.url;
  if (!url) return null;
  const match = String(url).match(/\/(?:Items|Videos|Audio)\/([^/?]+)/i);
  return match ? match[1].trim().toLowerCase() : null;
}
function clearActivePlayer() {
  debugLog("Clearing active player state:", { activePlayerTarget, activePlayerLabel });
  activePlayerTarget = null;
  activePlayerLabel = null;
}
function extractPlayerTarget(candidate, label) {
  if (candidate === null || candidate === void 0) {
    return label || null;
  }
  if (typeof candidate === "number") {
    return candidate;
  }
  const str = String(candidate).trim();
  const parsed = Number.parseInt(str, 10);
  if (!Number.isNaN(parsed)) {
    return parsed;
  }
  if (label) {
    return label;
  }
  return str.length > 0 ? str : null;
}
function postToPlayer(target, name, data) {
  const norm = extractPlayerTarget(target);
  if (typeof norm === "number") {
    global.postMessage(norm, name, data);
    return;
  }
  if (typeof norm === "string") {
    global.postMessage(norm, name, data);
    return;
  }
  global.postMessage(null, name, data);
}
function isMatchingPlayer(target, candidate) {
  if (target === null || target === void 0) return false;
  if (candidate === void 0 || candidate === null) return false;
  if (target === candidate) return true;
  const numTarget = typeof target === "number" ? target : Number.parseInt(String(target), 10);
  const numCandidate = typeof candidate === "number" ? candidate : Number.parseInt(String(candidate), 10);
  if (!Number.isNaN(numTarget) && !Number.isNaN(numCandidate) && numTarget === numCandidate) {
    return true;
  }
  const sTarget = String(target);
  const sCand = String(candidate);
  return sTarget === sCand || sCand.startsWith(sTarget) || sTarget.startsWith(sCand);
}
function handlePlayerDeactivated(dataLabel, player) {
  if (!activePlayerTarget && !activePlayerLabel) return;
  const matchesTarget = player !== void 0 && player !== null && isMatchingPlayer(activePlayerTarget, player);
  const matchesLabel = Boolean(
    dataLabel && (dataLabel === activePlayerLabel || isMatchingPlayer(activePlayerTarget, dataLabel))
  );
  const isEmbyPlayer = Boolean(dataLabel && dataLabel.startsWith("emby-"));
  if (matchesTarget || matchesLabel || isEmbyPlayer) {
    debugLog("Clearing active player because player deactivated:", {
      activePlayerTarget,
      activePlayerLabel,
      player,
      dataLabel
    });
    clearActivePlayer();
  } else {
    debugLog("Ignoring deactivation from non-active or unknown player:", {
      activePlayerTarget,
      activePlayerLabel,
      player,
      dataLabel
    });
  }
}
global.onMessage("player-active", (data, player) => {
  debugLog("Player reported active:", { data, player });
  const isEmby = Boolean(data?.label && data.label.startsWith("emby-") || data?.url);
  if (!isEmby && (player === 0 || player === "0")) {
    debugLog("Ignoring player-active from welcome/initial window 0");
    return;
  }
  const target = extractPlayerTarget(player, data?.label);
  if (target !== null) {
    activePlayerTarget = target;
  }
  if (data?.label) {
    activePlayerLabel = data.label;
  }
  if (latestPendingPlayData && activePlayerTarget !== null) {
    debugLog("Sending pending play data to active player ID:", activePlayerTarget);
    postToPlayer(activePlayerTarget, "apply-pending-media", latestPendingPlayData);
  }
});
global.onMessage("get-pending-media", (data, player) => {
  debugLog("Player requested pending media:", { data, player });
  const target = extractPlayerTarget(player, data?.label) ?? activePlayerTarget;
  if (latestPendingPlayData && target !== null) {
    debugLog("Replying with pending play data to player ID:", target);
    postToPlayer(target, "apply-pending-media", latestPendingPlayData);
  }
  if (latestPendingPlayListData && target !== null) {
    debugLog("Replying with pending playlist data to player ID:", target);
    postToPlayer(target, "queue-pending-playlist", latestPendingPlayListData);
  }
});
global.onMessage("player-inactive", (data, player) => {
  debugLog("Player reported inactive:", { data, player });
  handlePlayerDeactivated(data?.label, player);
});
global.onMessage("player-closed", (data, player) => {
  debugLog("Player reported closed:", { data, player });
  const dataLabel = typeof data === "object" && data !== null && "label" in data ? data.label : void 0;
  handlePlayerDeactivated(dataLabel, player);
});
global.onMessage("player-unregistered", (data, player) => {
  debugLog("Player instance unregistered:", { data, player });
  const dataLabel = typeof data === "object" && data !== null && "label" in data ? data.label : void 0;
  handlePlayerDeactivated(dataLabel, player);
});
global.onMessage("player-file-loaded", (data, player) => {
  debugLog("Player file loaded:", data);
  const target = extractPlayerTarget(player, data?.label);
  if (target !== null) {
    activePlayerTarget = target;
  }
  if (data?.label) {
    activePlayerLabel = data.label;
  }
  const targetForMsg = target !== null ? target : activePlayerTarget;
  if (latestPendingPlayData && targetForMsg !== null) {
    const pendingItemId = extractItemIdFromPlayData(latestPendingPlayData);
    const loadedItemId = extractItemIdFromPlayData(data);
    if (!pendingItemId || !loadedItemId || pendingItemId === loadedItemId) {
      debugLog("Sending pending play data to player on file-loaded:", targetForMsg);
      postToPlayer(targetForMsg, "apply-pending-media", latestPendingPlayData);
      latestPendingPlayData = null;
    } else {
      debugLog("Clearing stale pending play data on unrelated file-loaded:", { pendingItemId, loadedItemId });
      latestPendingPlayData = null;
    }
  }
  if (latestPendingPlayListData && targetForMsg !== null) {
    debugLog("Sending pending playlist data to player on file-loaded:", targetForMsg);
    postToPlayer(targetForMsg, "queue-pending-playlist", latestPendingPlayListData);
    latestPendingPlayListData = null;
  }
});
global.onMessage("player-next-queued", (data) => {
  debugLog("Player queued upcoming episodes:", data);
});
global.onMessage("playback-progress-updated", (data) => {
  if (standaloneWindow && typeof standaloneWindow.postMessage === "function") {
    standaloneWindow.postMessage("playback-progress-updated", data);
  }
  if (typeof data === "object" && data !== null && data.event === "stop") {
    debugLog("Playback reported stopped, clearing active player");
    clearActivePlayer();
  }
});
function spawnNewPlayerInstance(playData) {
  debugLog("Creating new player instance for playback:", playData.title);
  try {
    latestPendingPlayData = playData;
    const label = `emby-${Date.now()}`;
    const playerId = global.createPlayerInstance({
      url: playData.streamUrl,
      label,
      enablePlugins: true,
      disableWindowAnimation: true
    });
    debugLog(`Created player instance ${playerId} (label=${label}) for: ${playData.title}`);
    activePlayerLabel = label;
    if (playerId !== void 0 && playerId !== null) {
      activePlayerTarget = typeof playerId === "number" ? playerId : Number.parseInt(String(playerId), 10) || label;
      postToPlayer(activePlayerTarget, "play-media-command", playData);
      postToPlayer(activePlayerTarget, "apply-pending-media", playData);
      if (latestPendingPlayListData) {
        postToPlayer(activePlayerTarget, "queue-pending-playlist", latestPendingPlayListData);
      }
    } else {
      activePlayerTarget = label;
    }
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    debugLog.error("Failed to create player instance: " + errorMsg);
    latestPendingPlayData = null;
    latestPendingPlayListData = null;
    clearActivePlayer();
  }
}
function handleGlobalPlayMedia(data, keepPendingPlaylist = false) {
  if (!data?.streamUrl) return;
  if (!keepPendingPlaylist) {
    latestPendingPlayListData = null;
  }
  const streamUrl = sanitizeStreamUrl(data.streamUrl) || data.streamUrl;
  const playData = { ...data, streamUrl };
  latestPendingPlayData = playData;
  const openInNewWindow = preferences.get("open_in_new_window");
  debugLog("Global entry handleGlobalPlayMedia:", {
    title: playData.title,
    streamUrl: playData.streamUrl,
    startPositionTicks: playData.startPositionTicks,
    startPositionSeconds: playData.startPositionSeconds,
    selectedAudioIndex: playData.selectedAudioIndex,
    selectedSubtitleIndex: playData.selectedSubtitleIndex,
    audioTrackNumber: playData.audioTrackNumber,
    subtitleTrackNumber: playData.subtitleTrackNumber,
    activePlayerTarget,
    openInNewWindow
  });
  if (activePlayerTarget !== null && !openInNewWindow) {
    debugLog("Forwarding play-media to active player instance:", activePlayerTarget);
    postToPlayer(activePlayerTarget, "play-media-command", playData);
    postToPlayer(activePlayerTarget, "apply-pending-media", playData);
  } else {
    spawnNewPlayerInstance(playData);
  }
}
function handleGlobalPlayMediaList(data) {
  const items = data?.items || [];
  if (items.length === 0) return;
  const openInNewWindow = preferences.get("open_in_new_window");
  if (activePlayerTarget !== null && !openInNewWindow) {
    debugLog("Forwarding play-media-list to active player instance:", activePlayerTarget);
    postToPlayer(activePlayerTarget, "play-media-list-command", data);
  } else {
    latestPendingPlayListData = data || null;
    const firstItem = items[0];
    handleGlobalPlayMedia(firstItem, true);
  }
}
var bridgeDeps = createBridgeDeps({
  preferences,
  utils,
  log: debugLog,
  getClientIdentity,
  serverStore: serverSessionStore,
  onPlayMedia: handleGlobalPlayMedia,
  onPlayMediaList: handleGlobalPlayMediaList
});
var { openEmbyStandaloneWindow, showEmbyBrowser } = createBrowserWindowManager({
  standaloneWindow,
  preferences,
  bridgeDeps,
  log: debugLog
});
global.onMessage("reopen-browser", () => {
  console.log("[iina-emby] Global entry received reopen-browser request, opening standalone browser");
  debugLog("Global entry opening standalone Emby browser and clearing active player");
  clearActivePlayer();
  openEmbyStandaloneWindow();
});
menu.addItem(
  menu.item("Show Emby Browser", showEmbyBrowser, {
    keyBinding: "Meta+Shift+e"
  })
);
global.onMessage("create-player", (data, player) => {
  const streamUrl = String(data?.streamUrl || data?.url || "");
  const title = data?.title;
  debugLog("Global entry received create-player message", {
    hasData: Boolean(data),
    url: streamUrl,
    title
  });
  try {
    if (!streamUrl) {
      throw new Error("No URL provided in create-player data");
    }
    const playData = { ...data, streamUrl };
    latestPendingPlayData = playData;
    const label = `emby-${Date.now()}`;
    const playerId = global.createPlayerInstance({
      url: streamUrl,
      label,
      enablePlugins: true,
      disableWindowAnimation: true
    });
    debugLog(`Created new player instance ${playerId} (label=${label}) for: ${title}`);
    activePlayerLabel = label;
    if (playerId !== void 0 && playerId !== null) {
      activePlayerTarget = typeof playerId === "number" ? playerId : Number.parseInt(String(playerId), 10) || label;
      postToPlayer(activePlayerTarget, "play-media-command", playData);
      postToPlayer(activePlayerTarget, "apply-pending-media", playData);
    } else {
      activePlayerTarget = label;
    }
    if (player !== void 0 && player !== null) {
      global.postMessage(player, "player-created", {
        playerId,
        title,
        url: streamUrl
      });
    }
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    debugLog.error(`Error creating player instance: ${errorMsg}`);
    if (player !== void 0 && player !== null) {
      global.postMessage(player, "player-creation-failed", {
        error: errorMsg,
        url: streamUrl,
        title
      });
    }
  }
});
debugLog("Global entry message listeners registered");
try {
  const shouldAutoOpen = preferences.get("auto_open_on_launch") !== false;
  if (shouldAutoOpen) {
    debugLog("Auto-opening Emby standalone browser on IINA launch");
    setTimeout(() => {
      try {
        openEmbyStandaloneWindow();
      } catch (err) {
        console.error(`[iina-emby] Error auto-opening standalone window: ${err instanceof Error ? err.message : String(err)}`);
      }
    }, 500);
  }
} catch (e) {
  debugLog(`Error in auto_open_on_launch: ${e instanceof Error ? e.message : String(e)}`);
}
