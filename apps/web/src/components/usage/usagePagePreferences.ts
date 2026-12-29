import { UsageProviderKind } from "@t3tools/contracts/usage";
import * as Schema from "effect/Schema";

import { getLocalStorageItem, setLocalStorageItem } from "../../hooks/useLocalStorage";

const STORAGE_KEY = "t3code:usage-page-preferences:v1";
const UsagePagePreferencesSchema = Schema.Struct({
  metric: Schema.Literals(["cost", "tokens", "limits"]),
  windowDays: Schema.Literals([1, 7, 30, 90]),
  hiddenProviders: Schema.optional(Schema.Array(UsageProviderKind)),
});
export type UsagePagePreferences = typeof UsagePagePreferencesSchema.Type;

const DEFAULT_PREFERENCES: UsagePagePreferences = { metric: "limits", windowDays: 30 };

export function readUsagePagePreferences(): UsagePagePreferences {
  try {
    return getLocalStorageItem(STORAGE_KEY, UsagePagePreferencesSchema) ?? DEFAULT_PREFERENCES;
  } catch (error) {
    console.error("Could not read Usage page preferences.", error);
    return DEFAULT_PREFERENCES;
  }
}

export function saveUsagePagePreferences(preferences: UsagePagePreferences): void {
  try {
    setLocalStorageItem(STORAGE_KEY, preferences, UsagePagePreferencesSchema);
  } catch (error) {
    console.error("Could not save Usage page preferences.", error);
  }
}

const SHOW_LIMITS_EVENT = "t3code:show-usage-limits";

/** Makes the Usage page show its Limits, also one that is open already. */
export function showUsageLimits(): void {
  saveUsagePagePreferences({ ...readUsagePagePreferences(), metric: "limits" });
  window.dispatchEvent(new Event(SHOW_LIMITS_EVENT));
}

export function onShowUsageLimits(listener: () => void): () => void {
  window.addEventListener(SHOW_LIMITS_EVENT, listener);
  return () => window.removeEventListener(SHOW_LIMITS_EVENT, listener);
}
