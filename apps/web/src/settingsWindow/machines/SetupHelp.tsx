import { T } from "gt-react";
import { ShieldIcon } from "lucide-react";
import type { ReactNode } from "react";

/** Says what a row does, and that the system asks for the administrator password. */
export function SetupHelp({
  children,
  canAsk,
}: {
  readonly children: ReactNode;
  readonly canAsk: boolean;
}) {
  return (
    <>
      {children}{" "}
      {canAsk ? (
        <>
          <ShieldIcon aria-hidden className="inline size-3.5 align-[-2px]" />{" "}
          <T>asks for the administrator password</T>
        </>
      ) : (
        <T>Install pkexec (package polkit) first.</T>
      )}
    </>
  );
}
