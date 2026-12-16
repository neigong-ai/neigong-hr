import { existsSync } from 'node:fs';
import PDFDocument from 'pdfkit';

/**
 * 生产级电子在职 / 收入证明 PDF 生成器：
 * - 自动探测系统 CJK 矢量字体（macOS / Linux），确保中文排版清晰可复制、无乱码
 * - 绘制正式企业红头文件抬头、细线表格档案摘要、对角浅水印、矢量红色圆形电子专用章与防伪核验区
 * - 输出真实标准 PDF 二进制 Buffer（%PDF-1.x）
 */

const CJK_FONT_CANDIDATES = [
  process.env.NEIGONG_HR_PDF_FONT || '',
  '/System/Library/Fonts/Supplemental/Arial Unicode.ttf',
  '/Library/Fonts/Arial Unicode.ttf',
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/truetype/noto/NotoSansSC-Regular.ttf',
  '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
  '/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf',
].filter(Boolean);

function findCjkFont() {
  for (const fp of CJK_FONT_CANDIDATES) {
    if (existsSync(fp)) return fp;
  }
  return null;
}

function drawStar(doc, cx, cy, outerR, innerR) {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (-90 + i * 36) * (Math.PI / 180);
    pts.push([cx + r * Math.cos(angle), cy + r * Math.sin(angle)]);
  }
  doc.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) doc.lineTo(pts[i][0], pts[i][1]);
  doc.closePath().fill();
}

function drawCompanySeal(doc, cx, cy, companyName, fontName) {
  doc.save();
  doc.strokeColor('#c81e1e').fillColor('#c81e1e');
  doc.opacity(0.84);

  // Outer & inner seal rings
  doc.lineWidth(2.4).circle(cx, cy, 46).stroke();
  doc.lineWidth(0.9).circle(cx, cy, 41.5).stroke();

  // Center five-point star
  drawStar(doc, cx, cy - 3, 12, 4.8);

  // Curved top company name glyphs
  const chars = [...String(companyName || '星河数智科技有限公司')];
  const radius = 32.5;
  const totalSpan = Math.min(220, Math.max(150, chars.length * 19));
  const startDeg = -90 - totalSpan / 2;
  const step = chars.length > 1 ? totalSpan / (chars.length - 1) : 0;

  doc.font(fontName).fontSize(8.8);
  chars.forEach((ch, idx) => {
    const deg = startDeg + idx * step;
    const rad = (deg * Math.PI) / 180;
    const x = cx + radius * Math.cos(rad);
    const y = cy + radius * Math.sin(rad);
    doc.save();
    doc.translate(x, y);
    doc.rotate(deg + 90);
    doc.text(ch, -5, -5, { width: 10, align: 'center', lineBreak: false });
    doc.restore();
  });

  // Bottom seal label
  doc.font(fontName).fontSize(7.5).text('人力资源专用章', cx - 32, cy + 16, { width: 64, align: 'center' });
  doc.restore();
}

export function generateCertificatePdfBuffer(cert) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 58, bottom: 54, left: 60, right: 60 },
      info: {
        Title: `${cert.include_salary ? '在职与收入证明' : '在职证明'} - ${cert.cert_no}`,
        Author: cert.company_name || '星河数智科技有限公司',
        Subject: `HR Certificate ${cert.cert_no}`,
      },
    });

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const fontPath = findCjkFont();
    const mainFont = fontPath ? 'CJKMain' : 'Helvetica';
    if (fontPath) {
      doc.registerFont('CJKMain', fontPath);
    }

    const company = cert.company_name || '星河数智科技有限公司';
    const issuedDate = cert.issued_at
      ? new Date(cert.issued_at).toISOString().slice(0, 10)
      : new Date().toISOString().slice(0, 10);
    const docTitle = cert.include_salary ? '在 职 及 收 入 证 明' : '在 职 证 明';

    // Subtle diagonal watermark across page
    doc.save();
    doc.opacity(0.055).fillColor('#0f172a').font(mainFont).fontSize(38);
    doc.rotate(-32, { origin: [298, 420] });
    doc.text(`${company} · 电子认证`, 80, 380, { width: 460, align: 'center' });
    doc.restore();

    // Top letterhead bar
    doc.font(mainFont).fillColor('#0f172a').fontSize(15).text(company, 60, 56);
    doc.fillColor('#64748b').fontSize(9).text('HUMAN RESOURCES DEPARTMENT · 官方电子证明', 60, 77);
    doc.fillColor('#475569').fontSize(9).text(`证明编号：${cert.cert_no}`, 330, 62, { width: 205, align: 'right' });
    doc.fillColor('#475569').fontSize(9).text(`签发日期：${issuedDate}`, 330, 76, { width: 205, align: 'right' });

    doc.strokeColor('#111827').lineWidth(1.6).moveTo(60, 96).lineTo(535, 96).stroke();
    doc.strokeColor('#cbd5e1').lineWidth(0.6).moveTo(60, 99.5).lineTo(535, 99.5).stroke();

    // Main title
    doc.moveDown(2.2);
    doc.fillColor('#0f172a').font(mainFont).fontSize(22).text(docTitle, 60, 134, { width: 475, align: 'center' });
    doc.fillColor('#64748b').fontSize(9.5).text(
      cert.include_salary ? 'CERTIFICATE OF EMPLOYMENT & INCOME' : 'CERTIFICATE OF EMPLOYMENT',
      60,
      166,
      { width: 475, align: 'center' },
    );

    // Salutation & official statement
    doc.fillColor('#1e293b').font(mainFont).fontSize(11.5);
    doc.text('致相关单位：', 60, 208);

    const bodyPara = `    兹证明 ${cert.full_name}（员工工号：${cert.emp_no}，证件号：${cert.id_card_masked || '已核验'}）自 ${cert.hire_date || '入职日'} 起入职本公司，现任职于「${cert.dept_name || '本公司'}」，担任「${cert.job_title || '正式员工'}」职务（职级：${cert.job_level || '已定级'}），目前处于正常在职状态。`;
    doc.text(bodyPara, 60, 236, { width: 475, lineGap: 7, align: 'left' });

    let cursorY = doc.y + 12;
    if (cert.include_salary && cert.salary_statement) {
      doc.text(`    经核对薪酬台账，该员工当前税前月薪区间/标准为：${cert.salary_statement}。`, 60, cursorY, {
        width: 475,
        lineGap: 7,
      });
      cursorY = doc.y + 12;
    }

    doc.text(`    本证明仅用于「${cert.purpose || '常规在职证明'}」事宜，不作任何经济担保或债务连带责任用途。特此证明！`, 60, cursorY, {
      width: 475,
      lineGap: 7,
    });

    // Structured archive summary box
    const boxY = Math.max(doc.y + 24, 368);
    doc.roundedRect(60, boxY, 475, 132, 8).fillAndStroke('#f8fafc', '#e2e8f0');

    const rows = [
      ['员工姓名', cert.full_name, '员工工号', cert.emp_no],
      ['所在部门', cert.dept_name || '—', '现任岗位', cert.job_title || '—'],
      ['入职日期', cert.hire_date || '—', '在岗状态', '在职（已核验）'],
      ['办理用途', cert.purpose || '常规在职证明', '核验审批人', cert.issued_by || '人力资源部'],
    ];

    let ry = boxY + 16;
    rows.forEach(([k1, v1, k2, v2], idx) => {
      if (idx > 0) {
        doc.strokeColor('#e2e8f0').lineWidth(0.5).moveTo(76, ry - 7).lineTo(519, ry - 7).stroke();
      }
      doc.font(mainFont).fontSize(9.5).fillColor('#64748b').text(k1, 76, ry, { width: 68 });
      doc.fillColor('#0f172a').text(String(v1), 144, ry, { width: 145 });
      doc.fillColor('#64748b').text(k2, 300, ry, { width: 72 });
      doc.fillColor('#0f172a').text(String(v2), 372, ry, { width: 147 });
      ry += 28;
    });

    // Signature & Vector Official Seal
    const signY = boxY + 178;
    doc.fillColor('#0f172a').font(mainFont).fontSize(11).text(company, 330, signY, { width: 205, align: 'right' });
    doc.fillColor('#475569').fontSize(10).text('人力资源部（电子签章有效）', 330, signY + 20, { width: 205, align: 'right' });
    doc.fillColor('#475569').fontSize(10).text(`日期：${issuedDate}`, 330, signY + 38, { width: 205, align: 'right' });

    drawCompanySeal(doc, 466, signY + 14, company, mainFont);

    // Bottom Anti-Forgery Verification Footer
    const footY = 720;
    doc.strokeColor('#e2e8f0').lineWidth(0.8).moveTo(60, footY).lineTo(535, footY).stroke();
    doc.roundedRect(60, footY + 12, 475, 52, 6).fillAndStroke('#ffffff', '#cbd5e1');
    doc.fillColor('#0f172a').font(mainFont).fontSize(9.5).text('电子证明真伪在线核验信息', 74, footY + 21);
    doc.fillColor('#475569').fontSize(8.8).text(
      `证明编号：${cert.cert_no}    |    防伪核验码：${cert.verify_code}    |    审批单号：${cert.request_id}`,
      74,
      footY + 39,
      { width: 446 },
    );
    doc.fillColor('#94a3b8').fontSize(8).text(
      '核验接口：GET /api/hr/certificates/verify?cert_no=...&code=...  ·  由 NeiGong-HR 人工审批后自动签发并写入不可篡改审计日志',
      60,
      footY + 72,
      { width: 475, align: 'center' },
    );

    doc.end();
  });
}
