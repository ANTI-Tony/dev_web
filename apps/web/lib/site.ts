/** 站点级设置：名称、是否允许搜索引擎收录、说明文字里允许显示图片的外部主机。 */
import { parseImageHosts } from './csp';

export const SITE_NAME = 'Damox';
export const SITE_TAGLINE = '小模型社区';
export const SITE_DESCRIPTION =
  '发布、发现和下载小模型：每个版本都有许可证、模型卡和经过校验的真实权重文件。';

/**
 * 真实端到端链路验收通过之前，站点不对搜索引擎开放。
 * 上线时把 SITE_INDEXABLE 设为 true。
 */
export function siteIndexable(): boolean {
  const value = process.env.SITE_INDEXABLE?.trim().toLowerCase();
  return value === '1' || value === 'true' || value === 'yes' || value === 'on';
}

export function markdownImageHosts(): string[] {
  return parseImageHosts(process.env.MARKDOWN_IMAGE_HOSTS);
}

/** 处理举报与隐私请求的联系邮箱；没有设置时页面上不显示邮箱，只提供站内表单。 */
export function contactEmail(): string | null {
  const value = process.env.CONTACT_EMAIL?.trim();
  return value && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value) ? value : null;
}

/** 运营主体的名称，显示在服务条款与隐私说明里；没有设置时写「本站运营方」。 */
export function operatorName(): string {
  return process.env.SITE_OPERATOR?.trim() || '本站运营方';
}
