import { formatBytes, formatLabel, shortDigest } from '@/lib/format';
import { CopyButton } from './copy-button';
import { DownloadButton } from './download';

export interface TableFile {
  id: string;
  path: string;
  sizeBytes: number;
  sha256: string | null;
  format: string;
}

/** 文件表：路径、大小、SHA-256 与下载。 */
export function FileTable({
  releaseId,
  files,
  downloadable = true,
}: {
  releaseId: string;
  files: readonly TableFile[];
  downloadable?: boolean;
}) {
  return (
    <div className="table-wrap">
      <table className="table">
        <caption className="visually-hidden">文件列表</caption>
        <thead>
          <tr>
            <th scope="col">路径</th>
            <th scope="col">格式</th>
            <th scope="col" className="num">
              大小
            </th>
            <th scope="col">SHA-256</th>
            {downloadable ? (
              <th scope="col">
                <span className="visually-hidden">操作</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {files.map((file) => (
            <tr key={file.id}>
              <th scope="row">
                <span className="file-path">{file.path}</span>
              </th>
              <td>
                <span className="chip">{formatLabel(file.format)}</span>
              </td>
              <td className="num" title={`${file.sizeBytes} 字节`}>
                {formatBytes(file.sizeBytes)}
              </td>
              <td>
                {file.sha256 ? (
                  <span className="digest" title={file.sha256}>
                    <span data-sha256={file.sha256}>{shortDigest(file.sha256)}</span>
                    <CopyButton
                      text={file.sha256}
                      label={`复制 ${file.path} 的 SHA-256`}
                      className="btn btn-ghost btn-sm btn-icon"
                    />
                  </span>
                ) : (
                  <span className="meta">尚未校验</span>
                )}
              </td>
              {downloadable ? (
                <td className="actions">
                  <DownloadButton releaseId={releaseId} file={file} />
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
