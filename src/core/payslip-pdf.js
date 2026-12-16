import { existsSync } from 'node:fs';
import PDFDocument from 'pdfkit';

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

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/**
 * Compute Chinese monthly Individual Income Tax (cumulative-equivalent monthly bracket).
 */
export function computeMonthlyIit(taxableIncome) {
  const t = Math.max(0, Number(taxableIncome) || 0);
  if (t <= 0) return 0;
  if (t <= 3000) return round2(t * 0.03);
  if (t <= 12000) return round2(t * 0.1 - 210);
  if (t <= 25000) return round2(t * 0.2 - 1410);
  if (t <= 35000) return round2(t * 0.25 - 2660);
  if (t <= 55000) return round2(t * 0.3 - 4410);
  if (t <= 80000) return round2(t * 0.35 - 7160);
  return round2(t * 0.45 - 15160);
}

/**
 * Compute one employee's monthly payslip figures from authoritative roster + synced attendance.
 * Aligns strictly with 星河数智科技 published HR policies:
 * - Monthly allowance: 600 CNY (餐补+通讯交通补贴)
 * - Late exemption: 3 free lates per month; excess billed at 0.5h per late
 * - Housing fund: 12% (capped at 35,283 CNY social base)
 * - Social security (personal): 10.5% (养老8% + 医疗2% + 失业0.5%)
 */
export function computeMonthlyPayrollRow({ emp, att = null, bonus = 0 }) {
  const baseSalary = round2(emp.base_salary || 0);
  const overtimeHours = Number(att?.overtime_hours || 0);
  const lateCount = Number(att?.late_count || 0);
  const absentDays = Number(att?.absent_days || 0);

  const hourlyRate = baseSalary / 21.75 / 8;
  const overtimePay = round2(overtimeHours * hourlyRate * 1.5);
  const allowance = 600;
  const bonusAmt = round2(bonus || 0);
  const chargeableLates = Math.max(0, lateCount - 3);
  const attendanceDeduction = round2(
    absentDays * (baseSalary / 21.75) + chargeableLates * (hourlyRate * 0.5),
  );

  const grossPay = round2(Math.max(0, baseSalary + overtimePay + allowance + bonusAmt - attendanceDeduction));
  const capBase = Math.min(baseSalary, 35283);
  const socialSecurity = round2(capBase * 0.105);
  const housingFund = round2(capBase * 0.12);
  const taxable = Math.max(0, grossPay - socialSecurity - housingFund - 5000 - 1500);
  const incomeTax = computeMonthlyIit(taxable);
  const netPay = round2(Math.max(0, grossPay - socialSecurity - housingFund - incomeTax));

  return {
    base_salary: baseSalary,
    overtime_pay: overtimePay,
    allowance,
    bonus: bonusAmt,
    attendance_deduction: attendanceDeduction,
    social_security: socialSecurity,
    housing_fund: housingFund,
    income_tax: incomeTax,
    gross_pay: grossPay,
    net_pay: netPay,
  };
}

function fmtMoney(n) {
  return `¥ ${Number(n || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Generate a clean, confidential personal payslip PDF (NO fake drawn red stamp).
 */
export function generatePayslipPdfBuffer(slip) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 52, bottom: 48, left: 56, right: 56 },
      info: {
        Title: `个人电子工资单 ${slip.stat_month} - ${slip.emp_no}`,
        Author: slip.company_name || '星河数智科技有限公司',
        Subject: `Confidential Payslip ${slip.stat_month}`,
      },
    });

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const fontPath = findCjkFont();
    const mainFont = fontPath ? 'CJKMain' : 'Helvetica';
    if (fontPath) doc.registerFont('CJKMain', fontPath);

    const company = slip.company_name || '星河数智科技有限公司';
    const pubDate = slip.published_at ? new Date(slip.published_at).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);

    // Subtle confidentiality watermark
    doc.save();
    doc.opacity(0.05).fillColor('#0f172a').font(mainFont).fontSize(26);
    doc.rotate(-30, { origin: [298, 420] });
    doc.text(`个人薪酬机密 · 仅限 ${slip.full_name}（${slip.emp_no}）本人查阅`, 40, 390, { width: 520, align: 'center' });
    doc.restore();

    // Header
    doc.font(mainFont).fillColor('#0f172a').fontSize(15).text(company, 56, 52);
    doc.fillColor('#64748b').fontSize(9).text('CONFIDENTIAL PAYSLIP · 员工月度薪酬明细单', 56, 73);
    doc.fillColor('#0f172a').fontSize(11).text(`发薪月份：${slip.stat_month}`, 340, 52, { width: 199, align: 'right' });
    doc.fillColor('#64748b').fontSize(9).text(`发放日期：${pubDate}`, 340, 71, { width: 199, align: 'right' });

    doc.strokeColor('#111827').lineWidth(1.4).moveTo(56, 92).lineTo(539, 92).stroke();

    // Employee identity card
    doc.roundedRect(56, 108, 483, 76, 8).fillAndStroke('#f8fafc', '#e2e8f0');
    const idRows = [
      ['员工姓名', slip.full_name || '—', '员工工号', slip.emp_no || '—'],
      ['所属部门', slip.dept_name || '—', '岗位 / 职级', `${slip.job_title || '—'} · ${slip.job_level || ''}`],
      ['工作城市', slip.city || '—', '数据来源', '薪酬主台账（已核对考勤）'],
    ];
    let y = 120;
    for (const [k1, v1, k2, v2] of idRows) {
      doc.fillColor('#64748b').fontSize(9.5).text(k1, 72, y, { width: 65 });
      doc.fillColor('#0f172a').fontSize(10).text(String(v1), 138, y, { width: 145 });
      doc.fillColor('#64748b').fontSize(9.5).text(k2, 300, y, { width: 70 });
      doc.fillColor('#0f172a').fontSize(10).text(String(v2), 372, y, { width: 155 });
      y += 20;
    }

    // Net Pay Highlight Banner
    doc.roundedRect(56, 200, 483, 62, 8).fill('#0f172a');
    doc.fillColor('#94a3b8').fontSize(9.5).text('本月实发金额（税后实发 Net Pay）', 74, 214);
    doc.fillColor('#ffffff').fontSize(20).text(fmtMoney(slip.net_pay), 74, 231);
    doc.fillColor('#cbd5e1').fontSize(9.5).text(`税前应发合计：${fmtMoney(slip.gross_pay)}`, 320, 224, { width: 200, align: 'right' });
    doc.fillColor('#94a3b8').fontSize(9).text(
      `个人代扣合计：${fmtMoney(Number(slip.social_security || 0) + Number(slip.housing_fund || 0) + Number(slip.income_tax || 0))}`,
      320,
      241,
      { width: 200, align: 'right' },
    );

    // Detailed Breakdown Table
    const tblTop = 284;
    doc.fillColor('#0f172a').fontSize(11).text('一、应发项目明细（Earnings）', 56, tblTop);
    const earnings = [
      ['基本月薪（固定工资）', fmtMoney(slip.base_salary)],
      ['加班工资（依据外部打卡考勤核算）', fmtMoney(slip.overtime_pay)],
      ['餐补与通讯交通补贴', fmtMoney(slip.allowance)],
      ['绩效奖金 / 专项激励', fmtMoney(slip.bonus)],
      ['考勤扣款（旷工及超出豁免迟到折算）', Number(slip.attendance_deduction) > 0 ? `- ${fmtMoney(slip.attendance_deduction)}` : fmtMoney(0)],
      ['应发合计（Gross Pay）', fmtMoney(slip.gross_pay)],
    ];
    let ty = tblTop + 22;
    for (let i = 0; i < earnings.length; i++) {
      const isTotal = i === earnings.length - 1;
      doc.rect(56, ty, 483, 25).fillAndStroke(isTotal ? '#f1f5f9' : '#ffffff', '#e2e8f0');
      doc.fillColor(isTotal ? '#0f172a' : '#334155').fontSize(10).text(earnings[i][0], 70, ty + 7, { width: 300 });
      doc.fillColor('#0f172a').fontSize(10).text(earnings[i][1], 370, ty + 7, { width: 155, align: 'right' });
      ty += 25;
    }

    ty += 22;
    doc.fillColor('#0f172a').fontSize(11).text('二、个人代扣代缴明细（Deductions & Tax）', 56, ty);
    ty += 22;
    const deductions = [
      ['个人社保缴纳（养老 8% + 医疗 2% + 失业 0.5%）', `- ${fmtMoney(slip.social_security)}`],
      ['个人住房公积金缴纳（12%）', `- ${fmtMoney(slip.housing_fund)}`],
      ['代扣代缴个人所得税（IIT）', `- ${fmtMoney(slip.income_tax)}`],
      ['个人代扣合计', `- ${fmtMoney(Number(slip.social_security || 0) + Number(slip.housing_fund || 0) + Number(slip.income_tax || 0))}`],
    ];
    for (let i = 0; i < deductions.length; i++) {
      const isTotal = i === deductions.length - 1;
      doc.rect(56, ty, 483, 25).fillAndStroke(isTotal ? '#f1f5f9' : '#ffffff', '#e2e8f0');
      doc.fillColor(isTotal ? '#0f172a' : '#334155').fontSize(10).text(deductions[i][0], 70, ty + 7, { width: 320 });
      doc.fillColor('#0f172a').fontSize(10).text(deductions[i][1], 370, ty + 7, { width: 155, align: 'right' });
      ty += 25;
    }

    if (slip.remark) {
      ty += 16;
      doc.fillColor('#475569').fontSize(9.5).text(`备注说明：${slip.remark}`, 56, ty, { width: 483 });
    }

    // Compliance footer
    doc.strokeColor('#e2e8f0').lineWidth(0.8).moveTo(56, 742).lineTo(539, 742).stroke();
    doc.fillColor('#64748b').fontSize(8.5).text(
      '保密声明：本电子工资单由 NeiGong-HR 依据已审批考勤汇总与薪酬主台账生成，属于个人高度机密信息，请勿对外转发或泄露。如对明细有异议，请在发薪后 5 个工作日内联系 HR 薪酬专员复核。',
      56,
      750,
      { width: 483, lineGap: 3 },
    );

    doc.end();
  });
}
