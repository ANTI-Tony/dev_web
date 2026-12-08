/** 举报相关的文字：类别、处理状态与处置方式。 */
import type { ReportAction, ReportCategory, ReportStatus } from './types';

export const REPORT_CATEGORIES: ReadonlyArray<{ id: ReportCategory; label: string; hint: string }> = [
  { id: 'copyright', label: '侵犯版权或其他权利', hint: '未经授权分发了你或他人享有权利的权重、数据或文档。' },
  { id: 'license', label: '许可证问题', hint: '标注的许可证与实际不符，或违反了上游许可证的条件。' },
  { id: 'malware', label: '恶意或可疑文件', hint: '文件含有可执行代码、后门，或内容与声明的格式不符。' },
  { id: 'illegal', label: '违法内容', hint: '内容或用途明显违反法律法规。' },
  { id: 'privacy', label: '泄露隐私', hint: '模型、样例或说明里含有可识别个人的信息。' },
  { id: 'spam', label: '垃圾或误导信息', hint: '与模型无关的推广，或虚假、冒充的描述。' },
  { id: 'other', label: '其他', hint: '不属于以上类别的问题。' },
];

export function reportCategoryLabel(category: string): string {
  return REPORT_CATEGORIES.find((item) => item.id === category)?.label ?? category;
}

export const REPORT_STATUS_LABEL: Record<ReportStatus['status'], string> = {
  open: '处理中',
  actioned: '已处置',
  dismissed: '不予处置',
};

export const REPORT_ACTION_LABEL: Record<ReportAction, string> = {
  dismiss: '不予处置',
  takedown_repo: '下架整个仓库',
  takedown_release: '下架这个版本',
  freeze_owner: '冻结发布者',
};

/**
 * 查询凭证放在网址的 # 之后：这部分不会发给服务器，也就不会进入访问日志。
 */
export function reportStatusHash(id: string, code: string): string {
  return `#id=${encodeURIComponent(id)}&code=${encodeURIComponent(code)}`;
}

export function parseReportStatusHash(hash: string): { id: string; code: string } | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const id = params.get('id')?.trim();
  const code = params.get('code')?.trim();
  return id && code ? { id, code } : null;
}
