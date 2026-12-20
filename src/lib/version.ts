declare const __BUILD__: string;
export const BUILD = __BUILD__;

/**
 * GitHub Pages lets browsers cache index.html for up to 10 minutes.
 * Check the deployed version (bypassing every cache) and reload onto a fresh URL if it changed.
 */
export async function checkForUpdate(): Promise<void> {
  try {
    const r = await fetch(`/version.json?t=${Date.now()}`, { cache: "no-store" });
    if (!r.ok) return;
    const { build } = (await r.json()) as { build?: string };
    if (build && build !== BUILD) {
      const url = new URL(location.href);
      url.searchParams.set("v", build.replace(/\D/g, ""));
      location.replace(url.toString());
    }
  } catch {
    /* offline or dev server: ignore */
  }
}

export function installUpdateCheck(): void {
  void checkForUpdate();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void checkForUpdate();
  });
}
