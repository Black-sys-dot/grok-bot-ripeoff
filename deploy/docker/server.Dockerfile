# The server that runs the bots. It has the API key, so it has no shell tools for
# bots: their commands run in the other container. Contains no secrets itself.
FROM python:3.12-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN apt-get update && apt-get install -y --no-install-recommends socat && rm -rf /var/lib/apt/lists/*
COPY server/requirements.lock /tmp/
RUN pip install --no-cache-dir --require-hashes --only-binary :all: -r /tmp/requirements.lock
RUN useradd --uid 1000 --no-create-home grok && install -d -o grok -g grok -m 700 /data /secrets
COPY server /app/server
COPY bridge /app/bridge
RUN chmod -R a+rX /app
WORKDIR /app
USER grok
CMD ["python", "-m", "server.main"]
