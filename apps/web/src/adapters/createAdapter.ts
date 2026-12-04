import { DemoStorageAdapter, type StorageAdapter } from "@taktsheet/core";
import { HttpApiAdapter } from "./httpAdapter";

declare const __TAKTSHEET_DEMO_ONLY__: boolean;

export interface ResolvedAdapter {
  adapter: StorageAdapter;
  mode: "DEMO_BROWSER" | "SQLITE_API";
}

export async function resolveStorageAdapter(): Promise<ResolvedAdapter> {
  if (typeof __TAKTSHEET_DEMO_ONLY__ !== "undefined" && __TAKTSHEET_DEMO_ONLY__) {
    return {
      adapter: new DemoStorageAdapter({ persistToBrowser: true }),
      mode: "DEMO_BROWSER"
    };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    const res = await fetch("/api/health", { signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) {
      return {
        adapter: new HttpApiAdapter(),
        mode: "SQLITE_API"
      };
    }
  } catch {
    // Graceful fallback to BrowserDemoAdapter when API is not running
  }

  return {
    adapter: new DemoStorageAdapter({ persistToBrowser: true }),
    mode: "DEMO_BROWSER"
  };
}
