// Ubuntu 24.04+ restricts the feature Chromium's sandbox needs, and Electron then
// refuses to start. Check first, and only go without the sandbox there.
const fs = require("node:fs");
const path = require("node:path");

exports.default = async ({ appOutDir, packager }) => {
  const exe = path.join(appOutDir, packager.executableName);
  fs.renameSync(exe, `${exe}.bin`);
  fs.writeFileSync(
    exe,
    `#!/bin/sh
here=$(dirname "$(readlink -f "$0")")
if [ "$1" = --mcp ]; then
  # For AI agents: the MCP server, on stdin and stdout. No window.
  cd "$here/resources/root" || exit 1
  unset LD_LIBRARY_PATH PYTHONHOME PYTHONPATH
  PYTHONDONTWRITEBYTECODE=1 PYTHONNOUSERSITE=1 exec ./python/bin/python3 -m bridge.agent_mcp
fi
unshare -Ur true 2>/dev/null || set -- --no-sandbox "$@"
exec "$here/${packager.executableName}.bin" "$@"
`,
    { mode: 0o755 },
  );
};
