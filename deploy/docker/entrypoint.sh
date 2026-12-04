#!/bin/bash
# Locks down the network, then runs everything as the unprivileged grok user.
set -euo pipefail

# --- Firewall (fails closed: no rules, no start) ---
ipt=iptables
$ipt -n -L OUTPUT >/dev/null 2>&1 || ipt=iptables-legacy

# The server container may use the agent, and the host may see the screen. Older Docker versions let neighbouring
# machines reach ports that were published to 127.0.0.1 only.
gateway=$(ip route | awk '/^default/ {print $3; exit}')
subnet=$(ip route | awk '/scope link/ {print $1; exit}')
[[ -n "$gateway" && -n "$subnet" ]] || { echo "no network gateway" >&2; exit 1; }
$ipt -A INPUT -i lo -j ACCEPT
$ipt -A INPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
$ipt -A INPUT -s "$subnet" -p tcp --dport 8765 -j ACCEPT
$ipt -A INPUT -s "$gateway" -p tcp --dport 5900 -j ACCEPT
$ipt -A INPUT -j DROP

# x11vnc also speaks WebSocket, so a web page in the cloud browser could open
# the desktop through localhost and click around in it.
# Root may: that is how the app connects when the container runs locally.
$ipt -A OUTPUT -o lo -p tcp --dport 5900 -m owner ! --uid-owner 0 -j REJECT
$ipt -A OUTPUT -o lo -j ACCEPT
$ipt -A OUTPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
# Private networks: the host, its other services, VPN devices (Tailscale), and
# the cloud metadata addresses that hand out credentials.
for net in 10.0.0.0/8 100.64.0.0/10 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.168.0.0/16 168.63.129.16/32; do
  $ipt -A OUTPUT -d "$net" -j REJECT
done

# --- Desktop and agent ---
export HOME=/home/grok DISPLAY=:99 USER=grok
export GROK_AGENT_DATA=/home/grok/.grok-agent GROK_AGENT_HOST=0.0.0.0 GROK_AGENT_PORT=8765
as_grok=(setpriv --reuid=grok --regid=grok --init-groups --inh-caps=-all --bounding-set=-all --no-new-privs)
umask 077

# Left behind by the previous container; Chromium and Xvfb would refuse to start.
rm -f /tmp/.X99-lock /tmp/.X11-unix/X99 "$GROK_AGENT_DATA"/browser-profile/Singleton*
install -d -m 1777 /tmp/.X11-unix

cd /home/grok
"${as_grok[@]}" Xvfb :99 -screen 0 1280x720x16 -nolisten tcp -ac &
for _ in $(seq 1 50); do
  "${as_grok[@]}" xsetroot -solid '#3a4a6b' 2>/dev/null && break
  sleep 0.2
done
"${as_grok[@]}" openbox &
"${as_grok[@]}" x11vnc -display :99 -nopw -forever -shared -rfbport 5900 -noipv6 -noxdamage -quiet >/dev/null 2>&1 &
"${as_grok[@]}" xterm -fa Monospace -fs 22 -bg '#16161e' -fg '#f4f4f5' -title 'Cloud computer' -maximized &
xterm_pid=$!
disown "$xterm_pid"  # closing the terminal window must not stop the computer

# The token arrives on stdin, opened here by root. It is never in the
# environment or arguments, and grok cannot open the file.
cd /opt/grok-agent
GROK_AGENT_TOKEN_STDIN=1 "${as_grok[@]}" python -m agent.server </run/grok-token/token &

# If any part dies, exit so Docker restarts the whole computer.
wait -n
exit 1
