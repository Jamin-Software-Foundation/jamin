const consoleElement = document.querySelector('.console');
const mobileScreen = window.matchMedia('(max-width: 700px)');
const navigation = document.createElement('nav');
navigation.className = 'mobile-navigation';
navigation.setAttribute('aria-label', 'Console sections');

const sections = [
    ['browser', 'Browse'],
    ['setup', 'Setup'],
    ['sound', 'Sound'],
    ['mixer', 'Mixer'],
    ['play', 'Play']
];

function showSection(section) {
    consoleElement.dataset.mobileSection = section;
    for (const button of navigation.children) {
        button.setAttribute('aria-pressed', String(button.dataset.section === section));
    }
}

for (const [section, label] of sections) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.section = section;
    button.textContent = label;
    button.addEventListener('click', () => showSection(section));
    navigation.appendChild(button);
}

consoleElement.prepend(navigation);
showSection('browser');

window.addEventListener('jamin-browser-shown', () => {
    if (mobileScreen.matches) showSection('browser');
});
