export function listSoundFonts(folder) {
  const entries = [];
  function walk(node, path) {
    if (!node) return;
    if ((node.type === 'file' && /\.sf2$/i.test(node.name)) ||
        (node.type === 'directory' && node.children?.some(child => /^part_\d+$/i.test(child.name)))) {
      entries.push({ entry: node, path: node.path || path });
    } else {
      for (const child of node.children || []) walk(child, `${path}/${child.name}`);
    }
  }
  walk(folder, folder?.path || folder?.name || 'VOICES');
  return entries;
}
