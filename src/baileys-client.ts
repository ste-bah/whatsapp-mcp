/**
 * Baileys WhatsApp Client Wrapper
 *
 * Handles connection, auth state persistence, rate limiting,
 * and in-memory message caching from sync events.
 *
 * Security:
 *   - Auth state at AUTH_DIR with 0700 permissions
 *   - Never log message content or full phone numbers
 *   - Rate limiter: 1 msg/3s sustained, burst of 5
 */

import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  WASocket,
  proto,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import * as fs from 'fs';
import * as path from 'path';
import { toJid, redactNumber } from './phone-utils.js';
import type { CachedMessage, ChatInfo } from './types.js';

const AUTH_DIR = process.env.WHATSAPP_AUTH_DIR ||
  path.join(process.env.HOME || '/tmp', '.config', 'whatsapp-mcp', 'auth');

const logger = pino({ level: 'silent' }); // Suppress Baileys internal logs

export class WhatsAppClient {
  private sock: WASocket | null = null;
  private messages: CachedMessage[] = [];
  private chats: Map<string, ChatInfo> = new Map();
  private connected = false;
  private maxCacheSize = 1000;

  // Rate limiter: token bucket
  private tokens = 5;
  private maxTokens = 5;
  private refillRate = 1 / 3; // 1 token per 3 seconds
  private lastRefill = Date.now();

  async connect(): Promise<void> {
    // Ensure auth dir exists with secure permissions
    fs.mkdirSync(AUTH_DIR, { recursive: true, mode: 0o700 });
    fs.chmodSync(AUTH_DIR, 0o700);  // Enforce even if dir already existed

    // Check if auth state exists
    const authFiles = fs.readdirSync(AUTH_DIR);
    if (authFiles.length === 0) {
      throw new Error(
        'No auth state found. Run `npm run auth` in a terminal first to scan the QR code.'
      );
    }

    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const { version } = await fetchLatestBaileysVersion();

    this.sock = makeWASocket({
      version,
      logger,
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, logger),
      },
      printQRInTerminal: false, // Never in MCP mode
      generateHighQualityLinkPreview: false,
    });

    // Save credentials on update
    this.sock.ev.on('creds.update', saveCreds);

    // Handle connection updates
    this.sock.ev.on('connection.update', (update) => {
      const { connection, lastDisconnect } = update;
      if (connection === 'close') {
        const statusCode = (lastDisconnect?.error as any)?.output?.statusCode;
        const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
        console.error(`[whatsapp] Connection closed: ${statusCode}. Reconnect: ${shouldReconnect}`);
        this.connected = false;
        if (shouldReconnect) {
          setTimeout(() => this.connect(), 5000);
        }
      } else if (connection === 'open') {
        console.error('[whatsapp] Connected');
        this.connected = true;
      }
    });

    // Cache incoming messages
    this.sock.ev.on('messages.upsert', ({ messages: msgs }) => {
      for (const msg of msgs) {
        const cached = this.parseMessage(msg);
        if (cached) {
          this.messages.push(cached);
          // Trim cache
          if (this.messages.length > this.maxCacheSize) {
            this.messages = this.messages.slice(-this.maxCacheSize);
          }
        }
      }
    });

    // Track chat list
    this.sock.ev.on('chats.upsert', (newChats) => {
      for (const chat of newChats) {
        this.chats.set(chat.id, {
          jid: chat.id,
          name: chat.name || chat.id.split('@')[0],
          isGroup: chat.id.endsWith('@g.us'),
          unreadCount: chat.unreadCount || 0,
          lastMessageTime: 0,
          lastMessagePreview: '',
        });
      }
    });

    this.sock.ev.on('chats.update', (updates) => {
      for (const update of updates) {
        const existing = this.chats.get(update.id!);
        if (existing && update.id) {
          if (update.unreadCount != null) existing.unreadCount = update.unreadCount;
        }
      }
    });

    // Wait for connection
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Connection timeout (30s)')), 30000);
      const handler = (update: any) => {
        if (update.connection === 'open') {
          clearTimeout(timeout);
          this.sock!.ev.off('connection.update', handler);
          resolve();
        } else if (update.connection === 'close') {
          const code = (update.lastDisconnect?.error as any)?.output?.statusCode;
          if (code === DisconnectReason.loggedOut) {
            clearTimeout(timeout);
            this.sock!.ev.off('connection.update', handler);
            reject(new Error('Logged out. Run `npm run auth` to re-authenticate.'));
          }
        }
      };
      this.sock!.ev.on('connection.update', handler);
    });
  }

  private checkRateLimit(): void {
    const now = Date.now();
    const elapsed = (now - this.lastRefill) / 1000;
    this.tokens = Math.min(this.maxTokens, this.tokens + elapsed * this.refillRate);
    this.lastRefill = now;

    if (this.tokens < 1) {
      throw new Error('Rate limit exceeded. Wait a few seconds before sending again.');
    }
    this.tokens -= 1;
  }

  async sendMessage(to: string, text: string): Promise<string> {
    if (!this.sock || !this.connected) throw new Error('Not connected');
    this.checkRateLimit();

    const jid = toJid(to);
    console.error(`[whatsapp] Sending to ${redactNumber(to)}`);

    const result = await this.sock.sendMessage(jid, { text });
    return JSON.stringify({
      success: true,
      to: redactNumber(to),
      messageId: result?.key?.id || 'unknown',
    });
  }

  async sendFile(to: string, filePath: string, caption?: string): Promise<string> {
    if (!this.sock || !this.connected) throw new Error('Not connected');
    this.checkRateLimit();

    // Security: validate file path
    if (!path.isAbsolute(filePath)) {
      throw new Error('File path must be absolute');
    }

    // Resolve symlinks before checking allowlist
    let realFile: string;
    try {
      realFile = fs.realpathSync(filePath);
    } catch {
      throw new Error('File not accessible');
    }

    // Enforce directory allowlist (Finding 1: path traversal prevention)
    const allowedDirs = (process.env.WHATSAPP_ALLOWED_DIRS || '')
      .split(':')
      .map(d => d.trim())
      .filter(Boolean)
      .map(d => path.resolve(d));

    if (allowedDirs.length > 0) {
      const permitted = allowedDirs.some(dir => realFile.startsWith(dir + path.sep) || realFile === dir);
      if (!permitted) {
        throw new Error('File path is not in an allowed directory');
      }
    } else {
      // No allowlist configured — block sensitive directories
      const blocked = ['.ssh', '.aws', '.config', '.gnupg', 'auth', '.env'];
      if (blocked.some(b => realFile.includes(path.sep + b))) {
        throw new Error('File path is in a restricted directory');
      }
    }

    // Size cap: 64MB
    const stat = fs.statSync(realFile);
    if (stat.size > 64 * 1024 * 1024) {
      throw new Error('File exceeds maximum allowed size (64MB)');
    }

    filePath = realFile;

    const jid = toJid(to);
    const buffer = fs.readFileSync(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const filename = path.basename(filePath);

    const isImage = ['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(ext);
    const isVideo = ['.mp4', '.mov', '.avi'].includes(ext);

    let msg: any;
    if (isImage) {
      msg = { image: buffer, caption: caption || undefined, mimetype: `image/${ext.slice(1)}` };
    } else if (isVideo) {
      msg = { video: buffer, caption: caption || undefined, mimetype: `video/${ext.slice(1)}` };
    } else {
      msg = { document: buffer, fileName: filename, caption: caption || undefined };
    }

    console.error(`[whatsapp] Sending file to ${redactNumber(to)}: ${filename}`);
    const result = await this.sock.sendMessage(jid, msg);
    return JSON.stringify({
      success: true,
      to: redactNumber(to),
      file: filename,
      messageId: result?.key?.id || 'unknown',
    });
  }

  getMessages(chatJid?: string, count: number = 20): CachedMessage[] {
    let msgs = this.messages;
    if (chatJid) {
      const jid = toJid(chatJid);
      msgs = msgs.filter(m => m.chatJid === jid);
    }
    return msgs.slice(-count);
  }

  getChats(count: number = 20): ChatInfo[] {
    return Array.from(this.chats.values())
      .sort((a, b) => b.lastMessageTime - a.lastMessageTime)
      .slice(0, count);
  }

  searchMessages(query: string, chatJid?: string, count: number = 20): CachedMessage[] {
    const lower = query.toLowerCase();
    let msgs = this.messages.filter(m => m.content.toLowerCase().includes(lower));
    if (chatJid) {
      const jid = toJid(chatJid);
      msgs = msgs.filter(m => m.chatJid === jid);
    }
    return msgs.slice(-count);
  }

  private parseMessage(msg: proto.IWebMessageInfo): CachedMessage | null {
    if (!msg.key || !msg.message) return null;

    const chatJid = msg.key.remoteJid || '';
    const senderJid = msg.key.participant || msg.key.remoteJid || '';
    const timestamp = typeof msg.messageTimestamp === 'number'
      ? msg.messageTimestamp
      : Number(msg.messageTimestamp) || Math.floor(Date.now() / 1000);

    let content = '';
    let type: CachedMessage['type'] = 'other';

    if (msg.message.conversation) {
      content = msg.message.conversation;
      type = 'text';
    } else if (msg.message.extendedTextMessage?.text) {
      content = msg.message.extendedTextMessage.text;
      type = 'text';
    } else if (msg.message.imageMessage) {
      content = msg.message.imageMessage.caption || '[Image]';
      type = 'image';
    } else if (msg.message.videoMessage) {
      content = msg.message.videoMessage.caption || '[Video]';
      type = 'video';
    } else if (msg.message.documentMessage) {
      content = msg.message.documentMessage.fileName || '[Document]';
      type = 'document';
    } else if (msg.message.audioMessage) {
      content = '[Audio]';
      type = 'audio';
    }

    if (!content) return null;

    return {
      id: msg.key.id || '',
      chatJid,
      chatName: chatJid.split('@')[0],
      senderJid,
      senderName: msg.pushName || senderJid.split('@')[0],
      content,
      timestamp,
      isFromMe: msg.key.fromMe || false,
      type,
    };
  }

  isConnected(): boolean {
    return this.connected;
  }
}
