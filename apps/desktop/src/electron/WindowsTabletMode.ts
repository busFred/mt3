export interface WindowsTabletFacts {
  readonly touchPoints: number;
  readonly docked: boolean;
  readonly rotationState: number;
  readonly platformRole: number;
  readonly laptopPosition: boolean;
}

const CANNOT_ROTATE = 0x10 | 0x20;
const ROTATION_OFF_FOR_LAPTOP = 0x80;
const PLATFORM_ROLE_MOBILE = 2;
const PLATFORM_ROLE_SLATE = 8;

/** The conditions of Chromium's `IsDeviceUsedAsATablet`. */
export function isTabletPosition(facts: WindowsTabletFacts): boolean {
  return (
    facts.touchPoints > 0 &&
    !facts.docked &&
    (facts.rotationState & (CANNOT_ROTATE | ROTATION_OFF_FOR_LAPTOP)) === 0 &&
    (facts.platformRole === PLATFORM_ROLE_MOBILE || facts.platformRole === PLATFORM_ROLE_SLATE) &&
    !facts.laptopPosition
  );
}

let readFacts: Promise<() => WindowsTabletFacts> | undefined;

function loadFacts() {
  readFacts ??= import("ffi-rs").then(({ DataType, load, open }) => {
    const user32 = "t3-tablet-user32";
    const powrprof = "t3-tablet-powrprof";
    open({ library: user32, path: "user32.dll" });
    open({ library: powrprof, path: "powrprof.dll" });
    const metric = (index: number) =>
      load({
        library: user32,
        funcName: "GetSystemMetrics",
        retType: DataType.I32,
        paramsType: [DataType.I32],
        paramsValue: [index],
      });
    return () => {
      const rotation = Buffer.alloc(4);
      const known = load({
        library: user32,
        funcName: "GetAutoRotationState",
        retType: DataType.Boolean,
        paramsType: [DataType.U8Array],
        paramsValue: [rotation],
      });
      return {
        touchPoints: metric(95),
        docked: metric(0x2004) !== 0,
        rotationState: known ? rotation.readInt32LE(0) : 0,
        platformRole: load({
          library: powrprof,
          funcName: "PowerDeterminePlatformRoleEx",
          retType: DataType.I32,
          paramsType: [DataType.U32],
          paramsValue: [2],
        }),
        laptopPosition: metric(0x2003) !== 0,
      };
    };
  });
  return readFacts;
}

/** Asks Windows itself: a page that was open while the laptop was folded can keep the old answer. */
export const readWindowsTabletMode = async () => isTabletPosition((await loadFacts())());
