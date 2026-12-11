export function getBandMixerState(mixerState) {
  return Object.fromEntries(Object.entries(mixerState).map(([name, channel]) =>
    [name, { volume: channel.volume, muted: channel.muted }]));
}

export function applyBandMixerState(state, mixerState, mixerUpdaters) {
  if (!state || typeof state !== 'object') throw new Error('Invalid mixer settings.');
  for (const name of Object.keys(mixerState)) {
    const channel = state[name];
    if (!channel || !Number.isFinite(channel.volume) || channel.volume < 0 ||
      channel.volume > 1 || typeof channel.muted !== 'boolean') {
      throw new Error(`Invalid mixer channel: ${name}`);
    }
  }
  for (const name of Object.keys(mixerState)) {
    mixerState[name].volume = state[name].volume;
    mixerState[name].muted = state[name].muted;
    mixerUpdaters[name]();
  }
}
