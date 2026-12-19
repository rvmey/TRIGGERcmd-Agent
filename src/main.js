const i18n = require('i18next');
const i18nextOptions = require('./configs/language.config');

const {app, shell, Tray, Menu, BrowserWindow, ipcMain} = require('electron');
const { version } = require('../package.json');

// These are for the GUI editor:
var electron = require('electron');
var ipc = ipcMain;

const remoteMain = require('@electron/remote/main');
remoteMain.initialize();

if (process.platform === 'linux') {
  // In VMs without a real GPU/DRM render node, Chromium's GPU process
  // crash-loops on startup ("drmGetDevices2() has not found any devices" /
  // "Exiting GPU process due to errors during initialization"). Windows
  // created hidden during that crash loop (appWindow/exampleWindow) can end
  // up with a compositor frame sink that never recovers, so they stay blank
  // even after being shown later. This app is UI-only utility windows, so
  // forcing software rendering has no meaningful downside.
  app.disableHardwareAcceleration();
}

var cp = require('child_process');
// var spawn = require('child_process').spawn;

var util = require('util');

var fs = require('fs');
var https = require('https');
var os = require('os');
var path = require('path');
const ChildProcess = require('child_process');
// import 'intl-pluralrules';

// For GUI editor
var myAppMenu, menuTemplate;

if (process.platform === 'win32') {
  var Service = require('node-windows').Service;
  var wincmd = require('node-windows');

  // Create a new service object - global so I can use it to install/remove/stop/start
  var serviceName = 'TRIGGERcmdAgent';
  var progPath = path.resolve(__dirname, 'service.js');
  var svc = new Service({
    name: serviceName,
    description: serviceName,
    script: progPath,
    wait: 2,
    grow: .5
  });
}

if (process.platform === 'linux') {
/*
  var Sudoer = require('electron-sudo').default;
  let options = {name: 'TRIGGERcmd Agent'};
  var sudoer = new Sudoer(options);
*/

  var sudo = require('sudo-prompt');
  var options = {
    name: 'TRIGGERcmd Agent'
    // icns: '/Applications/Electron.app/Contents/Resources/Electron.icns', // (optional)
  };
}

var doQuit = false;

var squirreltimeout = 1000;
// this should be placed at top of main.js to handle setup events quickly
if (handleSquirrelEvent()) {
  // squirrel event handled and app will exit in 1000ms, so don't do anything else
  app.quit();
}

var agent = require('./agent');

var tokenfile;
var tokenFromFile;
var computeridfile;
var computeridFromFile;
var datafile;
var datapath;
var languagefile;

agent.initFiles(null, function (tfile, cidfile, dfile, dpath) {
  tokenfile = tfile;
  computeridfile = cidfile;
  datafile = dfile;
  datapath = dpath;
  tokenFromFile = readMyFile(tokenfile);
  computeridFromFile = readMyFile(computeridfile);
  languagefile = datapath + '/language.cfg';
});

var log_file = fs.createWriteStream(datapath + '/debug.log', {flags : 'w'});
log_file.on('error', function(err) {
  console.log("ERROR:" + err);
});

var log_stdout = process.stdout;
console.log = function(d) { //
  log_file.write(util.format(d) + '\n');
  log_stdout.write(util.format(d) + '\n');
};

const iconPath = path.join(__dirname, 'icon.png');
let appIcon = null;
let mainWindow;
let editorWindow;
var appWindow, exampleWindow;
var haWindow, homeKitWindow, wolWindow;

// New method of closing any second instance of the agent: 
// for some reason this is not working?
var gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  console.log('Agent is already running, quiting this instance soon.');
  doQuit = true;
  app.exit(0); // actually needs to exit the app
  // setTimeout(app.quit, squirreltimeout+ 1000);
} else {
  console.log('First instance')
}

app.on('ready', function(){
  var pap = require("posix-argv-parser");
  var args = pap.create();
  var v = pap.validators;

  // initialize if not already initialized
  if (!i18n.isInitialized) {
    readLangFile(function (lang) {
      if (lang) {
        console.log("Language in language.cfg: " + lang);
        i18nextOptions.lng = lang.trim();
      } else {
        var language = app.getLocale();
        var shortlang = language.substr(0,2);
        console.log("Detected language: " + shortlang);
        i18nextOptions.lng = shortlang;
        writeLangFile(shortlang);
      }
      i18n.init(i18nextOptions);
      console.log(i18n.t("Language translation initialized"));
    })
  }

  // Errors and quits unless you allow the squirrel parameters.
  args.createOption(["--squirrel-install", "--squirrel-updated", "--removeShortcut", "--squirrel-obsolete", "--squirrel-uninstall", "--createShortcut", "--squirrel-firstrun"], {
    description: "Internal use only - for the squirrel installer.",
    hasValue: false
  });
  args.createOption(["--shortcut-locations"], {
    description: "Internal use only - for the squirrel installer.",
    hasValue: true
  });

  args.createOption(["-t", "--trigger", "--command"], {
    description: "Trigger name on the remote computer",
    hasValue: true
  });

  args.createOption(["-c", "--computer"], {
      description: "Remote computer name on TRIGGERcmd site",
      hasValue: true
  });

  args.createOption(["--help", "-h"], { description: "Show this text" });

  // Hack for Electron - process.defaultApp is undefined if it's running packaged.
  // console.log(process.defaultApp);
  var n;
  if (typeof process.defaultApp == 'undefined') {
    n = 1;
  } else {
    n = 2;
  }
  // console.log(n);

  args.parse(process.argv.slice(n), function (errors, options) {
    if (errors) { 
      // macOS passes a "-psn_..." argument when launched from Finder, and
      // after a Squirrel update Windows relaunches the agent with the new
      // version number (e.g. "1.0.61") as a bare argument.  Neither is a real
      // error, so ignore them and let the agent start normally below instead
      // of quitting (which left the agent dead / no tray icon after an update
      // until it was started manually).
      var errText = String(errors[0]);
      var isNoiseArg = errText.includes("psn") || errText.includes(version);
      if (!isNoiseArg) {
        console.log(errText);
        doQuit = true;
        app.quit();
        // return console.log(errors[0])
      }; 

      if (!tokenFromFile) {
        console.log('First time run after download.  No token exists.  Login to request one.');
        createWindow();
      } else {
        agent.computerExists(tokenFromFile, computeridFromFile, function(exists) {
          if (exists) {
            agent.foreground(tokenFromFile,null,computeridFromFile);
            startTrayIcon();
          } else {
            createWindow();
          }
        });
      }      
    } else {
 
      if (options["-h"].isSet) {
          args.options.forEach(function (opt) {
            console.log(opt.signature + ": " + opt.description);
            doQuit = true;
            app.quit();
          });
      } else {
        if (options["--trigger"].isSet && options["--computer"].isSet) {
          options["--trigger"].value
          var computername = options["--computer"].value;
          var triggername = options["--trigger"].value;
          console.log('computer: ' + computername + '  trigger: ' + triggername);
          agent.triggerCmd(tokenFromFile,computername,triggername, function (message) {
            console.log(message);
            doQuit = true;
            app.quit();
          });
        } else {  // not trying to run a remote command so run the agent.

          // Not the first run after download, so add a Login item if on a mac.  
          // I put this here so it doesn't run during the first run after download because it was adding a second Login item if the user already had one.   
          if (process.platform === 'darwin') {
            function isDirSync(aPath) {
              try {
                return fs.statSync(aPath).isDirectory();
              } catch (e) {
                if (e.code === 'ENOENT') {
                  return false;
                } else {
                  throw e;
                }
              }
            }
          
            var macappPath = '/Applications/TRIGGERcmdAgent.app'
          
            if (isDirSync(macappPath)) {
              var AutoLaunch = require('auto-launch'); 
              var AutoLauncher = new AutoLaunch({
                  name: 'TRIGGERcmd Agent',
                  path: macappPath,
              });
              AutoLauncher.enable();
            }
          }

          // Add a login autostart entry on Linux, mirroring the mac behavior above.
          if (process.platform === 'linux') {
            var linuxAppPath = '/usr/bin/triggercmdagent';

            if (fs.existsSync(linuxAppPath)) {
              var AutoLaunch = require('auto-launch');
              var AutoLauncher = new AutoLaunch({
                  name: 'TRIGGERcmd Agent',
                  path: linuxAppPath,
              });
              AutoLauncher.enable();
            }
          }

          if (!tokenFromFile) {
            console.log('No token exists.  Login to request one.');
            createWindow();
          } else {
            startNoInternetTrayIcon();
            agent.computerExists(tokenFromFile, computeridFromFile, function(exists) {
              if (exists) {
                agent.foreground(tokenFromFile,null,computeridFromFile);
                startTrayIcon();
              } else {
                createWindow();
              }
            });
          }
        }
      }
    }
  });

  appWindow = new BrowserWindow({    
    show: false,
    width: 900,
    height: 700,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      enableRemoteModule: true
    }
  }); //appWindow
  
  remoteMain.enable(appWindow.webContents);

  exampleWindow = new BrowserWindow({    
    show: false,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      enableRemoteModule: true
    }
  }); //exampleWindow  

  remoteMain.enable(exampleWindow.webContents);

});

app.on('window-all-closed', app.quit);

// app.on("before-quit", (event) => {  // Remarked to avoid 0x80000003 "a breakpoint has been reached" error
//   if (doQuit) {    
//     console.log("Quitting")    
//   } else {
//     if(process.platform === 'darwin') {
//       console.log("Quitting.");
//     } else {
//       console.log("Don't quit yet");
//       event.preventDefault();
//     }
//   }
// });

function writeLangFile(lang) {
  fs.writeFileSync(languagefile, lang, function(err) {
      if(err) {
          return console.log(err);
      }
      console.log("Language " + lang + " saved for next time.");
  });
}

function readLangFile(callback) {
  var lang;
  try {
    lang = fs.readFileSync(languagefile).toString();
  } catch (err) {
    // console.log(err);
  }
  callback(lang);
}

function openEditor() {
  // editorWindow = new BrowserWindow({width: 800, height: 600, icon: __dirname + '/icon.png'});

  editorWindow = new BrowserWindow({width: 800, height: 600, 
    icon: __dirname + '/icon.png', 
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      enableRemoteModule: true
    }
  });

  remoteMain.enable(editorWindow.webContents);
 
  // editorWindow.setMenu(null);
  // and load the index.html of the editor.
  editorWindow.loadURL('file://' + __dirname + '/editorindex.html');
  // Emitted when the window is closed.
  editorWindow.on('closed', function() {
    // Dereference the window object, usually you would store windows
    // in an array if your app supports multi windows, this is the time
    // when you should delete the corresponding element.
    editorWindow = null;
  });
}

function toggleWindow(whichWindow) {
  if (whichWindow.isVisible()) {
    whichWindow.hide();
  } else {
    whichWindow.show();
  }
}

function openguiEditor() {
  agent.fetchexamples();
  
  appWindow.loadURL('file://' + __dirname + '/../app/index.html');

  appWindow.show();

  appWindow.on('close', function (event) {
    exampleWindow.hide();
    appWindow.hide();
    event.preventDefault();
  })
  
  exampleWindow.loadURL('file://' + __dirname + '/../app/examples.html');

  exampleWindow.on('close', function (event) {
    exampleWindow.hide();
    event.preventDefault();
  })  

  ipc.on('exampleAdded', function(event, arg){
    // console.log('exampleAdded received by main.js')
    event.returnValue='';
    appWindow.webContents.send('reloadCommands', 'Reloading commands');    
  }); //closeexampleWindow 

  ipc.on('openexampleWindow', function(event, arg){
    event.returnValue='';
    exampleWindow.show();
  }); //closeexampleWindow

  ipc.on('closeexampleWindow', function(event, arg){
    event.returnValue='';
    exampleWindow.hide();
  }); //closeexampleWindow

  myAppMenu = Menu.buildFromTemplate(menuTemplate);
  Menu.setApplicationMenu(myAppMenu);
}

var menuTemplate = [
  {
    label: 'TRIGGERcmd',
    submenu: [
      {
        role: 'help',
        label: i18n.t('Website'),
        click() { electron.shell.openExternal('http://www.triggercmd.com')}
      },        
    ]
  },{
      label: i18n.t('View'),
      submenu: [
        {
          label: i18n.t('Reload'),
          accelerator: 'CmdOrCtrl+R',
          click (item, focusedWindow) {
            if (focusedWindow) focusedWindow.reload()
          }
        },
        {
          label: i18n.t('Toggle Developer Tools'),
          accelerator: process.platform === 'darwin' ? 'Alt+Command+I' : 'Ctrl+Shift+I',
          click (item, focusedWindow) {
            if (focusedWindow) focusedWindow.webContents.toggleDevTools()
          }
        },
        {type: 'separator'},
        {role: 'resetzoom'},
        {role: 'zoomin'},
        {role: 'zoomout'},
        {type: 'separator'},
        {role: 'togglefullscreen'}
      ]
    },
    {
      label: i18n.t('Edit'),
      submenu: [
          { label: i18n.t("Undo"), accelerator: "CmdOrCtrl+Z", selector: "undo:" },
          { label: i18n.t("Redo"), accelerator: "Shift+CmdOrCtrl+Z", selector: "redo:" },
          { type: "separator" },
          { label: i18n.t("Cut"), accelerator: "CmdOrCtrl+X", selector: "cut:" },
          { label: i18n.t("Copy"), accelerator: "CmdOrCtrl+C", selector: "copy:" },
          { label: i18n.t("Paste"), accelerator: "CmdOrCtrl+V", selector: "paste:" },
          { label: i18n.t("Select All"), accelerator: "CmdOrCtrl+A", selector: "selectAll:" }
      ]
    }
];


function readMyFile(file) {
  try {
    return fs.readFileSync(file).toString();
  }
  catch (e) {
    // console.log(e);
    return null;
  }
}

function createWindow() {
    handleSubmission();
    // mainWindow = new BrowserWindow({ title: 'TRIGGERcmd Agent Sign In', width: 700, height: 390, titleBarStyle: 'hidden', icon: __dirname + '/icon.png' });
    mainWindow = new BrowserWindow({ title: i18n.t('TRIGGERcmd Agent Sign In'), 
      width: 700, 
      height: 470, 
      icon: __dirname + '/icon.png',
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false,
        enableRemoteModule: true
      }
    });
    
    remoteMain.enable(mainWindow.webContents);

    // mainWindow.toggleDevTools();
    mainWindow.loadURL(`file://${__dirname}/html/${i18n.t('en')}/index.html`);

    myAppMenu = Menu.buildFromTemplate(menuTemplate);
    Menu.setApplicationMenu(myAppMenu);
    
    mainWindow.on('closed', () => {
        // Dereference the window object, usually you would store windows
        // in an array if your app supports multi windows, this is the time
        // when you should delete the corresponding element.
        doQuit = true;
        app.quit();
        mainWindow = null;
    });
    mainWindow.webContents.on('did-finish-load', () => {
        mainWindow.webContents.send('did-finish-load');
    });
}

// // unused old function
// function submissionFunction() {
//   console.log('Submitted...');
//   tokenFromFile = readMyFile(tokenfile);
//   if (tokenFromFile) {
//     console.log('Token file exists now.  Closing login window and starting tray icon.');
//     startTrayIcon();
//     mainWindow.hide();
//   }
// }

function handleSubmission() {
    ipcMain.on('did-submit-form', (event, argument) => {
        var { token } = argument;
        var { computername } = argument;
        token = token.trim();
        computername = computername.trim();
        console.log('Attempting to log in with token ' + token);

        // agent.getToken(email,password,submissionFunction);
        agent.tokenLogin(token,function (token) {
          console.log('handleSubmission token ' + token)
          if (token) {
            agent.reuseOrCreateComputer(token,null, computername, function (computerid) {
              if (computerid == 'MustSubscribe') {
                mainWindow.loadURL(`file://${__dirname}/html/${i18n.t('en')}/subscribefirst.html`);
              } else if (computerid) {
                agent.foreground(token,null,computerid);
                startTrayIcon();
                mainWindow.hide();
              }              
            });
          }
        });
    });
}

function openhaconfig() {
  haWindow = new BrowserWindow({ title: i18n.t('Home Assistant Config'), 
    width: 700, 
    height: 470, 
    icon: __dirname + '/icon.png',
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      enableRemoteModule: true
    }
  });
  
  myAppMenu = Menu.buildFromTemplate(menuTemplate);
  Menu.setApplicationMenu(myAppMenu);

  remoteMain.enable(haWindow.webContents);

  haWindow.loadURL(`file://${__dirname}/homeassistant.html`);
  
  haWindow.on('closed', () => {
      haWindow = null;
  });
}

function openhomekitconfig() {
  homeKitWindow = new BrowserWindow({ title: i18n.t('HomeKit Config'),
    width: 700,
    height: 470,
    icon: __dirname + '/icon.png',
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      enableRemoteModule: true
    }
  });

  myAppMenu = Menu.buildFromTemplate(menuTemplate);
  Menu.setApplicationMenu(myAppMenu);

  remoteMain.enable(homeKitWindow.webContents);

  homeKitWindow.loadURL(`file://${__dirname}/homekit.html`);

  homeKitWindow.on('closed', () => {
    homeKitWindow = null;
  });
}

function openwolconfig() {
  wolWindow = new BrowserWindow({ title: i18n.t('Alexa Wake-on-LAN'),
    width: 700,
    height: 400,
    icon: __dirname + '/icon.png',
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      enableRemoteModule: true
    }
  });

  myAppMenu = Menu.buildFromTemplate(menuTemplate);
  Menu.setApplicationMenu(myAppMenu);

  remoteMain.enable(wolWindow.webContents);

  wolWindow.loadURL(`file://${__dirname}/wakeonlan.html`);

  wolWindow.on('closed', () => {
      wolWindow = null;
  });
}

ipcMain.handle('homeAssistantSave', async (event, formData) => {
  // console.log("Saving HA config form")
  // console.log(formData)

  filePath = path.join(process.env.HOME || process.env.USERPROFILE, '.TRIGGERcmdData/home_assistant_config.json')

  try {
    // Prepare configuration data
    const updatedConfig = {
      HA_URL: formData.ha_url,
      HA_TOKEN: formData.ha_token,
      HA_ENABLED: formData.ha_enabled,
    };

    // Write configuration to JSON file
    fs.writeFileSync(filePath, JSON.stringify(updatedConfig, null, 2), 'utf-8');
    console.log('Configuration saved:', updatedConfig);

    agent.restartHomeAssistant();

  } catch (error) {
    console.error('Error saving configuration:', error);
  }

  haWindow.hide(); // Close the window after saving
});

ipcMain.handle('load-ha-config', async () => {
  const filePath = path.join(process.env.HOME || process.env.USERPROFILE, '.TRIGGERcmdData/home_assistant_config.json')

  try {
    const data = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(data);
  } catch (error) {
    console.error('Error reading configuration file:', error);
    return { ha_url: '', ha_token: '', ha_enabled: false }; // Default values
  }
});

ipcMain.handle('load-wol-config', async () => {
  const filePath = path.join(process.env.HOME || process.env.USERPROFILE,
    '.TRIGGERcmdData/wake_on_lan_config.json')

  var config = { WOL_ENABLED: false };
  try {
    config = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch (error) {
    console.error('Error reading Wake-on-LAN configuration file:', error);
  }

  config.macAddresses = agent.getMacAddresses();
  return config;
});

ipcMain.handle('wakeOnLanSave', async (event, formData) => {
  const filePath = path.join(process.env.HOME || process.env.USERPROFILE,
    '.TRIGGERcmdData/wake_on_lan_config.json')

  try {
    const updatedConfig = {
      WOL_ENABLED: formData.wol_enabled,
    };

    fs.writeFileSync(filePath, JSON.stringify(updatedConfig, null, 2), 'utf-8');
    console.log('Wake-on-LAN configuration saved:', updatedConfig);

    agent.updateWakeOnLan();

  } catch (error) {
    console.error('Error saving Wake-on-LAN configuration:', error);
  }

  wolWindow.hide();
});

ipcMain.handle('homeKitSave', async (event, formData) => {
  const filePath = path.join(process.env.HOME || process.env.USERPROFILE, '.TRIGGERcmdData/homekit_config.json');

  function createDefaultHomeKitBridgeName() {
    const computerNameFile = path.join(process.env.HOME || process.env.USERPROFILE, '.TRIGGERcmdData/computername.cfg');
    let computerName = '';

    try {
      computerName = (fs.readFileSync(computerNameFile, 'utf8') || '').trim();
    } catch (error) {
      computerName = '';
    }

    if (!computerName) {
      computerName = os.hostname();
    }

    return 'TRIGGERcmd ' + computerName;
  }

  function createRandomHomeKitUsername() {
    return Array.from(require('crypto').randomBytes(6)).map((byte) => {
      return byte.toString(16).padStart(2, '0').toUpperCase();
    }).join(':');
  }

  function createRandomHomeKitPin() {
    const digits = String(require('crypto').randomInt(0, 100000000)).padStart(8, '0');
    return digits.slice(0, 3) + '-' + digits.slice(3, 5) + '-' + digits.slice(5, 8);
  }

  function createDefaultHomeKitConfig() {
    return {
      HK_ENABLED: false,
      HK_BRIDGE_NAME: createDefaultHomeKitBridgeName(),
      HK_PIN: createRandomHomeKitPin(),
      HK_USERNAME: createRandomHomeKitUsername(),
      HK_DEBUG_LOGGING: false
    };
  }

  function normalizeHomeKitConfig(config) {
    const normalizedConfig = Object.assign(createDefaultHomeKitConfig(), config || {});

    if (!normalizedConfig.HK_BRIDGE_NAME || normalizedConfig.HK_BRIDGE_NAME === 'TRIGGERcmd HomeKit Bridge') {
      normalizedConfig.HK_BRIDGE_NAME = createDefaultHomeKitBridgeName();
    }

    delete normalizedConfig.HK_PORT;
    return normalizedConfig;
  }

  try {
    const existingConfig = fs.existsSync(filePath)
      ? normalizeHomeKitConfig(JSON.parse(fs.readFileSync(filePath, 'utf-8')))
      : createDefaultHomeKitConfig();

    const updatedConfig = Object.assign({}, existingConfig, {
      HK_ENABLED: formData.hk_enabled,
      HK_BRIDGE_NAME: formData.hk_bridge_name,
      HK_PIN: formData.hk_pin,
      HK_USERNAME: formData.hk_username,
      HK_DEBUG_LOGGING: formData.hk_debug_logging,
    });
    delete updatedConfig.HK_PORT;

    fs.writeFileSync(filePath, JSON.stringify(updatedConfig, null, 2), 'utf-8');
    console.log('HomeKit configuration saved:', updatedConfig);

    agent.restartHomeKit();

  } catch (error) {
    console.error('Error saving HomeKit configuration:', error);
  }

  if (homeKitWindow) {
    homeKitWindow.hide();
  }
});

ipcMain.handle('load-homekit-config', async () => {
  const filePath = path.join(process.env.HOME || process.env.USERPROFILE, '.TRIGGERcmdData/homekit_config.json');

  function createDefaultHomeKitBridgeName() {
    const computerNameFile = path.join(process.env.HOME || process.env.USERPROFILE, '.TRIGGERcmdData/computername.cfg');
    let computerName = '';

    try {
      computerName = (fs.readFileSync(computerNameFile, 'utf8') || '').trim();
    } catch (error) {
      computerName = '';
    }

    if (!computerName) {
      computerName = os.hostname();
    }

    return 'TRIGGERcmd ' + computerName;
  }

  function createRandomHomeKitUsername() {
    return Array.from(require('crypto').randomBytes(6)).map((byte) => {
      return byte.toString(16).padStart(2, '0').toUpperCase();
    }).join(':');
  }

  function createRandomHomeKitPin() {
    const digits = String(require('crypto').randomInt(0, 100000000)).padStart(8, '0');
    return digits.slice(0, 3) + '-' + digits.slice(3, 5) + '-' + digits.slice(5, 8);
  }

  function createDefaultHomeKitConfig() {
    return {
      HK_ENABLED: false,
      HK_BRIDGE_NAME: createDefaultHomeKitBridgeName(),
      HK_PIN: createRandomHomeKitPin(),
      HK_USERNAME: createRandomHomeKitUsername(),
      HK_DEBUG_LOGGING: false
    };
  }

  function normalizeHomeKitConfig(config) {
    const normalizedConfig = Object.assign(createDefaultHomeKitConfig(), config || {});

    if (!normalizedConfig.HK_BRIDGE_NAME || normalizedConfig.HK_BRIDGE_NAME === 'TRIGGERcmd HomeKit Bridge') {
      normalizedConfig.HK_BRIDGE_NAME = createDefaultHomeKitBridgeName();
    }

    delete normalizedConfig.HK_PORT;
    return normalizedConfig;
  }

  try {
    const data = fs.readFileSync(filePath, 'utf-8');
    const config = normalizeHomeKitConfig(JSON.parse(data));
    fs.writeFileSync(filePath, JSON.stringify(config, null, 2), 'utf-8');
    return config;
  } catch (error) {
    console.error('Error reading HomeKit configuration file:', error);
    const config = createDefaultHomeKitConfig();
    fs.writeFileSync(filePath, JSON.stringify(config, null, 2), 'utf-8');
    return config;
  }
});

function startNoInternetTrayIcon () {
  var contextMenu = Menu.buildFromTemplate([
    {
      label: i18n.t('Waiting for internet.')
    },
    { label: i18n.t('Quit'),
      selector: 'terminate:',
      click: function() {
        doQuit = true;
        app.exit(0);
      }
    }
  ]);
  if (appIcon) {
    // Reuse the existing tray icon rather than destroying and recreating it.
    // On Linux/Wayland, Tray teardown is exported over D-Bus asynchronously,
    // so destroy() immediately followed by `new Tray()` races the unexport
    // and can leave a zombie status icon that never responds to clicks.
    appIcon.setContextMenu(contextMenu);
  } else {
    appIcon = new Tray(iconPath);
    appIcon.setToolTip('TRIGGERcmd');
    appIcon.setContextMenu(contextMenu);
  }
}

function startTrayIcon () {
  if (process.platform === 'linux') {
    var contextMenu = Menu.buildFromTemplate([
      {
        label: i18n.t('Version') + ' ' + version,
        click: function() {
          console.log('Launching agent version article.');
          shell.openExternal('https://www.triggercmd.com/forum/topic/14/triggercmd-agent-versions');
        }
      },
      {
        label: 'TRIGGERcmd.com',
        click: function() {
          console.log('Launching online computer list.');
          shell.openExternal('https://www.triggercmd.com/user/computer/list');
          // launchComputerList();  <- don't use this because it closes the app when the window closes.
        }
      },
      {
        label: 'Home Assistant Config',
        click: function() {
          console.log('Opening Home Assisant Config');
          openhaconfig();
        }
      },
      {
        label: 'HomeKit Config',
        click: function() {
          console.log('Opening HomeKit Config');
          openhomekitconfig();
        }
      },
      {
        label: 'Alexa Wake-on-LAN Config',
        click: function() {
          console.log('Opening Alexa Wake-on-LAN Config');
          openwolconfig();
        }
      },
      {
        label: i18n.t('Background Service'),
        submenu: [
          {
            label: i18n.t('Install Background Service'),
            click: function() {
              console.log('Installing background service');
              installService();
            }
          },
          {
            label: i18n.t('Remove Background Service'),
            click: function() {
              console.log('Removing background service');
              removeService();
            }
          },
        ]
      },
      {
        label: 'Language',
        submenu: [
          {
            label: 'English',
            click: function() {
              writeLangFile('en')
            }
          },
          {
            label: 'Spanish',
            click: function() {
              writeLangFile('es')
            }
          },
          {
            label: 'Portuguese',
            click: function() {
              writeLangFile('pt')
            }
          },
          {
            label: 'German',
            click: function() {
              writeLangFile('de')
            }
          },
          {
            label: 'French',
            click: function() {
              writeLangFile('fr')
            }
          },
          {
            label: 'Japanese',
            click: function() {
              writeLangFile('jp')
            }
          },
          {
            label: 'Italian',
            click: function() {
              writeLangFile('it')
            }
          }
        ]
      },
      {
        label: i18n.t('Text Command Editor'),
        // accelerator: 'Alt+Command+N',
        click: function() {
          console.log('Opening commands.json');        
          openEditor();        
        }
      },
      {
        label: i18n.t('GUI Command Editor'),
        // accelerator: 'Alt+Command+N',
        click: function() {
          console.log('Opening GUI editor');
          openguiEditor();
        }
      },
      { label: i18n.t('Quit'),
        selector: 'terminate:',
        click: function() {
          doQuit = true;
          app.exit(0);
        }
      }
    ]);
  } else if (process.platform === 'win32') {
    var contextMenu = Menu.buildFromTemplate([
      {
        label: i18n.t('Version') + ' ' + version,
        click: function() {
          console.log('Launching agent version article.');
          shell.openExternal('https://www.triggercmd.com/forum/topic/14/triggercmd-agent-versions');
        }
      },
      {
        label: 'TRIGGERcmd.com',
        click: function() {
          console.log('Launching online computer list.');
          shell.openExternal('https://www.triggercmd.com/user/computer/list');
        }
      },
      {
        label: i18n.t('Update Agent'),
        click: function() {
          console.log('Updating the TRIGGERcmd agent');
          updateAgent();
        }
      },    
      {
        label: 'Home Assistant Config',
        click: function() {
          console.log('Opening Home Assisant Config');
          openhaconfig();
        }
      },
      {
        label: 'HomeKit Config',
        click: function() {
          console.log('Opening HomeKit Config');
          openhomekitconfig();
        }
      },
      {
        label: 'Alexa Wake-on-LAN Config',
        click: function() {
          console.log('Opening Alexa Wake-on-LAN Config');
          openwolconfig();
        }
      },
      {
        label: i18n.t('Background Service'),
        submenu: [
          {
            label: i18n.t('Install Background Service'),
            click: function() {
              console.log('Installing background service');
              installService();
            }
          },
          {
            label: i18n.t('Remove Background Service'),
            click: function() {
              console.log('Removing background service');
              removeService();
            }
          },
        ]
      },
      {
        label: 'Language',
        submenu: [
          {
            label: 'English',
            click: function() {
              writeLangFile('en')
            }
          },
          {
            label: 'Spanish',
            click: function() {
              writeLangFile('es')
            }
          },
          {
            label: 'Portuguese',
            click: function() {
              writeLangFile('pt')
            }
          },
          {
            label: 'German',
            click: function() {
              writeLangFile('de')
            }
          },
          {
            label: 'French',
            click: function() {
              writeLangFile('fr')
            }
          },
          {
            label: 'Japanese',
            click: function() {
              writeLangFile('jp')
            }
          },
          {
            label: 'Italian',
            click: function() {
              writeLangFile('it')
            }
          }
        ]
      },
      {
        label: i18n.t('Text Command Editor'),
        // accelerator: 'Alt+Command+N',
        click: function() {
          console.log('Opening commands.json');
          openEditor();
        }
      },
      {
        label: i18n.t('GUI Command Editor'),
        // accelerator: 'Alt+Command+N',
        click: function() {
          console.log('Opening GUI editor');
          openguiEditor();
        }
      },
      { label: i18n.t('Quit'),
        selector: 'terminate:',
        click: function() {
          doQuit = true;
          app.exit(0);
        }
      }
    ]);
  } else {
    var contextMenu = Menu.buildFromTemplate([
      {
        label: i18n.t('Version') + ' ' + version,
        click: function() {
          console.log('Launching agent version article.');
          shell.openExternal('https://www.triggercmd.com/forum/topic/14/triggercmd-agent-versions');
        }
      },
      {
        label: 'TRIGGERcmd.com',
        click: function() {
          console.log('Launching online computer list.');
          shell.openExternal('https://www.triggercmd.com/user/computer/list');
        }
      },
      {
        label: 'Home Assistant Config',
        click: function() {
          console.log('Opening Home Assisant Config');
          openhaconfig();
        }
      },
      {
        label: 'HomeKit Config',
        click: function() {
          console.log('Opening HomeKit Config');
          openhomekitconfig();
        }
      },
      {
        label: 'Alexa Wake-on-LAN Config',
        click: function() {
          console.log('Opening Alexa Wake-on-LAN Config');
          openwolconfig();
        }
      },
      {
        label:  i18n.t('Language'),
        submenu: [
          {
            label: 'English',
            click: function() {
              writeLangFile('en')
            }
          },
          {
            label: 'Spanish',
            click: function() {
              writeLangFile('es')
            }
          },
          {
            label: 'Portuguese',
            click: function() {
              writeLangFile('pt')
            }
          },
          {
            label: 'German',
            click: function() {
              writeLangFile('de')
            }
          },
          {
            label: 'French',
            click: function() {
              writeLangFile('fr')
            }
          },
          {
            label: 'Japanese',
            click: function() {
              writeLangFile('jp')
            }
          },
          {
            label: 'Italian',
            click: function() {
              writeLangFile('it')
            }
          }
        ]
      },
      {
        label: i18n.t('Text Command Editor'),
        // accelerator: 'Alt+Command+N',
        click: function() {
          console.log('Opening commands.json');
          openEditor();
        }
      },
      {
        label: i18n.t('GUI Command Editor'),
        // accelerator: 'Alt+Command+N',
        click: function() {
          console.log('Opening GUI editor');
          openguiEditor();
        }
      },
      { label: i18n.t('Quit'),
        selector: 'terminate:',
        click: function() {
          doQuit = true;
          app.exit(0);
        }
      }
    ]);
  }
  if (appIcon) {
    appIcon.setContextMenu(contextMenu);
  } else {
    appIcon = new Tray(iconPath);
    appIcon.setToolTip('TRIGGERcmd');
    appIcon.setContextMenu(contextMenu);
  }
}

function installService () {
  console.log('Installing background service.');
  if (process.platform === 'win32') {
    console.log('Installing service.');
    var homedir = (process.platform === 'win32') ? process.env.HOMEPATH : process.env.HOME;
    var cmd = 'node svcmgr --install ' + homedir;
    wincmd.elevate(cmd,function(error, stdout, stderr){
      if (error !== null) {
          console.log('Service install error: ' + error);
      }
      console.log(stdout);
      console.log(stderr);
    });
  }
  if (process.platform === 'linux') {
    console.log('Installing daemon.');
    var cmd = '/bin/sh ' + __dirname + '/daemonmgr.sh --add ' + datapath;
    console.log('Running: ' + cmd);
    sudo.exec(cmd, options, function(error, stdout, stderr) {});
  }
}

function startService () {
    console.log('Starting background service.');
    svc.start();
}

function removeService () {
  console.log('Removing background service.');
  if (process.platform === 'win32') {
    wincmd.elevate('node svcmgr --remove',function(error, stdout, stderr){
      if (error !== null) {
          console.log('Service remove error: ' + error);
      }
      console.log(stdout);
      console.log(stderr);
    });
  }
  if (process.platform === 'linux') {
    console.log('Removing daemon.');
    var cmd = '/bin/sh ' + __dirname + '/daemonmgr.sh --remove';
    console.log('Running: ' + cmd);
    sudo.exec(cmd, options, function(error, stdout, stderr) {});
  }
}

function stopService () {
  console.log('Stopping background service.');
  svc.stop();
}

function launchComputerList(){
  var clWindow;
  clWindow = new BrowserWindow({
    webPreferences: {
      nodeIntegration: true
    }
  });
  clWindow.loadURL('https://www.triggercmd.com/user/auth/login');
}

function handleSquirrelEvent() {
  if (process.argv.length === 1) {
    return false;
  }

  // const ChildProcess = require('child_process');
  const path = require('path');

  const appFolder = path.resolve(process.execPath, '..');
  const rootAtomFolder = path.resolve(appFolder, '..');
  const updateDotExe = path.resolve(path.join(rootAtomFolder, 'Update.exe'));

  // log.auditSuccess(updateDotExe);

  const exeName = path.basename(process.execPath);

  const spawn = function(command, args) {
    let spawnedProcess, error;

    try {
      spawnedProcess = ChildProcess.spawn(command, args, {detached: true});
    } catch (error) {}

    return spawnedProcess;
  };

  const spawnUpdate = function(args) {
    return spawn(updateDotExe, args);
  };

  const squirrelEvent = process.argv[1];

  
  /* 
  var homedir = (process.platform === 'win32') ? process.env.HOMEPATH : process.env.HOME;
  var sqlog_file = fs.createWriteStream(homedir + '/' + squirrelEvent + '.log', {flags : 'w'});
  function sqlog (d) { //
    sqlog_file.write(util.format(d) + '\n');
  }; 

  sqlog(process.argv);
  sqlog('exeName ' + exeName);
  sqlog('squirrelEvent ' + squirrelEvent);
  sqlog('updateDotExe ' + updateDotExe);
  sqlog('rootAtomFolder ' + rootAtomFolder);
  sqlog('appFolder ' + appFolder);  */
  
  console.log('squirrelEvent ' + squirrelEvent);


  switch (squirrelEvent) {
    case '--squirrel-updated':
    case '--squirrel-install':
    
      // Optionally do things such as:
      // - Add your .exe to the PATH
      // - Write to the registry for things like file associations and
      //   explorer context menus

      // Install desktop and start menu shortcuts
      spawnUpdate(['--createShortcut', exeName, '--shortcut-locations=Desktop,Startup,StartMenu']);

      setTimeout(app.quit, squirreltimeout);
      return true;

    case '--squirrel-uninstall':
      // Undo anything you did in the --squirrel-install and
      // --squirrel-updated handlers

      // Russ:      
      var cmd = path.resolve(__dirname, 'cleanup.bat');      
      ChildProcess.spawn(cmd, [], {detached: true, shell: true});

      // Remove desktop and start menu shortcuts
      spawnUpdate(['--removeShortcut', exeName, '--shortcut-locations=Desktop,Startup,StartMenu']);

      setTimeout(app.quit, squirreltimeout);
      return true;

    case '--squirrel-obsolete':
      // This is called on the outgoing version of your app before
      // we update to the new version - it's the opposite of
      // --squirrel-updated
      var cmd = path.resolve(__dirname, 'cleanup.bat');      
      ChildProcess.spawn(cmd, [], {detached: true, shell: true});

      setTimeout(app.quit, squirreltimeout);
      return true;
  }
};

function updateAgent() {
    // Remove current background service.
    var cmd = path.resolve(__dirname, 'cleanup.bat');
    ChildProcess.spawn(cmd, [], {detached: true, shell: true});    

    var messagecmd = path.resolve(__dirname, 'winupgrademessage.bat');
    ChildProcess.spawn(messagecmd, [], {detached: true, shell: true}); 

    var installer = path.join(datapath, 'TRIGGERcmdAgentSetup.exe');
    download(INSTALLER_URL, installer, function (err) {
      if (err) {
        return updateFailed('Download failed: ' + err);
      }
      verifyInstallerSignature(installer, function (verr) {
        if (verr) {
          fs.unlink(installer, function () {});
          return updateFailed('The downloaded installer failed signature verification and was deleted.\n\n' + verr);
        }
        console.log('Installer signature verified, starting ' + installer);
        ChildProcess.spawn(installer, [], {detached: true});
      });
    });
}

// The installer must be fetched over TLS and carry a valid Authenticode
// signature from TRIGGERcmd before it is executed.
var INSTALLER_URL = 'https://agents.triggercmd.com/TRIGGERcmdAgentSetup.exe';
var INSTALLER_SIGNER = 'TRIGGERcmd (VanderMey Consulting LLC)';

function updateFailed(msg) {
  console.log('Agent update aborted: ' + msg);
  try {
    electron.dialog.showErrorBox('TRIGGERcmd Agent update', 'The agent update was not installed.\n\n' + msg);
  } catch (e) {}
}

// Pull a single RDN value (e.g. "O", "CN") out of an X.500 subject string.
function getSubjectField(subject, field) {
  var re = new RegExp('(?:^|,\\s*)' + field + '=("(?:[^"]|"")*"|[^,]*)');
  var m = re.exec(subject || '');
  if (!m) return null;
  var v = m[1].trim();
  if (v.charAt(0) === '"') v = v.slice(1, -1).replace(/""/g, '"');
  return v;
}

// Verify the file's Authenticode signature with Windows' own trust checks
// (chain to a trusted root, file hash matches) and pin the signer identity.
function verifyInstallerSignature(file, cb) {
  if (process.platform !== 'win32') {
    return cb('Signature verification is only supported on Windows.');
  }
  var psExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  // The path is passed via an environment variable so it is never parsed as PowerShell code.
  var script =
    "$ErrorActionPreference = 'Stop'; " +
    "$s = Get-AuthenticodeSignature -LiteralPath $env:TRIGGERCMD_INSTALLER_PATH; " +
    "$subj = ''; if ($s.SignerCertificate) { $subj = $s.SignerCertificate.Subject }; " +
    "@{ Status = [string]$s.Status; Subject = $subj } | ConvertTo-Json -Compress";
  var env = Object.assign({}, process.env, { TRIGGERCMD_INSTALLER_PATH: file });
  ChildProcess.execFile(psExe, ['-NoProfile', '-NonInteractive', '-Command', script],
    { env: env, windowsHide: true, timeout: 120000 }, function (err, stdout) {
      if (err) return cb('Could not check signature: ' + err.message);
      var result;
      try {
        result = JSON.parse(String(stdout).trim());
      } catch (e) {
        return cb('Could not parse signature check output.');
      }
      if (result.Status !== 'Valid') {
        return cb('Signature status: ' + result.Status);
      }
      var org = getSubjectField(result.Subject, 'O');
      var cn = getSubjectField(result.Subject, 'CN');
      if (org !== INSTALLER_SIGNER || cn !== INSTALLER_SIGNER) {
        return cb('Unexpected signer: ' + result.Subject);
      }
      cb(null);
    });
}

var download = function(url, dest, cb) {
    var done = false;
    function finish(err) {
        if (done) return;
        done = true;
        if (!err) return cb(null);
        // Close the handle before deleting so Windows can remove the partial file.
        var remove = function () { fs.unlink(dest, function () { cb(err); }); };
        if (file.closed) {
            remove();
        } else {
            file.once('close', remove);
            file.destroy();
        }
    }

    var file = fs.createWriteStream(dest);
    var request = https.get(url, function(response) {

        // check if response is success
        if (response.statusCode !== 200) {
            response.resume();
            return finish('Response status was ' + response.statusCode);
        }

        response.on('error', function (err) { finish(err.message); });
        response.pipe(file);

        file.on('finish', function() {
            file.close(function (err) { finish(err ? err.message : null); });
        });
    });

    // check for request error too
    request.on('error', function (err) {
        finish(err.message);
    });

    file.on('error', function(err) {
        finish(err.message);
    });
};