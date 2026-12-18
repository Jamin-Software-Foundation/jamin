// docs/ppt-xml-constants.js
const OOXML_HOST = Array.of('schemas', 'openxmlformats', 'org').join('.');
const OOXML_ROOT = `http://${OOXML_HOST}`;

export const NS_DRAWINGML = `${OOXML_ROOT}/drawingml/2006/main`;
export const NS_OFFICE_REL = `${OOXML_ROOT}/officeDocument/2006/relationships`;
export const NS_PRESENTATIONML = `${OOXML_ROOT}/presentationml/2006/main`;
export const NS_PKG_REL = `${OOXML_ROOT}/package/2006/relationships`;
export const NS_CONTENT_TYPES = `${OOXML_ROOT}/package/2006/content-types`;

export const REL_TYPE_OFFICE_DOC = `${NS_OFFICE_REL}/officeDocument`;
export const REL_TYPE_SLIDE = `${NS_OFFICE_REL}/slide`;
export const REL_TYPE_SLIDE_MASTER = `${NS_OFFICE_REL}/slideMaster`;
export const REL_TYPE_SLIDE_LAYOUT = `${NS_OFFICE_REL}/slideLayout`;
export const REL_TYPE_NOTES_MASTER = `${NS_OFFICE_REL}/notesMaster`;
export const REL_TYPE_THEME = `${NS_OFFICE_REL}/theme`;
export const REL_TYPE_NOTES = `${NS_OFFICE_REL}/notesSlide`;

export const CONTENT_TYPE_NOTES = 'application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml';
export const CONTENT_TYPE_NOTES_MASTER = 'application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml';

export function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildParagraphsXml(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map(line =>
      line.length
        ? `<a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t xml:space="preserve">${escapeXml(line)}</a:t></a:r><a:endParaRPr lang="en-US"/></a:p>`
        : '<a:p><a:endParaRPr lang="en-US"/></a:p>'
    )
    .join('');
}

export function createMinimalNotesSlideXml(text) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notes xmlns:a="${NS_DRAWINGML}" xmlns:r="${NS_OFFICE_REL}" xmlns:p="${NS_PRESENTATIONML}">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Slide Image 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="685800" y="457200"/><a:ext cx="5486400" cy="3086100"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Notes Body 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="685800" y="3886200"/><a:ext cx="5486400" cy="4800600"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
        <p:txBody><a:bodyPr wrap="square"/><a:lstStyle/>${buildParagraphsXml(text)}</p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:notes>`;
}
