(() => {
    const old = id => document.getElementById(id);
    const variationRacks = [...document.querySelectorAll('.variation-rack')];
    const mixerRows = [...document.querySelectorAll('#volume-drums, #volume-bass, #volume-chords, #volume-synth, #volume-master')].map(el => el.parentElement);
    const effectBox = old('effect-type').closest('.box');
    const consoleElement = document.createElement('main');
    consoleElement.className = 'console';
    consoleElement.innerHTML = `
        <div class="topline"><span id="app-version">JAMIN</span><span>A WEB AUDIO LIVE MUSIC ARRANGER</span><button type="button" class="theme-toggle" id="btn-theme"></button></div>
        <div class="console-grid">
            <section class="panel-head browse-head" id="head-global" data-browse="band" tabindex="0" role="button"><small>System / Band Session</small><strong>GLOBAL</strong><select id="reg-select" aria-label="Registration"></select></section>
            <section class="panel-head browse-head" data-browse="style" tabindex="0" role="button"><small>Style / <span id="style-category">No category</span></small><strong id="style-name">SELECT A STYLE</strong><span id="style-tempo"></span></section>
            <section class="panel-head teal browse-head" data-browse="voice1" tabindex="0" role="button"><small>SoundFont / Voice 1</small><strong id="voice1-name">NO VOICE SELECTED</strong></section>
            <section class="panel-head browse-head" data-browse="voice2" tabindex="0" role="button"><small>SoundFont / Voice 2</small><strong id="voice2-name">NO VOICE SELECTED</strong></section>
            <section class="panel-head browse-head" data-browse="rig" tabindex="0" role="button"><small>Selected part / Rig</small><strong id="selected-voice-label">VOICE 1</strong></section>
            <section class="panel-body side-left"><div class="action-grid" id="global-actions"></div>
                <div class="status" id="global-status"></div><p class="status" id="engine-status" role="status">Assets loading....</p>
                <div id="beat-counter-container"><div id="beat-counter-display"></div><div id="beat-counter-chord" style="margin-top: 18px;width: 100%"></div></div>
			</section>
            <section class="panel-body browser-area" id="browser-area"><div class="browser-title" id="browser-title"></div>
				<div class="style-list" id="style-browser"></div>
				<div id="voice1-split" style="display:flex; flex-direction:column; gap:10px; height:100%;" hidden>
				  <div style="flex:1; min-height:0; max-height: 200px;overflow:auto;">
					<div style="font-size:0.75rem; opacity:0.75; margin-bottom:4px;">VOICE 1 PATCHES</div>
					<div class="patch-list" id="voice1-browser"></div>
				  </div>
				  <div style="flex:1; min-height:0; max-height: 200px; overflow:auto; border-top:1px solid rgba(255,255,255,0.15); padding-top:8px;">
					<div style="font-size:0.75rem; opacity:0.75; margin-bottom:4px;">VOICE 1 STRUM PATTERNS (.STRUMSEQ)</div>
					<div class="patch-list" id="strumseq-browser"></div>
				  </div>
				</div>
				<div class="patch-list" id="voice2-browser" hidden></div>
				<div id="rig-browser" hidden></div>				
                <div id="band-browser" hidden>
                    <p id="band-status" role="status" hidden>Not in a band session.</p>
                    <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-bottom:6px;">
                        <div>
                            <label for="band-role">Your role</label>
                            <select id="band-role" disabled><option value="">Listening</option><option value="guitar">Guitar controller</option><option value="midi">MIDI keyboard</option></select>
                        </div>
                        <div style="flex:1; min-width:180px;">
                            <label for="band-ext-input">External instrument input</label>
							<select id="band-ext-input" disabled><option value="">Select device</option></select>
                        </div>
                    </div>
                    <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-bottom:6px;">
                        <label for="band-ext-wam">Input effect</label>
                        <select id="band-ext-wam" disabled><option value="">No WAM effects found</option></select>
                        <button type="button" id="band-ext-wam-load" disabled>Insert effect</button>
                        <button type="button" id="band-ext-wam-ui" disabled>Effect UI</button>
                        <button type="button" id="band-ext-wam-bypass" disabled aria-pressed="false">Bypass</button>
                        <button type="button" id="band-ext-wam-remove" disabled>Remove effect</button>
                        <span id="band-ext-wam-current">No input effect</span>
                    </div>
                    <p id="band-members"></p>
                    <div id="band-remote-streams" class="band-remote-grid"></div>
                    <div class="band-controls"><button id="band-sound" disabled>Enable sound</button><button id="band-mic" disabled>Enable microphone</button><button id="band-live" disabled hidden>Go live</button><button id="band-live-copy" disabled hidden>Share listener link</button><button id="band-leave" disabled>Leave band</button></div>
                    <div id="band-live-row" hidden></div>
                    <div id="band-config" hidden>
                        <div class="settings-field">
                            <label for="band-relay-url">Relay URL</label>
                            <input id="band-relay-url" type="url" autocomplete="off" placeholder="https://mediaoverquic.com" />
                        </div>
                        <div class="settings-field">
                            <label for="band-pub-token">Publish token</label>
                            <input id="band-pub-token" type="password" autocomplete="off" placeholder="Optional publish JWT token" />
                        </div>
                        <div class="settings-field">
                            <label for="band-sub-token">Subscribe token</label>
                            <input id="band-sub-token" type="password" autocomplete="off" placeholder="Optional listener JWT token" />
                        </div>
                    </div>
                    <div id="band-audio"></div>
                    <div id="band-messages" role="log" aria-live="polite"></div>
                    <form id="band-chat"><label for="band-message">Message</label><input id="band-message" maxlength="500" autocomplete="off" disabled><button disabled>Send</button></form>
                </div>	
				<div id="ppt-browser" hidden style="flex-direction:column; gap:6px; height:100%; min-height:0;">
				  <div style="display:flex; flex-direction:column; gap:4px;">
					<div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
					  <input id="ppt-file-input" type="file" accept=".pptx" style="width:auto; max-width:210px;" />
					  <button id="ppt-new-btn" type="button">New Deck</button>
					  <button id="ppt-audience-btn" type="button">2nd Screen</button>
					  <button id="ppt-export-btn" type="button" disabled>Export</button>
					  <button id="ppt-export-midi-btn" type="button" disabled>Export MIDI</button>
					  <button id="ppt-export-chord-pdf-btn" type="button" disabled>Chord PDF</button>
					  <button id="ppt-export-lead-pdf-btn" type="button" disabled>Lead PDF</button>					  
					  <button id="ppt-delete-btn" type="button" disabled>Delete</button>
					</div>
					<div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
					  <button id="ppt-seq-play-btn" type="button">Play Song</button>
					  <button id="ppt-video-btn" type="button" disabled>Create Video</button>
					  <button id="ppt-seq-play-slide-btn" type="button" disabled>Play Slide</button>
					  <button id="ppt-seq-loop-btn" type="button" aria-pressed="false" title="Loop current slide during Play Slide">Loop: Off</button>
					  <button id="ppt-prev-btn" type="button" disabled>Prev</button>
					  <button id="ppt-next-btn" type="button" disabled>Next</button>					  
					  <span id="ppt-status" style="font-size:0.85rem; white-space:nowrap;">No presentation loaded</span>
					  <button id="ppt-save-notes-btn" type="button" disabled>Save Notes</button>
					  <select id="ppt-display-mode" aria-label="Slide lyrics mode" style="width:auto;">
						<option value="lyrics-chords">Lyrics + Chords</option>
						<option value="lyrics-only">Lyrics Only</option>
					  </select>
					</div>
				  </div>
				  <div style="flex:1; min-height:0; display:flex; gap:8px;">
					<div id="ppt-stage" style="flex:1.4; min-width:0; min-height:0; display:flex; align-items:center; justify-content:center; background:#090d16; border-radius:6px; overflow:hidden;">
					  <canvas id="ppt-presenter-canvas"></canvas>
					</div>
					<div style="flex:1; min-width:220px; min-height:0; display:flex; flex-direction:column; gap:4px;">
					  <label for="ppt-notes-editor" style="font-size:0.75rem; opacity:0.8;">SLIDE CHORDPRO / PRESENTER NOTES</label>
					  <textarea id="ppt-notes-editor" disabled placeholder="{t: Song Title}&#10;{tempo: 120}&#10;[C]Amazing [G]grace..." style="flex:1; min-height:0; resize:none; font-family:monospace; font-size:0.85rem; padding:8px; border-radius:6px; background:#111625; color:#cdd6f4; border:1px solid #313244;"></textarea>
					</div>
				  </div>
				</div>
				<div id="storage-browser" hidden style="height:100%; min-height:0;"></div>
				<div id="style-editor-browser" hidden style="height:100%; min-height:0;"></div>
                <div id="settings-browser" hidden></div>
				<div id="style-inspect"></div>
			</section>
            <section class="panel-body side-right voice-settings"><div class="voice-tools"><button id="select-voice1" class="selected">Voice 1</button><button id="select-voice2">Voice 2</button></div>
                <div id="voice-controls"></div><div id="effect-controls"></div></section>
            <section class="mixer" id="console-mixer"><span class="mixer-title">MIXER</span></section>
        </div>
        <nav class="toolbar" aria-label="Style performance controls" id="performance"></nav>
        <details style="display:none"><summary>Keyboard and diagnostics</summary><div id="diagnostics"></div></details>`;
    document.body.insertBefore(consoleElement, document.querySelector('script[type="module"]'));
    const move = (id, parent) => old(parent).appendChild(old(id));

    const settingsButton = document.createElement('button');
    settingsButton.id = 'btn-settings';
    settingsButton.textContent = 'Settings';
	
    const importButton = document.createElement('button');
    importButton.id = 'btn-import';
    importButton.textContent = 'Import';
	
    const importInput = document.createElement('input');
    importInput.id = 'import-input';
    importInput.type = 'file';
    importInput.accept = '.zip,application/zip,.kst';
    importInput.hidden = true;
    move('btn-guitar', 'global-actions');
    move('btn-qwerty', 'global-actions');
    old('btn-neouke').remove();
    move('btn-midi-init', 'global-actions');	
    //move('btn-scan-sf2', 'global-actions');
    move('btn-solo', 'global-actions');	
    old('global-actions').append(settingsButton, importButton, importInput);	
    move('txt-dir', 'global-status');
    move('midi-status', 'global-status');
    move('guitar-status', 'global-status');
	
    const guitarHud = document.createElement('div');
    guitarHud.id = 'guitar-hud';
    guitarHud.style.cssText = 'display:flex; flex-wrap:wrap; gap:6px; margin-top:4px; font-size:0.78rem; font-family:monospace;';
    guitarHud.innerHTML = `
      <span id="hud-mode" style="padding:2px 6px; border-radius:4px; background:#2ea043; color:#fff; font-weight:bold;">STRUMSEQ</span>
      <span id="hud-autostrum" style="padding:2px 6px; border-radius:4px; background:#2ea043; color:#fff;">STRUM: AUTO</span>
      <span id="hud-hold" style="padding:2px 6px; border-radius:4px; background:#313244; color:#a6adc8;">HOLD: OFF</span>
      <span id="hud-noise" style="padding:2px 6px; border-radius:4px; background:#313244; color:#a6adc8;">NOISE: SYNC</span>
      <span id="hud-chord" style="padding:2px 6px; border-radius:4px; background:#1e1e2e; color:#89b4fa;">CHORD: --</span>
    `;

    old('global-status').appendChild(guitarHud);
	
    move('sf2-scan-status', 'global-status');
    move('status', 'global-status');
	
	const strumSeqStatus = document.createElement('div');
	strumSeqStatus.id = 'strumseq-status';
	strumSeqStatus.textContent = 'StrumSeq: Default Pop';
	old('global-status').appendChild(strumSeqStatus);
	
    old('style-browser').appendChild(old('kst-items'));
    old('file-display').remove();
    move('btn-parse', 'style-inspect');
    old('btn-parse').textContent = 'Load selected style';
    old('btn-midi-init').textContent = 'MIDI';
    old('btn-scan-sf2').textContent = 'Scan SF2';
    for (const [id, text] of [['btn-reg-save', 'Save reg'], ['btn-reg-recall', 'Recall'], ['btn-reg-rename', 'Rename reg']]) {
        const button = document.createElement('button');
        button.id = id;
        button.textContent = text;
        old('global-actions').appendChild(button);
    }
    const bandButton = document.createElement('button');
    bandButton.id = 'btn-band';
    bandButton.textContent = 'Join room';
    old('global-actions').appendChild(bandButton);
	
	const pptButton = document.createElement('button');
	pptButton.id = 'btn-ppt';
	pptButton.textContent = 'PPT';
	old('global-actions').appendChild(pptButton);
	
	const storageButton = document.createElement('button');
	storageButton.id = 'btn-storage';
	storageButton.textContent = 'Storage';
	old('global-actions').appendChild(storageButton);

	const styleEditButton = document.createElement('button');
	styleEditButton.id = 'btn-style-edit';
	styleEditButton.textContent = 'Style Edit';
	old('global-actions').appendChild(styleEditButton);
	

    old('reg-select').addEventListener('click', event => event.stopPropagation());
    old('reg-select').addEventListener('keydown', event => event.stopPropagation());
    for (let i = 1; i <= 20; i++) old('reg-select').add(new Option(`Reg ${i}`, i));
	
    const midiSelect = document.createElement('select');
    midiSelect.id = 'midi-input-select';
    midiSelect.setAttribute('aria-label', 'MIDI input device');
    midiSelect.add(new Option('All MIDI Devices', 'all'));
    old('settings-browser').appendChild(midiSelect);
    old('settings-browser').appendChild(old('band-config'));

    // Two-level pick list: groups first, then the items of the opened group.
    window.renderTwoLevel = (container, state, groups, emptyText) => {
        container.replaceChildren();
        if (!groups.length) { container.textContent = emptyText; return; }
        const open = state.open === null ? null : groups.find(group => group.name === state.open);
        if (!open) state.open = null;
        const add = (text, className, handler, title) => {
            const button = document.createElement('button');
            button.textContent = text;
            if (className) button.className = className;
            if (title) button.title = title;
            button.addEventListener('click', handler);
            container.appendChild(button);
            return button;
        };
        if (!open) {
            for (const group of groups) {
                add(`${group.name.replace('USER_STYLE/', '')}  (${group.items.length})`, group.items.some(item => item.selected) ? 'group selected' : 'group',
                    () => { state.open = group.name; window.renderTwoLevel(container, state, groups, emptyText); });
            }
            return;
        }
        add('◄ ' + open.name.replace('USER_STYLE/', ''), 'back', () => { state.open = null; window.renderTwoLevel(container, state, groups, emptyText); });
        for (const item of open.items) add(item.label, item.selected ? 'selected' : '', item.onClick, item.title);
    };

	const browserViews = { style: 'style-browser', voice1: 'voice1-split', voice2: 'voice2-browser', rig: 'rig-browser', band: 'band-browser', ppt: 'ppt-browser', storage: 'storage-browser', styleEdit: 'style-editor-browser', settings: 'settings-browser' };
	const browserTitles = { style: 'Styles', voice1: 'Voice 1', voice2: 'Voice 2', rig: 'Guitar Pedalboard & IR Cabinet', band: 'Band Session', ppt: 'PPT Presenter', storage: 'IndexedDB Asset Storage', styleEdit: 'Style Editor', settings: 'Settings' };
	window.currentBrowserView = 'style';
	window.showBrowser = view => {
		window.currentBrowserView = view;
		for (const [name, id] of Object.entries(browserViews)) {
			old(id).hidden = name !== view;
			old(id).style.display = name === view ? (id === 'voice1-split' || id === 'ppt-browser' ? 'flex' : '') : 'none';
		}
		old('browser-title').textContent = browserTitles[view];
		document.querySelectorAll('.browse-head').forEach(head => head.classList.toggle('browsing', head.dataset.browse === view));
		old('btn-ppt')?.classList.toggle('active', view === 'ppt');
		old('btn-style-edit')?.classList.toggle('active', view === 'styleEdit');
        old('btn-settings')?.classList.toggle('active', view === 'settings');
		if (view === 'voice1' || view === 'voice2') old(`select-${view}`).click();
		window.dispatchEvent(new Event('jamin-browser-shown'));
		if (view === 'ppt') window.dispatchEvent(new Event('jamin-ppt-shown'));
		if (view === 'storage') window.dispatchEvent(new Event('jamin-storage-shown'));
		if (view === 'styleEdit') window.dispatchEvent(new Event('jamin-style-edit-shown'));		
	};

    document.querySelectorAll('.browse-head').forEach(head => {
        head.addEventListener('click', () => window.showBrowser(head.dataset.browse));
        head.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); window.showBrowser(head.dataset.browse); } });
    });
    settingsButton.addEventListener('click', () => window.showBrowser('settings'));
    window.showBrowser('style');
    mixerRows.forEach(row => {
        row.className = 'channel';
        old('console-mixer').appendChild(row);
    });
    const synthRow = old('volume-synth').parentElement;
    synthRow.querySelector('label').textContent = 'Voice 1';
    synthRow.querySelector('label').htmlFor = 'volume-voice1';
    for (const prefix of ['volume', 'level', 'mute']) old(`${prefix}-synth`).id = `${prefix}-voice1`;
    old('mute-voice1').textContent = 'Mute';
    const secondRow = synthRow.cloneNode(true);
    for (const prefix of ['volume', 'level', 'mute']) secondRow.querySelector(`#${prefix}-voice1`).id = `${prefix}-voice2`;
    secondRow.querySelector('label').htmlFor = 'volume-voice2';
    secondRow.querySelector('label').textContent = 'Voice 2';
    synthRow.after(secondRow);
    document.querySelectorAll('.channel button').forEach(button => button.textContent = 'Mute');
    old('effect-controls').append(...effectBox.querySelectorAll(':scope > .control-row, :scope > fieldset'));
    const toolbar = old('performance');
    for (let i = 1; i <= 3; i++) {
        const button = document.createElement('button');
        button.textContent = `Int/End ${i}`;
        button.className = 'intro-choice';
        button.dataset.intro = String(i - 1);
        button.setAttribute('aria-pressed', String(i === 3));
        toolbar.appendChild(button);
    }
    variationRacks.forEach(rack => toolbar.append(...rack.children));
    toolbar.append(old('auto-fill').parentElement, old('ctrl-key'), old('div-tempo'), old('btn-play'), old('btn-stop'));
    old('btn-play').textContent = 'Start/End';
    old('btn-play').disabled = true;
    old('btn-stop').textContent = 'Stop';
    old('ctrl-key').setAttribute('aria-label', 'Arranger key');
    old('ctrl-tempo').setAttribute('aria-label', 'Tempo shift');
    const diagnostics = old('diagnostics');
    diagnostics.append(old('out-tempo').closest('.data-card'), old('out-chord').closest('.data-card'), old('virtual-keyboard'), old('sf2-input'), old('sf2-play-btn'), old('log-window'));
    old('beat-counter-chord').appendChild(old('out-chord'));
    old('sf2-input').setAttribute('aria-label', 'Upload SoundFont for selected voice');
    old('sf2-play-btn').textContent = 'Test selected voice';
})();

class BeatCounterWidget {
  constructor(container, audioCtx, options = {}) {
    this.container = typeof container === 'string' 
      ? document.querySelector(container) 
      : container;
    this.audioCtx = audioCtx;
    this.bpm = options.bpm || 120;
    this.beatsPerBar = options.beatsPerBar || 4;
    this.startTime = null;
    this.isPlaying = false;
    this.rafId = null;

    this.render();
  }

  render() {
    this.container.innerHTML = `
      <div>
        <div style="font-size: 12px; color: #a6adc8; margin-bottom: 4px;">BAR : BEAT</div>
        <div id="bc-display" style="font-size: 32px; font-weight: bold; letter-spacing: 2px;">1 : 1</div>
        <div id="bc-dots" style="display: flex; gap: 8px; margin-top: 12px;"></div>
      </div>
    `;

    this.displayEl = this.container.querySelector('#bc-display');
    this.dotsContainer = this.container.querySelector('#bc-dots');
    this.dotEls = [];

    for (let i = 0; i < this.beatsPerBar; i++) {
      const dot = document.createElement('div');
      dot.style.cssText = 'width: 16px; height: 16px; border-radius: 50%; background: #313244; transition: background 0.05s;';
      this.dotsContainer.appendChild(dot);
      this.dotEls.push(dot);
    }
  }

  // Call this at the exact moment you call sourceNode.start(startTime)
  start(startTime = this.audioCtx.currentTime) {
    this.startTime = startTime;
    this.isPlaying = true;
    this.update();
  }

  stop() {
    this.isPlaying = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.resetUI();
  }

  setBpm(newBpm) {
    this.bpm = newBpm;
  }

  resetUI() {
    this.displayEl.textContent = '1 : 1';
    this.dotEls.forEach(dot => dot.style.background = '#313244');
  }

  update = () => {
    if (!this.isPlaying) return;

    const elapsedSeconds = Math.max(0, this.audioCtx.currentTime - this.startTime);
    const secondsPerBeat = 60 / this.bpm;
    const totalBeats = Math.floor(elapsedSeconds / secondsPerBeat);

    const currentBar = Math.floor(totalBeats / this.beatsPerBar) + 1;
    const currentBeat = (totalBeats % this.beatsPerBar) + 1;

    this.displayEl.textContent = `${currentBar} : ${currentBeat}`;

    this.dotEls.forEach((dot, index) => {
      if (index + 1 === currentBeat) {
        // Highlight downbeat (beat 1) in a distinct colour
        dot.style.background = currentBeat === 1 ? '#f38ba8' : '#a6e3a1';
      } else {
        dot.style.background = '#313244';
      }
    });

    this.rafId = requestAnimationFrame(this.update);
  };
}
