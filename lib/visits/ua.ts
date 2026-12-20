/**
 * A small user-agent parser for visit statistics: browser, operating system, device type and, where
 * the browser reveals it, the device model. User-Agent Client Hints sent by the page (Chromium
 * browsers) take precedence, because Chromium freezes parts of the user-agent string: for example
 * Windows 11 still reports "Windows NT 10.0", and Android hides the model.
 */

export type DeviceType = "desktop" | "mobile" | "tablet" | "bot";

export type ClientHints = {
  platform?: string;
  platformVersion?: string;
  model?: string;
  mobile?: boolean;
  brands?: { brand: string; version: string }[];
};

export type ParsedAgent = {
  browser: string;
  browserVersion: string;
  os: string;
  osVersion: string;
  device: DeviceType;
  model: string;
  bot: boolean;
};

const BOT_RE =
  /bot\b|bot\/|crawl|spider|slurp|scrape|headless|lighthouse|pagespeed|gtmetrix|pingdom|uptime|monitor|preview|facebookexternalhit|embedly|quora link|whatsapp|telegrambot|discordbot|slackbot|python-requests|python-urllib|curl\/|wget|go-http-client|okhttp|axios|node-fetch|java\/|libwww|httpclient|phantomjs|selenium|puppeteer|playwright|chrome-lighthouse|ahrefs|semrush|mj12|dotbot|petalbot|yandex|baiduspider|bytespider|gptbot|chatgpt|claudebot|anthropic|perplexity|ccbot|applebot|bingpreview/i;

const major = (v: string | undefined) => (v ? v.split(".").slice(0, 2).join(".").replace(/\.0$/, "") : "");

function browserOf(ua: string): { name: string; version: string } {
  const tests: [RegExp, string][] = [
    [/Edg(?:e|A|iOS)?\/([\d.]+)/, "Edge"],
    [/OPR\/([\d.]+)|Opera\/([\d.]+)|OPT\/([\d.]+)/, "Opera"],
    [/SamsungBrowser\/([\d.]+)/, "Samsung Internet"],
    [/YaBrowser\/([\d.]+)/, "Yandex Browser"],
    [/Vivaldi\/([\d.]+)/, "Vivaldi"],
    [/Brave\/([\d.]+)/, "Brave"],
    [/UCBrowser\/([\d.]+)/, "UC Browser"],
    [/MiuiBrowser\/([\d.]+)/, "MIUI Browser"],
    [/FxiOS\/([\d.]+)/, "Firefox"],
    [/CriOS\/([\d.]+)/, "Chrome"],
    [/Firefox\/([\d.]+)/, "Firefox"],
    [/Chrome\/([\d.]+)/, "Chrome"],
    [/Version\/([\d.]+).*Safari\//, "Safari"],
    [/MSIE ([\d.]+)|Trident\/.*rv:([\d.]+)/, "Internet Explorer"],
  ];
  for (const [re, name] of tests) {
    const m = ua.match(re);
    if (m) return { name, version: major(m.slice(1).find(Boolean)) };
  }
  if (/Instagram/.test(ua)) return { name: "Instagram in-app", version: "" };
  if (/FBAN|FBAV/.test(ua)) return { name: "Facebook in-app", version: "" };
  if (/Safari\//.test(ua)) return { name: "Safari", version: "" };
  return { name: "Other", version: "" };
}

function osOf(ua: string): { name: string; version: string } {
  let m: RegExpMatchArray | null;
  if ((m = ua.match(/Windows NT ([\d.]+)/))) {
    const map: Record<string, string> = { "10.0": "10", "6.3": "8.1", "6.2": "8", "6.1": "7", "6.0": "Vista", "5.1": "XP" };
    return { name: "Windows", version: map[m[1]] ?? m[1] };
  }
  if ((m = ua.match(/(?:iPhone|CPU) OS ([\d_]+)/))) return { name: /iPad/.test(ua) ? "iPadOS" : "iOS", version: major(m[1].replace(/_/g, ".")) };
  if ((m = ua.match(/Android ([\d.]+)/))) return { name: "Android", version: major(m[1]) };
  if (/Android/.test(ua)) return { name: "Android", version: "" };
  if ((m = ua.match(/Mac OS X ([\d_.]+)/))) return { name: "macOS", version: major(m[1].replace(/_/g, ".")) };
  if (/CrOS/.test(ua)) return { name: "ChromeOS", version: "" };
  if (/Ubuntu/.test(ua)) return { name: "Ubuntu", version: "" };
  if (/Linux/.test(ua)) return { name: "Linux", version: "" };
  return { name: "Other", version: "" };
}

function modelOf(ua: string): string {
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  const m = ua.match(/Android [\d.]+; (?:[a-z]{2}[-_][a-z]{2}; )?([^;)]+?)(?: Build\/|\))/i);
  const model = m?.[1]?.trim();
  return model && model !== "K" && !/^wv$/i.test(model) ? model.slice(0, 60) : "";
}

export function parseAgent(uaRaw: string, hints?: ClientHints, webdriver = false): ParsedAgent {
  const ua = uaRaw.slice(0, 512);
  const bot = webdriver || !ua || BOT_RE.test(ua);
  const b = browserOf(ua);
  const o = osOf(ua);
  let model = modelOf(ua);

  // iPadOS 13+ asks for desktop pages and reports itself as a Mac; the page reports touch support.
  const tablet = /iPad|Tablet|PlayBook|Silk|Kindle/i.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua));
  let device: DeviceType = bot ? "bot" : tablet ? "tablet" : /Mobi|iPhone|iPod|Android.*Mobile|Windows Phone/i.test(ua) ? "mobile" : "desktop";

  if (hints) {
    if (hints.platform === "Windows" && hints.platformVersion) {
      const v = Number(hints.platformVersion.split(".")[0]);
      if (v >= 13) o.version = "11";
      else if (v > 0) o.version = "10";
    } else if (hints.platform === "Android" && hints.platformVersion) {
      o.version = major(hints.platformVersion);
    } else if (hints.platform === "macOS" && hints.platformVersion) {
      o.version = major(hints.platformVersion);
    }
    if (hints.model) model = hints.model.slice(0, 60);
    if (hints.mobile === true && device === "desktop") device = "mobile";
    const brand = hints.brands?.find((x) => /Edge|Opera|Brave|Chrome|Chromium|Samsung|Yandex|Vivaldi/i.test(x.brand) && !/Not.?A.?Brand/i.test(x.brand));
    if (brand && b.name !== "Other") {
      const precise = hints.brands?.find((x) => x.brand.includes(b.name === "Edge" ? "Edge" : b.name));
      if (precise) b.version = major(precise.version);
    }
  }

  return { browser: b.name, browserVersion: b.version, os: o.name, osVersion: o.version, device, model, bot };
}

/** Marks an iPad that presents itself as a Mac (touch screen reported by the page). */
export function correctForTouch(p: ParsedAgent, touchPoints: number): ParsedAgent {
  if (p.os === "macOS" && touchPoints > 1 && p.device === "desktop") return { ...p, os: "iPadOS", device: "tablet", model: p.model || "iPad" };
  return p;
}
