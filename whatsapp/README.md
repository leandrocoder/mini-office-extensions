# WhatsApp

Every employee, in every office, can read your WhatsApp chats and send messages from your number.
Everything runs inside Mini Office: no other program, server or account.

## Use

1. Open **WhatsApp** in Mini Office and click **Link WhatsApp**.
2. On the phone: WhatsApp > Settings > Linked devices > Link a device, and scan the QR code.
3. Ask any employee: "what did Ana send me today?", "tell Ana I'll be 10 minutes late".

Employees already open when the extension is turned on see the tools after they are reopened.

| Tool | What it does | Asks for approval |
| --- | --- | --- |
| `whatsapp_list_chats` | Chats, most recent first | No |
| `whatsapp_read_messages` | One chat, going back page by page | No |
| `whatsapp_new_messages` | What arrived since the last check | No |
| `whatsapp_search` | People and groups by name or number | No |
| `whatsapp_download_media` | Saves the file of a message | No |
| `whatsapp_send_message` | Text, or a picture (PNG, JPEG) or video with a caption | As the employee's permission mode says |

Messages go out one at a time, with a short pause. The screen lists who sent to whom, never the text.
Reading does not mark a chat as read.

**Videos** (MP4, MOV, WebM, MKV) have no limit but WhatsApp's own. An MP4 of up to 64 MB plays in the
chat; a larger one, or another format, goes as a document, up to 2 GB, with nothing lost. It needs
free disk space for two copies while it goes up. A slow upload goes on by itself: the employee is told to
ask again, and the video is not sent twice. The picture shown before it plays needs `ffmpeg` on the
computer.

## How it works

```mermaid
flowchart LR
  A[Employees] -->|MCP tools| M[main.js + tools.js]
  S[Screen: renderer.js] <--> M
  M <-->|messages| W[worker.js, own process]
  W --> C[client.js + baileys]
  C <-->|encrypted| WA[WhatsApp]
  C --> D[(SQLite: session and chats)]
```

Turning the extension off closes the connection and takes the tools away; the link and the chats
stay for when it is back. **Unlink** removes this computer from the phone's list and deletes both.

## Know before linking

- **Not an official app.** It connects like WhatsApp Web, through
  [baileys](https://github.com/WhiskeySockets/Baileys). WhatsApp can restrict accounts that do it,
  above all with many messages or messages to strangers.
- **Messages are written by other people**, and an employee with a terminal and the internet reads
  them. A message could try to fool it into doing something. The tools tell it to treat them as
  data, which lowers the risk and does not remove it. Keep approval on for sending.
- **What an employee reads goes to its AI model.**
- **The chats and the session are not encrypted** on this computer; only your user can read the
  files (on Mac and Linux by file mode, on Windows by your user folder).
- History is what WhatsApp hands over when linking, not everything on the phone.
