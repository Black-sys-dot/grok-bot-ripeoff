# Grok Ripeoff

Bots that work around the clock on their own computer. Give one a job, close your laptop, and read the result later.

![A bot reporting a price drop and asking to install a package](docs/assets/screenshot.png)

**What bots can do**

- Browse websites, fill in forms and download files
- Run commands and work with files on their own Linux computer
- Repeat tasks on a schedule, even while your laptop is off
- Make other bots for you

**[Install](#install)** · **[Use it](#use-it)** · **[Your own AI agent](#use-your-own-ai-agent)** · **[Security](#security)** · **[Update or remove](#update-or-remove)** · **[Problems](#problems)** · **[Development](#development)**

## How it works

| App, on your computer | Server, always on |
|---|---|
| Chat with your bots | Runs the bots, their tasks and schedules |
| Watch or control their screen | Has their browser, files and commands |
| Approve risky commands | Keeps the chats and your API key |

The server can be a VPS, a virtual machine, or the same computer as the app. Bots work for as long as the server is on.

## Install

**You need:**

- A 64-bit (x86-64) Linux computer for the app
- An [OpenRouter API key](https://openrouter.ai/keys), which pays for the AI model
- Somewhere to run the bots:

| | My server (24/7) | This computer |
|---|---|---|
| Bots work | Always | While your computer is on |
| Needs | A Linux VPS or VM with root access over SSH | [Docker](https://docs.docker.com/get-docker/) |
| Memory | 1 GB works, 2 GB is better | |
| Free disk space | 3 GB | 3 GB |

### 1. Get the app

```bash
curl -LO https://github.com/Black-sys-dot/grok-bot-ripeoff/releases/latest/download/Grok-Ripeoff-x86_64.AppImage
chmod +x Grok-Ripeoff-x86_64.AppImage
./Grok-Ripeoff-x86_64.AppImage
```

If it says FUSE is missing, add `--appimage-extract-and-run` to the last command.

### 2. Let the app reach your server

Skip this step if the bots will run on your own computer. Replace `203.0.113.5` with your server's address:

```bash
ssh-keygen -t ed25519            # only if you don't have an SSH key yet
ssh-copy-id root@203.0.113.5
ssh root@203.0.113.5             # should log in without asking for the server's password
```

If your key has a passphrase, run `ssh-add` before opening the app.

### 3. Install the server from the app

<img src="docs/assets/settings.png" alt="The Settings window" width="340" align="right">

1. Open **Settings**.
2. Choose **My server** and enter `root@203.0.113.5`, or choose **This computer**.
3. Click **Install** and wait a few minutes. On a server, Docker is installed if it's missing.
4. Paste your OpenRouter API key.
5. Set the most you want to spend per day. It starts at $2.
6. Click **Save**.

You can pick any OpenRouter model that supports tool calling. Leave **Model** empty for the default.

<br clear="right">

## Use it

**Start with Dr. Egg.** It makes bots from a description:

> Make a bot that checks Hacker News every morning and sends me the 5 best AI stories.

You can also make one yourself with **+**.

| To do this | Do that |
|---|---|
| Give a bot work | Send it a message. You can close the app while it works. |
| See what it did | Open **Activity**, and click a step for its details. |
| Use the bots' screen | Click **Take control**, for example to log in to a site. Bots also ask you to when they hit a login or CAPTCHA. |
| Allow a root command | Read it, then click **Approve** or **Deny**. Only the exact command you saw runs. |
| Stop a bot | Click the stop button. It stops after the current step. |

All bots share one computer and take turns. **Needs you** next to a bot means it is waiting for you, and a blue dot means a new reply.

**Ctrl+K** searches your bots and messages. **Ctrl+N** makes a new bot.

### Schedules

<img src="docs/assets/schedules.png" alt="The Schedules tab" width="340" align="right">

Open **Schedules** to run a task every day or every few hours or minutes (15 or more).

You can also ask the bot to do it: "Do this every day at 8." A schedule made by a bot stays off until you turn it on.

<br clear="right">

### Plugins and MCP servers

These let bots use things on your own computer, such as your notes, files or clipboard. They are off until you allow them in **Settings**, and work only while the app is open. Scheduled tasks can't use them.

Add MCP servers with the wrench button at the bottom left. To write a plugin, put a Python file in `~/.local/share/grok-ripeoff/user-data/plugins/`:

```python
PLUGIN_META = {"name": "Dice", "description": "Rolls dice."}

def roll(sides: int) -> dict:
    import random
    return {"ok": True, "result": random.randint(1, sides)}

TOOLS = [{"name": "roll", "description": "Roll a die.", "func": roll}]
```

Plugins run with your full user rights, so only add ones you trust.

## Use your own AI agent

Instead of the OpenRouter model, an AI agent on your computer, such as Claude Code, Codex or Gemini CLI, can work as your bots. It connects over [MCP](https://modelcontextprotocol.io).

```
your agent        ← its AI model is only contacted from your computer
   ⇅ MCP
Grok Ripeoff      ← on your computer, started by your agent
   ⇅ your SSH login
the bots' computer on your server: browser, files, commands
```

Then ask it things like "Use News bot to find today's 10 top stories". It finds the bot, reads its job, works the bots' computer, and posts the answer in that bot's chat. You can watch it in the app.

- **Bots keep working without your agent.** Chats from the app and schedules still use the OpenRouter model, also while your laptop is off. Your agent works only while it runs.
- **One at a time.** Your agent reserves the computer for its task, and scheduled tasks wait. If it stops responding for 15 minutes, the bots get the computer back. **Stop** in the app ends its task.
- **Managing bots.** Ask your agent to work as Dr. Egg to make, change or delete bots.
- **Root commands** run without asking in the app. Your agent's own permission prompts are the check, so keep them on.
- **The server can't reach Anthropic or Claude.** Those sites are blocked on the bots' computer, so they're only ever contacted from your computer.

**Connect it.** Set up the app first: your agent uses the same server. Then add the MCP server to your agent:

```bash
# Claude Code
claude mcp add grok-ripeoff -s user -- /path/to/Grok-Ripeoff-x86_64.AppImage --mcp

# Codex
codex mcp add grok-ripeoff -- /path/to/Grok-Ripeoff-x86_64.AppImage --mcp
```

For other agents, add it to their MCP settings:

```json
{ "mcpServers": { "grok-ripeoff": { "command": "/path/to/Grok-Ripeoff-x86_64.AppImage", "args": ["--mcp"] } } }
```

Running from source? Use `scripts/grok-mcp.sh` as the command instead.

**Be careful:** web pages the bots read now reach your agent, which can act on your computer. Everything is marked as untrusted, but a page can still try to trick it. Don't let your agent run without permission prompts while it works as a bot.

## Security

- **Your API key stays on the server**, in a container where bots can't run commands. The app and the bots can't read it back.
- **Bots are boxed in.** Their commands run in a second container that can't reach the first one, your network, the server's other services or cloud metadata.
- **Nothing is open to the internet.** The app connects over your SSH login.
- **Spending is limited** per day. Set a credit limit on your OpenRouter key too.

**What it can't protect you from:**

- A web page can trick a bot, and a tricked bot can use any account you logged in to on its screen. Keep email and banking off it.
- Chats and the pages bots read are sent to OpenRouter and the model's provider. Known key formats are removed first, but other private text is not, so don't give bots secrets.

To check your own server, copy `tests/container_audit.sh` to it and run it as root. It attacks the server the way a hijacked bot would.

## Update or remove

**Update the app:** download it again.

**Update the server:** your chats, files and settings are kept.

```bash
git clone https://github.com/Black-sys-dot/grok-bot-ripeoff.git
cd grok-bot-ripeoff
bash scripts/deploy-docker.sh root@203.0.113.5
```

If the bots run on your own computer, use this as the last command instead:

```bash
GROK_LOCAL_DIR=~/.local/share/grok-ripeoff/user-data/computer sh deploy/docker/install.sh
```

**Remove the server.** This deletes your bots, chats and their files for good:

```bash
docker rm -f grok-server grok-computer
docker volume rm grok-home grok-data grok-token grok-server-secrets
docker rmi grok-server grok-computer
```

## Problems

| Problem | Try this |
|---|---|
| The app can't connect | Check that `ssh root@203.0.113.5` logs in without asking for anything. |
| Install fails | Read the log in Settings. Low disk space and a stopped Docker are the usual causes. |
| A bot stops with an API error | Check your key and credit at [OpenRouter](https://openrouter.ai/activity). |
| A bot says the daily limit is reached | Raise it in Settings, or wait until tomorrow. |
| Something else | Run `docker logs grok-server` on the server, then [open an issue](https://github.com/Black-sys-dot/grok-bot-ripeoff/issues). Remove anything private from the log first. |

## Development

Needs Node.js 22.12+, Python 3.10+ and Docker.

```bash
(cd app && npm ci)
bash scripts/run-app.sh                          # run from source
bridge/.venv/bin/pip install -r server/requirements.txt
bridge/.venv/bin/python -m unittest discover tests
bash scripts/build-appimage.sh                   # build the download
```

```
app/            The desktop app (Electron, React)
bridge/         The app's local half: connects it to the server
plugins/        Tools that run on your own computer
server/         Runs the bots
agent/          Runs inside the bots' computer
deploy/docker/  Both containers and their installer
```

To publish a version, push a tag such as `v2.0.1`. GitHub tests it, builds it and adds it to Releases.

## License

[MIT](LICENSE)
