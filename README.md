# WhatsApp MCP Server

MCP server that enables AI agents to send and read WhatsApp messages via [Baileys](https://github.com/WhiskeySockets/Baileys). Connects to WhatsApp Web using a QR code scan — no business account required.

## How It Works

1. **Auth** — Scan a QR code once in a terminal (`npm run auth`)
2. **Connect** — MCP server connects to WhatsApp Web using persisted auth state
3. **Operate** — AI agents send/read messages via MCP tools
4. **Cache** — Messages received while connected are cached in memory

## Tools

| Tool | Description |
|------|-------------|
| `send_message` | Send text to a phone number or group |
| `read_messages` | Read recent messages from a chat (cached since connection) |
| `list_chats` | List recent conversations with unread counts |
| `search_messages` | Search cached messages by keyword |
| `send_file` | Send image, document, or video |

## Setup

```bash
npm install
```

### 1. Authenticate (first time only)

Run in a real terminal (not via MCP):

```bash
npm run auth
```

Scan the QR code with your phone:
1. Open WhatsApp > Settings > Linked Devices > Link a Device
2. Point camera at the QR code

Auth state is saved to `~/.config/whatsapp-mcp/auth/` (persists across restarts).

### 2. Test

```bash
npm start
```

If connected successfully, you'll see `[whatsapp] MCP server connected and ready` on stderr.

## Claude Code Integration

Add to `~/.claude.json`:

```json
{
  "mcpServers": {
    "whatsapp": {
      "command": "npx",
      "args": ["tsx", "src/server.ts"],
      "cwd": "/path/to/whatsapp-mcp"
    }
  }
}
```

## Security

- **Phone numbers** are redacted in all logs and error messages (only last 4 digits shown)
- **Message content** is never logged to disk
- **Auth state** is stored with 0700 permissions (only your user can access)
- **Rate limiting** enforced: 1 message per 3 seconds sustained, burst of 5
- **File paths** must be absolute (prevents directory traversal)

## Important Notes

- **WhatsApp ToS**: This uses an unofficial API. Use a secondary number to avoid ban risk on your primary.
- **Message history**: Only messages received while the MCP server is running are available. This is not a full message history tool.
- **Connection**: The server maintains a WebSocket connection while running. It reconnects automatically on disconnection (except if logged out).

## Rate Limits

WhatsApp has aggressive anti-spam detection. The MCP server enforces:
- Max 1 message per 3 seconds (sustained)
- Burst of 5 messages
- `send_file` counts as 1 message
- Rate limit errors are returned to the AI agent clearly

## License

MIT
