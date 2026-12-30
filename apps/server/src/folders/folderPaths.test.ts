import * as NodePath from "@effect/platform-node/NodePath";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

import { entryNames, holdsServerFiles, isServedPath } from "./folderPaths.ts";

describe("entryNames", () => {
  it.each<[string, NodeJS.Platform, ReadonlyArray<string> | null]>([
    ["a%20b/c.txt/", "linux", ["a b", "c.txt"]],
    ["with%3Acolon/a%5Cb/nul.", "linux", ["with:colon", "a\\b", "nul."]],
    ["a/../b", "linux", null],
    ["a/%2e%2E/b", "linux", null],
    ["./a", "linux", null],
    ["a%2Fb", "linux", null],
    ["a%00b", "linux", null],
    ["%ff", "linux", null],
    ["%zz", "linux", null],
    [".0b0e1d7c-93f5-4b0a-8c6e-1f2a3b4c5d6e.t3-part", "linux", null],
    [
      "Mine/console.log/com10.txt/nullable",
      "win32",
      ["Mine", "console.log", "com10.txt", "nullable"],
    ],
    // Backslashes, streams, devices, and names that Windows reads as another one.
    ["a%5C..%5C..%5Cb", "win32", null],
    ["C%3A", "win32", null],
    ["file.txt%3Asecret", "win32", null],
    ["file.txt%3A%3A%24DATA", "win32", null],
    ["file.txt.", "win32", null],
    ["file.txt%20", "win32", null],
    ["...", "win32", null],
    ["NUL", "win32", null],
    ["con.txt", "win32", null],
    ["Aux%20.txt", "win32", null],
    ["LPT1", "win32", null],
    ["com%C2%B2", "win32", null],
    ["CONIN%24", "win32", null],
    ["a%3F", "win32", null],
    ["a%0Ab", "win32", null],
  ])("reads %s on %s", (path, platform, names) => {
    expect(entryNames(path, platform)).toEqual(names);
  });
});

describe("Windows folders", () => {
  const internal = {
    stateDir: "C:\\Users\\Me\\.t3\\userdata",
    secretsDir: "C:\\Users\\Me\\.t3\\userdata\\secrets",
  };
  it.effect("serve what is in them, in any letter case, without the server's own files", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const served = (root: string, real: string) => isServedPath(path, real, { root, internal });
      expect(served("C:\\Work", "C:\\Work\\a.txt")).toBe(true);
      expect(served("C:\\Work", "c:\\work\\A.TXT")).toBe(true);
      expect(served("C:\\", "C:\\Work")).toBe(true);
      expect(served("C:\\Work", "C:\\Work2\\a.txt")).toBe(false);
      expect(served("C:\\Work", "C:\\")).toBe(false);
      expect(served("C:\\Work", "D:\\Work\\a.txt")).toBe(false);
      expect(served("C:\\Work", "\\\\server\\share\\a.txt")).toBe(false);
      const { stateDir, secretsDir } = internal;
      expect(served("C:\\", `${stateDir}\\settings.json`)).toBe(true);
      expect(served("C:\\", `${stateDir}\\statev2.sqlite`)).toBe(false);
      expect(served("C:\\", `${stateDir.toUpperCase()}\\STATEV2.SQLITE-WAL`)).toBe(false);
      expect(served("C:\\", `${secretsDir}\\key.bin`)).toBe(false);
      expect(served("C:\\", secretsDir.toLowerCase())).toBe(false);
      expect(holdsServerFiles(path, "c:\\users\\me", internal)).toBe(true);
      expect(holdsServerFiles(path, stateDir, internal)).toBe(true);
      expect(holdsServerFiles(path, `${stateDir}\\themes`, internal)).toBe(false);
    }).pipe(Effect.provide(NodePath.layerWin32)),
  );
});
