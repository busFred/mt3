import {
  DesktopComputerSetupChangeSchema,
  DesktopComputerSetupResultSchema,
  DesktopComputerSetupSchema,
} from "@t3tools/contracts/computerSetup";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as DesktopLifecycle from "../../app/DesktopLifecycle.ts";
import * as DesktopAppSettings from "../../settings/DesktopAppSettings.ts";
import { changeComputerSetup, readComputerSetup } from "../../setup/ComputerSetup.ts";
import * as IpcChannels from "../channels.ts";
import { makeIpcMethod } from "../DesktopIpc.ts";

export class ComputerSetupRefusedError extends Schema.TaggedError<ComputerSetupRefusedError>()(
  "ComputerSetupRefusedError",
  {},
) {
  override get message(): string {
    return "Setting up this computer needs T3 Code's own window.";
  }
}

export const getComputerSetup = makeIpcMethod({
  channel: IpcChannels.GET_COMPUTER_SETUP_CHANNEL,
  payload: Schema.Void,
  result: DesktopComputerSetupSchema,
  handler: () => readComputerSetup(),
});

// Never a server call or an agent's tool: only the app's own page gets here, by a person's click.
export const changeComputerSetupMethod = makeIpcMethod({
  channel: IpcChannels.CHANGE_COMPUTER_SETUP_CHANNEL,
  payload: DesktopComputerSetupChangeSchema,
  result: DesktopComputerSetupResultSchema,
  handler: Effect.fn("desktop.ipc.computerSetup.change")(function* (change) {
    const settings = yield* DesktopAppSettings.DesktopAppSettings;
    // A frontend the user picked from elsewhere runs in the same windows.
    if ((yield* settings.get).customFrontend !== null)
      return yield* new ComputerSetupRefusedError();
    const { result, handsOver } = yield* changeComputerSetup(change);
    if (handsOver) {
      const lifecycle = yield* DesktopLifecycle.DesktopLifecycle;
      yield* lifecycle.relaunch(`backgroundService=${result.setup.service === true}`);
    }
    return result;
  }),
});
