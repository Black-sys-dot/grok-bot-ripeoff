# The computer the bots use: desktop, browser and agent. Contains no secrets; its
# token is mounted at run time, and no model API key is ever given to it.
FROM python:3.12-slim-bookworm

ENV PLAYWRIGHT_BROWSERS_PATH=/opt/browsers PYTHONDONTWRITEBYTECODE=1

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      xvfb openbox x11vnc xdotool xterm x11-xserver-utils \
      iptables iproute2 socat procps util-linux curl ca-certificates unzip \
      fonts-liberation fonts-noto-color-emoji \
 && rm -rf /var/lib/apt/lists/*

COPY agent/requirements.lock /opt/grok-agent/
RUN pip install --no-cache-dir --require-hashes --only-binary :all: -r /opt/grok-agent/requirements.lock \
 && patchright install --with-deps --no-shell chromium \
 && rm -rf /var/lib/apt/lists/*

RUN useradd --uid 1000 --create-home --shell /bin/bash grok
COPY agent /opt/grok-agent/agent
COPY deploy/docker/entrypoint.sh /usr/local/bin/grok-entrypoint
# Root owns the code, so the agent can run it but not change it.
RUN chmod -R a+rX /opt/grok-agent /opt/browsers

WORKDIR /opt/grok-agent
ENTRYPOINT ["/bin/bash", "/usr/local/bin/grok-entrypoint"]
