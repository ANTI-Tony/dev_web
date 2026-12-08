/**
 * 发布前的检查清单。规则与服务端发布接口一致，界面据此提前告诉发布者还缺什么；
 * 最终是否可以发布仍以服务端为准。
 */
import { findMissingShards, isWeightFormat, validateVersion } from '@damox/contracts';
import type { ModelCard, ReleaseFile } from './types';

export interface PublishCheck {
  id: string;
  ok: boolean;
  label: string;
  /** 没有通过时的具体说明。 */
  detail?: string;
}

export interface PublishInput {
  summary: string;
  version: string;
  license: string;
  licenseName: string;
  card: ModelCard;
  files: ReadonlyArray<Pick<ReleaseFile, 'path' | 'format' | 'state'>>;
  /** 本地还没有结束的上传数量（排队、上传中、暂停、失败）。 */
  unfinishedUploads: number;
  /** 其中已经失败的数量（上传失败，或服务端校验没有通过）。 */
  failedUploads?: number;
}

function filesDetail(input: PublishInput, notReadyCount: number): string | undefined {
  const failed = Math.min(input.failedUploads ?? 0, input.unfinishedUploads);
  const inProgress = input.unfinishedUploads - failed;
  if (inProgress > 0) {
    return `还有 ${inProgress} 个文件没有传完${failed > 0 ? `，另有 ${failed} 个没有成功` : ''}。`;
  }
  if (failed > 0) return `有 ${failed} 个文件没有成功（上传失败或没有通过校验）。移除它们，或者重新上传。`;
  if (notReadyCount > 0) return `还有 ${notReadyCount} 个文件没有通过校验。等待校验完成，或者移除失败的文件。`;
  if (input.files.length === 0) return '还没有添加文件。';
  return undefined;
}

export function publishChecks(input: PublishInput): PublishCheck[] {
  const version = input.version.trim();
  const versionCheck = version ? validateVersion(version) : null;
  const provenance = input.card.provenance;
  const provenanceFilled = Boolean(
    provenance.weightsSource.trim() && provenance.baseModel.trim() && provenance.redistribution.trim(),
  );
  const ready = input.files.filter((file) => file.state === 'ready');
  const notReady = input.files.filter((file) => file.state !== 'ready');
  const missingShards = findMissingShards(input.files.map((file) => file.path));

  return [
    {
      id: 'version',
      ok: versionCheck?.ok === true,
      label: '版本号',
      detail: !version ? '请填写版本号，例如 v1.0.0。' : versionCheck && !versionCheck.ok ? versionCheck.message : undefined,
    },
    {
      id: 'license',
      ok: Boolean(input.license) && (input.license !== 'other' || Boolean(input.licenseName.trim())),
      label: '许可证',
      detail: !input.license
        ? '请选择许可证。没有许可证的内容不能发布。'
        : input.license === 'other' && !input.licenseName.trim()
          ? '选择「其他许可证」时需要填写许可证名称。'
          : undefined,
    },
    {
      id: 'summary',
      ok: Boolean(input.summary.trim()),
      label: '一句话用途',
      detail: input.summary.trim() ? undefined : '请先在仓库设置里填写一句话用途。',
    },
    {
      id: 'provenance',
      ok: provenanceFilled,
      label: '来源声明',
      detail: provenanceFilled ? undefined : '权重来源、基础模型和再分发依据三项都要写（从头训练的在基础模型处写「无」）。',
    },
    {
      id: 'confirmed',
      ok: provenance.redistributionConfirmed,
      label: '分发权确认',
      detail: provenance.redistributionConfirmed ? undefined : '请勾选确认：你有权在这里公开分发这些权重。',
    },
    {
      id: 'weights',
      ok: ready.some((file) => isWeightFormat(file.format)),
      label: '至少一个权重文件',
      detail: ready.some((file) => isWeightFormat(file.format))
        ? undefined
        : '至少需要一个通过校验的权重文件（GGUF、SafeTensors、ONNX 或 TFLite）。',
    },
    {
      id: 'files',
      ok: notReady.length === 0 && input.unfinishedUploads === 0 && input.files.length > 0,
      label: '全部文件通过校验',
      detail: filesDetail(input, notReady.length),
    },
    {
      id: 'shards',
      ok: missingShards.length === 0,
      label: '分片文件齐全',
      detail:
        missingShards.length === 0
          ? undefined
          : missingShards
              .map((group) => `${group.example} 所在的一组共 ${group.count} 片，缺第 ${group.missing.join('、')} 片`)
              .join('；'),
    },
  ];
}

export function publishable(checks: readonly PublishCheck[]): boolean {
  return checks.every((check) => check.ok);
}
