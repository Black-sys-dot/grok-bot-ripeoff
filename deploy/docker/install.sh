#!/bin/sh
# Installs or updates the bot server: one container runs the bots, the other is the
# computer they use. Plain sh: some distros have no bash.
# On a server: run as root (see scripts/deploy-docker.sh).
# On your own machine: GROK_LOCAL_DIR=<private folder>, no root needed.
set -eu

SRC=$(cd "$(dirname "$0")/../.." && pwd)
CONF=${GROK_LOCAL_DIR:-/etc/grok-agent}

die() { echo "Error: $*" >&2; exit 1; }

install_docker() {
  if command -v apt-get >/dev/null; then
    # Without NEEDRESTART_SUSPEND, Ubuntu may restart the server's other services.
    apt-get update -qq && NEEDRESTART_SUSPEND=1 DEBIAN_FRONTEND=noninteractive apt-get install -y -qq docker.io
    # BuildKit: without it, newer Docker rebuilds everything on every update.
    NEEDRESTART_SUSPEND=1 DEBIAN_FRONTEND=noninteractive apt-get install -y -qq docker-buildx || true
  elif command -v dnf >/dev/null; then
    if grep -q '^ID=fedora' /etc/os-release; then
      dnf install -y moby-engine
    else
      curl -fsSL https://download.docker.com/linux/centos/docker-ce.repo -o /etc/yum.repos.d/docker-ce.repo
      dnf install -y docker-ce docker-ce-cli containerd.io
    fi
  elif command -v pacman >/dev/null; then pacman -Sy --noconfirm --needed docker
  elif command -v zypper >/dev/null; then zypper --non-interactive install docker
  elif command -v apk >/dev/null; then apk add docker
  else die "unknown distro: install Docker yourself, then run this again"
  fi
  if command -v systemctl >/dev/null; then systemctl enable --now docker
  elif command -v rc-update >/dev/null; then rc-update add docker default && service docker start
  fi
}

old_units=""
if [ -n "${GROK_LOCAL_DIR:-}" ]; then
  # No published ports here: websites open in your browser could reach them.
  # The app connects through docker exec instead.
  SCREEN_PORT="" SERVER_PORT="" OLD_HOME=""
  command -v docker >/dev/null || die "Docker is not installed. Get it from https://docs.docker.com/get-docker/ and try again."
  docker info >/dev/null 2>&1 || die "Docker is not running, or your user may not use it (try: sudo usermod -aG docker \$USER, then log in again)."
else
  SCREEN_PORT="-p 127.0.0.1:5900:5900" SERVER_PORT="-p 127.0.0.1:8770:8770" OLD_HOME=/home/grok
  [ "$(id -u)" = 0 ] || die "this needs root"
  if ! command -v docker >/dev/null; then
    [ "${1:-}" = "--install-docker" ] || die "Docker is not installed here. Add --install-docker to install it."
    install_docker
  fi
  i=0
  until docker info >/dev/null 2>&1; do
    i=$((i + 1)); [ $i -lt 30 ] || die "Docker is installed but not running"
    sleep 1
  done
  # Versions from before Docker ran as these services.
  if command -v systemctl >/dev/null; then
    for u in grok-agent grok-x11vnc grok-openbox grok-xvfb grok-websockify; do
      systemctl is-active --quiet $u 2>/dev/null && old_units="$old_units $u"
    done
  fi
fi

# One install at a time: two at once would undo each other's work.
(umask 077; mkdir -p "$CONF")
if command -v flock >/dev/null; then
  exec 9>"$CONF/install.lock"
  flock -n 9 || die "another install is still running here. Wait for it to finish, then try again."
fi

echo "==> Building"
# The old builder keeps no cache on newer Docker, so every update would download everything again.
if docker buildx version >/dev/null 2>&1; then
  export DOCKER_BUILDKIT=1 BUILDKIT_PROGRESS=plain
fi
for name in computer server; do
  eval "old_$name=\$(docker image inspect -f '{{.Id}}' grok-$name 2>/dev/null || true)"
  docker build --label grok-ripeoff=1 -t grok-$name -f "$SRC/deploy/docker/$name.Dockerfile" "$SRC"
done

# New tokens on every install. They only connect these parts to each other.
new_secret() { (umask 077; od -An -tx1 -N32 /dev/urandom | tr -d ' \n' >"$CONF/$1"); }
(umask 077; mkdir -p "$CONF")
new_secret server-token.new
new_secret agent-token.new

# Handed over through private volumes: file mounts fail on Docker Desktop (unshared
# folders), SELinux and rootless Docker. Arguments: volume, image, file name, source.
give() {
  docker run --rm -i --network none --user 0 -v "$1:/s" --entrypoint sh "$2" \
    -c "umask 077; cat >/s/$3 && chown ${5:-1000} /s/$3" <"$4"
}
give_secrets() {
  # Owned by root in the computer: bots run as another user there.
  give grok-token grok-computer token "$CONF/agent-token$1" 0
  give grok-server-secrets grok-server agent-token "$CONF/agent-token$1"
  give grok-server-secrets grok-server server-token "$CONF/server-token$1"
}

new_home=no
docker volume inspect grok-home >/dev/null 2>&1 || new_home=yes

rollback() {
  set +e
  trap '' HUP INT PIPE TERM
  echo "!! It did not start. Last log lines:" >&2
  for name in computer server; do
    docker logs --tail 10 grok-$name >&2 2>&1 || true
    docker rm -f grok-$name >/dev/null 2>&1 || true
    eval "image=\$old_$name"
    [ -z "$image" ] || docker tag "$image" grok-$name
  done
  [ ! -s "$CONF/server-token" ] || give_secrets "" || true
  for name in computer server; do
    if docker rename grok-$name-old grok-$name 2>/dev/null; then docker start grok-$name >/dev/null || true; fi
  done
  [ $new_home = no ] || docker volume rm grok-home >/dev/null 2>&1 || true
  rm -f "$CONF/server-token.new" "$CONF/agent-token.new"
  # shellcheck disable=SC2086
  [ -z "$old_units" ] || systemctl start $old_units
  echo "The previous version, if there was one, is running again." >&2
  exit 1
}
trap rollback EXIT
# A dropped connection must roll back too, not leave everything stopped.
trap 'exit 1' HUP INT PIPE TERM

echo "==> Switching over"
# shellcheck disable=SC2086
[ -z "$old_units" ] || systemctl stop $old_units
for name in server computer; do
  docker rm -f grok-$name-old >/dev/null 2>&1 || true
  if docker rename grok-$name grok-$name-old 2>/dev/null; then docker stop grok-$name-old >/dev/null; fi
done

if [ $new_home = yes ]; then
  docker volume create grok-home >/dev/null
  if [ -n "$OLD_HOME" ] && [ -d "$OLD_HOME" ]; then
    echo "==> Copying files and browser logins from the previous version"
    docker run --rm --network none -v "$OLD_HOME":/old:ro -v grok-home:/new --entrypoint bash grok-computer -c \
      'tar -C /old --exclude=./.cache -cf - . | tar -C /new -xpf - && chown -R grok:grok /new'
  fi
fi
give_secrets .new
docker network inspect grok-net >/dev/null 2>&1 || docker network create grok-net >/dev/null

COMMON="--init --restart unless-stopped --network grok-net --dns 1.1.1.1 --dns 9.9.9.9
  --cap-drop ALL --security-opt no-new-privileges --ulimit core=0 --log-opt max-size=5m --log-opt max-file=2
  --sysctl net.ipv6.conf.all.disable_ipv6=1"

# The user's AI agent may run on Claude, so the bots' computer must not reach it, even by accident.
# Its browser blocks these sites and every subdomain (see agent/config.py); this covers other programs.
BLOCKED_HOSTS=""
for h in anthropic.com www.anthropic.com api.anthropic.com console.anthropic.com docs.anthropic.com \
  support.anthropic.com status.anthropic.com statsig.anthropic.com mcp-proxy.anthropic.com \
  claude.ai www.claude.ai api.claude.ai claude.com www.claude.com platform.claude.com code.claude.com \
  docs.claude.com support.claude.com; do
  BLOCKED_HOSTS="$BLOCKED_HOSTS --add-host $h:0.0.0.0 --add-host $h:::"
done

# The computer needs a few rights to set up its firewall; the bots' user gets none of them.
# shellcheck disable=SC2086
docker run -d --name grok-computer --hostname grok-computer $COMMON $SCREEN_PORT \
  --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add FOWNER --cap-add KILL \
  --cap-add SETUID --cap-add SETGID --cap-add SETPCAP --cap-add NET_ADMIN --cap-add NET_RAW \
  --pids-limit 1024 --shm-size 256m --oom-score-adj 500 $BLOCKED_HOSTS \
  -v grok-home:/home/grok -v grok-token:/run/grok-token:ro grok-computer >/dev/null

# shellcheck disable=SC2086
docker run -d --name grok-server --hostname grok-server $COMMON $SERVER_PORT \
  --read-only --tmpfs /tmp --pids-limit 256 \
  -v grok-data:/data -v grok-server-secrets:/secrets:ro grok-server >/dev/null

# 401 means it is up and refuses requests without the token.
answers() {
  docker exec "$1" python -c "
import sys, urllib.request, urllib.error
try: urllib.request.urlopen('http://127.0.0.1:$2/health', timeout=3)
except urllib.error.HTTPError as e: sys.exit(e.code != 401)
sys.exit(1)" 2>/dev/null
}
i=0
until answers grok-computer 8765 && answers grok-server 8770; do
  i=$((i + 1)); [ $i -lt 60 ] || exit 1
  sleep 1
done
trap - EXIT

mv "$CONF/server-token.new" "$CONF/server-token"
mv "$CONF/agent-token.new" "$CONF/agent-token"
docker rm -f grok-server-old grok-computer-old >/dev/null 2>&1 || true
for name in computer server; do
  eval "image=\$old_$name"
  [ -z "$image" ] || [ "$image" = "$(docker image inspect -f '{{.Id}}' grok-$name)" ] || docker rmi "$image" >/dev/null 2>&1 || true
done
if [ -n "$OLD_HOME" ]; then
  # shellcheck disable=SC2086
  [ -z "$old_units" ] || systemctl disable $old_units >/dev/null 2>&1 || true
  # The version before Docker let the bots' user run root commands on this server.
  rm -f /etc/sudoers.d/grok-root /usr/local/sbin/grok-root-propose /usr/local/sbin/grok-root-run "$CONF/token"
fi
# Only this app's own leftover images: other software's are not ours to remove.
docker image prune -f --filter label=grok-ripeoff=1 >/dev/null 2>&1 || true
echo "==> The bot server is running."
