const { app, BrowserWindow, nativeImage, shell } = require('electron');
const path = require('path');

process.env.ELECTRON_RUN = '1';
process.env.NODE_ENV = 'production';

let mainWindow = null;
let serverHandle = null;

async function bootServer() {
  const appRoot = path.join(__dirname, '..');
  const serverModulePath = path.join(appRoot, 'dist-server', 'server.cjs');
  const { startServer } = require(serverModulePath);

  try {
    return await startServer({ port: 3000, rootDir: appRoot });
  } catch (err) {
    if (err && err.code === 'EADDRINUSE') {
      return await startServer({ port: 0, rootDir: appRoot });
    }
    throw err;
  }
}

async function createWindow() {
  serverHandle = await bootServer();
  const appUrl = `http://127.0.0.1:${serverHandle.port}`;
  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  const windowIcon = nativeImage.createFromPath(path.join(__dirname, '..', 'build', iconFile));

  mainWindow = new BrowserWindow({
    width: 1120,
    height: 740,
    minWidth: 880,
    minHeight: 580,
    title: 'SwiftBeam',
    backgroundColor: '#0A0B0E',
    icon: windowIcon.isEmpty() ? undefined : windowIcon,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  await mainWindow.loadURL(appUrl);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(createWindow).catch((err) => {
  console.error('Failed to start SwiftBeam:', err);
  app.quit();
});

app.on('window-all-closed', async () => {
  if (serverHandle && typeof serverHandle.close === 'function') {
    await serverHandle.close().catch(() => {});
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow().catch(() => {});
  }
});
