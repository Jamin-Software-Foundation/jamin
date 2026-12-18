// docs/ppt-deck-builder.js
import { JSZip } from './vendor/pptx-viewer.bundle.js';
import {
  NS_DRAWINGML,
  NS_OFFICE_REL,
  NS_PRESENTATIONML,
  NS_PKG_REL,
  NS_CONTENT_TYPES,
  REL_TYPE_SLIDE,
  REL_TYPE_SLIDE_MASTER,
  REL_TYPE_SLIDE_LAYOUT,
  REL_TYPE_NOTES_MASTER,
  CONTENT_TYPE_NOTES_MASTER,
  buildSlideXml,
  writeBasePackageFiles,
} from './ppt-xml-templates.js';

export async function createBlankPptx({ title = 'New Song', slideCount = 9 } = {}) {
  const zip = new JSZip();
  writeBasePackageFiles(zip);

  const slideOverrides = Array.of();
  const presRels = Array.of(
    `<Relationship Id="rId1" Type="${REL_TYPE_SLIDE_MASTER}" Target="slideMasters/slideMaster1.xml"/>`,
    `<Relationship Id="rId2" Type="${REL_TYPE_NOTES_MASTER}" Target="notesMasters/notesMaster1.xml"/>`
  );
  const sldIdList = Array.of();

  for (let i = 1; i <= slideCount; i++) {
    const rId = `rId${i + 2}`;
    const sldId = 255 + i;
    const slideTitle = i === 1 ? title : `Slide ${i - 1}`;
    const slideSub = i === 1 ? 'Slide 0 (Title / Intro)' : `Variation ${i - 1}`;

    slideOverrides.push(
      `<Override PartName="/ppt/slides/slide${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`
    );
    presRels.push(
      `<Relationship Id="${rId}" Type="${REL_TYPE_SLIDE}" Target="slides/slide${i}.xml"/>`
    );
    sldIdList.push(`<p:sldId id="${sldId}" r:id="${rId}"/>`);

    zip.file(`ppt/slides/slide${i}.xml`, buildSlideXml(slideTitle, slideSub));
    zip.file(
      `ppt/slides/_rels/slide${i}.xml.rels`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${NS_PKG_REL}">
  <Relationship Id="rId1" Type="${REL_TYPE_SLIDE_LAYOUT}" Target="../slideLayouts/slideLayout1.xml"/>
</Relationships>`
    );
  }

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="${NS_CONTENT_TYPES}">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="${CONTENT_TYPE_NOTES_MASTER}"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  ${slideOverrides.join('\n  ')}
</Types>`
  );

  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="${NS_DRAWINGML}"
                xmlns:r="${NS_OFFICE_REL}"
                xmlns:p="${NS_PRESENTATIONML}">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
  <p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst>
  <p:sldIdLst>${sldIdList.join('')}</p:sldIdLst>
  <p:sldSz cx="12192000" cy="6858000" type="screen16x9"/>
  <p:notesSz cx="6858000" cy="9144000"/>
  <p:defaultTextStyle><a:defPPr/></p:defaultTextStyle>
</p:presentation>`
  );

  zip.file(
    'ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${NS_PKG_REL}">
  ${presRels.join('\n  ')}
</Relationships>`
  );

  return await zip.generateAsync({ type: 'arraybuffer' });
}

export async function appendBlankSlide(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const parser = new DOMParser();
  const serializer = new XMLSerializer();

  const presXml = await zip.file('ppt/presentation.xml').async('string');
  const presDoc = parser.parseFromString(presXml, 'application/xml');
  const sldIdLst = presDoc.getElementsByTagName('p:sldIdLst').item(0);
  const existingIds = Array.from(sldIdLst.getElementsByTagName('p:sldId'));

  const newSlideNum = existingIds.length + 1;
  const maxSldId = existingIds.reduce((m, el) => Math.max(m, Number(el.getAttribute('id')) || 255), 255);

  const presRelsPath = 'ppt/_rels/presentation.xml.rels';
  const presRelsDoc = parser.parseFromString(await zip.file(presRelsPath).async('string'), 'application/xml');
  const relsRoot = presRelsDoc.documentElement;
  const usedRIds = new Set(Array.from(relsRoot.getElementsByTagName('Relationship')).map(r => r.getAttribute('Id')));
  let rIdx = 1;
  while (usedRIds.has(`rId${rIdx}`)) rIdx++;
  const newRId = `rId${rIdx}`;

  zip.file(`ppt/slides/slide${newSlideNum}.xml`, buildSlideXml(`Slide ${newSlideNum - 1}`, 'New Section'));
  zip.file(
    `ppt/slides/_rels/slide${newSlideNum}.xml.rels`,
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${NS_PKG_REL}">
  <Relationship Id="rId1" Type="${REL_TYPE_SLIDE_LAYOUT}" Target="../slideLayouts/slideLayout1.xml"/>
</Relationships>`
  );

  const relEl = presRelsDoc.createElementNS(NS_PKG_REL, 'Relationship');
  relEl.setAttribute('Id', newRId);
  relEl.setAttribute('Type', REL_TYPE_SLIDE);
  relEl.setAttribute('Target', `slides/slide${newSlideNum}.xml`);
  relsRoot.appendChild(relEl);
  zip.file(presRelsPath, serializer.serializeToString(presRelsDoc));

  const sldIdEl = presDoc.createElementNS(NS_PRESENTATIONML, 'p:sldId');
  sldIdEl.setAttribute('id', String(maxSldId + 1));
  sldIdEl.setAttribute('r:id', newRId);
  sldIdLst.appendChild(sldIdEl);
  zip.file('ppt/presentation.xml', serializer.serializeToString(presDoc));

  const ctDoc = parser.parseFromString(await zip.file('[Content_Types].xml').async('string'), 'application/xml');
  const ov = ctDoc.createElementNS(NS_CONTENT_TYPES, 'Override');
  ov.setAttribute('PartName', `/ppt/slides/slide${newSlideNum}.xml`);
  ov.setAttribute('ContentType', 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml');
  ctDoc.documentElement.appendChild(ov);
  zip.file('[Content_Types].xml', serializer.serializeToString(ctDoc));

  return {
    buffer: await zip.generateAsync({ type: 'arraybuffer' }),
    newIndex: newSlideNum - 1,
  };
}
