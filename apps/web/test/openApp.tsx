import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";

import { AppRoot } from "~/AppRoot";
import { toastManager } from "~/components/ui/toast";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { releaseAttachmentUpload, useAttachmentUploadStore } from "~/lib/attachmentUploadQueue";
import { getRouter } from "~/router";
import { render } from "./render";

type AppRouter = ReturnType<typeof getRouter>;

/**
 * Boots the whole app at `path`, with onboarding done. Install the fake environment first.
 * `beforeRender` gets the loaded router, for a test that watches where the first render goes.
 */
export async function openApp(path: string, beforeRender?: (router: AppRouter) => void) {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  // A notice raised after an earlier test closed its app waits for the next one, over its buttons.
  toastManager[" subscribe"](() => undefined)();
  const router = getRouter(createMemoryHistory({ initialEntries: [path] }));
  await router.load();
  beforeRender?.(router);
  // AppRoot brings its own router.
  const screen = await render(<AppRoot router={router} />, { router: false });
  return {
    ...screen,
    router,
    [Symbol.asyncDispose]: async () => {
      await screen[Symbol.asyncDispose]();
      // One that never finishes would hold one of the machine's three slots in every later test.
      const uploads = Object.entries(useAttachmentUploadStore.getState().uploadsByImageId);
      for (const [id, { status }] of uploads) {
        if (status !== "ready") releaseAttachmentUpload(id);
      }
    },
  };
}
