(function () {
    const KEY = 'jamin-theme';
    const MODES = ['light', 'dark', 'auto'];
    const ICONS = { light: '☀️', dark: '🌙', auto: '🖥️' };
    const LABELS = { light: 'Light', dark: 'Dark', auto: 'System' };
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    let mode = 'auto';
    try { const s = localStorage.getItem(KEY); if (MODES.includes(s)) mode = s; } catch (e) {}

    function apply() {
        const dark = mode === 'dark' || (mode === 'auto' && mq.matches);
        const root = document.documentElement;
        root.dataset.theme = mode;
        root.dataset.themeResolved = dark ? 'dark' : 'light';
        document.querySelectorAll('.theme-toggle').forEach(b => {
            b.textContent = ICONS[mode];
            const next = LABELS[MODES[(MODES.indexOf(mode) + 1) % 3]];
            b.title = `Theme: ${LABELS[mode]} (click for ${next})`;
            b.setAttribute('aria-label', b.title);
        });
    }
    apply();
    mq.addEventListener('change', apply);

    window.JaminTheme = {
        cycle() {
            mode = MODES[(MODES.indexOf(mode) + 1) % 3];
            try { localStorage.setItem(KEY, mode); } catch (e) {}
            apply();
        },
        refresh: apply
    };
})();
