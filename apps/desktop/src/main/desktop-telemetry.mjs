// Telemetry is disabled for this fork: the desktop app must never report to
// cloud.edgeever.org. The normalizers below are kept for local diagnostics.

const LOCALE_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,4})?$/;
const OS_VERSION_RE = /^[a-zA-Z0-9._-]{1,24}$/;
const NUMERIC_MULTI_PART_RE = /^\d+(?:\.\d+){2,}$/;

export const normalizeDesktopLocale = (raw) => {
  if (!raw || typeof raw !== "string") return "unknown";
  const parts = raw.trim().replaceAll("_", "-").split("-").filter(Boolean);
  if (parts.length === 0) return "unknown";
  const lang = parts[0].toLowerCase();
  if (!/^[a-z]{2,3}$/.test(lang)) return "unknown";
  let region = "";
  for (let i = 1; i < parts.length; i += 1) {
    if (/^[a-zA-Z]{2}$/.test(parts[i]) || /^\d{3}$/.test(parts[i])) {
      region = parts[i].toUpperCase();
      break;
    }
  }
  if (!region && parts.length >= 2) {
    const script = parts[1].toLowerCase();
    if (lang === "zh" && script === "hans") region = "CN";
    if (lang === "zh" && script === "hant") region = "TW";
  }
  const candidate = region ? `${lang}-${region}` : lang;
  return LOCALE_RE.test(candidate) ? candidate : "unknown";
};

export const normalizeDesktopOsVersion = ({
  platform = process.platform,
  systemVersion = "",
  osRelease = "",
  linuxOsReleaseText = "",
} = {}) => {
  const cleanCoarse = (value) => {
    const normalized = String(value ?? "")
      .trim()
      .toLowerCase()
      .replaceAll("_", ".")
      .replace(/\s+/g, "-")
      .replace(/[^a-z0-9._-]/g, "");
    if (!normalized) return "unknown";
    if (NUMERIC_MULTI_PART_RE.test(normalized)) {
      const [major, minor] = normalized.split(".");
      const truncated = `${major}.${minor}`;
      return OS_VERSION_RE.test(truncated) ? truncated : "unknown";
    }
    const clipped = normalized.slice(0, 24);
    return OS_VERSION_RE.test(clipped) ? clipped : "unknown";
  };

  if (platform === "win32") {
    const raw = systemVersion || osRelease;
    const match = String(raw).trim().match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
    if (match) {
      const major = Number(match[1]);
      const minor = Number(match[2] ?? "0");
      const build = Number(match[3] ?? "0");
      if (major === 10) return build >= 22_000 ? "11" : "10";
      if (major === 6 && minor === 3) return "8.1";
      if (major === 6 && minor === 2) return "8";
      if (major === 6 && minor === 1) return "7";
    }
    return cleanCoarse(raw);
  }

  if (platform === "linux" && linuxOsReleaseText) {
    const idMatch = linuxOsReleaseText.match(/^ID=["']?([a-zA-Z0-9._-]+)["']?$/m);
    const verMatch = linuxOsReleaseText.match(/^VERSION_ID=["']?([a-zA-Z0-9._-]+)["']?$/m);
    const distro = idMatch?.[1]?.toLowerCase() ?? "";
    const ver = verMatch?.[1] ?? "";
    if (distro) {
      return cleanCoarse(ver ? `${distro}-${ver}` : distro);
    }
  }

  return cleanCoarse(systemVersion || osRelease);
};

/** Telemetry reporting is disabled, so every reporter method is a no-op. */
export const createDesktopTelemetryReporter = () => ({
  report: async () => false,
  start: () => {},
  stop: () => {},
});
