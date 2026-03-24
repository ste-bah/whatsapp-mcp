/**
 * WhatsApp MCP — Standalone Auth CLI
 *
 * Run this in a terminal to scan the QR code and persist auth state.
 * Usage: npm run auth
 *
 * After successful pairing, the MCP server can start without QR.
 */

import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import * as fs from 'fs';
import * as path from 'path';

const AUTH_DIR = process.env.WHATSAPP_AUTH_DIR ||
  path.join(process.env.HOME || '/tmp', '.config', 'whatsapp-mcp', 'auth');

async function main() {
  console.log('=== WhatsApp MCP Authentication ===');
  console.log(`Auth state will be saved to: ${AUTH_DIR}`);
  console.log('');

  // Create auth dir with secure permissions
  fs.mkdirSync(AUTH_DIR, { recursive: true, mode: 0o700 });

  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion();

  console.log(`Using Baileys version: ${version.join('.')}`);
  console.log('');

  const logger = pino({ level: 'silent' });

  const sock = makeWASocket({
    version,
    logger,
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, logger),
    },
    printQRInTerminal: true, // Show QR in terminal for scanning
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      console.log('');
      console.log('Scan the QR code above with WhatsApp on your phone:');
      console.log('  1. Open WhatsApp on your phone');
      console.log('  2. Tap Menu (⋮) or Settings');
      console.log('  3. Tap "Linked Devices"');
      console.log('  4. Tap "Link a Device"');
      console.log('  5. Point your phone at the QR code');
      console.log('');
    }

    if (connection === 'open') {
      console.log('');
      console.log('Successfully connected to WhatsApp!');
      console.log(`Auth state saved to: ${AUTH_DIR}`);
      console.log('');
      console.log('You can now start the MCP server with: npm start');
      console.log('');

      // Keep alive for a moment to ensure creds are saved
      setTimeout(() => {
        console.log('Auth complete. Exiting.');
        process.exit(0);
      }, 3000);
    }

    if (connection === 'close') {
      const statusCode = (lastDisconnect?.error as any)?.output?.statusCode;
      if (statusCode === DisconnectReason.loggedOut) {
        console.error('Logged out. Clearing auth state and retrying...');
        fs.rmSync(AUTH_DIR, { recursive: true, force: true });
        fs.mkdirSync(AUTH_DIR, { recursive: true, mode: 0o700 });
        main(); // Restart
      } else {
        console.error(`Connection closed with code ${statusCode}. Retrying...`);
        setTimeout(() => main(), 3000);
      }
    }
  });
}

main().catch((err) => {
  console.error(`Fatal error: ${err.message}`);
  process.exit(1);
});
