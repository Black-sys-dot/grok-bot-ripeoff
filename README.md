# Grok Ripeoff

Bots that work around the clock on their own computer. Give one a job, close your laptop, and read the result later.

![Grok Ripeoff](docs/assets/screenshot.png)

It has two separate parts:

| App, on your computer | Server, always on |
|---|---|
| Chat with your bots | Runs the bots, their tasks and schedules |
| Watch or control their screen | Has their browser, files and commands |
| Approve risky commands | Keeps the chats and your API key |

The server can be a VPS, a local VM, or the same computer as the app. Bots work for as long as the server is on.

## Install

You need 64-bit Linux and an [OpenRouter API key](https://openrouter.ai/keys).

1. Download **[Grok-Ripeoff-x86_64.AppImage](https://github.com/Black-sys-dot/grok-bot-ripeoff/releases/latest/download/Grok-Ripeoff-x86_64.AppImage)** and open it:
   ```bash
   chmod +x Grok-Ripeoff-x86_64.AppImage
   ./Grok-Ripeoff-x86_64.AppImage
   ```
   If it says FUSE is missing, add `--appimage-extract-and-run`.
2. Choose where your bots run and click **Install**. This takes a few minutes.
   - **My server**: any Linux VPS or VM you can reach as root with an SSH key. 1 GB of RAM works, 2 GB is better. Docker is installed for you if it's missing.
   - **This computer**: needs [Docker](https://docs.docker.com/get-docker/).
3. Paste your API key and set the most you want to spend per day.

## Using it

- **Dr. Egg** makes other bots. Tell it what you want.
- **Schedules** run a task every day or every few minutes. When a bot suggests one, it stays off until you turn it on.
- **Take control** lets you use the bots' screen, for example to log in somewhere.
- **Root commands** wait until you approve them. Only the exact command you saw runs.
- **Tools** adds plugins and MCP servers from your own computer. Bots can use them only while the app is open, and only if you turn that on in Settings.

## Security

- Your API key stays on the server, in a container where bots can't run commands. The app and the bots can't read it back.
- Bots' commands run in a second container. It can't reach the first one, your network, the server's other services or cloud metadata.
- No part of the server is reachable from the internet. The app connects over your SSH login.
- Known key formats are removed from text before it goes to the AI provider. Other private text is not, so don't give bots secrets.
- **A web page can still trick a bot.** A tricked bot can use any account you logged in to on its screen, so keep email and banking off it.
- Also set a credit limit on your key at OpenRouter.

To check an installed server yourself, run `tests/container_audit.sh` on it.

## Remove the server

```bash
docker rm -f grok-server grok-computer
docker volume rm grok-home grok-data grok-token grok-server-secrets
docker rmi grok-server grok-computer
```

## Development

Needs Node.js 22.12+, Python 3.10+ and Docker.

```
app/            The desktop app (Electron, React)
bridge/         The app's local half: connects it to the server
plugins/        Tools that run on your own computer
server/         Runs the bots
agent/          Runs inside the bots' computer
deploy/docker/  Both containers and their installer
```

```bash
(cd app && npm ci)
bash scripts/run-app.sh                          # run from source
bash scripts/deploy-docker.sh <ssh-host>         # install or update a server
bridge/.venv/bin/pip install -r server/requirements.txt
bridge/.venv/bin/python -m unittest discover tests
bash scripts/build-appimage.sh                   # build the download
```

To publish a version, push a tag such as `v2.0.1`. GitHub tests it, builds it and adds it to Releases.

## License

[MIT](LICENSE)
