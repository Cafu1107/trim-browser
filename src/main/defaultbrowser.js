'use strict';
// "Make Trim the default browser" on Windows. Windows lets only the user pick the default, so
// Trim registers itself as a browser for the current user (HKCU, no admin rights) and opens
// Settings > Default apps at its own page. The uninstaller removes the same keys (build/installer.nsh).

const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { app, shell } = require('electron');

const NAME = 'Trim';
const CLIENT = `HKCU\\Software\\Clients\\StartMenuInternet\\${NAME}`;
const URL_CLASS = 'TrimURL';
const HTML_CLASS = 'TrimHTML';
const USER_CHOICE = 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice';

function reg(args) {
  return new Promise((resolve) => {
    execFile('reg.exe', args, { windowsHide: true, timeout: 10_000 }, (err, stdout) => resolve(err ? null : String(stdout)));
  });
}
// Only the installed exe has a stable path to register (a dev run is electron.exe + a folder).
function available() {
  return process.platform === 'win32' && app.isPackaged && !process.env.TRIM_TEST;
}

// The registration as a .reg file, imported with one reg.exe call.
function regFile(exe) {
  const q = (v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const icon = `"${exe}",0`;
  const open = `"${exe}" "%1"`;
  const keys = {
    [CLIENT]: { '@': NAME },
    [`${CLIENT}\\DefaultIcon`]: { '@': icon },
    [`${CLIENT}\\shell\\open\\command`]: { '@': `"${exe}"` },
    [`${CLIENT}\\Capabilities`]: { ApplicationName: NAME, ApplicationDescription: 'A lean, private browser', ApplicationIcon: icon },
    [`${CLIENT}\\Capabilities\\StartMenu`]: { StartMenuInternet: NAME },
    [`${CLIENT}\\Capabilities\\URLAssociations`]: { http: URL_CLASS, https: URL_CLASS },
    [`${CLIENT}\\Capabilities\\FileAssociations`]: { '.htm': HTML_CLASS, '.html': HTML_CLASS },
    'HKCU\\Software\\RegisteredApplications': { [NAME]: `Software\\Clients\\StartMenuInternet\\${NAME}\\Capabilities` },
    [`HKCU\\Software\\Classes\\${URL_CLASS}`]: { '@': `${NAME} URL`, 'URL Protocol': '' },
    [`HKCU\\Software\\Classes\\${URL_CLASS}\\DefaultIcon`]: { '@': icon },
    [`HKCU\\Software\\Classes\\${URL_CLASS}\\shell\\open\\command`]: { '@': open },
    [`HKCU\\Software\\Classes\\${HTML_CLASS}`]: { '@': `${NAME} HTML Document` },
    [`HKCU\\Software\\Classes\\${HTML_CLASS}\\DefaultIcon`]: { '@': icon },
    [`HKCU\\Software\\Classes\\${HTML_CLASS}\\shell\\open\\command`]: { '@': open },
  };
  const lines = ['Windows Registry Editor Version 5.00', ''];
  for (const [key, values] of Object.entries(keys)) {
    lines.push(`[${key.replace(/^HKCU/, 'HKEY_CURRENT_USER')}]`);
    for (const [name, value] of Object.entries(values)) lines.push(`${name === '@' ? '@' : q(name)}=${q(value)}`);
    lines.push('');
  }
  return lines.join('\r\n');
}

async function register() {
  if (!available()) return false;
  const file = path.join(app.getPath('temp'), `trim-register-${process.pid}.reg`);
  try {
    // UTF-16 LE with a BOM is what regedit writes and what reg import reads without surprises.
    fs.writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(regFile(process.execPath), 'utf16le')]));
    return (await reg(['import', file])) !== null;
  } finally {
    fs.rm(file, { force: true }, () => {});
  }
}

async function isDefault() {
  if (process.platform !== 'win32') return false;
  const out = await reg(['query', USER_CHOICE, '/v', 'ProgId']);
  return !!out && new RegExp(`ProgId\\s+REG_SZ\\s+${URL_CLASS}\\b`).test(out);
}

// Registers, then opens Windows' default apps page for Trim, where the user confirms.
async function choose() {
  if (!(await register())) return false;
  await shell.openExternal(`ms-settings:defaultapps?registeredAppUser=${NAME}`).catch(() => shell.openExternal('ms-settings:defaultapps'));
  return true;
}

module.exports = { available, register, isDefault, choose, regFile };
