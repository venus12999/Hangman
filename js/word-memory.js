(function (root) {
  "use strict";

  const STORAGE_KEY = "hangman.customWords.v1";
  const DATA_VERSION = 1;
  const XHS_STORAGE_MIN_CLIENT_VERSION = 9460;
  let buildVersionPromise = null;

  function result(status, extra) {
    return Object.assign({ status }, extra || {});
  }

  function isXhsMiniTool() {
    return Boolean(root.xhs);
  }

  function readBuildVersion(launchOptions) {
    const miniToolEnv = launchOptions && launchOptions.miniToolEnv;
    const value = miniToolEnv && miniToolEnv.buildVersion;
    if (typeof value !== "number" && typeof value !== "string") return null;
    if (!/^[1-9]\d{6,}$/.test(String(value))) return null;
    const version = Number(value);
    return Number.isSafeInteger(version) ? version : null;
  }

  async function getBuildVersion() {
    if (buildVersionPromise) return buildVersionPromise;
    buildVersionPromise = (async function () {
      const xhs = root.xhs;
      const syncBuildVersion = readBuildVersion(xhs && xhs.launchOptions);
      if (syncBuildVersion !== null) return syncBuildVersion;

      const miniTool = xhs && xhs.miniTool;
      if (!miniTool || typeof miniTool.getLaunchOptions !== "function") return null;
      try {
        const launchOptions = await miniTool.getLaunchOptions();
        return readBuildVersion(launchOptions);
      } catch (error) {
        return null;
      }
    })();
    return buildVersionPromise;
  }

  function getClientVersion(buildVersion) {
    return Number.isSafeInteger(buildVersion) && buildVersion > 0
      ? Math.floor(buildVersion / 1000)
      : null;
  }

  async function getXhsStorage(methodName) {
    const buildVersion = await getBuildVersion();
    const clientVersion = getClientVersion(buildVersion);
    if (clientVersion === null) {
      return result("unavailable", { reason: "无法确认小红书版本，暂不能保存词库" });
    }
    if (clientVersion < XHS_STORAGE_MIN_CLIENT_VERSION) {
      return result("unavailable", { reason: "请将小红书更新到 9.46.0 或更高版本以保存词库" });
    }

    const miniTool = root.xhs && root.xhs.miniTool;
    if (!miniTool || typeof miniTool[methodName] !== "function") {
      return result("unavailable", { reason: "当前小红书环境暂不支持词库记忆" });
    }
    return result("ok", { storage: miniTool });
  }

  function normalizeEntry(value) {
    if (!value || typeof value !== "object") return null;
    if (value.version !== DATA_VERSION || typeof value.text !== "string" || !value.text.trim()) return null;
    const validCount = Number(value.validCount);
    const updatedAt = Number(value.updatedAt);
    if (!Number.isInteger(validCount) || validCount < 1) return null;
    if (!Number.isFinite(updatedAt) || updatedAt <= 0) return null;
    return {
      version: DATA_VERSION,
      text: value.text,
      validCount,
      updatedAt
    };
  }

  function parseStoredValue(rawValue) {
    if (rawValue === null || rawValue === "") return result("empty");
    try {
      const entry = normalizeEntry(JSON.parse(rawValue));
      return entry
        ? result("ok", { entry })
        : result("error", { reason: "已保存的词库格式异常，未自动覆盖" });
    } catch (error) {
      return result("error", { reason: "读取已保存词库失败，未自动覆盖" });
    }
  }

  async function load() {
    if (isXhsMiniTool()) {
      const context = await getXhsStorage("getStorage");
      if (context.status !== "ok") return context;
      try {
        const response = await context.storage.getStorage({ key: STORAGE_KEY });
        return parseStoredValue(response && response.data);
      } catch (error) {
        return result("error", { reason: "读取已保存词库失败，请稍后重试" });
      }
    }

    try {
      return parseStoredValue(root.localStorage.getItem(STORAGE_KEY));
    } catch (error) {
      return result("unavailable", { reason: "当前浏览器禁止本地存储，词库不会被记住" });
    }
  }

  async function save(text, validCount) {
    const entry = normalizeEntry({
      version: DATA_VERSION,
      text: String(text || ""),
      validCount,
      updatedAt: Date.now()
    });
    if (!entry) return result("error", { reason: "没有可保存的有效单词" });

    let serialized;
    try {
      serialized = JSON.stringify(entry);
    } catch (error) {
      return result("error", { reason: "词库内容无法保存" });
    }

    if (isXhsMiniTool()) {
      const context = await getXhsStorage("setStorage");
      if (context.status !== "ok") return context;
      try {
        const response = await context.storage.setStorage({ key: STORAGE_KEY, data: serialized });
        if (!response || response.errMsg !== "setStorage:ok") {
          return result("error", { reason: "小红书未确认保存成功，请稍后重试" });
        }
        return result("ok", { entry });
      } catch (error) {
        return result("error", { reason: "词库保存失败，请保留当前页面后重试" });
      }
    }

    try {
      root.localStorage.setItem(STORAGE_KEY, serialized);
      return result("ok", { entry });
    } catch (error) {
      return result("error", { reason: "浏览器存储空间不足或不可用，词库未保存" });
    }
  }

  async function remove() {
    if (isXhsMiniTool()) {
      const context = await getXhsStorage("removeStorage");
      if (context.status !== "ok") return context;
      try {
        const response = await context.storage.removeStorage({ key: STORAGE_KEY });
        if (!response || response.errMsg !== "removeStorage:ok") {
          return result("error", { reason: "小红书未确认删除成功，请稍后重试" });
        }
        return result("ok");
      } catch (error) {
        return result("error", { reason: "删除保存记录失败，请稍后重试" });
      }
    }

    try {
      root.localStorage.removeItem(STORAGE_KEY);
      return result("ok");
    } catch (error) {
      return result("error", { reason: "删除保存记录失败，请稍后重试" });
    }
  }

  root.HangmanWordMemory = {
    load,
    save,
    remove,
    storageKey: STORAGE_KEY
  };
})(typeof window !== "undefined" ? window : globalThis);
