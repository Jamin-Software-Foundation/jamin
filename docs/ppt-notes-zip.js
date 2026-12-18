// docs/ppt-notes-zip.js
import { JSZip } from './vendor/pptx-viewer.bundle.js';
import {
  NS_PKG_REL,
  NS_CONTENT_TYPES,
  REL_TYPE_SLIDE,
  REL_TYPE_NOTES,
  REL_TYPE_NOTES_MASTER,
  CONTENT_TYPE_NOTES,
  CONTENT_TYPE_NOTES_MASTER,
  buildParagraphsXml,
  createMinimalNotesSlideXml,
  writeNotesMasterFiles,
} from './ppt-xml-templates.js';

export async function readAllSlideNotes(buffer, totalSlides) {
  const zip = await JSZip.loadAsync(buffer);
  const notes = new Array(totalSlides).fill('');
  const parser = new DOMParser();

  for (let i = 0; i < totalSlides; i++) {
    const file = zip.file(`ppt/notesSlides/notesSlide${i + 1}.xml`);
    if (!file) continue;

    const xml = parser.parseFromString(await file.async('string'), 'application/xml');
    notes[i] = Array.from(xml.getElementsByTagName('a:p'))
      .map(p => Array.from(p.getElementsByTagName('a:t')).map(t => t.textContent).join(''))
      .join('\n');
  }
  return notes;
}

export async function writeAllSlideNotes(buffer, notesArray) {
  const zip = await JSZip.loadAsync(buffer);
  const parser = new DOMParser();
  const serializer = new XMLSerializer();

  const ctFile = zip.file('[Content_Types].xml');
  const ctDoc = ctFile ? parser.parseFromString(await ctFile.async('string'), 'application/xml') : null;

  // Ensure notesMaster1.xml exists if any slide has notes
  const hasAnyNotes = notesArray.some(n => String(n ?? '').trim().length > 0);
  if (hasAnyNotes && !zip.file('ppt/notesMasters/notesMaster1.xml')) {
    writeNotesMasterFiles(zip);
  }

  for (let i = 0; i < notesArray.length; i++) {
    const slideNum = i + 1;
    const noteText = notesArray[i] ?? '';
    const notePath = `ppt/notesSlides/notesSlide${slideNum}.xml`;
    const existing = zip.file(notePath);

    if (existing) {
      const doc = parser.parseFromString(await existing.async('string'), 'application/xml');
      const bodies = Array.from(doc.getElementsByTagName('p:txBody'));
      const targetBody = bodies.find(tb => tb.parentElement?.querySelector('ph[type="body"]')) || bodies.at(-1);
      if (targetBody) {
        Array.from(targetBody.getElementsByTagName('a:p')).forEach(p => p.remove());
        const frag = parser.parseFromString(
          `<root xmlns:a="http://openxmlformats.org">${buildParagraphsXml(noteText)}</root>`,
          'application/xml'
        );
        for (const node of Array.from(frag.documentElement.childNodes)) {
          targetBody.appendChild(doc.importNode(node, true));
        }
        zip.file(notePath, serializer.serializeToString(doc));
      }
      continue;
    }

    if (!noteText.trim()) continue;

    zip.file(notePath, createMinimalNotesSlideXml(noteText));
    zip.file(
      `ppt/notesSlides/_rels/notesSlide${slideNum}.xml.rels`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${NS_PKG_REL}">
  <Relationship Id="rId1" Type="${REL_TYPE_SLIDE}" Target="../slides/slide${slideNum}.xml"/>
  <Relationship Id="rId2" Type="${REL_TYPE_NOTES_MASTER}" Target="../notesMasters/notesMaster1.xml"/>
</Relationships>`
    );

    const relsPath = `ppt/slides/_rels/slide${slideNum}.xml.rels`;
    const relsXml = (await zip.file(relsPath)?.async('string')) ||
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${NS_PKG_REL}"></Relationships>`;
    const relsDoc = parser.parseFromString(relsXml, 'application/xml');
    const relsRoot = relsDoc.documentElement;

    if (!Array.from(relsRoot.getElementsByTagName('Relationship')).some(r => r.getAttribute('Type') === REL_TYPE_NOTES)) {
      const used = new Set(Array.from(relsRoot.getElementsByTagName('Relationship')).map(r => r.getAttribute('Id')));
      let idx = 1;
      while (used.has(`rId${idx}`)) idx++;
      const rel = relsDoc.createElementNS(NS_PKG_REL, 'Relationship');
      rel.setAttribute('Id', `rId${idx}`);
      rel.setAttribute('Type', REL_TYPE_NOTES);
      rel.setAttribute('Target', `../notesSlides/notesSlide${slideNum}.xml`);
      relsRoot.appendChild(rel);
      zip.file(relsPath, serializer.serializeToString(relsDoc));
    }

    if (ctDoc) {
      const partName = `/ppt/notesSlides/notesSlide${slideNum}.xml`;
      if (!Array.from(ctDoc.getElementsByTagName('Override')).some(o => o.getAttribute('PartName') === partName)) {
        const ov = ctDoc.createElementNS(NS_CONTENT_TYPES, 'Override');
        ov.setAttribute('PartName', partName);
        ov.setAttribute('ContentType', CONTENT_TYPE_NOTES);
        ctDoc.documentElement.appendChild(ov);
      }
    }
  }

  if (ctDoc && hasAnyNotes) {
    const nmPart = '/ppt/notesMasters/notesMaster1.xml';
    if (!Array.from(ctDoc.getElementsByTagName('Override')).some(o => o.getAttribute('PartName') === nmPart)) {
      const ov = ctDoc.createElementNS(NS_CONTENT_TYPES, 'Override');
      ov.setAttribute('PartName', nmPart);
      ov.setAttribute('ContentType', CONTENT_TYPE_NOTES_MASTER);
      ctDoc.documentElement.appendChild(ov);
    }
  }

  if (ctDoc) zip.file('[Content_Types].xml', serializer.serializeToString(ctDoc));
  return await zip.generateAsync({ type: 'arraybuffer' });
}
