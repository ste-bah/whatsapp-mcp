/**
 * WhatsApp MCP Server — Type Definitions
 */

export interface SendMessageInput {
  to: string;       // Phone number (any format) or group JID
  message: string;  // Text message content
}

export interface ReadMessagesInput {
  chat: string;     // Phone number or group JID
  count?: number;   // Number of messages to return (default: 20)
}

export interface ListChatsInput {
  count?: number;   // Number of chats to return (default: 20)
}

export interface SearchMessagesInput {
  query: string;    // Search term
  chat?: string;    // Optional: limit to specific chat
  count?: number;   // Max results (default: 20)
}

export interface SendFileInput {
  to: string;       // Phone number or group JID
  file_path: string; // Absolute path to file
  caption?: string;  // Optional caption
}

export interface CachedMessage {
  id: string;
  chatJid: string;
  chatName: string;
  senderJid: string;
  senderName: string;
  content: string;
  timestamp: number;
  isFromMe: boolean;
  type: 'text' | 'image' | 'video' | 'document' | 'audio' | 'other';
}

export interface ChatInfo {
  jid: string;
  name: string;
  isGroup: boolean;
  unreadCount: number;
  lastMessageTime: number;
  lastMessagePreview: string;
}
