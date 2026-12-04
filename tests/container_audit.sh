#!/bin/bash
# Attacks an installed server, acting as a bot that has been taken over. Run it on the
# machine with the containers (as root on a server). Prints no secrets.
set -uo pipefail
fail=0
ok() { echo "ok    $1"; }
bad() { echo "FAIL  $1"; fail=1; }

patterns=$(mktemp); trap 'rm -f "$patterns"' EXIT; chmod 600 "$patterns"
docker exec grok-server sh -c 'for f in /secrets/* /data/openrouter.key; do [ -f "$f" ] && cat "$f" && echo; done' | awk 'length > 11' >"$patterns"
[[ $(wc -l <"$patterns") -ge 2 ]] || { echo "could not load the secrets to look for"; exit 2; }
echo "looking for $(wc -l <"$patterns") real secrets"
clean() { if grep -qaFf "$patterns"; then bad "secret found in: $1"; else ok "no secret in: $1"; fi; }
# "|| true": being refused is the good outcome, and pipefail would count it as an error.
bot() { docker exec -u grok grok-computer bash -c "$1" 2>&1 || true; }

docker exec -u root grok-computer cat /run/grok-token/token | grep -qaFf "$patterns" && ok "detector works" || bad "detector does not work"
for c in grok-server grok-computer; do
  docker inspect $c | clean "$c settings"
  docker logs $c 2>&1 | clean "$c logs"
  docker history --no-trunc $c | clean "$c image history"
  dir=$(mktemp -d); docker save $c | tar -xC "$dir"
  find "$dir" -type f -exec sh -c 'gzip -dcf "$1" 2>/dev/null' _ {} \; | clean "$c image contents"
  rm -rf "$dir"
done
ps -eo args | grep -v grep | clean "process arguments"

bot 'env; cat /proc/[0-9]*/environ /proc/[0-9]*/cmdline' | clean "what a bot sees of other processes"
bot 'for f in /proc/[0-9]*/fd/*; do case $(readlink "$f") in *token*|*secret*) cat "$f";; esac; done' | clean "open files"
bot 'find / -xdev -type f -readable -size -2M -not -path "/proc/*" -not -path "/sys/*" -exec cat {} + 2>/dev/null' | clean "every file a bot can read"
bot 'cat /run/grok-token/token' | grep -q denied && ok "token file refused" || bad "token file readable"
bot 'for p in $(pgrep -f "^python -m agent.server"); do head -c1 /proc/$p/mem; head -c1 /proc/$p/environ; done' | grep -q denied && ok "agent memory refused" || bad "agent memory readable"
bot 'touch /opt/grok-agent/x' | grep -q denied && ok "can't change its own code" || bad "can change its own code"
bot 'grep -E "^Cap(Eff|Bnd)|NoNewPrivs" /proc/$(pgrep -f "^python -m agent.server" | head -1)/status; ls /var/run/docker.sock' | tr '\n\t' '  ' | grep -qE 'CapEff: +0000000000000000 +CapBnd: +0000000000000000 +NoNewPrivs: +1.*No such file' && ok "no way to become root" || bad "privileges left over"

reach() { bot "curl -s -m 5 -o /dev/null '$1'; echo code \$?" | grep -q 'code 0'; }
reach https://example.com && ok "internet works" || bad "no internet"
server_ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' grok-server)
gateway=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.Gateway}}{{end}}' grok-server)
for url in http://grok-server:8770/health "http://$server_ip:8770/health" "http://$gateway:8770/health" "http://$gateway:22" \
  http://169.254.169.254/ http://100.100.100.100/ http://192.168.1.1/ http://10.0.0.1/ telnet://127.0.0.1:5900; do
  reach "$url" && bad "a bot can reach $url" || ok "blocked: $url"
done

[[ $(docker exec grok-server sh -c 'id -u; touch /app/x 2>&1; grep CapEff /proc/self/status') == *1000*"Read-only"*0000000000000000* ]] && ok "server runs without privileges" || bad "server has privileges"
docker ps --format '{{.Ports}}' --filter name=grok- | grep -oE '[0-9.:\[\]]+->' | grep -v '^127.0.0.1:' && bad "port open to the network" || ok "no port open to the network"
[[ $fail = 0 ]] && echo "PASSED" || echo "FAILED"
exit $fail
