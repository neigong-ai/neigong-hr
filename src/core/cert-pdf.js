import { existsSync } from 'node:fs';
import PDFDocument from 'pdfkit';

/**
 * 标准待盖章在职 / 收入证明 PDF 生成器（默认安全合规模式）：
 * - 严格不绘制任何“仿实体红章”或伪造电子签章图形，杜绝伪安全与合规风险
 * - 自动从权威花名册与已批准审批单套版排版，留出规范的实体公章 / 第三方 CA 电子签章区
 * - 自动附加用途与 30 天有效期水印，防止一证多用与过期滥用
 * - 生产环境如需具备《电子签名法》效力的电子印章，可通过外部合规 CA 平台（e签宝/法大大/契约锁）对本 PDF 字节流进行数字签名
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

export function generateCertificatePdfBuffer(cert) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 58, bottom: 54, left: 60, right: 60 },
      info: {
        Title: `${cert.include_salary ? '在职与收入证明（待盖章）' : '在职证明（待盖章）'} - ${cert.cert_no}`,
        Author: cert.company_name || '星河数智科技有限公司',
        Subject: `HR Certificate Draft ${cert.cert_no}`,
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
    const expiresDate = cert.expires_at
      ? new Date(cert.expires_at).toISOString().slice(0, 10)
      : new Date(Date.now() + 30 * 86400 * 1000).toISOString().slice(0, 10);
    const docTitle = cert.include_salary ? '在 职 及 收 入 证 明' : '在 职 证 明';

    // Subtle purpose & expiry watermark (prevents reuse across purposes)
    doc.save();
    doc.opacity(0.055).fillColor('#0f172a').font(mainFont).fontSize(26);
    doc.rotate(-30, { origin: [298, 420] });
    doc.text(`仅限「${cert.purpose || '常规在职证明'}」使用 · 有效期至 ${expiresDate}`, 40, 390, { width: 520, align: 'center' });
    doc.restore();

    // Top letterhead bar
    doc.font(mainFont).fillColor('#0f172a').fontSize(15).text(company, 60, 56);
    doc.fillColor('#64748b').fontSize(9).text('HUMAN RESOURCES DEPARTMENT · 人事审批归档标准件', 60, 77);
    doc.fillColor('#475569').fontSize(9).text(`档案编号：${cert.cert_no}`, 330, 58, { width: 205, align: 'right' });
    doc.fillColor('#475569').fontSize(9).text(`签发日期：${issuedDate}（有效期至 ${expiresDate}）`, 290, 73, { width: 245, align: 'right' });

    doc.strokeColor('#111827').lineWidth(1.5).moveTo(60, 96).lineTo(535, 96).stroke();
    doc.strokeColor('#cbd5e1').lineWidth(0.6).moveTo(60, 99.5).lineTo(535, 99.5).stroke();

    // Main title
    doc.fillColor('#0f172a').font(mainFont).fontSize(22).text(docTitle, 60, 132, { width: 475, align: 'center' });
    doc.fillColor('#64748b').fontSize(9.5).text(
      cert.include_salary ? 'CERTIFICATE OF EMPLOYMENT & INCOME' : 'CERTIFICATE OF EMPLOYMENT',
      60,
      164,
      { width: 475, align: 'center' },
    );

    // Salutation & official statement
    doc.fillColor('#1e293b').font(mainFont).fontSize(11.5);
    doc.text('致相关单位：', 60, 206);

    const bodyPara = `    兹证明 ${cert.full_name}（员工工号：${cert.emp_no}，证件号：${cert.id_card_masked || '已核验'}）自 ${cert.hire_date || '入职日'} 起入职本公司，现任职于「${cert.dept_name || '本公司'}」，担任「${cert.job_title || '正式员工'}」职务（职级：${cert.job_level || '已定级'}），截至本证明出具之日处于正常在职状态。`;
    doc.text(bodyPara, 60, 234, { width: 475, lineGap: 7, align: 'left' });

    let cursorY = doc.y + 12;
    if (cert.include_salary && cert.salary_statement) {
      doc.text(`    经核对薪酬台账，该员工当前税前月薪区间/标准为：${cert.salary_statement}。`, 60, cursorY, {
        width: 475,
        lineGap: 7,
      });
      cursorY = doc.y + 12;
    }

    doc.text(
      `    本证明仅用于「${cert.purpose || '常规在职证明'}」事宜，有效期至 ${expiresDate}（员工离职即自动失效），不作任何经济担保或债务连带责任用途。特此证明！`,
      60,
      cursorY,
      { width: 475, lineGap: 7 },
    );

    // Structured archive summary box
    const boxY = Math.max(doc.y + 22, 368);
    doc.roundedRect(60, boxY, 475, 132, 8).fillAndStroke('#f8fafc', '#e2e8f0');

    const rows = [
      ['员工姓名', cert.full_name, '员工工号', cert.emp_no],
      ['所在部门', cert.dept_name || '—', '现任岗位', cert.job_title || '—'],
      ['入职日期', cert.hire_date || '—', '有效期至', `${expiresDate}（30日内有效）`],
      ['办理用途', cert.purpose || '常规在职证明', '复核审批人', cert.issued_by || '人力资源部'],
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

    // Honest Physical Seal / External CA Signer Area (NO fake drawn red stamp!)
    const signY = boxY + 162;
    doc.save();
    doc.dash(4, { space: 3 });
    doc.roundedRect(330, signY, 205, 86, 8).strokeColor('#94a3b8').lineWidth(0.9).stroke();
    doc.undash();
    doc.restore();

    doc.fillColor('#0f172a').font(mainFont).fontSize(10.5).text(company, 340, signY + 12, { width: 185, align: 'center' });
    doc.fillColor('#64748b').fontSize(9).text('（人力资源部实体公章 / 合规 CA 电子签章处）', 336, signY + 36, { width: 193, align: 'center' });
    doc.fillColor('#475569').fontSize(9.5).text(`出具日期：${issuedDate}`, 340, signY + 62, { width: 185, align: 'center' });

    // Bottom Archive & Compliance Disclaimer Footer
    const footY = 720;
    doc.strokeColor('#e2e8f0').lineWidth(0.8).moveTo(60, footY).lineTo(535, footY).stroke();
    doc.roundedRect(60, footY + 12, 475, 48, 6).fillAndStroke('#ffffff', '#cbd5e1');
    doc.fillColor('#0f172a').font(mainFont).fontSize(9.2).text('人事审批归档信息与合规说明', 74, footY + 20);
    doc.fillColor('#475569').fontSize(8.5).text(
      `档案编号：${cert.cert_no}   |   审批单号：${cert.request_id}   |   有效期至：${expiresDate}`,
      74,
      footY + 37,
      { width: 446 },
    );
    doc.fillColor('#94a3b8').fontSize(8).text(
      '本文件为 NeiGong-HR 审批通过后自动生成的标准化待盖章 PDF，须加盖公司实体公章或经合规第三方 CA 电子签章后方对外生效。',
      60,
      footY + 68,
      { width: 475, align: 'center' },
    );

    doc.end();
  });
}
