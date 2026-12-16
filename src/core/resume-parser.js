import { parseDocument } from 'neigong-data';

/**
 * 真实简历解析与结构化提取器：
 * - 复用 NeiGong-Data 的 parseDocument 引擎解析 .pdf / .docx / .md / .txt 简历原件
 * - 自动提取候选人姓名、手机号、邮箱、所在城市、学历、工作年限、最近公司与技能标签
 */

const SKILL_KEYWORDS = [
  'Go', 'Golang', 'Node.js', 'TypeScript', 'JavaScript', 'Python', 'Java', 'Rust', 'C++',
  'PostgreSQL', 'MySQL', 'Redis', 'Kafka', 'ClickHouse', 'DuckDB', 'Elasticsearch',
  'Kubernetes', 'K8s', 'Docker', 'Vue', 'React', 'LLM', 'RAG', 'Agent', 'MCP',
  'Figma', 'SQL', 'BI', '风控', '薪酬绩效', '组织发展', '招聘', '劳动法', '财务合规',
];

const CITIES = ['北京', '上海', '深圳', '杭州', '广州', '成都', '南京', '苏州', '武汉', '西安'];

export async function parseResumeBuffer({ filename, buffer, mimeType = '' }) {
  const parsed = await parseDocument({ filename, buffer, mimeType });
  const rawText = String(parsed?.fullText || parsed?.pages?.map((p) => p.text).join('\n') || buffer.toString('utf8')).trim();
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Extract name
  let fullName = '';
  const explicitName = /(?:姓名|候选人|Name)\s*[：:]\s*([^\s,，|/()（）]{2,12})/i.exec(rawText);
  if (explicitName) {
    fullName = explicitName[1].trim();
  } else {
    const firstHeading = lines.find((l) => /^#?\s*[\u4e00-\u9fa5]{2,4}(?:\s|$|-|·)/.test(l));
    if (firstHeading) {
      fullName = firstHeading.replace(/^#+\s*/, '').split(/[\s\-·|]/)[0].trim();
    } else {
      fullName = String(filename || '')
        .replace(/\.[^.]+$/, '')
        .replace(/[-_](?:简历|resume|cv).*$/i, '')
        .slice(0, 16)
        .trim();
    }
  }

  const phoneMatch = /(?:1[3-9]\d{9})/.exec(rawText);
  const emailMatch = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.exec(rawText);
  const cityMatch =
    /(?:城市|现居|地点|期望城市)\s*[：:]\s*([\u4e00-\u9fa5]{2,6})/.exec(rawText)?.[1] ||
    CITIES.find((c) => rawText.includes(c)) ||
    '北京';

  const eduMatch =
    /(?:学历|教育背景)[^。\n]{0,30}?(博士|硕士|研究生|本科|大专)/.exec(rawText)?.[1] ||
    /(博士|硕士|研究生|本科|大专)/.exec(rawText)?.[1] ||
    '本科';

  const expMatch = /(\d+(?:\.\d+)?)\s*(?:年(?:工作|研发|开发|产品|设计|运营|人力|行业)?经验|年经验|years)/i.exec(rawText);
  const experienceYears = expMatch ? Math.min(35, Math.max(0, Number(expMatch[1]))) : 3;

  const companyMatch = /(?:最近公司|目前就职|就职公司|曾就职|公司)\s*[：:]\s*([^\s,，。\n]{2,28})/.exec(rawText);
  const currentCompany = companyMatch ? companyMatch[1].trim() : '';

  const skills = SKILL_KEYWORDS.filter((kw) => {
    const esc = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return /[\u4e00-\u9fa5]/.test(kw) ? rawText.includes(kw) : new RegExp(`(?:^|[^a-z0-9])${esc}(?:$|[^a-z0-9])`, 'i').test(rawText);
  }).slice(0, 10);

  return {
    full_name: fullName || '待确认候选人',
    phone: phoneMatch ? phoneMatch[0] : '',
    email: emailMatch ? emailMatch[0] : '',
    city: cityMatch,
    education: eduMatch,
    experience_years: experienceYears,
    current_company: currentCompany,
    skills,
    resume_filename: filename || 'resume.txt',
    resume_text: rawText.slice(0, 24000),
  };
}
