'use strict';
// Dependency-free packaging. Source and tests never need npm install.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const zlib = require('node:zlib');
const root = path.resolve(__dirname, '..');
const source = path.join(__dirname, 'extension');
const data = path.join(root, 'data');
const output = path.join(data, 'chrome-extension');
if (!output.startsWith(data + path.sep) || output === root) throw new Error('Invalid build destination.');
const manifest = JSON.parse(fs.readFileSync(path.join(source, 'manifest.json'), 'utf8'));
const files = fs.readdirSync(source).sort();
const expected = ['background.js','content.js','core.js','dashboard.html','manifest.json','popup.html','style.css','ui.js'].sort();
if (JSON.stringify(files) !== JSON.stringify(expected)) throw new Error('Unexpected extension source files.');
const permissions = ['storage','alarms','scripting'];
const hosts = ['https://store.epicgames.com/*','https://store-site-backend-static-ipv4.ak.epicgames.com/*','https://store.steampowered.com/*','https://www.gog.com/*'];
if (JSON.stringify(manifest.permissions) !== JSON.stringify(permissions) || JSON.stringify(manifest.host_permissions) !== JSON.stringify(hosts)) throw new Error('Unexpected permissions.');
if (manifest.externally_connectable || manifest.web_accessible_resources || manifest.update_url || manifest.optional_host_permissions) throw new Error('Unexpected external extension capabilities.');
fs.mkdirSync(output, {recursive: true});
const shipped = [...expected, 'LICENSE', 'INSTALL.txt', 'THIRD-PARTY-NOTICES.txt'].sort();
for (const existing of fs.readdirSync(output)) if (!shipped.includes(existing)) throw new Error(`Unexpected old build entry: ${existing}`);
const entries = files.map(name => ({name, bytes: fs.readFileSync(path.join(source, name))}));
for (const entry of entries) {
  if (entry.name.endsWith('.js')) new vm.Script(entry.bytes.toString(), {filename: entry.name});
  if (/svitspindler|indiegala|primegaming|microsoft|legacygames|eval\s*\(|new Function|document\.cookie|chrome\.cookies|sendBeacon|WebSocket|https?:\/\/(?!store\.epicgames\.com|store-site-backend-static-ipv4\.ak\.epicgames\.com|store\.steampowered\.com|www\.gog\.com)/i.test(entry.bytes.toString())) throw new Error(`Unexpected code or network target in ${entry.name}`);
}
entries.push({name: 'LICENSE', bytes: fs.readFileSync(path.join(root, 'LICENSE'))});
entries.push({name: 'THIRD-PARTY-NOTICES.txt', bytes: Buffer.from('Free Games Claim 5.0.0\nGPL-3.0. Based on spin311/epic-free-games-claim at 3d091e15d45e86c1a1fd8fbde9404b7973c8d21b.\nStore offer parsing and browser-session claim concepts adapted from that project.\nSource: https://github.com/ownmeordie/free-games-claim\nNo third-party JavaScript packages are bundled.\n')});
entries.push({name: 'INSTALL.txt', bytes: Buffer.from('FREE GAMES CLAIM — CHROME INSTALLATION\n\n1. Extract this ZIP to a permanent folder on your server, for example Computer_Apps/Free Games Claim/data/chrome-extension.\n2. In server Chrome, open chrome://extensions and enable Developer mode.\n3. Select Load unpacked and choose the extracted folder containing manifest.json.\n4. Open Settings & activity. Sign in to Epic, Steam, and GOG in this same Chrome profile.\n5. Select Check now to verify each store. Enable Claim automatically and save settings.\n\nKeep Chrome running in your signed-in Windows session. Minimize its window if desired. Closing Chrome, signing out of Windows, or shutting down the server stops checks.\nChrome retains login sessions. The extension does not store passwords or export cookies. MFA, age checks, and CAPTCHA must be completed in the store tab.\nOnly zero-price offers are submitted. Unknown checkout layouts are left for manual review. Close a waiting tab when finished, then use Check now to recheck ownership.\nSteam automatic claiming supports its AddFreeLicense flow; other Steam checkout flows require manual completion. Epic weekly giveaways and GOG homepage giveaways are supported; mobile offers, keys, DLC, trials, and other stores are excluded.\nCheck server Chrome startup separately if you need checks after a reboot. No server scheduled task is installed by this package.\n\nUpdates: replace files in this same folder, then select Reload on chrome://extensions. Retain the same Chrome profile and folder path to preserve the extension identity/settings.\n')});
const checksums = {};
for (const entry of entries) { fs.writeFileSync(path.join(output, entry.name), entry.bytes); checksums[entry.name] = crypto.createHash('sha256').update(entry.bytes).digest('hex'); }
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) { crc ^= byte; for (let i=0;i<8;i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
}
function zip(items) {
  const locals = [], directory = []; let offset = 0;
  for (const item of items) {
    const name = Buffer.from(item.name), packed = zlib.deflateRawSync(item.bytes), crc = crc32(item.bytes);
    const header = Buffer.alloc(30); header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20,4); header.writeUInt16LE(0x800,6); header.writeUInt16LE(8,8); header.writeUInt16LE(0x21,12); header.writeUInt32LE(crc,14); header.writeUInt32LE(packed.length,18); header.writeUInt32LE(item.bytes.length,22); header.writeUInt16LE(name.length,26);
    locals.push(header,name,packed);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50); central.writeUInt16LE(20,4); central.writeUInt16LE(20,6); central.writeUInt16LE(0x800,8); central.writeUInt16LE(8,10); central.writeUInt16LE(0x21,14); central.writeUInt32LE(crc,16); central.writeUInt32LE(packed.length,20); central.writeUInt32LE(item.bytes.length,24); central.writeUInt16LE(name.length,28); central.writeUInt32LE(offset,42);
    directory.push(central,name); offset += header.length + name.length + packed.length;
  }
  const central = Buffer.concat(directory), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(items.length,8); end.writeUInt16LE(items.length,10); end.writeUInt32LE(central.length,12); end.writeUInt32LE(offset,16);
  return Buffer.concat([...locals,central,end]);
}
const zipPath = path.join(data, `free-games-claim-chrome-${manifest.version}.zip`);
fs.writeFileSync(zipPath, zip(entries));
const record = {version: manifest.version, builtAt: new Date().toISOString(), files: checksums, zipSha256: crypto.createHash('sha256').update(fs.readFileSync(zipPath)).digest('hex'), dependencies: 0};
fs.writeFileSync(path.join(data, 'build-manifest.json'), JSON.stringify(record, null, 2));
console.log(JSON.stringify({folder: output, zip: zipPath, files: entries.length, zipSha256: record.zipSha256}, null, 2));
