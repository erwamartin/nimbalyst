// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';

const settings = vi.hoisted(() => ({
  channel: 'stable',
  version: '0.78.1',
  upstreamNotifications: false,
}));
const electron = vi.hoisted(() => ({
  openExternal: vi.fn(async () => undefined),
  showNotification: vi.fn(),
}));
vi.mock('../../utils/store', () => ({
  getReleaseChannel: () => settings.channel,
  store: {
    get: () => settings.upstreamNotifications,
    set: (_key: string, enabled: boolean) => { settings.upstreamNotifications = enabled; },
  },
}));
vi.mock('../../utils/ipcRegistry', () => ({ safeHandle: vi.fn(), safeOn: vi.fn() }));
vi.mock('electron', () => ({
  app: {
    removeAllListeners: vi.fn(),
    getPath: () => '/nonexistent-user-data',
    getVersion: () => settings.version,
  },
  BrowserWindow: {},
  dialog: {},
  shell: { openExternal: electron.openExternal },
  Notification: class {
    static isSupported() { return true; }
    on() {}
    show() { electron.showNotification(); }
  },
}));
vi.mock('electron-log/main', () => ({ default: { transports: { file: {} }, info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../analytics/AnalyticsService', () => ({ AnalyticsService: {} }));
vi.mock('../../ipc/SessionStateHandlers', () => ({ hasActiveStreamingSessions: vi.fn() }));
vi.mock('@nimbalyst/runtime/ai/server/SessionStateManager', () => ({ getSessionStateManager: vi.fn() }));
vi.mock('../../database/initialize', () => ({ getDatabase: vi.fn() }));
vi.mock('../electronUpdaterPatch', () => ({ installAtomFeedFilter: vi.fn() }));
const quitSteps = vi.hoisted(() => ({ stopAllBackendTerminals: vi.fn(async () => undefined) }));
vi.mock('../../extensions/backendTerminals', () => quitSteps);
vi.mock('../../index', () => ({ setRestarting: vi.fn() }));
vi.mock('../../session/SessionState', () => ({ saveSessionState: vi.fn(async () => undefined) }));
vi.mock('electron-updater', async () => {
  // Keep the dependency's REAL channel setter and semver admission logic.
  const { AppUpdater } = await import('electron-updater/out/AppUpdater');
  class TestUpdater extends AppUpdater {
    constructor() {
      super(undefined, { version: '0.78.1', name: 'test', isPackaged: true } as never);
    }
    protected async doDownloadUpdate(): Promise<string[]> { return []; }
    quitAndInstall(): void { throw new Error('This test must never install an update'); }
  }
  const updater = new TestUpdater();
  updater.setFeedURL = vi.fn();
  updater.isUpdateSupported = async () => true;
  updater.isUserWithinRollout = async () => true;
  return { autoUpdater: updater };
});

import { autoUpdater } from 'electron-updater';
import { safeHandle, safeOn } from '../../utils/ipcRegistry';
import { AutoUpdaterService } from '../autoUpdater';

beforeEach(() => {
  autoUpdater.removeAllListeners();
  settings.channel = 'stable';
  settings.version = '0.78.1';
  settings.upstreamNotifications = false;
  vi.clearAllMocks();
});

it('refuses older releases through launch, repeated checks, and channel changes', async () => {
  const dependency = autoUpdater as unknown as { isUpdateAvailable(info: { version: string }): Promise<boolean> };
  for (let launch = 0; launch < 2; launch++) {
    const service = new AutoUpdaterService();
    for (const channel of ['stable', 'alpha', 'stable', 'stable']) {
      settings.channel = channel;
      service.reconfigureFeedURL();
      expect(autoUpdater.allowDowngrade).toBe(false);
      expect(await dependency.isUpdateAvailable({ version: '0.77.5' })).toBe(false);
      expect(await dependency.isUpdateAvailable({ version: '0.78.2' })).toBe(true);
    }
    autoUpdater.removeAllListeners();
  }
});

// Installing removes the app's before-quit listener, so nothing else stops them.
it('stops extension-started commands before installing an update', async () => {
  const order: string[] = [];
  quitSteps.stopAllBackendTerminals.mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    order.push('commands stopped');
  });
  vi.spyOn(autoUpdater, 'quitAndInstall').mockImplementation(() => { order.push('install'); });

  const service = new AutoUpdaterService();
  (service as unknown as { performQuitAndInstall(): void }).performQuitAndInstall();

  await vi.waitFor(() => expect(order).toContain('install'));
  expect(order).toEqual(['commands stopped', 'install']);
});

it('checks personal builds only by preference and never offers an upstream installer', async () => {
  settings.version = '0.78.1+erwan.2';
  settings.channel = 'alpha';
  const check = vi.spyOn(autoUpdater, 'checkForUpdates').mockResolvedValue(null);
  try {
    const service = new AutoUpdaterService();
    expect(autoUpdater.channel).toBe('latest');
    expect(autoUpdater.autoDownload).toBe(false);
    expect(autoUpdater.autoInstallOnAppQuit).toBe(false);
    expect(safeHandle).not.toHaveBeenCalledWith('download-update', expect.any(Function));
    expect(safeHandle).not.toHaveBeenCalledWith('quit-and-install', expect.any(Function));
    expect(safeOn).not.toHaveBeenCalledWith('update-toast:install', expect.any(Function));

    await service.checkForUpdates();
    expect(check).not.toHaveBeenCalled();
    await service.checkForUpdatesWithUI();
    expect(electron.openExternal).toHaveBeenCalledWith('https://github.com/nimbalyst/nimbalyst/releases');
    expect(check).not.toHaveBeenCalled();

    const setPreference = vi.mocked(safeHandle).mock.calls.find(([channel]) => channel === 'personal-updates:set')?.[1];
    expect(setPreference).toBeDefined();
    const event = {} as Parameters<NonNullable<typeof setPreference>>[0];
    expect(() => setPreference?.(event, 'yes')).toThrow();
    setPreference?.(event, true);
    expect(check).toHaveBeenCalledTimes(1);
    const release = { version: '0.78.2', files: [], path: '', sha512: '', releaseDate: '2026-11-25' };
    autoUpdater.emit('update-available', release);
    autoUpdater.emit('update-available', release);
    expect(electron.showNotification).toHaveBeenCalledTimes(1);
    setPreference?.(event, false);
    autoUpdater.emit('update-available', { ...release, version: '0.78.3' });
    expect(electron.showNotification).toHaveBeenCalledTimes(1);
  } finally {
    check.mockRestore();
  }
});
