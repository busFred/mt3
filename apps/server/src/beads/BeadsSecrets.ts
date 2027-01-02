/** Main keys of servers for notes, which lie only on the machine that keeps the server. */
import { BeadsError } from "@t3tools/contracts/beads";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";

export interface Login {
  readonly user: string;
  readonly key: Redacted.Redacted;
}
const Stored = Schema.fromJsonString(Schema.Struct({ user: Schema.String, key: Schema.String }));
const decode = Schema.decodeEffect(Stored);
const encode = Schema.encodeEffect(Stored);

export class BeadsSecrets extends Context.Service<
  BeadsSecrets,
  {
    /** Null when this machine does not have it. */
    readonly get: (name: string) => Effect.Effect<Login | null, BeadsError>;
    readonly getOrMake: (name: string, user: string) => Effect.Effect<Login, BeadsError>;
    readonly set: (name: string, login: Login) => Effect.Effect<void, BeadsError>;
    readonly remove: (name: string) => Effect.Effect<void, BeadsError>;
    /** Of letters and digits only, so it needs no quotes anywhere. */
    readonly newKey: Effect.Effect<Redacted.Redacted>;
  }
>()("t3/beads/BeadsSecrets") {}

const trouble = (what: string) => () =>
  new BeadsError({ failure: "failed", message: `The main key could not be ${what} here.` });

const make = Effect.gen(function* () {
  const store = yield* ServerSecretStore.ServerSecretStore;
  const random = yield* SecureRandom.SecureRandom;

  const newKey = random.randomBytes(33).pipe(
    Effect.map((bytes) =>
      Redacted.make(Buffer.from(bytes).toString("base64url").replace(/[-_]/g, "x")),
    ),
    Effect.orDie,
  );
  const get: BeadsSecrets["Service"]["get"] = Effect.fn("BeadsSecrets.get")(
    function* (name) {
      const bytes = yield* store.get(name);
      if (Option.isNone(bytes)) return null;
      const { user, key } = yield* decode(new TextDecoder().decode(bytes.value));
      return { user, key: Redacted.make(key) };
    },
    Effect.mapError(trouble("read")),
  );
  const set: BeadsSecrets["Service"]["set"] = Effect.fn("BeadsSecrets.set")(
    function* (name, { user, key }) {
      const text = yield* encode({ user, key: Redacted.value(key) });
      yield* store.set(name, new TextEncoder().encode(text));
    },
    Effect.mapError(trouble("saved")),
  );

  return BeadsSecrets.of({
    newKey,
    get,
    set,
    getOrMake: Effect.fn("BeadsSecrets.getOrMake")(function* (name, user) {
      const before = yield* get(name);
      if (before !== null) return before;
      const login = { user, key: yield* newKey };
      yield* set(name, login);
      return login;
    }),
    remove: Effect.fn("BeadsSecrets.remove")((name) =>
      store.remove(name).pipe(Effect.mapError(trouble("removed"))),
    ),
  });
});

export const layer = Layer.effect(BeadsSecrets, make);
