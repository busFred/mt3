import {
  APPARMOR_PROFILE,
  APPARMOR_PROFILE_PATH,
  DEBIAN_PACKAGES,
  FONT_PACKAGES,
} from "@t3tools/shared/linuxBrowserHost";

// What runs with administrator rights. The text is fixed and takes only the fixed arguments below:
// nothing a person, a page or another machine gave is part of it.

/** The system could not install a package. */
export const EXIT_INSTALL_FAILED = 12;

const PRELUDE = `set -eu
PATH=/usr/sbin:/usr/bin:/sbin:/bin
DEBIAN_FRONTEND=noninteractive
LC_ALL=C
export PATH DEBIAN_FRONTEND LC_ALL
umask 022
add() {
  if [ -x /usr/bin/apt-get ]; then
    apt-get -o DPkg::Lock::Timeout=120 update || true
    apt-get -o DPkg::Lock::Timeout=120 install -y --no-install-recommends "$@" || exit ${EXIT_INSTALL_FAILED}
  elif [ -x /usr/bin/dnf ]; then
    dnf install -y "$@" || exit ${EXIT_INSTALL_FAILED}
  else
    exit ${EXIT_INSTALL_FAILED}
  fi
}
`;

const GVFS = `${PRELUDE}add gvfs-backends`;

// Each package is given with its names on older and newer systems; the first one offered is taken.
const AGENT_BROWSER = `${PRELUDE}profile=${APPARMOR_PROFILE_PATH}
if [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || echo 0)" = 1 ]; then
  if [ -f "$profile" ]; then
    apparmor_parser -r "$profile"
  else
    tmp=$(mktemp /etc/apparmor.d/.t3code-XXXXXX)
    trap 'rm -f "$tmp"' EXIT
    trap 'exit 1' INT TERM HUP
    printf '%s' "$1" > "$tmp"
    chmod 644 "$tmp"
    apparmor_parser -r "$tmp"
    mv "$tmp" "$profile"
  fi
fi
shift
[ -x /usr/bin/apt-get ] || exit ${EXIT_INSTALL_FAILED}
apt-get -o DPkg::Lock::Timeout=120 update || true
names=
for group in "$@"; do
  for name in $(printf '%s' "$group" | tr '|' ' '); do
    if apt-cache show "$name" >/dev/null 2>&1; then names="$names $name"; break; fi
  done
done
apt-get -o DPkg::Lock::Timeout=120 install -y --no-install-recommends $names || exit ${EXIT_INSTALL_FAILED}`;

const script = (text: string, ...args: ReadonlyArray<string>) => [
  "/bin/sh",
  "-ec",
  text,
  "t3",
  ...args,
];

/** What `pkexec` runs for each step. */
export const LINUX_ELEVATED = {
  gvfs: script(GVFS),
  agentBrowser: script(
    AGENT_BROWSER,
    APPARMOR_PROFILE,
    ...DEBIAN_PACKAGES.map((names) => names.join("|")),
    ...FONT_PACKAGES,
  ),
} as const;
