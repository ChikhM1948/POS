// Sur Electron, conserver le secret de reconnexion dans le coffre du système.
export function protectPassword(password: string): string | undefined {
  try {
    const { safeStorage } = require('electron') as typeof import('electron');
    if (!safeStorage?.isEncryptionAvailable() || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text')) return;
    return 'encrypted:' + safeStorage.encryptString(password).toString('base64');
  } catch { return; }
}

export function readPassword(value?: string) {
  if (!value?.startsWith('encrypted:')) return value;
  const { safeStorage } = require('electron') as typeof import('electron');
  return safeStorage.decryptString(Buffer.from(value.slice(10), 'base64'));
}
