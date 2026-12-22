// Scene scripts for the G-Rescue guides. Times are in milliseconds within a
// scene; positions are percentages of the player (1100 x 720).
const IMG = n => `/guide/${n}.webp`;
const VER = '0.1.1';

// App and browser windows sit in a frame; F() maps a point on a screenshot
// (percent of the screenshot) to a point on the player.
const FW = 924, FL = 88, CH = 50.6, CHH = 604.8, FT = (720 - (CHH + CH)) / 2;
const F = (x, y) => [+((FL + x / 100 * FW) / 1100 * 100).toFixed(2), +((FT + CH + y / 100 * CHH) / 720 * 100).toFixed(2)];
const FRAME_STYLE = `inset:auto;left:${FL / 11}%;top:${(FT / 7.2).toFixed(2)}%;width:${FW / 11}%;height:${((CHH + CH) / 7.2).toFixed(2)}%`;
const CONTENT_TOP = (CH / (CHH + CH) * 100).toFixed(2);

const MARK = `<svg viewBox="0 0 200 200"><defs><linearGradient id="gmk" x1="30" y1="40" x2="170" y2="150" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#4A4A50"/><stop offset=".55" stop-color="#A9A9AF"/><stop offset="1" stop-color="#F4F4F6"/></linearGradient></defs><path d="M141.49 53.93 A62 62 0 1 0 162 100 L108 100" fill="none" stroke="url(#gmk)" stroke-width="20" stroke-linecap="round" stroke-linejoin="round"/><circle cx="104" cy="100" r="10" fill="#fff"/></svg>`;
const ICO = `<div class="app-ico">${MARK}</div>`;

const win = (img, title, extra = '') => `<div class="gp-frame" style="${FRAME_STYLE}"><div class="gp-chrome"><b></b><b></b><b></b><span>${title}</span></div><div class="gp-content" style="top:${CONTENT_TOP}%"><img src="${IMG(img)}" alt="" draggable="false">${extra}</div></div>`;
const swap = (img, at, until) => ({ at, until, cls: 'fade', style: `${FRAME_STYLE};`, html: `<div class="gp-frame" style="inset:0;box-shadow:none"><div class="gp-chrome"><b></b><b></b><b></b><span>G-Rescue</span></div><div class="gp-content" style="top:${CONTENT_TOP}%"><img src="${IMG(img)}" alt="" draggable="false"></div></div>` });
const desktop = (dim = true) => `<div style="position:absolute;inset:0;background:radial-gradient(120% 90% at 30% 10%, #2a2a31, #0d0d10 70%)"></div>${dim ? '' : ''}`;
const dimLayer = (at = 0) => ({ at, cls: 'fade', style: 'inset:0', html: '<div class="mk-dim"></div>' });

// ---------------------------------------------------------------- Mac install
export function macInstall(variant = 'apple') {
  const intel = variant === 'intel';
  const file = intel ? `G-Rescue_${VER}_x64.dmg` : `G-Rescue_${VER}_aarch64.dmg`;
  const btn = intel ? F(16.27, 71.79) : F(12.48, 62.89);
  const steps = [
    { title: 'Open the G-Rescue website', body: '<p>In Safari or Chrome, go to <b>g-rescue.web.app</b>.</p>' },
    { title: intel ? 'Press "Mac with Intel chip"' : 'Press "Download for Mac"', body: intel
      ? '<p>Under the download buttons, press <b>Mac with Intel chip</b>.</p><p class="tip">Not sure which chip you have? Apple menu › About This Mac: "Chip: Apple M…" means Apple chip, "Processor: Intel…" means Intel.</p>'
      : '<p>Press the white <b>Download for Mac</b> button. It\'s for Macs with an Apple chip (M1 and newer).</p><p class="tip">Not sure? Apple menu › About This Mac. If it says "Chip: Apple M…", this is the right one.</p>' },
    { title: 'Open the downloaded file', body: `<p>When the download finishes, open <b>${file}</b> from the Downloads list in your browser, or from your <b>Downloads</b> folder.</p>` },
    { title: 'Drag G-Rescue into Applications', body: '<p>A window opens with the G-Rescue icon and an Applications folder. <b>Drag the G-Rescue icon onto the Applications folder</b> and let go.</p><p class="tip">Then you can close that window and eject "G-Rescue" from the Finder sidebar.</p>' },
    { title: 'Open G-Rescue', body: '<p>Press <b>Cmd + Space</b>, type <b>G-Rescue</b> and press <b>Return</b>. You can also find it in Launchpad or the Applications folder.</p>' },
    { title: 'Allow it the first time', body: '<p>The first time, macOS says it can\'t check G-Rescue, because it\'s free and not from the App Store. This is normal.</p><ul><li>Press <b>Done</b>.</li><li>Open <b>System Settings › Privacy &amp; Security</b>.</li><li>Scroll down and press <b>Open Anyway</b> next to "G-Rescue was blocked".</li><li>Press <b>Open Anyway</b> again and use Touch ID or your Mac password.</li></ul><p class="tip">You only do this once.</p>' },
    { title: 'Sign in with Google', body: '<p>Press <b>Continue with Google</b>. Your browser opens; choose your Google account. G-Rescue never sees your Google password.</p>' },
    { title: 'You\'re ready', body: '<p>G-Rescue opens on its home screen. Plug in a card or drive and it appears by itself. See <a href="/recover">how to recover files</a>.</p>' },
  ];
  const dl = (at, done) => ({ at, type: done ? undefined : 'progress', dur: 1800, cls: 'mk mk-glass dl', html: `<div class="item" data-t="dlitem"><div class="file" data-ext="DMG"></div><div style="flex:1"><div class="name">${file}</div><div class="meta">${done ? `${intel ? '6.0' : '5.8'} MB · Done` : 'Downloading…'}</div>${done ? '' : '<div class="track"><i data-progress></i></div>'}</div></div>` });
  const scenes = [
    { step: 0, dur: 3600, html: desktop() + win(intel ? 'site-mac' : 'site-mac', 'g-rescue.web.app'), caption: 'Go to <b>g-rescue.web.app</b>', zoom: [[0, 50, 50, 1], [3600, 30, 60, 1.05]], cursor: [[0, 60, 30], [3600, ...btn.map((v, i) => v + (i ? -6 : 8))]] },
    { step: 1, dur: 4800, html: desktop() + win('site-mac', 'g-rescue.web.app'), caption: intel ? 'Press <b>Mac with Intel chip</b>' : 'Press <b>Download for Mac</b>', zoom: [[0, 30, 60, 1.05], [1500, btn[0], btn[1], 1.35], [2600, btn[0], btn[1], 1.35], [4200, 60, 40, 1]], cursor: [[0, btn[0] + 8, btn[1] - 6], [1500, btn[0], btn[1]], [1700, btn[0], btn[1], true], [4800, btn[0] + 4, btn[1] + 2]], layers: [dl(2400)] },
    { step: 2, dur: 3800, html: desktop() + win('site-mac', 'g-rescue.web.app'), caption: `Open <b>${file}</b>`, zoom: [[0, 80, 20, 1], [1600, '@dlitem', null, 1.25]], cursor: [[0, 60, 40], [1600, '@dlitem'], [1900, '@dlitem', null, true], [2150, '@dlitem', null, true]], layers: [dl(0, true)] },
    { step: 3, dur: 5600, html: desktop(), caption: 'Drag <b>G-Rescue</b> onto <b>Applications</b>', zoom: [[0, 50, 50, 1], [5600, 50, 45, 1.06]], cursor: [[0, 40, 70], [1000, '@appicon'], [1300, '@appicon', null, true], [2800, '@folder'], [3100, '@folder', null, true], [5600, 64, 66]],
      layers: [
        { at: 0, cls: 'mk dmg', html: `<div class="bar"><b></b><b></b><b></b><span>G-Rescue</span></div><div class="slot app"><div data-t="appicon">${ICO}</div><div class="label">G-Rescue</div></div><div class="arrow">→</div><div class="slot apps"><div class="folder" data-t="folder"></div><div class="label">Applications</div></div>` },
        { at: 1300, until: 3150, cls: 'mk follow drag', follow: true, html: ICO },
        { at: 3150, cls: 'mk mk-glass copying', html: '<h4>Copying "G-Rescue" to "Applications"</h4><div class="dl" style="position:static;width:auto;padding:0"><div class="track"><i data-progress></i></div></div>', type: 'progress', dur: 1600 },
      ],
      onLayer: true },
    { step: 4, dur: 4600, html: desktop(), caption: 'Press <b>Cmd + Space</b>, type <b>G-Rescue</b>, press <b>Return</b>', zoom: [[0, 50, 35, 1], [4600, 50, 35, 1.08]],
      layers: [
        { at: 300, type: 'typing', text: 'G-Rescue', dur: 1800, cls: 'mk mk-glass spot', html: '<div class="field"><svg viewBox="0 0 24 24" fill="none" stroke="#6b6b72" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg><span><span data-type></span><span class="caret"></span></span></div>' },
        { at: 2300, cls: 'mk mk-glass spot', style: 'top:36.5%;border-radius:0 0 1.4cqw 1.4cqw', html: `<div class="res"><div class="hit">${ICO}<span>G-Rescue</span><span style="margin-left:auto;opacity:.8;font-weight:500">Application</span></div></div>` },
      ] },
    { step: 5, dur: 4200, html: desktop(), caption: 'macOS asks once. Press <b>Done</b>', cursor: [[0, 70, 75], [2200, '@done'], [2500, '@done', null, true], [4200, 54, 76]],
      layers: [dimLayer(0), { at: 300, cls: 'mk mk-glass alert', html: `${ICO}<h4>"G-Rescue" Not Opened</h4><p>macOS couldn't check "G-Rescue" for malicious software.</p><div class="stack"><div class="mbtn blue wide" data-t="done">Done</div><div class="mbtn wide">Move to Bin</div></div>` }] },
    { step: 5, dur: 6400, html: desktop(), caption: 'Open <b>System Settings › Privacy &amp; Security</b>, scroll down, press <b>Open Anyway</b>', zoom: [[0, 50, 50, 1], [3400, 50, 50, 1], [4600, '@oa', null, 1.35], [6400, '@oa', null, 1.35]], cursor: [[0, 30, 40], [1200, '@privacy'], [1400, '@privacy', null, true], [4400, '@oa'], [4800, '@oa', null, true], [6400, '@oa', null, false, 2, 3]],
      layers: [
        { at: 200, cls: 'mk settings', html: `<div class="side"><div><i></i>Wi-Fi</div><div><i></i>Bluetooth</div><div><i></i>Network</div><div><i></i>General</div><div><i></i>Appearance</div><div class="sel" data-t="privacy"><i></i>Privacy &amp; Security</div><div><i></i>Desktop &amp; Dock</div><div><i></i>Displays</div></div>
          <div class="main"><h3>Privacy &amp; Security</h3><div class="group"><div class="r">Location Services<span class="muted">On</span></div><div class="r">Contacts<span class="muted">›</span></div><div class="r">Photos<span class="muted">›</span></div><div class="r">Files &amp; Folders<span class="muted">›</span></div></div>
          <div class="sec">Security</div><div class="group"><div class="r">Allow applications from<span class="muted">App Store &amp; Known Developers</span></div></div></div>` },
        { at: 2400, cls: 'mk', style: 'left:30.4%;top:61%;width:58.6cqw', html: `<div class="settings" style="position:static;width:auto;height:auto;display:block;box-shadow:none;background:#fff;border-radius:1cqw;padding:1.6cqw;box-shadow:0 0 0 1px #e2e2e6, 0 1cqw 3cqw rgba(0,0,0,.25)"><div style="display:flex;align-items:center;justify-content:space-between;gap:2cqw;font:1.2cqw system-ui"><span>"G-Rescue" was blocked to protect your Mac.</span><span class="mbtn" data-t="oa" style="display:inline-flex;height:2.4cqw;padding:0 1.4cqw;border-radius:.6cqw;background:#e4e4e8;font:600 1.15cqw system-ui">Open Anyway</span></div></div>` },
      ] },
    { step: 5, dur: 4600, html: desktop(), caption: 'Press <b>Open Anyway</b>, then use Touch ID or your password', cursor: [[0, 70, 80], [1800, '@oa2'], [2100, '@oa2', null, true], [4600, 60, 80]],
      layers: [dimLayer(0), { at: 200, cls: 'mk mk-glass alert', html: `${ICO}<h4>Open "G-Rescue"?</h4><p>Only open it if you got it from g-rescue.web.app.</p><div class="stack"><div class="mbtn blue wide" data-t="oa2">Open Anyway</div><div class="mbtn wide">Cancel</div></div>` },
        { at: 2400, cls: 'mk mk-glass alert', style: 'margin-top:-10cqw', html: `<h4>Privacy &amp; Security</h4><p>Use Touch ID or enter your password to allow this.</p><div class="pw"><div class="box">••••••••</div></div><div class="row end"><div class="mbtn">Cancel</div><div class="mbtn blue">Modify Settings</div></div>` }] },
    { step: 6, dur: 4000, html: desktop() + win('app-signin', 'G-Rescue'), caption: 'Press <b>Continue with Google</b>', zoom: [[0, 50, 55, 1], [1800, ...F(50, 60.64), 1.25], [4000, ...F(50, 60.64), 1.25]], cursor: [[0, 70, 80], [1800, ...F(50, 60.64)], [2100, ...F(50, 60.64), true]] },
    { step: 6, dur: 4400, html: desktop(), caption: 'Choose your Google account in the browser', cursor: [[0, 75, 80], [2000, '@acct'], [2300, '@acct', null, true], [4400, 60, 70]],
      layers: [{ at: 0, cls: 'mk chooser', html: '<div class="k">Sign in with Google</div><h4>Choose an account</h4><div class="s">to continue to G-Rescue</div><div class="acct" data-t="acct"><div class="av">T</div><div><b>Your name</b><span>you@gmail.com</span></div></div><div class="acct" style="border-top:0"><div class="av" style="background:#e8eaed;color:#5f6368">+</div><div><span>Use another account</span></div></div>' }] },
    { step: 6, dur: 2600, html: desktop(), layers: [{ at: 0, cls: 'mk back', html: '<div class="spinner"></div><h4>Signed in</h4><p>Returning you to G-Rescue…</p>' }] },
    { step: 7, dur: 4400, html: desktop() + win('app-what', 'G-Rescue'), caption: 'Done. G-Rescue opens, ready to bring files back', zoom: [[0, 50, 50, 1.04], [4400, 50, 50, 1]] },
  ];
  return { scenes, steps };
}

// ------------------------------------------------------------ Windows install
export function winInstall(variant = 'x64') {
  const arm = variant === 'arm';
  const file = arm ? `G-Rescue_${VER}_arm64-setup.exe` : `G-Rescue_${VER}_x64-setup.exe`;
  const btn = arm ? F(27.73, 71.79) : F(13.2, 62.89);
  const steps = [
    { title: 'Open the G-Rescue website', body: '<p>In Edge or Chrome, go to <b>g-rescue.web.app</b>.</p>' },
    { title: arm ? 'Press "Windows on ARM"' : 'Press "Download for Windows"', body: arm
      ? '<p>Under the download buttons, press <b>Windows on ARM</b>. It\'s for Windows laptops with Snapdragon chips.</p><p class="tip">Not sure? Settings › System › About: "ARM-based processor" means ARM.</p>'
      : '<p>Press the white <b>Download for Windows</b> button. It works on Windows 10 and 11.</p><p class="tip">If Settings › System › About says "ARM-based processor", use the Windows on ARM version instead.</p>' },
    { title: 'Open the installer', body: `<p>When the download finishes, press <b>Open file</b> under <b>${file}</b> in your browser, or open it from your <b>Downloads</b> folder.</p>` },
    { title: 'If Windows protects your PC', body: '<p>Windows may show a blue "Windows protected your PC" screen, because G-Rescue is new and free. This is normal.</p><ul><li>Press <b>More info</b>.</li><li>Press <b>Run anyway</b>.</li></ul>' },
    { title: 'Allow changes', body: '<p>Windows asks "Do you want to allow this app to make changes to your device?" Press <b>Yes</b>.</p>' },
    { title: 'Install', body: '<p>In G-Rescue Setup, press <b>Next</b>, then <b>Install</b>. When it finishes, keep <b>Run G-Rescue</b> ticked and press <b>Finish</b>.</p>' },
    { title: 'Open G-Rescue', body: '<p>Each time G-Rescue opens, Windows asks to allow changes. Press <b>Yes</b>. G-Rescue needs this to read memory cards.</p><p class="tip">Later, open it from the Start menu: type G-Rescue.</p>' },
    { title: 'Sign in with Google', body: '<p>Press <b>Continue with Google</b> and choose your Google account in the browser. G-Rescue never sees your Google password.</p>' },
    { title: 'You\'re ready', body: '<p>Plug in a card or drive and it appears by itself. See <a href="/recover">how to recover files</a>.</p>' },
  ];
  const wdl = (at, done) => ({ at, type: done ? undefined : 'progress', dur: 1800, cls: 'mk wdl', html: `<div class="h">Downloads</div><div class="item"><div class="file"></div><div style="flex:1"><div class="name">${file}</div>${done ? '<div class="open" data-t="openfile">Open file</div>' : '<div class="track"><i data-progress></i></div>'}</div></div>` });
  const uac = (title) => ({ at: 200, cls: 'mk uac', html: `<div class="top">User Account Control</div><div class="body"><h4>Do you want to allow this app from an unknown publisher to make changes to your device?</h4><div class="who">${ICO}<div><strong>${title}</strong><br>Publisher: Unknown<br>File origin: Hard drive on this computer</div></div></div><div class="ybtns"><div class="yes" data-t="yes">Yes</div><div>No</div></div>` });
  const setupPage = (at, until, h, body, next, busy) => ({ at, until, cls: 'mk setup fade', html: `<div class="tb">${ICO}G-Rescue Setup</div><div class="pg show"><h4>${h}</h4>${body}</div><div class="foot"><div>&lt; Back</div><div class="pri" data-t="next" style="${busy ? 'opacity:.5' : ''}">${next}</div><div>Cancel</div></div>` });
  const scenes = [
    { step: 0, dur: 3600, html: desktop() + win('site-win', 'g-rescue.web.app'), caption: 'Go to <b>g-rescue.web.app</b>', zoom: [[0, 50, 50, 1], [3600, 30, 60, 1.05]], cursor: [[0, 60, 30], [3600, btn[0] + 8, btn[1] - 6]] },
    { step: 1, dur: 4800, html: desktop() + win('site-win', 'g-rescue.web.app'), caption: arm ? 'Press <b>Windows on ARM</b>' : 'Press <b>Download for Windows</b>', zoom: [[0, 30, 60, 1.05], [1500, btn[0], btn[1], 1.35], [2600, btn[0], btn[1], 1.35], [4200, 60, 40, 1]], cursor: [[0, btn[0] + 8, btn[1] - 6], [1500, btn[0], btn[1]], [1700, btn[0], btn[1], true], [4800, btn[0] + 4, btn[1] + 2]], layers: [wdl(2400)] },
    { step: 2, dur: 3600, html: desktop() + win('site-win', 'g-rescue.web.app'), caption: 'Press <b>Open file</b>', zoom: [[0, 80, 20, 1], [1500, '@openfile', null, 1.3]], cursor: [[0, 60, 40], [1600, '@openfile'], [1900, '@openfile', null, true]], layers: [wdl(0, true)] },
    { step: 3, dur: 3600, html: '', caption: 'Windows protected your PC? Press <b>More info</b>', cursor: [[0, 60, 60], [1800, '@more'], [2100, '@more', null, true]],
      layers: [{ at: 0, cls: 'mk smart wfont', html: '<h4>Windows protected your PC</h4><p>Microsoft Defender SmartScreen prevented an unrecognised app from starting. Running this app might put your PC at risk.</p><span class="more" data-t="more">More info</span><div class="wbtns"><div class="wb">Don\'t run</div></div>' }] },
    { step: 3, dur: 3800, html: '', caption: 'Then press <b>Run anyway</b>', cursor: [[0, 14, 44], [1800, '@run'], [2100, '@run', null, true]],
      layers: [{ at: 0, cls: 'mk smart wfont', html: `<h4>Windows protected your PC</h4><p>Microsoft Defender SmartScreen prevented an unrecognised app from starting. Running this app might put your PC at risk.</p><div class="det">App: ${file}<br>Publisher: Unknown publisher</div><div class="wbtns"><div class="wb solid" data-t="run">Run anyway</div><div class="wb">Don't run</div></div>` }] },
    { step: 4, dur: 3800, html: desktop(), caption: 'Press <b>Yes</b> to allow changes', cursor: [[0, 70, 80], [1800, '@yes'], [2100, '@yes', null, true]], layers: [dimLayer(0), uac('G-Rescue Setup')] },
    { step: 5, dur: 6400, html: desktop(), caption: 'Press <b>Next</b>, <b>Install</b>, then <b>Finish</b>', cursor: [[0, 60, 80], [900, '@next'], [1100, '@next', null, true], [2300, '@next'], [2500, '@next', null, true], [4900, '@next'], [5200, '@next', null, true]],
      layers: [
        setupPage(0, 1150, 'Welcome to G-Rescue Setup', '<p>Setup will guide you through installing G-Rescue on your computer.</p><p>Press Next to continue.</p>', 'Next &gt;'),
        setupPage(1150, 2550, 'Choose Install Location', '<p>Setup will install G-Rescue in the following folder.</p><div class="path">C:\\Program Files\\G-Rescue</div>', 'Install'),
        { ...setupPage(2550, 4300, 'Installing', '<p>Please wait while G-Rescue is being installed.</p><div class="ptrack"><i data-progress></i></div>', 'Next &gt;', true), type: 'progress', dur: 1600 },
        setupPage(4300, undefined, 'Completing G-Rescue Setup', '<p>G-Rescue has been installed on your computer.</p><div class="chk"><i>✓</i>Run G-Rescue</div>', 'Finish'),
      ] },
    { step: 6, dur: 3600, html: desktop(), caption: 'G-Rescue opens. Press <b>Yes</b> again', cursor: [[0, 70, 80], [1600, '@yes'], [1900, '@yes', null, true]], layers: [dimLayer(0), uac('G-Rescue')] },
    { step: 7, dur: 4000, html: desktop() + win('app-signin', 'G-Rescue'), caption: 'Press <b>Continue with Google</b>', zoom: [[0, 50, 55, 1], [1800, ...F(50, 60.64), 1.25], [4000, ...F(50, 60.64), 1.25]], cursor: [[0, 70, 80], [1800, ...F(50, 60.64)], [2100, ...F(50, 60.64), true]] },
    { step: 7, dur: 4400, html: desktop(), caption: 'Choose your Google account in the browser', cursor: [[0, 75, 80], [2000, '@acct'], [2300, '@acct', null, true]],
      layers: [{ at: 0, cls: 'mk chooser', html: '<div class="k">Sign in with Google</div><h4>Choose an account</h4><div class="s">to continue to G-Rescue</div><div class="acct" data-t="acct"><div class="av">T</div><div><b>Your name</b><span>you@gmail.com</span></div></div><div class="acct" style="border-top:0"><div class="av" style="background:#e8eaed;color:#5f6368">+</div><div><span>Use another account</span></div></div>' }] },
    { step: 7, dur: 2600, html: desktop(), layers: [{ at: 0, cls: 'mk back', html: '<div class="spinner"></div><h4>Signed in</h4><p>Returning you to G-Rescue…</p>' }] },
    { step: 8, dur: 4400, html: desktop() + win('app-what', 'G-Rescue'), caption: 'Done. G-Rescue opens, ready to bring files back', zoom: [[0, 50, 50, 1.04], [4400, 50, 50, 1]] },
  ];
  return { scenes, steps };
}

// ------------------------------------------------------------------- Recover
export function recover() {
  const steps = [
    { title: 'Stop using the card', body: '<p>Don\'t take new photos, copy files onto it or format it again. Every new file can be written over the ones you lost.</p><p class="tip">This matters more than anything else. If it\'s a laptop drive, use the laptop as little as possible until you scan.</p>' },
    { title: 'Connect the card', body: '<p>Put the memory card in a card reader and plug it into your Mac or PC. For an external drive or USB stick, just plug it in.</p><p class="tip">Use a card reader, not the camera\'s USB cable: cameras often hide the card from the computer.</p>' },
    { title: 'Open G-Rescue and choose what you lost', body: '<p>Open G-Rescue. First it asks <b>what you want to get back</b>: Photos, RAW photos, Videos, Audio, Design and documents, or <b>Everything</b>. Pick one or more, then press <b>Continue</b>.</p><p class="tip">Choosing only what you need makes the search faster and the results cleaner.</p>' },
    { title: 'Pick the card', body: '<p>Next, your card appears in the list by itself within a few seconds. <b>Click it</b> to select it.</p><p class="tip">Not there? Unplug it, plug it back in, or press Refresh. Your computer\'s own drive is listed separately at the bottom.</p>' },
    { title: 'Press "Find my files" and allow', body: '<p>Press <b>Find my files</b>.</p><ul><li><b>Mac:</b> enter your Mac password when asked.</li><li><b>Windows:</b> you already allowed it when G-Rescue opened.</li></ul><p class="tip">G-Rescue needs this permission to read the card directly. It only reads; it never writes to the card.</p>' },
    { title: 'Let it search', body: '<p>G-Rescue searches in two steps, by itself:</p><ul><li><b>Step 1</b> quickly finds recently deleted files, with their original names.</li><li><b>Step 2</b> searches every part of the card, and finds files even after a format.</li></ul><p>You can watch the files appear. A card takes a few minutes; a big drive can take hours. Don\'t unplug the card.</p>' },
    { title: 'Review what was found', body: '<p>When it finishes, press <b>Review and recover</b>. You\'ll see previews of everything found, including RAW photos and videos.</p><p>Use the filters at the top (Photos, RAW, Videos, Audio, Design, Documents) to look by type.</p>' },
    { title: 'Choose files and where to save', body: '<p>Everything starts selected. <b>Tap a file to leave it out</b>, or press <b>Deselect these</b> to leave out a whole type.</p><p>Files are saved to <b>Downloads › G-Rescue Recovery</b>, sorted into folders by type. Press <b>Change</b> to pick another place, such as an external drive.</p><p class="tip">Never save recovered files back onto the card you\'re recovering from. G-Rescue won\'t let you.</p>' },
    { title: 'Press Recover', body: '<p>Press <b>Recover</b>. G-Rescue copies your files to the folder you chose and shows a report: how many were saved, and how much of your free 1 TB is left.</p>' },
    { title: 'Open your files', body: '<p>Press <b>Open folder</b>. Your files are sorted into folders: <b>Photos</b>, <b>RAW photos</b>, <b>Videos</b>, <b>Audio</b>, <b>Design files</b> and <b>Documents</b>.</p><p class="tip">Files from the deep scan have new names like f0004593.jpg, because a formatted card no longer remembers names.</p>' },
    { title: 'Press Done', body: '<p>Press <b>Done</b> when you\'ve checked your files. G-Rescue removes its temporary copies of the files you didn\'t choose. Nothing on the card was ever changed, so you can scan it again any time.</p>' },
  ];
  const K = F(50, 42.9), N = F(91.06, 94.44), D = F(28.91, 41.26), S = F(89.93, 94.44), R = F(87.25, 94.44), RAW = F(30.53, 42.71), T3 = F(50, 60.58), REC = F(88.5, 92.98), CHG = F(49.33, 92.98), OPEN = F(81.58, 94.44), DONE = F(92.56, 94.44);
  const scenes = [
    { step: 0, dur: 4600, html: desktop(), layers: [{ at: 0, cls: 'mk title-card', html: '<div><div class="no-card"><div class="sd"></div><div class="x">✕</div></div><div class="k">First, the most important step</div><h3>Stop using the card</h3><p>No new photos, no copying, no formatting. New files can cover the ones you lost.</p></div>' }] },
    { step: 1, dur: 4800, html: desktop(), caption: 'Put the card in a card reader and plug it in', layers: [{ at: 0, cls: 'mk plug', html: `<div class="laptop"><div class="lid"><img src="${IMG('app-home')}" alt=""></div><div class="base"></div></div><div class="reader"></div>` }, { at: 0, cls: 'mk sdmove fade', html: '<div class="sd"></div>' }], zoom: [[0, 50, 50, 1], [4800, 40, 60, 1.06]] },
    { step: 2, dur: 5600, html: desktop() + win('app-what', 'G-Rescue'), caption: 'Open G-Rescue. Choose what you lost, then press <b>Continue</b>', zoom: [[0, 50, 50, 1], [1600, K[0], K[1], 1.3], [3400, K[0], K[1], 1.3], [4400, N[0], N[1], 1.3], [5600, N[0], N[1], 1.3]], cursor: [[0, 70, 30], [1800, K[0], K[1]], [2100, K[0], K[1], true], [4400, N[0], N[1]], [4700, N[0], N[1], true]], layers: [swap('app-what-selected', 2200)] },
    { step: 3, dur: 4800, html: desktop() + win('app-home', 'G-Rescue'), caption: 'Your card appears by itself. <b>Click it</b>', zoom: [[0, 50, 50, 1], [1800, D[0], D[1], 1.35], [3600, D[0], D[1], 1.35], [4800, 55, 60, 1.05]], cursor: [[0, 70, 30], [2200, D[0], D[1]], [2500, D[0], D[1], true], [4800, D[0] + 3, D[1] + 3]], layers: [swap('app-home-selected', 2600)] },
    { step: 4, dur: 3600, html: desktop() + win('app-home-selected', 'G-Rescue'), caption: 'Press <b>Find my files</b>', zoom: [[0, 55, 60, 1.05], [1700, S[0], S[1], 1.3], [3600, S[0], S[1], 1.3]], cursor: [[0, D[0] + 3, D[1] + 3], [1900, S[0], S[1]], [2200, S[0], S[1], true]] },
    { step: 4, dur: 4600, html: desktop() + win('app-scan-quick', 'G-Rescue'), caption: 'On a Mac, enter your password. G-Rescue only reads the card', cursor: [[0, 72, 80], [3000, '@ok'], [3300, '@ok', null, true]],
      layers: [dimLayer(0), { at: 200, type: 'typing', text: '••••••••••', dur: 2200, cls: 'mk mk-glass alert', style: 'margin-top:-12cqw', html: `${ICO}<h4>G-Rescue wants to make changes.</h4><p>Enter your password to allow this.</p><div class="pw"><div class="box"><span data-type></span></div></div><div class="row end"><div class="mbtn">Cancel</div><div class="mbtn blue" data-t="ok">OK</div></div>` }] },
    { step: 5, dur: 5600, html: desktop() + win('app-scan-quick', 'G-Rescue'), caption: '<b>Step 1</b> finds recently deleted files. <b>Step 2</b> searches every part of the card', zoom: [[0, 50, 45, 1.1], [2600, 50, 50, 1.2], [5600, 50, 50, 1.2]], layers: [swap('app-scan-deep', 2600)] },
    { step: 5, dur: 3800, html: desktop() + win('app-scan-done', 'G-Rescue'), caption: 'When it finishes, press <b>Review and recover</b>', zoom: [[0, 50, 50, 1], [1800, R[0], R[1], 1.3], [3800, R[0], R[1], 1.3]], cursor: [[0, 60, 40], [2000, R[0], R[1]], [2300, R[0], R[1], true]] },
    { step: 6, dur: 5200, html: desktop() + win('app-review', 'G-Rescue'), caption: 'Previews of everything found. Use the filters to look by type', zoom: [[0, 50, 50, 1], [1800, RAW[0], RAW[1] + 10, 1.25], [4200, RAW[0], RAW[1] + 10, 1.25], [5200, 50, 50, 1.05]], cursor: [[0, 70, 70], [1800, RAW[0], RAW[1]], [2100, RAW[0], RAW[1], true], [5200, RAW[0] + 5, RAW[1] + 15]], layers: [swap('app-review-raw', 2200)] },
    { step: 7, dur: 6000, html: desktop() + win('app-review', 'G-Rescue'), caption: 'Tap a file to leave it out. <b>Change</b> picks where to save', zoom: [[0, 50, 50, 1.05], [1500, T3[0], T3[1], 1.3], [3000, T3[0], T3[1], 1.3], [4400, CHG[0], CHG[1], 1.3], [6000, CHG[0], CHG[1], 1.3]], cursor: [[0, 60, 40], [1600, T3[0], T3[1]], [1900, T3[0], T3[1], true], [4400, CHG[0], CHG[1]]], layers: [swap('app-review-deselect', 2000)] },
    { step: 8, dur: 3600, html: desktop() + win('app-review-deselect', 'G-Rescue'), caption: 'Press <b>Recover</b>', zoom: [[0, CHG[0], CHG[1], 1.3], [1500, REC[0], REC[1], 1.3], [3600, REC[0], REC[1], 1.3]], cursor: [[0, CHG[0], CHG[1]], [1800, REC[0], REC[1]], [2100, REC[0], REC[1], true]] },
    { step: 8, dur: 4600, html: desktop() + win('app-report', 'G-Rescue'), caption: 'Saved, sorted into folders. Nothing on the card was changed', zoom: [[0, 30, 30, 1.25], [2500, 30, 30, 1.25], [4600, 50, 50, 1]] },
    { step: 9, dur: 5000, html: desktop() + win('app-report', 'G-Rescue'), caption: 'Press <b>Open folder</b> to see your files', cursor: [[0, 60, 60], [1300, OPEN[0], OPEN[1]], [1600, OPEN[0], OPEN[1], true], [5000, 70, 70]],
      layers: [{ at: 1800, cls: 'mk finder', html: '<div class="bar"><b></b><b></b><b></b><span>Recovered 2026-12-21</span></div><div class="grid"><div class="f"><i></i>Photos<small>36 items</small></div><div class="f"><i></i>RAW photos<small>36 items</small></div><div class="f"><i></i>Videos<small>34 items</small></div><div class="f"><i></i>Audio<small>17 items</small></div><div class="f"><i></i>Design files<small>17 items</small></div></div>' }] },
    { step: 10, dur: 4200, html: desktop() + win('app-report', 'G-Rescue'), caption: 'Press <b>Done</b> when you\'ve checked your files', zoom: [[0, 50, 50, 1], [1600, DONE[0], DONE[1], 1.3], [4200, DONE[0], DONE[1], 1.3]], cursor: [[0, 70, 70], [1800, DONE[0], DONE[1]], [2100, DONE[0], DONE[1], true]] },
    { step: 10, dur: 3800, html: desktop(), layers: [{ at: 0, cls: 'mk title-card', html: `<div><div class="mark">${MARK}</div><h3>Your files are back.</h3><p>Free, up to 1 TB per person. Tell a photographer friend.</p></div>` }] },
  ];
  return { scenes, steps };
}
