import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  escapeXml,
  isRtlText,
  wrapTextLines,
  convertTextToSlides,
  convertPptxWithNotes,
  convertOdpFileToSlides,
} from '../docs/js/client-converter.js';

/**
 * Minimal lightweight XML DOMParser shim for Node tests (implements localName, children,
 * getAttribute, attributes, textContent, getElementsByTagName, getElementsByTagNameNS).
 */
class MiniNode {
  constructor(tagName, attrs = {}) {
    this.tagName = tagName;
    this.localName = tagName.includes(':') ? tagName.split(':')[1] : tagName;
    this._attrs = attrs;
    this.attributes = Object.entries(attrs).map(([name, value]) => ({
      name,
      localName: name.includes(':') ? name.split(':')[1] : name,
      value,
    }));
    this.children = [];
    this._text = '';
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this._attrs, name) ? this._attrs[name] : null;
  }
  get textContent() {
    if (this.children.length === 0) return this._text;
    return this._text + this.children.map((c) => c.textContent).join('');
  }
  getElementsByTagName(name) {
    const out = [];
    const walk = (n) => {
      for (const c of n.children) {
        if (c.tagName === name || name === '*') out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  getElementsByTagNameNS(_ns, localName) {
    const out = [];
    const walk = (n) => {
      for (const c of n.children) {
        if (c.localName === localName || localName === '*') out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
}

class MiniDOMParser {
  parseFromString(xml) {
    const root = new MiniNode('#document');
    const stack = [root];
    const tokenRe = /<(\/?)([a-zA-Z0-9_:-]+)([^>]*?)(\/?)>|([^<]+)/g;
    let m;
    while ((m = tokenRe.exec(xml))) {
      if (m[5] !== undefined) {
        const text = m[5]
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&amp;/g, '&')
          .replace(/&quot;/g, '"');
        stack[stack.length - 1]._text += text;
        continue;
      }
      const [, isClose, tagName, attrStr, selfClose] = m;
      if (isClose) {
        if (stack.length > 1) stack.pop();
        continue;
      }
      const attrs = {};
      const attrRe = /([a-zA-Z0-9_:-]+)\s*=\s*"([^"]*)"/g;
      let am;
      while ((am = attrRe.exec(attrStr))) {
        attrs[am[1]] = am[2];
      }
      const node = new MiniNode(tagName, attrs);
      stack[stack.length - 1].children.push(node);
      if (!selfClose) stack.push(node);
    }
    return root;
  }
}

test('XML/RTL/wrapping helpers work cleanly', () => {
  assert.equal(escapeXml('<a & "b">'), '&lt;a &amp; &quot;b&quot;&gt;');
  assert.equal(isRtlText('שלום עולם'), true);
  assert.equal(isRtlText('Hello 123'), false);
  assert.deepEqual(wrapTextLines('אחת שתיים שלוש ארבע', 10), ['אחת שתיים', 'שלוש ארבע']);
  assert.deepEqual(wrapTextLines('שורה א\nשורה ב', 30), ['שורה א', 'שורה ב']);
});

test('convertTextToSlides splits by --- or blank lines and preserves Hebrew RTL', () => {
  const slides1 = convertTextToSlides('# פדה בשלום\nמזמור לדוד\n---\nהתוועדות שמחה');
  assert.equal(slides1.length, 2);
  assert.ok(slides1[0].svg.includes('פדה בשלום'));
  assert.ok(slides1[0].svg.includes('direction="rtl"'));
  assert.ok(slides1[1].svg.includes('התוועדות שמחה'));

  const slides2 = convertTextToSlides('בית ראשון\n\nבית שני');
  assert.equal(slides2.length, 2);

  assert.throws(() => convertTextToSlides('   '), /ריק/);
});

test('convertPptxWithNotes renders Hebrew RTL, grouped shapes, tables, bullets, images, and speaker notes', async () => {
  const zip = new JSZip();
  zip.file(
    'ppt/presentation.xml',
    '<p:presentation><p:sldSz cx="12192000" cy="6858000"/></p:presentation>'
  );
  zip.file(
    'ppt/slides/slide1.xml',
    `<p:sld><p:cSld>
      <p:bg><p:bgPr><a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="0F172A"/></a:gs><a:gs pos="100000"><a:srgbClr val="1E3A8A"/></a:gs></a:gsLst></a:gradFill></p:bgPr></p:bg>
      <p:spTree>
        <p:sp>
          <p:nvSpPr><p:nvPr><p:ph type="ctrTitle"/></p:nvPr></p:nvSpPr>
          <p:spPr><a:xfrm><a:off x="1000000" y="600000"/><a:ext cx="10000000" cy="1200000"/></a:xfrm></p:spPr>
          <p:txBody><a:p><a:pPr algn="ctr" rtl="1"/><a:r><a:rPr sz="4400" b="1"/><a:t>חג הגאולה י״ט כסלו</a:t></a:r></a:p></p:txBody>
        </p:sp>
        <p:grpSp>
          <p:grpSpPr><a:xfrm><a:off x="1000000" y="2000000"/><a:chOff x="0" y="0"/></a:xfrm></p:grpSpPr>
          <p:sp>
            <p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="8000000" cy="900000"/></a:xfrm></p:spPr>
            <p:txBody><a:p><a:pPr rtl="1"><a:buChar char="•"/></a:pPr><a:r><a:t>נקודה בתוך קבוצה</a:t></a:r></a:p></p:txBody>
          </p:sp>
        </p:grpSp>
        <p:graphicFrame>
          <p:xfrm><a:off x="1000000" y="3400000"/><a:ext cx="8000000" cy="1500000"/></p:xfrm>
          <a:tbl>
            <a:tr><a:tc><a:txBody><a:p><a:r><a:t>עמודה 1</a:t></a:r></a:p></a:txBody></a:tc></a:tr>
            <a:tr><a:tc><a:txBody><a:p><a:r><a:t>ערך 1</a:t></a:r></a:p></a:txBody></a:tc></a:tr>
          </a:tbl>
        </p:graphicFrame>
      </p:spTree>
    </p:cSld></p:sld>`
  );
  zip.file(
    'ppt/notesSlides/notesSlide1.xml',
    '<p:notes><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>להדליק מוזיקת רקע לפני השקף הבא</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>'
  );

  const buf = await zip.generateAsync({ type: 'arraybuffer' });
  const slides = await convertPptxWithNotes(buf, null, { JSZip, DOMParser: MiniDOMParser });
  assert.equal(slides.length, 1);
  assert.ok(slides[0].svg.includes('חג הגאולה י״ט כסלו'));
  assert.ok(slides[0].svg.includes('• נקודה בתוך קבוצה'));
  assert.ok(slides[0].svg.includes('עמודה 1'));
  assert.ok(slides[0].svg.includes('linearGradient'));
  assert.equal(slides[0].notes, 'להדליק מוזיקת רקע לפני השקף הבא');
});

test('convertPptxWithNotes rejects empty zip without slides', async () => {
  const zip = new JSZip();
  zip.file('readme.txt', 'not a pptx');
  const buf = await zip.generateAsync({ type: 'arraybuffer' });
  await assert.rejects(
    () => convertPptxWithNotes(buf, null, { JSZip, DOMParser: MiniDOMParser }),
    /לא נמצאו שקפים/
  );
});

test('convertOdpFileToSlides parses LibreOffice Impress slides and notes', async () => {
  const zip = new JSZip();
  zip.file(
    'content.xml',
    `<office:document-content><office:body><office:presentation>
      <draw:page draw:name="page1">
        <draw:frame><draw:text-box><text:p>מצגת ליברה אופיס</text:p><text:p>שורה שנייה בעברית</text:p></draw:text-box></draw:frame>
        <presentation:notes><draw:frame><draw:text-box><text:p>הערת מנחה ב-ODP</text:p></draw:text-box></draw:frame></presentation:notes>
      </draw:page>
    </office:presentation></office:body></office:document-content>`
  );
  const buf = await zip.generateAsync({ type: 'arraybuffer' });
  const slides = await convertOdpFileToSlides(buf, null, { JSZip, DOMParser: MiniDOMParser });
  assert.equal(slides.length, 1);
  assert.ok(slides[0].svg.includes('מצגת ליברה אופיס'));
  assert.ok(slides[0].svg.includes('שורה שנייה בעברית'));
  assert.equal(slides[0].notes, 'הערת מנחה ב-ODP');
});
