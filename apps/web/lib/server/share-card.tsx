/**
 * 分享卡（社交平台上的预览图）。
 *
 * 卡片上只出现拉丁字符：用户名、仓库名、版本号、SPDX 标识、格式和英文任务名。
 * 这样不需要随应用打包一份几兆的中文字体，也不会在生成图片时去外部下载字体。
 * 含有其他文字的内容（例如中文的一句话用途）不画到卡片上，由页面的文字描述承担。
 */
import { ImageResponse } from 'next/og';

export const SHARE_CARD_SIZE = { width: 1200, height: 630 };

const INK = '#1b1f24';
const MUTED = '#5a6572';
const BORDER = '#d5dae1';
const SUBTLE = '#f7f8fa';

/** 只保留可打印的 ASCII；含有其他字符时返回 null，由调用方决定省略。 */
export function asciiOnly(text: string | null | undefined, maxLength = 80): string | null {
  if (!text) return null;
  const trimmed = text.trim();
  if (!trimmed || !/^[\x20-\x7e]+$/.test(trimmed)) return null;
  return trimmed.length > maxLength ? `${trimmed.slice(0, maxLength - 3).trimEnd()}...` : trimmed;
}

function Mark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <path d="M8.5 6h7" stroke={INK} strokeWidth="1.8" strokeLinecap="round" />
      <path d="M12 4.5v2" stroke={INK} strokeWidth="2.4" strokeLinecap="round" />
      <path d="M10.4 7h3.2v10.5L12 22l-1.6-4.5V7Z" fill={INK} />
    </svg>
  );
}

export interface ShareCardInput {
  /** 站点域名，显示在右下角。 */
  host: string;
  owner?: string;
  name?: string;
  /** 一句话用途；含非拉丁字符时会被省略。 */
  summary?: string | null;
  /** 标签：任务、格式、许可证、版本、大小等。 */
  chips?: string[];
}

export function shareCard(input: ShareCardInput): ImageResponse {
  const summary = asciiOnly(input.summary, 110);
  const chips = (input.chips ?? []).map((chip) => asciiOnly(chip, 28)).filter((chip): chip is string => chip !== null);
  const nameSize = input.name && input.name.length > 28 ? 56 : input.name && input.name.length > 18 ? 72 : 88;
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          background: '#ffffff',
          color: INK,
          padding: 64,
          borderTop: `16px solid ${INK}`,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', fontSize: 36, color: INK }}>
          <Mark size={44} />
          <div style={{ display: 'flex', marginLeft: 12 }}>Damox</div>
        </div>

        {input.owner && input.name ? (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', fontSize: 40, color: MUTED }}>{`${input.owner} /`}</div>
            <div style={{ display: 'flex', fontSize: nameSize, lineHeight: 1.1, marginTop: 4 }}>{input.name}</div>
            {summary ? <div style={{ display: 'flex', fontSize: 30, color: MUTED, marginTop: 24 }}>{summary}</div> : null}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', fontSize: 84, lineHeight: 1.1 }}>Small models,</div>
            <div style={{ display: 'flex', fontSize: 84, lineHeight: 1.1 }}>verified weights.</div>
            <div style={{ display: 'flex', fontSize: 32, color: MUTED, marginTop: 24 }}>
              Versioned repos with a license, a model card and SHA-256 for every file.
            </div>
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', maxWidth: 860 }}>
            {chips.slice(0, 6).map((chip) => (
              <div
                key={chip}
                style={{
                  display: 'flex',
                  fontSize: 26,
                  padding: '8px 18px',
                  marginRight: 12,
                  marginTop: 8,
                  border: `2px solid ${BORDER}`,
                  borderRadius: 999,
                  background: SUBTLE,
                }}
              >
                {chip}
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', fontSize: 28, color: MUTED }}>{input.host}</div>
        </div>
      </div>
    ),
    SHARE_CARD_SIZE,
  );
}
